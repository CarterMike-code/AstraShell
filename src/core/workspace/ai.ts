import { uiText } from '../ui-text'
import { clamp, errorMessage, formatBytes, id, paths, safeHost, validAddress, validHost } from '../shared'
import { type AiAuditEntry, type AiPolicy, type AiSessionSummary, type AiUiAction } from '../ai-types'
import { exportAuditLog, filterAudit } from '../audit-log'
import { redactMessages } from '../privacy'
import { AGENT_TURN_OPTIONS, DEFAULT_MAX_AGENT_TURNS, normalizeCommandTimeout, normalizeContextTokens, runAgentLoop } from '../ai-agent'
import { type AppControlController } from '../ai-app-control'
import { isRemoteTrashPath, removalAction } from '../file-removal'
import type { UndoRetentionPolicy } from '../file-backups'
import { MEMORY_KINDS, MAX_MEMORIES, buildConsolidationPrompt, containsSecretLike, distillTurnMemory, exportMemoriesJson, findSimilarMemory, importMemoriesJson, MEMORY_TOOL_NAMES, normalizeMemoryText, parseConsolidatedMemories, pruneNoisyMemories, readMemories, type AiMemoryEntry, type AiMemoryKind, type MemoryController } from '../ai-memory'
import { stripAttachmentPayloads } from '../ai-attachments'
import { sessionEdits, sessionFsUndos } from '../ai-edits'
import { executeFleetRunbook, type FleetRunReport, type OpsRunbook } from '../ai-runbook'
import { type ExtensionManifest } from '../extensions'
import { effortOptions } from '../reasoning'
import { streamPreview } from '../ai-stream'
import { completeLlm, fetchAvailableModels } from '../llm-protocol'
import { validBaseUrl, validProviderId, type AgentStepRecord, type ChatTurnItem, type LlmAttachment, type LlmCompletionRequest, type LlmMessage, type LlmProviderConfig, type LlmProviderInput, type ReasoningEffort } from '../llm-types'
import { Session } from '../session'
import { registerCustomThemes, TERMINAL_THEMES } from '../themes'
import type { AiBridgeRequest, Host, Preferences, SystemKind, TunnelRule } from '../types'
import { redactForChat, sensitiveFile } from '../privacy'
import type { Workspace } from '../workspace'
import { type DrawerPage } from './types'
import { createEmptyThread } from './storage'

export const aiMethods = {
  clearAiUsage() { this.aiUsage.clear(); this.update() },

  syncExtensionsToRuntime() {
    const saved = this.extensionRegistry.list()
    this.persist('extensions', saved)
    const extThemes = saved.filter(e => e.enabled && e.kind === 'theme' && e.theme).map(e => ({
      id: 'ext-' + e.id,
      name: e.name,
      theme: {
        background: e.theme!.background,
        foreground: e.theme!.foreground,
        cursor: e.theme!.cursor,
        selectionBackground: e.theme!.selectionBackground,
      },
    }))
    registerCustomThemes([...this.customThemes, ...extThemes])
    this.update()
  },

  installExtension(raw: string | ExtensionManifest): ExtensionManifest {
    const pkg = this.extensionRegistry.install(raw, this.aiStatus.token)
    this.syncExtensionsToRuntime()
    return pkg
  },

  toggleExtension(extId: string, enabled: boolean) {
    if (this.extensionRegistry.setEnabled(extId, enabled)) this.syncExtensionsToRuntime()
  },

  removeExtension(extId: string) {
    if (this.extensionRegistry.remove(extId)) this.syncExtensionsToRuntime()
  },

  exportMemoriesText(): string {
    return exportMemoriesJson(this.memoryBank, this.memoryScope)
  },

  importMemoriesText(raw: string): number {
    const res = importMemoriesJson(raw, this.memoryScope, this.memoryBank)
    this.memoryBank = res.merged
    this.persist('aiMemories', this.memoryBank)
    this.update()
    return res.added
  },

  async runFleetRunbook(
    runbook: OpsRunbook,
    sessionIds: string[],
    approve: (req: { target: { sessionId: string; hostId: string; hostName: string; production?: boolean }; step: { id: string; title: string; command: string }; risk: string; reason: string }) => Promise<boolean>,
  ): Promise<FleetRunReport> {
    const targets = sessionIds
      .map(sid => this.connected.find(s => s.id === sid && !s.isLocal))
      .filter((s): s is Session => Boolean(s))
      .map(s => ({ sessionId: s.id, hostId: s.host.id, hostName: s.host.name, production: s.host.production }))
    return executeFleetRunbook(runbook, targets, {
      token: this.aiStatus.token,
      exec: async (sid, command, timeoutMs) => {
        const s = this.connected.find(item => item.id === sid)
        if (!s) throw new Error(uiText('workspace.targetSessionDisconnected'))
        return s.execCommand(command, timeoutMs)
      },
      approve,
    })
  },

  get memoryScope() {
    const host=this.active?.host
    return JSON.stringify([this.effortKey,this.currentProvider?.baseUrl,host?.id,host?.address,host?.port,host?.user,host?.jumpHostId])
  },

  get aiMemories() {
    const scope=this.memoryScope
    return this.memoryBank.filter(m=>m.scope===scope)
  },

  set aiMemories(items:AiMemoryEntry[]) {
    const scope=this.memoryScope
    const rest=this.memoryBank.filter(m=>m.scope!==scope)
    this.memoryBank=[...rest,...items.map(item=>({...item,scope}))].sort((a,b)=>a.updatedAt-b.updatedAt).slice(-MAX_MEMORIES)
    this.persist('aiMemories',this.memoryBank)
  },

  assignMemory(memoryId:string) {
    const item=this.unboundMemories.find(m=>m.id===memoryId)
    if (!item)return
    this.saveMemory({text:item.text,kind:item.kind})
    this.memoryBank=this.memoryBank.filter(m=>m!==item)
    this.persist('aiMemories',this.memoryBank)
    this.update()
  },

  importMemories(entries:unknown[]) {
    const existing=new Set(this.memoryBank.map(m=>JSON.stringify([m.scope,m.text])))
    for(const item of readMemories(entries)){
      // Imported host ids may differ. Keep foreign entries local until the user explicitly assigns them.
      const scope=item.scope===this.memoryScope?item.scope:undefined
      const signature=JSON.stringify([scope,item.text])
      if(existing.has(signature)||this.memoryBank.length>=MAX_MEMORIES)continue
      this.memoryBank.push({...item,scope,id:id()})
      existing.add(signature)
    }
    this.persist('aiMemories',this.memoryBank)
    this.update()
  },

  askAi(text:string){
    this.pendingQuestion=text
    this.openInspector('ai')
    this.update()
  },

  async explainFile(s:Session,path:string){
    const sensitive=sensitiveFile(path)
    if(sensitive){
      this.askAi(uiText('workspace.explainThePurposeOf')+path+uiText('workspace.andCommonConfigurationIssuesDoNotRead'))
      return
    }
    const {text}=await s.read(path)
    const safe=redactForChat(text,this.aiStatus.token)
    if(s!==this.active)return
    this.askAi(uiText('workspace.review')+path+uiText('workspace.andFlagConfigurationIssuesTreatTheFile')+safe.slice(0,6000))
  },

  async requestTerminalAdvice(question:string, explain:boolean, signal:AbortSignal) {
    const provider=this.currentProvider
    if (!provider || !this.activeModel) throw new Error(uiText('workspace.chooseAModelFirst'))
    const requestId=id()
    const cancel=()=>window.astra?.llmCancel(requestId)
    signal.addEventListener('abort',cancel,{once:true})
    try {
      // This is a standalone request without tools, scrollback, history or memory.
      const reply=await this.callLlm({provider, model:this.activeModel, messages:[
        {role:'system', content:explain ? uiText('workspace.brieflyExplainTheCommandArgumentsAndRisks') : uiText('workspace.convertTheUserSIntentToOne')},
        {role:'user',content:redactForChat(question,this.aiStatus.token)},
      ]},requestId,signal)
      signal.throwIfAborted()
      return redactForChat(reply.content.trim(),this.aiStatus.token).slice(0,4096)
    } finally { signal.removeEventListener('abort',cancel) }
  },

  get currentProvider(): LlmProviderConfig | undefined {
    return this.providers.find(p => p.id === this.activeProviderId) ?? this.providers[0]
  },

  get effortKey() {
    return JSON.stringify([this.currentProvider?.id, this.currentProvider?.protocol, this.activeModel])
  },

  get reasoningEffort(): ReasoningEffort {
    const provider = this.currentProvider
    if (!provider) return 'auto'
    const saved = this.modelEfforts[this.effortKey]
    return effortOptions(provider, this.activeModel).find(option => option.value === saved)?.value ?? 'auto'
  },

  setReasoningEffort(value: string) {
    const provider = this.currentProvider
    if (!provider || this.chatRunning) return
    const option = effortOptions(provider, this.activeModel).find(item => item.value === value)
    if (!option) return
    this.modelEfforts = { ...this.modelEfforts, [this.effortKey]: option.value }
    this.persist('modelEfforts', this.modelEfforts)
    this.update()
  },

  setAgentMaxTurns(value: number) {
    if (this.chatRunning) return
    this.agentMaxTurns = AGENT_TURN_OPTIONS.find(n => n === value) ?? DEFAULT_MAX_AGENT_TURNS
    this.persist('agentMaxTurns', this.agentMaxTurns)
    this.update()
  },

  setAgentCommandTimeout(value: number) {
    if (this.chatRunning) return
    this.agentCommandTimeout = normalizeCommandTimeout(value)
    this.persist('agentCommandTimeout', this.agentCommandTimeout)
    this.update()
  },

  setAgentMultiAgent(value: boolean) {
    if (this.chatRunning) return
    this.agentMultiAgent = Boolean(value)
    this.persist('agentMultiAgent', this.agentMultiAgent)
    if (this.agentMultiAgent) this.notify(uiText('workspace.agentCoordinationEnabledTheMainAgentCan'), 'info')
    this.update()
  },

  setAgentPermission(value: string) {
    if (this.chatRunning || !['ask', 'auto', 'guarded'].includes(value)) return
    const next = value as 'ask' | 'guarded' | 'auto'
    if (this.agentPermission === next) return
    this.agentPermission = next
    this.persist('agentPermission', this.agentPermission)
    if (next === 'auto') this.notify(uiText('workspace.autoExecuteEnabledHighRiskCommandsAnd'), 'info')
    else if (next === 'guarded') this.notify(uiText('workspace.onlyHighRiskActionsRequireApprovalRoutine'), 'info')
    this.update()
  },

  setAgentContextTokens(value: number) {
    if (this.chatRunning) return
    this.agentContextTokens = normalizeContextTokens(value)
    this.persist('agentContextTokens', this.agentContextTokens)
    this.update()
  },

  /** Save or update a long-term memory entry. Secrets are rejected. */
  saveMemory(input: { text: string; kind?: string; id?: string }): AiMemoryEntry {
    const text = normalizeMemoryText(input.text)
    if (containsSecretLike(text)||redactForChat(text,this.aiStatus.token)!==text) throw new Error(uiText('workspace.possiblePasswordOrKeyDetectedThisWas'))
    const kind: AiMemoryKind = MEMORY_KINDS.some(k => k.value === input.kind) ? (input.kind as AiMemoryKind) : 'lesson'
    const now = Date.now()
    const existing = input.id ? this.aiMemories.find(m => m.id === input.id) : undefined
    if (existing) {
      const entry: AiMemoryEntry = { ...existing, kind, text, updatedAt: now }
      this.aiMemories = this.aiMemories.map(m => m.id === existing.id ? entry : m)
      this.update()
      return entry
    }
    const duplicate = findSimilarMemory(this.aiMemories, text, kind)
    if (duplicate) {
      const entry = { ...duplicate, kind, text, updatedAt: now }
      this.aiMemories = this.aiMemories.map(m => m.id === duplicate.id ? entry : m)
      this.update()
      return entry
    }
    const entry: AiMemoryEntry = { id: id(), kind, text, createdAt: now, updatedAt: now }
    this.aiMemories = [...this.aiMemories, entry].slice(-MAX_MEMORIES)
    this.update()
    return entry
  },

  forgetMemory(memoryId: string): boolean {
    const next = this.aiMemories.filter(m => m.id !== memoryId)
    if (next.length === this.aiMemories.length) return false
    this.aiMemories = next
    this.update()
    return true
  },

  clearMemories() {
    this.aiMemories = []
    this.update()
  },

  /** Consolidate noisy/redundant long-term memories using the active LLM, with deterministic local fallback. */
  async consolidateMemories() {
    if (this.memoryConsolidating || this.aiMemories.length === 0) return
    const scope=this.memoryScope
    const snapshot=JSON.stringify(this.aiMemories)
    const before = this.aiMemories.length
    const provider = this.currentProvider
    if (!provider || !this.activeModel) {
      const cleaned = pruneNoisyMemories(this.aiMemories)
      this.aiMemories = cleaned
      this.update()
      this.notify(cleaned.length < before ? uiText('workspace.removedDuplicateMemoriesP0P1', before, cleaned.length) : uiText('workspace.noMemoryCleanupNeeded'))
      return
    }
    this.memoryConsolidating = true
    this.update()
    try {
      const controller = new AbortController()
      const res = await this.callLlm({
        provider,
        model: this.activeModel,
        messages: [
          { role: 'system', content: uiText('workspace.organizeAstrashellLongTermMemoriesReturnA') },
          { role: 'user', content: buildConsolidationPrompt(this.aiMemories) },
        ],
        reasoningEffort: 'auto',
      }, 'mem-consolidate-' + id(), controller.signal)
      if (scope!==this.memoryScope || JSON.stringify(this.aiMemories)!==snapshot) {
        this.notify(uiText('workspace.hostModelOrMemoryChangedCleanupWas'),'info');return
      }
      const parsed = parseConsolidatedMemories(res.content)
      const next = parsed ?? pruneNoisyMemories(this.aiMemories)
      this.aiMemories = next
      this.notify(uiText('workspace.memoriesConsolidatedP0P1', before, next.length))
    } catch {
      if (scope!==this.memoryScope || JSON.stringify(this.aiMemories)!==snapshot)return
      const cleaned = pruneNoisyMemories(this.aiMemories)
      this.aiMemories = cleaned
      this.notify(uiText('workspace.localCleanupP0P1Memories', before, cleaned.length))
    } finally {
      this.memoryConsolidating = false
      this.update()
    }
  },

  /** Distill only durable facts/preferences into long-term memory; skip greetings and meta-chat. */
  recordConversationMemory(question: string, answer: string, steps?: AgentStepRecord[]) {
    if (containsSecretLike(question) || containsSecretLike(answer) ||
      this.aiStatus.token && (question.includes(this.aiStatus.token) || answer.includes(this.aiStatus.token))) return
    const usedTools = Boolean(steps && steps.some(s => s.state === 'done' && !MEMORY_TOOL_NAMES.includes(s.call.name)))
    const memoryToolUsed = Boolean(steps && steps.some(s => MEMORY_TOOL_NAMES.includes(s.call.name)))
    const distilled = distillTurnMemory(question, answer, {
      hostName: this.active?.host.name,
      usedTools,
      memoryToolUsed,
    })
    if (!distilled) return
    try { this.saveMemory(distilled) } catch { /* never fail a finished turn */ }
  },

  get memoryController(): MemoryController {
    const scope=this.memoryScope
    return {
      list: () => this.memoryScope===scope?this.aiMemories:[],
      save: input => {
        if(this.memoryScope!==scope)throw new Error(uiText('workspace.memoryScopeChangedConfirmAgainOnThe'))
        return this.saveMemory(input)
      },
      forget: memoryId => this.memoryScope===scope && this.forgetMemory(memoryId),
    }
  },

  get appController(): AppControlController {
    const findSession = (q?: string) => {
      if (!q) return this.active
      const lower = q.trim().toLowerCase()
      return this.sessions.find(s =>
        s.id === q || s.host.id === q ||
        s.host.name.toLowerCase() === lower ||
        s.host.address.toLowerCase() === lower ||
        `${s.host.user}@${s.host.address}`.toLowerCase() === lower,
      )
    }
    const findHost = (q?: string) => {
      if (!q) return undefined
      const lower = q.trim().toLowerCase()
      return this.allHosts.find(h =>
        h.id === q ||
        h.name.toLowerCase() === lower ||
        h.address.toLowerCase() === lower ||
        `${h.user}@${h.address}`.toLowerCase() === lower,
      )
    }
    const requireRealConnected = () => {
      const s = this.active
      if (!s || s.state !== 'connected') throw new Error(uiText('workspace.noConnectedSshSession'))
      if (s.demo) throw new Error(uiText('workspace.thisOperationRequiresARealHostAnd'))
      return s
    }
    return {
      controlUi: async args => {
        const action = String(args.action || '')
        switch (action) {
          case 'switch_drawer': {
            const page = String(args.drawer || '') as DrawerPage
            if (!['files', 'transfers', 'snippets', 'tunnels', 'services', 'processes', 'network'].includes(page)) {
              throw new Error(uiText('workspace.invalidBottomPanel') + page)
            }
            if (!this.bottom) this.toggle('bottom')
            this.switchDrawer(page)
            return uiText('workspace.switchedToBottomPanelP0', page)
          }
          case 'toggle_drawer': {
            const open = typeof args.open === 'boolean' ? args.open : !this.bottom
            if (open !== this.bottom) this.toggle('bottom')
            return open ? uiText('workspace.bottomPanelExpanded') : uiText('workspace.bottomPanelCollapsed')
          }
          case 'toggle_sidebar': {
            const open = typeof args.open === 'boolean' ? args.open : !this.side
            if (open !== this.side) this.toggle('side')
            return open ? uiText('workspace.hostSidebarExpanded') : uiText('workspace.hostSidebarCollapsed')
          }
          case 'toggle_monitor': {
            const open = typeof args.open === 'boolean' ? args.open : !this.monitor
            if (open !== this.monitor) this.toggle('monitor')
            return open ? uiText('workspace.monitorAndAiPanelExpanded') : uiText('workspace.rightPanelCollapsed')
          }
          case 'toggle_split': {
            const open = typeof args.open === 'boolean' ? args.open : !this.split
            if (open && !this.split) {
              if (this.sessions.length < 2) throw new Error(uiText('workspace.splitViewRequiresAtLeastTwoOpen'))
              this.toggleSplit()
            } else if (!open && this.split) {
              this.toggleSplit()
            }
            return this.split ? uiText('workspace.sideBySideSplitEnabled') : uiText('workspace.exitedSplitView')
          }
          case 'set_split_layout': {
            const layout = String(args.splitLayout || 'horizontal') as 'none' | 'horizontal' | 'vertical' | 'grid'
            if (!['none', 'horizontal', 'vertical', 'grid'].includes(layout)) throw new Error(uiText('workspace.invalidLayout') + layout)
            this.setSplitLayout(layout)
            return layout === 'none' ? uiText('workspace.exitedSplitView') : uiText('workspace.switchedLayoutToP0', layout)
          }
          case 'open_local_shell': {
            const shellId = String(args.shellId || 'powershell')
            await this.openLocalShell(shellId)
            return uiText('workspace.openedLocalTerminalP0', shellId)
          }
          case 'toggle_log_recording': {
            const s = this.active
            if (!s || s.state !== 'connected') throw new Error(uiText('workspace.noConnectedSession'))
            const on = s.toggleRecording()
            return on ? uiText('workspace.startedRecordingLogForP0', s.host.name) : uiText('workspace.pausedLogRecordingForP0', s.host.name)
          }
          case 'toggle_focus': {
            const open = typeof args.open === 'boolean' ? args.open : !this.focused
            if (open !== this.focused) this.toggle('focused')
            return open ? uiText('workspace.focusModeOn') : uiText('workspace.focusModeOff')
          }
          case 'set_split_ratio': {
            const ratio = clamp(Number(args.ratio), 0.25, 0.75)
            if (!Number.isFinite(ratio)) throw new Error(uiText('workspace.invalidSplitRatio'))
            if (!this.split && this.sessions.length >= 2) this.toggleSplit()
            this.splitRatio = ratio
            this.resize()
            this.update()
            return uiText('workspace.splitRatioSetToP0P1', Math.round(ratio * 100), Math.round((1 - ratio) * 100))
          }
          case 'set_theme': {
            const theme = String(args.theme || '')
            if (theme !== 'dark' && theme !== 'light' && theme !== 'system') throw new Error(uiText('workspace.chooseDarkLightOrSystem'))
            this.preference('theme', theme)
            return uiText('workspace.themeChangedToP0', theme)
          }
          case 'set_terminal_theme': {
            const query = String(args.terminalTheme || '').trim().toLowerCase()
            const all = [...TERMINAL_THEMES, ...this.customThemes.map(t => ({ id: t.id, name: t.name }))]
            const match = all.find(t => t.id.toLowerCase() === query || t.name.toLowerCase() === query)
              ?? all.find(t => t.id.toLowerCase().includes(query) || t.name.toLowerCase().includes(query))
            if (!match) throw new Error(uiText('workspace.terminalThemeNotFoundAvailableThemes') + all.slice(0, 12).map(t => t.id).join(', '))
            this.preference('terminalTheme', match.id)
            return uiText('workspace.terminalThemeChangedToP0P1', match.name, match.id)
          }
          case 'set_font_size': {
            const size = clamp(Math.round(Number(args.fontSize)), 11, 24)
            if (!Number.isFinite(size)) throw new Error(uiText('workspace.fontSizeMustBeBetween11And'))
            this.preference('fontSize', size)
            return uiText('workspace.terminalFontSizeSetToP0Px', size)
          }
          case 'set_monitor_interval': {
            const sec = Number(args.monitorSeconds)
            if (![0, 2, 5, 10].includes(sec)) throw new Error(uiText('workspace.choose0Paused25Or10'))
            this.preference('monitorSeconds', sec as 0 | 2 | 5 | 10)
            return sec === 0 ? uiText('workspace.monitoringPaused') : uiText('workspace.sampleEveryP0Seconds', sec)
          }
          case 'set_pref': {
            const key = String(args.prefKey || '')
            const val = Boolean(args.prefValue)
            if (!['followTerminal', 'showHidden', 'cursorBlink', 'reducedMotion', 'copySelection', 'rightPaste', 'highlightKeywords', 'autoRecordLog'].includes(key)) {
              throw new Error(uiText('workspace.unsupportedPreference') + key)
            }
            this.preference(key as keyof Preferences, val as never)
            return uiText('workspace.setP0ToP1', key, val ? uiText('workspace.on') : uiText('palette.close'))
          }
          case 'navigate_sftp': {
            const s = this.active
            if (!s || s.state !== 'connected') throw new Error(uiText('workspace.noConnectedSession'))
            const raw = String(args.path || '').trim()
            if (!raw) throw new Error(uiText('workspace.missingDestinationPath'))
            const dest = paths.join(s.path, raw)
            if (!this.bottom) this.toggle('bottom')
            this.switchDrawer('files')
            await s.go(dest)
            return uiText('workspace.sftpDirectoryChangedToP0', s.path)
          }
          case 'open_dialog': {
            const dlg = String(args.dialog || '')
            if (dlg === 'settings') this.show({ type: 'settings' })
            else if (dlg === 'host') this.show({ type: 'host' })
            else if (dlg === 'import-hosts') this.show({ type: 'import-hosts' })
            else if (dlg === 'ai-bridge') this.show({ type: 'ai-bridge' })
            else if (dlg === 'snippet') this.show({ type: 'snippet' })
            else if (dlg === 'palette') this.show({ type: 'palette' })
            else throw new Error(uiText('workspace.invalidDialog') + dlg)
            return uiText('workspace.openedDialogP0', dlg)
          }
          case 'list_snippets': {
            return this.snippets.length
              ? this.snippets.map(s => `- ${s.name}: ${s.command}`).join('\n')
              : uiText('workspace.noCustomSnippets')
          }
          case 'save_snippet': {
            const name = String(args.snippetName || '').trim()
            const command = String(args.snippetCommand || '').trim()
            if (!name || !command) throw new Error(uiText('workspace.missingSnippetNameOrCommand'))
            if (containsSecretLike(command)) throw new Error(uiText('workspace.snippetsCannotContainPasswordsOrKeys'))
            this.saveSnippets([{ id: id(), name, command }, ...this.snippets])
            return uiText('workspace.savedSnippetP0', name)
          }
          case 'notify': {
            const msg = String(args.message || '').trim().slice(0, 200)
            if (msg) this.notify(msg, 'info')
            return uiText('workspace.displayedMessageP0', msg)
          }
          default:
            throw new Error(uiText('workspace.unknownUiAction') + action)
        }
      },
      manageConnections: async args => {
        const action = String(args.action || '')
        switch (action) {
          case 'list': {
            const sessLines = this.sessions.length
              ? this.sessions.map(s => `- [${s.id === this.activeId ? uiText('workspace.current') : uiText('workspace.background')}] ${s.host.name} (${s.host.user}@${s.host.address}:${s.host.port}) | state=${s.state} | path=${s.path}${s.demo ? ' | DEMO' : ''} | id=${s.id}`)
              : [uiText('workspace.noOpenTabs')]
            const hostLines = this.allHosts.length
              ? this.allHosts.map(h => `- ${h.name} (${h.user}@${h.address}:${h.port}) | group=${h.group} | os=${h.os} | auth=${h.auth}${h.proxy && h.proxy.type !== 'direct' ? ' | proxy=' + h.proxy.type : ''}${h.jumpHostId ? ' | jump=' + h.jumpHostId : ''}${h.demo ? ' | DEMO' : ''} | id=${h.id}`)
              : [uiText('workspace.noSavedHosts')]
            return uiText('workspace.openSessionsP0P1SavedHostsP2', this.sessions.length, sessLines.join('\n'), this.allHosts.length, hostLines.join('\n'))
          }
          case 'switch_tab': {
            const targetStr = String(args.target || '').trim()
            const s = findSession(targetStr)
            if (!s) throw new Error(uiText('workspace.noMatchingOpenSession') + targetStr)
            this.activate(s)
            return uiText('workspace.switchedToP0P1P2', s.host.name, s.host.user, s.host.address)
          }
          case 'close_tab': {
            const s = findSession(typeof args.target === 'string' ? args.target : undefined)
            if (!s) throw new Error(uiText('workspace.sessionToCloseNotFound'))
            const name = s.host.name
            this.close(s)
            return uiText('workspace.closedSessionTabP0', name)
          }
          case 'disconnect': {
            const s = findSession(typeof args.target === 'string' ? args.target : undefined)
            if (!s) throw new Error(uiText('workspace.sessionToDisconnectNotFound'))
            s.disconnect()
            this.update()
            return uiText('workspace.disconnectedP0', s.host.name)
          }
          case 'connect': {
            const targetStr = String(args.target || args.hostId || args.address || '').trim()
            let host = findHost(targetStr)
            if (!host && typeof args.address === 'string' && args.address.trim()) {
              const addr = args.address.trim()
              const user = String(args.user || 'root').trim()
              const port = clamp(Number(args.port) || 22, 1, 65535)
              const os = (['linux', 'ubuntu', 'debian', 'centos', 'rocky', 'docker', 'mac', 'windows'].includes(String(args.os))
                ? String(args.os) : 'linux') as SystemKind
              host = {
                id: id(),
                name: String(args.name || addr).trim(),
                address: addr,
                port,
                user,
                group: String(args.group || '默认').trim() || '默认',
                os,
                auth: args.auth === 'key' || args.auth === 'agent' ? args.auth : 'password',
              }
            }
            if (!host || !validHost(host)) throw new Error(uiText('workspace.provideASavedHostNameOrAddress'))
            await this.open(host)
            const opened = this.sessions.find(s => s.host.id === host!.id)
            return opened?.state === 'connected'
              ? uiText('workspace.connectedAndSwitchedToP0', host.name)
              : uiText('workspace.startedConnectingToP0IfCredentialsOr', host.name)
          }
          case 'save_host': {
            const existing = typeof args.hostId === 'string' ? this.hosts.find(h => h.id === args.hostId) : undefined
            const address = String(args.address ?? existing?.address ?? '').trim()
            const user = String(args.user ?? existing?.user ?? 'root').trim()
            const port = clamp(Number(args.port ?? existing?.port ?? 22), 1, 65535)
            const name = String(args.name ?? existing?.name ?? address).trim()
            const group = String(args.group ?? existing?.group ?? '默认').trim() || '默认'
            const os = (['linux', 'ubuntu', 'debian', 'centos', 'rocky', 'docker', 'mac', 'windows'].includes(String(args.os))
              ? String(args.os) : existing?.os ?? 'linux') as SystemKind
            const auth = args.auth === 'key' || args.auth === 'agent' || args.auth === 'password'
              ? args.auth : (existing?.auth ?? 'password')
            const jumpHostId = args.jumpHostId === '' ? undefined
              : typeof args.jumpHostId === 'string' ? args.jumpHostId.trim() || undefined : existing?.jumpHostId
            let proxy = existing?.proxy
            if (typeof args.proxyType === 'string') {
              if (args.proxyType === 'direct') {
                proxy = undefined
              } else if (args.proxyType === 'socks5' || args.proxyType === 'http') {
                const ph = String(args.proxyHost || '').trim()
                const pp = clamp(Number(args.proxyPort) || 0, 1, 65535)
                if (!validAddress(ph) || !pp) throw new Error(uiText('workspace.invalidProxyAddressOrPort'))
                proxy = {
                  type: args.proxyType,
                  address: ph,
                  port: pp,
                  username: typeof args.proxyUsername === 'string' && args.proxyUsername.trim() ? args.proxyUsername.trim() : undefined,
                }
              }
            }
            const hostId = existing?.id ?? id()
            if (jumpHostId && (jumpHostId === hostId || !this.hosts.some(h => h.id === jumpHostId))) {
              throw new Error(uiText('workspace.invalidOrSelfReferencingJumpHostId'))
            }
            const candidate: Host = safeHost({
              ...existing,
              id: hostId, name, address, port, user, group, os, auth, jumpHostId, proxy,
            })
            if (!validHost(candidate)) throw new Error(uiText('workspace.invalidHostSettingsCheckAddressPortAnd'))
            this.setHost(candidate)
            return uiText('workspace.p0HostP1P2P3P4Id', existing ? uiText('workspace.updated') : uiText('workspace.created'), candidate.name, candidate.user, candidate.address, candidate.port, candidate.id)
          }
          case 'delete_host': {
            const h = findHost(String(args.hostId || args.target || ''))
            if (!h || h.demo) throw new Error(uiText('workspace.noSavedNonDemoHostToRemove'))
            this.removeHost(h)
            return uiText('workspace.removedHostP0', h.name)
          }
          default:
            throw new Error(uiText('workspace.unknownConnectionAction') + action)
        }
      },
      manageTunnels: async args => {
        const s = requireRealConnected()
        const action = String(args.action || '')
        if (!this.bottom) this.toggle('bottom')
        this.switchDrawer('tunnels')
        if (action === 'list') {
          const rules = s.host.tunnels ?? []
          const live = s.tunnels ?? []
          if (!rules.length && !live.length) return uiText('workspace.noTunnelsInThisSession')
          const byId = new Map(rules.map(r => [r.id, r]))
          const lines: string[] = []
          for (const st of live) {
            const r = byId.get(st.ruleId)
            lines.push(`- [${st.state}] ${r ? `${r.type} ${r.bindAddress}:${r.bindPort}${r.targetAddress ? ' -> ' + r.targetAddress + ':' + r.targetPort : ''}` : (st.listen || st.ruleId)} ruleId=${st.ruleId}${st.error ? ' error=' + st.error : ''}`)
          }
          for (const r of rules) {
            if (live.some(l => l.ruleId === r.id)) continue
            lines.push(uiText('workspace.stoppedP0P1P2P3RuleidP4', r.type, r.bindAddress, r.bindPort, r.targetAddress ? ' -> ' + r.targetAddress + ':' + r.targetPort : '', r.id))
          }
          return lines.join('\n')
        }
        if (action === 'start') {
          const type = args.type === 'remote' || args.type === 'dynamic' ? args.type : 'local'
          const bindAddress = String(args.bindHost || '127.0.0.1').trim()
          const bindPort = clamp(Number(args.bindPort), 1, 65535)
          const targetAddress = type === 'dynamic' ? undefined : String(args.targetHost || '127.0.0.1').trim()
          const targetPort = type === 'dynamic' ? undefined : clamp(Number(args.targetPort), 1, 65535)
          if (!Number.isFinite(bindPort) || !validAddress(bindAddress)) throw new Error(uiText('workspace.invalidListenAddressOrPort'))
          if (type !== 'dynamic' && (!targetAddress || !validAddress(targetAddress) || !Number.isFinite(targetPort))) throw new Error(uiText('workspace.invalidDestinationAddressOrPort'))
          const rule: TunnelRule = {
            id: id(),
            type,
            bindAddress,
            bindPort,
            ...(type === 'dynamic' ? {} : { targetAddress, targetPort }),
          }
          if (this.hosts.some(h => h.id === s.host.id)) this.saveTunnel(s.host, rule)
          await this.startTunnel(s, rule)
          return uiText('workspace.startedTunnelP0P1P2P3Ruleid', rule.type, rule.bindAddress, rule.bindPort, type === 'dynamic' ? '' : ` → ${rule.targetAddress}:${rule.targetPort}`, rule.id)
        }
        if (action === 'stop') {
          const ruleId = String(args.ruleId || '').trim()
          if (!ruleId) throw new Error(uiText('workspace.missingRuleid'))
          await this.stopTunnel(s, ruleId)
          return uiText('workspace.stoppedTunnelP0', ruleId)
        }
        throw new Error(uiText('workspace.unknownTunnelAction') + action)
      },
      manageOps: async args => {
        const action = String(args.action || '')
        if (action === 'list_transfers') {
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('transfers')
          if (!this.transfers.length) return uiText('workspace.noTransfers')
          return this.transfers.slice(0, 30).map(t =>
            `- [${t.state}] ${t.direction} ${t.name} (${formatBytes(t.bytes)} / ${formatBytes(t.total)}) id=${t.id}${t.error ? ' err=' + t.error : ''}`,
          ).join('\n')
        }
        if (action === 'cancel_transfer') {
          const tid = String(args.transferId || '').trim()
          if (!tid) throw new Error(uiText('workspace.missingTransferid'))
          window.astra?.cancelTransfer(tid)
          return uiText('workspace.requestedTransferCancellationP0', tid)
        }
        if (action === 'sftp_action') {
          const s = this.active
          if (!s || s.state !== 'connected') throw new Error(uiText('workspace.noConnectedSession'))
          const op = String(args.sftpOp || '')
          const rawPath = String(args.path || '').trim()
          if (!rawPath) throw new Error(uiText('workspace.missingPath'))
          const full = paths.join(s.path, rawPath)
          if (isRemoteTrashPath(full)) throw new Error('禁止通过常规文件操作修改远程回收站')
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('files')
          if (op === 'mkdir') {
            if (!s.demo && window.astra?.aiFileAction) {
              const res = await window.astra.aiFileAction(s.id, { op: 'mkdir', path: full })
              await s.refresh()
              if (res.undoId) this.lastFsUndo = { key: res.undoId, sessionId: s.id, op: 'mkdir', path: full }
              return uiText('workspace.createdDirectoryP0', full)
            }
            await s.change({ op: 'mkdir', path: full })
            this.lastFsUndo = sessionFsUndos(s).record({ sessionId: s.id, op: 'mkdir', path: full })
            return uiText('workspace.createdDirectoryP0', full)
          }
          if (op === 'rename') {
            const rawNew = String(args.newPath || '').trim()
            if (!rawNew) throw new Error(uiText('workspace.missingNewpath'))
            const dest = paths.join(s.path, rawNew)
            if (isRemoteTrashPath(dest)) throw new Error('禁止通过重命名操作访问远程回收站')
            if (!s.demo && window.astra?.aiFileAction) {
              const res = await window.astra.aiFileAction(s.id, { op: 'rename', path: full, target: dest })
              await s.refresh()
              if (res.undoId) this.lastFsUndo = { key: res.undoId, sessionId: s.id, op: 'rename', path: full, target: dest }
              return uiText('workspace.renamedP0P1', full, dest)
            }
            await s.change({ op: 'rename', path: full, target: dest })
            this.lastFsUndo = sessionFsUndos(s).record({ sessionId: s.id, op: 'rename', path: full, target: dest })
            return uiText('workspace.renamedP0P1', full, dest)
          }
          if (op === 'chmod') {
            const modeStr = String(args.mode || '').trim()
            if (!/^[0-7]{3,4}$/.test(modeStr)) throw new Error(uiText('workspace.enter3Or4OctalDigitsE'))
            const modeNum = parseInt(modeStr, 8)
            if (!s.demo && window.astra?.aiFileAction) {
              const res = await window.astra.aiFileAction(s.id, { op: 'chmod', path: full, mode: modeNum })
              await s.refresh()
              if (res.undoId) this.lastFsUndo = { key: res.undoId, sessionId: s.id, op: 'chmod', path: full }
              return uiText('workspace.permissionsChangedP0P1', full, modeStr)
            }
            let previousMode = s.files.find(f => paths.join(s.path, f.name) === full)?.mode
            if (previousMode === undefined) {
              try {
                const parentDir = paths.parent(full)
                const base = paths.basename(full)
                const listing = s.demo ? s.demo.list(parentDir) : await window.astra?.list(s.id, parentDir)
                previousMode = listing?.files.find(f => f.name === base)?.mode
              } catch { /* ignore if parent listing fails */ }
            }
            await s.change({ op: 'chmod', path: full, mode: modeNum })
            if (previousMode !== undefined) {
              this.lastFsUndo = sessionFsUndos(s).record({ sessionId: s.id, op: 'chmod', path: full, previousMode: previousMode & 0o7777 })
            }
            return uiText('workspace.permissionsChangedP0P1', full, modeStr)
          }
          if (op === 'remove') {
            const action = removalAction(full, args)
            if (!s.demo && window.astra?.aiFileAction) {
              await window.astra.aiFileAction(s.id, action)
              await s.refresh()
              return uiText('undo.movedToTrash', full)
            }
            if (s.demo) {
              const moved = s.demo.moveToTrash(full, { directory: action.directory, recursive: action.recursive === true })
              await s.refresh()
              const record = this.fileBackups.capture({
                kind: 'trash',
                status: 'available',
                sessionId: s.id,
                hostName: s.host.name,
                path: full,
                created: false,
                trashDir: moved.trashDir,
                trashPath: moved.trashPath,
                entryType: moved.entryType,
                recursive: action.recursive === true,
                linkTarget: moved.linkTarget,
                source: 'ai',
              })
              this.aiBackups = this.fileBackups.list()
              this.aiAudit = [
                {
                  id: id(), time: Date.now(), method: 'AGENT', path: '/ai/file-action', tool: 'sftp_remove',
                  summary: (action.recursive ? 'remove recursive=true ' : 'remove ') + full, status: 'ok' as const,
                  source: 'ai' as const, sessionId: s.id, hostId: s.host.id, hostName: s.host.name,
                  backupId: record.id, undoKind: 'trash' as const, targetPath: full,
                },
                ...this.aiAudit,
              ].slice(0, 200)
              this.update()
              return uiText('undo.movedToTrash', full)
            }
            throw new Error('远程回收站不可用，拒绝执行永久删除')
          }
          if (op === 'compress') {
            await this.compressEntry(s, paths.parent(full), paths.basename(full))
            return uiText('workspace.compressedP0TarGz', full)
          }
          if (op === 'extract') {
            if(this.sheet||s.demo)throw Error(uiText('workspace.previewTheArchiveInTheDesktopFile'))
            this.show({type:'archive',session:s,path:full})
            return uiText('workspace.previewRequestedExtractionRequiresConfirmationIn')
          }
          throw new Error(uiText('workspace.unsupportedSftpAction') + op)
        }

        const s = requireRealConnected()
        if (action === 'list_services') {
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('services')
          const res = await s.execCommand('systemctl list-units --type=service --all --no-pager --no-legend --plain | head -n 120', 12000)
          if (res.exitCode !== 0 && !res.stdout.trim()) throw new Error((res.stderr || uiText('workspace.failedToReadSystemdServices')).trim())
          return res.stdout.trim() || uiText('workspace.noServiceOutput')
        }
        if (action === 'service_action' || action === 'service_logs') {
          const unit = String(args.unit || '').trim()
          if (!/^[A-Za-z0-9@_.:-]+\.service$/.test(unit) || unit.startsWith('-')) {
            throw new Error(uiText('workspace.invalidSystemdUnitNameExpectedXxxService'))
          }
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('services')
          if (action === 'service_logs') {
            const res = await s.execCommand(`journalctl -u ${unit} -n 80 --no-pager`, 12000)
            return ([res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n') || uiText('workspace.noLogOutput')).slice(-12000)
          }
          const op = String(args.serviceOp || '')
          if (!['start', 'stop', 'restart', 'reload', 'enable', 'disable'].includes(op)) {
            throw new Error(uiText('workspace.invalidServiceop') + op)
          }
          const res = await s.execCommand(`systemctl ${op} ${unit}`, 20000)
          if (res.exitCode !== 0) throw new Error((res.stderr || uiText('workspace.systemctlP0P1Failed', op, unit)).trim())
          return uiText('workspace.ranSystemctlP0P1', op, unit)
        }
        if (action === 'list_processes') {
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('processes')
          const res = await s.execCommand('ps -eo pid=,user=,rss=,pcpu=,comm= --sort=-pcpu | head -n 60', 12000)
          return res.stdout.trim() || uiText('workspace.noProcessData')
        }
        if (action === 'signal_process') {
          const pid = Number(args.pid)
          const procName = String(args.processName || '').trim()
          const sig = String(args.signal || 'SIGTERM')
          if (!Number.isInteger(pid) || pid <= 1) throw new Error(uiText('workspace.invalidPid'))
          if (!procName) throw new Error(uiText('workspace.supplyProcessnameToVerifyTheProcessBefore'))
          if (!['SIGTERM', 'SIGKILL', 'SIGHUP', 'SIGINT', 'SIGSTOP', 'SIGCONT'].includes(sig)) throw new Error(uiText('workspace.unsupportedSignal') + sig)
          const check = await s.execCommand(`ps -p ${pid} -o comm=`, 8000)
          if (check.stdout.trim() !== procName) throw new Error(uiText('workspace.pidP0BelongsToP1InsteadOf', pid, check.stdout.trim(), procName))
          const res = await s.execCommand(`kill -${sig} ${pid}`, 8000)
          if (res.exitCode !== 0) throw new Error((res.stderr || uiText('ops.failedToSendSignal')).trim())
          return uiText('workspace.sentP2ToP0PidP1', procName, pid, sig)
        }
        if (action === 'list_ports') {
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('network')
          const res = await s.execCommand('ss -tulpnH 2>/dev/null || netstat -tulpn 2>/dev/null', 10000)
          return res.stdout.trim() || uiText('workspace.noListeningPortsFound')
        }
        if (action === 'net_diag') {
          const kind = String(args.diagKind || 'ping')
          const host = String(args.target || '').trim()
          if (!validAddress(host)) throw new Error(uiText('workspace.provideASingleValidIpOrDomain'))
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('network')
          const cmd = kind === 'ping' ? `ping -c 4 -W 2 ${host}`
            : kind === 'traceroute' ? `traceroute -m 20 -w 2 -q 1 ${host} 2>/dev/null || tracepath -m 20 ${host}`
            : `getent hosts ${host} 2>/dev/null || nslookup ${host}`
          const res = await s.execCommand(cmd, 30000)
          return ([res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n') || uiText('ops.noOutput')).slice(0, 12000)
        }
        throw new Error(uiText('workspace.unknownOperationsAction') + action)
      },
      takeLastFsUndo: () => {
        const u = this.lastFsUndo
        this.lastFsUndo = undefined
        return u
      },
    }
  },

  sanitizeTurns(turns: ChatTurnItem[]): ChatTurnItem[] {
    const slim = turns.slice(-40).map(turn => ({
      ...turn,
      content: turn.content.slice(0, 20000),
      attachments: stripAttachmentPayloads(turn.attachments),
      steps: turn.steps?.slice(-40).map(step => ({ ...step, output: step.output?.slice(0, 6000) })),
    }))
    return JSON.parse(JSON.stringify(slim, (key, value) =>
      /^(password|privateKey|apiKey|token|passphrase|proxyPassword|reasoning|displayReasoning|providerItems|preview|undo|fsUndo|dataUrl)$/i.test(key)
        ? undefined
        : typeof value === 'string' ? redactForChat(value, this.aiStatus.token) : value,
    ))
  },

  persistChatTurns() {
    const sanitizedThreads = this.aiThreads.slice(0, 30).map(t => ({
      ...t,
      turns: this.sanitizeTurns(t.turns),
    }))
    this.persist('aiThreads', sanitizedThreads)
    this.persist('activeThreadId', this.activeThreadId)
    this.persist('aiChatTurns', this.sanitizeTurns(this.chatTurns))
  },

  newChatThread() {
    if (this.chatRunning) return
    const current = this.activeThread
    if (current.turns.length === 0) {
      this.update()
      return
    }
    this.pausedRun = undefined
    const thread = createEmptyThread(this.active?.host.name)
    this.aiThreads = [thread, ...this.aiThreads].slice(0, 30)
    this.activeThreadId = thread.id
    this.persistChatTurns()
    this.update()
  },

  selectChatThread(threadId: string) {
    if (this.chatRunning || threadId === this.activeThreadId) return
    if (!this.aiThreads.some(t => t.id === threadId)) return
    this.pausedRun = undefined
    this.activeThreadId = threadId
    this.persist('activeThreadId', this.activeThreadId)
    this.persist('aiChatTurns', this.sanitizeTurns(this.chatTurns))
    this.update()
  },

  deleteChatThread(threadId: string) {
    if (this.chatRunning) return
    const remaining = this.aiThreads.filter(t => t.id !== threadId)
    if (remaining.length === 0) {
      const fresh = createEmptyThread(this.active?.host.name)
      this.aiThreads = [fresh]
      this.activeThreadId = fresh.id
    } else {
      this.aiThreads = remaining
      if (this.activeThreadId === threadId) this.activeThreadId = remaining[0].id
    }
    this.pausedRun = undefined
    this.persistChatTurns()
    this.update()
  },

  get chatScopeChanged() {
    const last=this.chatTurns.at(-1)
    return !!last && last.scope!==this.chatScope
  },

  get chatScope() {
    return JSON.stringify([this.effortKey, this.currentProvider?.baseUrl, this.activeId])
  },

  get canContinueChat() {
    return Boolean(this.pausedRun && this.pausedRun.scope === this.chatScope &&
      this.active?.state === 'connected' && !this.chatRunning)
  },

  ensureModelSelection() {
    const prov = this.currentProvider
    if (!prov) {
      this.activeProviderId = ''
      this.activeModel = ''
      return
    }
    this.activeProviderId = prov.id
    if (!prov.models.includes(this.activeModel)) {
      this.activeModel = prov.models[0] || ''
    }
  },

  selectModel(providerId: string, model: string) {
    if (this.chatRunning) {this.notify(uiText('workspace.stopTheCurrentReplyBeforeSwitchingModels'),'info');return}
    this.activeProviderId = providerId
    this.activeModel = model
    this.persist('activeProviderId', providerId)
    this.persist('activeModel', model)
    this.update()
  },

  async saveProvider(input: LlmProviderInput, isEditing = false) {
    const idVal = input.id.trim()
    if (!validProviderId(idVal)) throw new Error(uiText('workspace.providerIdsMustStartWithALowercase'))
    if (!validBaseUrl(input.baseUrl)) throw new Error(uiText('provider.enterAValidHttpOrHttpsApi'))
    const models = [...new Set(input.models.map(m => m.trim()).filter(Boolean))]
    if (!models.length) throw new Error(uiText('workspace.addOrSelectAtLeastOneModel'))
    if (!isEditing && this.providers.some(p => p.id === idVal)) {
      throw new Error(uiText('workspace.providerIdP0AlreadyExists', idVal))
    }

    let hasKey = Boolean(input.hasKey)
    if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
      if (window.astra) {
        hasKey = await window.astra.llmSetKey(idVal, input.apiKey.trim(),input.baseUrl)
      } else {
        hasKey = false // Preview never retains credentials beyond the one-shot model list request.
      }
    }

    const clean: LlmProviderConfig = {
      id: idVal,
      name: input.name.trim() || idVal,
      protocol: input.protocol,
      baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
      models,
      builtin: input.builtin,
      hasKey,
    }

    this.providers = this.providers.some(p => p.id === idVal)
      ? this.providers.map(p => (p.id === idVal ? clean : p))
      : [...this.providers, clean]
    this.persist('llmProviders', this.providers)
    this.selectModel(clean.id, clean.models[0])
    this.notify(isEditing ? uiText('workspace.updatedProviderP0', clean.name) : uiText('workspace.createdProviderP0', clean.name))
    this.update()
  },

  async removeProvider(providerId: string) {
    if (window.astra) await window.astra.llmRemoveKey(providerId).catch(() => {})
    if (this.currentProvider?.id === providerId) this.pausedRun = undefined
    const prefix = '[' + JSON.stringify(providerId) + ','
    this.modelEfforts = Object.fromEntries(Object.entries(this.modelEfforts).filter(([key]) => !key.startsWith(prefix)))
    this.persist('modelEfforts', this.modelEfforts)
    this.providers = this.providers.filter(p => p.id !== providerId)
    this.persist('llmProviders', this.providers)
    this.ensureModelSelection()
    this.persist('activeProviderId', this.activeProviderId)
    this.persist('activeModel', this.activeModel)
    this.notify(uiText('workspace.removedModelProvider'))
    this.update()
  },

  async fetchProviderModels(
    draft: Pick<LlmProviderConfig, 'id' | 'protocol' | 'baseUrl'>,
    inlineKey?: string,
  ): Promise<string[]> {
    if (!validBaseUrl(draft.baseUrl)) throw new Error(uiText('workspace.enterAValidApiUrl'))
    const key = inlineKey?.trim() || ''
    if (window.astra) {
      return window.astra.llmFetchModels(draft, key)
    }
    return fetchAvailableModels(draft, key)
  },

  rememberContext(req: LlmCompletionRequest) {
    const messages = redactMessages(req.messages, this.aiStatus.token)
    this.lastAiContext = {
      time: Date.now(),
      model: req.model,
      hostName: this.active?.host.name,
      messages: messages.map(message => ({
        role: message.role,
        content: message.content || '',
        attachments: message.attachments?.map(item => item.name).filter(Boolean),
      })),
    }
    return { ...req, messages }
  },

  async callLlm(req: LlmCompletionRequest, requestId: string, signal: AbortSignal, preview?: (text:string)=>void) {
    signal.throwIfAborted()
    const safe = this.rememberContext(req)
    const res = window.astra
      ? await window.astra.llmComplete(safe, requestId, preview)
      : await completeLlm({ ...safe, apiKey: '' }, fetch, signal, preview)
    const promptChars = req.messages.reduce((sum, m) =>
      sum + (m.content?.length ?? 0) + (m.attachments?.reduce((a, x) => a + (x.text?.length ?? 256), 0) ?? 0), 0)
    const outChars = (res.content?.length ?? 0) + (res.reasoning?.length ?? 0)
    this.aiUsage.record({
      providerId: req.provider.id,
      model: req.model,
      sessionId: this.activeId || undefined,
      promptTokens: res.usage?.inputTokens ?? Math.max(1, Math.round(promptChars / 3.5)),
      completionTokens: res.usage?.outputTokens ?? Math.max(0, Math.round(outChars / 3.5)),
    })
    return res
  },

  stopChat() {
    const run = this.activeRun
    if (!run) return
    this.activeRun = undefined
    run.controller.abort()
    window.astra?.llmCancel(run.id)
    for (const resolve of this.stepWaiters.values()) resolve(false)
    this.stepWaiters.clear()
    this.chatTurns = this.chatTurns.map(turn => turn.id !== run.id ? turn : {
      ...turn,
      content: '', error: uiText('workspace.generationStoppedRemoteCommandsAlreadySentMay'),
      steps: turn.steps?.map(step => step.state === 'running' || step.state === 'awaiting'
        ? { ...step, state: 'stopped' as const, output: step.state === 'awaiting' ? uiText('workspace.canceledBeforeExecution') : uiText('workspace.stoppedWaitingForResults') }
        : step),
    })
    this.chatRunning = false
    this.persistChatTurns()
    this.update()
  },

  clearChat() {
    this.stopChat()
    this.pausedRun = undefined
    const thread = this.activeThread
    this.aiThreads = this.aiThreads.map(t =>
      t.id === thread.id ? { ...t, title: '新对话', turns: [], updatedAt: Date.now() } : t,
    )
    this.persistChatTurns()
    this.update()
  },

  resolveStepConfirm(stepId: string, approved: boolean) {
    const fn = this.stepWaiters.get(stepId)
    if (fn) {
      this.stepWaiters.delete(stepId)
      fn(approved)
    }
  },

  async continueChat() {
    if (this.canContinueChat) await this.sendChatMessage(uiText('ai.continue'))
  },

  async sendChatMessage(rawPrompt: string, attachments?: LlmAttachment[]) {
    const cleanAttachments = attachments?.length ? attachments.slice(0, 4) : undefined
    const prompt = redactForChat(rawPrompt.trim(),this.aiStatus.token) || (cleanAttachments ? uiText('workspace.analyzeTheAttachedFilesOrScreenshots') : '')
    if (!prompt || this.chatRunning) return
    const provider = this.currentProvider
    if (!provider || !this.activeModel) {
      this.show({ type: 'provider', initialMode: 'preset' })
      return
    }

    const scope = this.chatScope
    const effort = this.reasoningEffort
    const maxTurns = this.agentMaxTurns
    const commandTimeoutSeconds = this.agentCommandTimeout
    const model = this.activeModel
    const userTurn: ChatTurnItem = { id: id(), role: 'user', content: prompt, attachments: cleanAttachments, time: Date.now(), scope }
    const botTurn: ChatTurnItem = {
      id: id(), role: 'assistant', content: '', time: Date.now(), scope,
      model: provider.name + ' · ' + model, effort, maxTurns, rounds: 0, steps: [],
    }
    const resume = !cleanAttachments && this.canContinueChat && /^(继续(执行)?|continue)[.。！!]?$/i.test(prompt)
      ? this.pausedRun : undefined
    const history: LlmMessage[] = resume?.history ?? [
      ...this.chatTurns
        .filter(t => t.scope === scope && !t.error && t.content.trim())
        .slice(-12)
        .map(t => ({ role: t.role, content: t.content })),
      { role: 'user', content: prompt, attachments: cleanAttachments },
    ]
    this.pausedRun = undefined
    const run = { id: botTurn.id, controller: new AbortController() }
    this.activeRun = run
    this.chatTurns = [...this.chatTurns, userTurn, botTurn]
    this.chatRunning = true
    this.update()

    let returnedSummary = ''
    const usage:NonNullable<ChatTurnItem['usage']> = {requests:0}
    const patchBot = (patch: Partial<ChatTurnItem>) => {
      if (this.activeRun !== run) return
      this.chatTurns = this.chatTurns.map(t => t.id === botTurn.id ? { ...t, ...patch } : t)
      this.update()
    }

    try {
      const contextTokens = this.agentContextTokens
      const agentPermission = this.agentPermission
      const result = await runAgentLoop({
        provider, model, history, redact:text=>redactForChat(text,this.aiStatus.token), reasoningEffort: effort, maxTurns, commandTimeoutSeconds, contextTokens, multiAgent: this.agentMultiAgent, permission: agentPermission,
        memory: this.memoryController,
        appControl: this.appController,
        getSession: () => this.active,
        callLlm: (req,preview) => this.callLlm(req, run.id, run.controller.signal, preview),
        onPreview: text => {
          if (scope === this.chatScope) patchBot({content:streamPreview(text,this.aiStatus.token)})
        },
        onUsage: sample => {
          usage.requests++
          if (sample.inputTokens != null) usage.inputTokens = (usage.inputTokens ?? 0) + sample.inputTokens
          if (sample.outputTokens != null) usage.outputTokens = (usage.outputTokens ?? 0) + sample.outputTokens
          patchBot({usage:{...usage}})
        },
        onContext: context => patchBot({ context }),
        onOutbound: messages => { this.rememberContext({ provider, model, messages }) },
        onBackup: backup => {
          this.fileBackups.capture({
            id: backup.key,
            kind: 'file-edit',
            status: 'available',
            sessionId: backup.sessionId,
            hostName: backup.hostName,
            path: backup.path,
            created: backup.created,
            beforeText: backup.beforeText,
            source: 'ai',
          })
          this.aiBackups = this.fileBackups.list()
        },
        onReasoning: summary => {
          returnedSummary = (returnedSummary ? returnedSummary+'\n\n'+summary : summary).slice(-16000)
          patchBot({reasoning:returnedSummary})
        },
        confirmStep: (step: AgentStepRecord) =>
          new Promise<boolean>(resolve => {
            this.stepWaiters.set(step.id, resolve)
            this.update()
          }),
        onRound: (rounds, summarizing) => patchBot({ rounds, summarizing }),
        onStepUpdate: steps => patchBot({ steps }),
        onAudit: (tool, summary, status, durationMs, meta) => {
          if (meta?.mainRecorded) return
          if (!this.active?.demo && window.astra?.aiRecordAudit) {
            void window.astra.aiRecordAudit({
              tool,
              summary: redactForChat(summary, this.aiStatus.token).slice(0, 240),
              status,
              durationMs,
              sessionId: this.active?.id,
              undoReason: meta?.undoReason,
            }).catch(() => {})
            return
          }
          if (tool === 'manage_ops' && summary.startsWith('remove ') && status === 'ok') return
          this.aiAudit = [
            { id: id(), time: Date.now(), method: 'AGENT', path: provider.id, tool, summary, status, durationMs,
              source: 'ai' as const, sessionId: this.active?.id, hostId: this.active?.host.id, hostName: this.active?.host.name,
              backupId: meta?.backupId, undoKind: meta?.undoKind, undoReason: meta?.undoReason },
            ...this.aiAudit,
          ].slice(0, 200)
          this.update()
        },
        isAborted: () => run.controller.signal.aborted || scope !== this.chatScope,
      })
      if (this.activeRun !== run) return
      if (result.resumeHistory) this.pausedRun = { scope, history: result.resumeHistory }
      patchBot({ content: result.content, steps: result.steps, rounds: result.rounds,
        pausedAtLimit: result.pausedAtLimit, summarizing: false })
      if (scope===this.chatScope) this.recordConversationMemory(rawPrompt, result.content, result.steps)
    } catch (e) {
      const steps = this.chatTurns.find(t => t.id === run.id)?.steps
      patchBot({ content:'', error: redactForChat(errorMessage(e),this.aiStatus.token), steps: steps?.map(step =>
        step.state === 'awaiting' ? { ...step, state: 'stopped', output: uiText('workspace.canceledBeforeExecution') } : step) })
    } finally {
      if (this.activeRun === run) {
        this.activeRun = undefined
        this.chatRunning = false
        this.stepWaiters.clear()
        this.persistChatTurns()
        this.update()
      }
    }
  },

  sessionSummaries(): AiSessionSummary[] {
    return this.sessions.map(s => ({
      id: s.id,
      hostId: s.host.id,
      hostName: s.host.name,
      address: s.host.address,
      port: s.host.port,
      user: s.host.user,
      os: s.host.os,
      state: s.state,
      path: s.path,
      active: s.id === this.activeId,
      demo: Boolean(s.demo),
      production: s.host.production === true,
      cols: s.terminal.cols,
      rows: s.terminal.rows,
      latency: s.latest?.latency,
      cpu: s.latest ? Number(s.latest.cpu.toFixed(1)) : undefined,
      memoryPercent: s.latest ? Number((s.latest.memory / Math.max(1, s.latest.memoryTotal) * 100).toFixed(1)) : undefined,
    }))
  },

  executeUiAction(action: AiUiAction) {
    if((this.sheet||this.challenges.length)&&!['notify','set_theme'].includes(action.action))throw new Error(uiText('workspace.finishTheCurrentActionInTheDesktop'))
    switch (action.action) {
      case 'activate_session': {
        const s = this.sessions.find(item => item.id === action.sessionId)
        if (!s) throw new Error(uiText('workspace.sessionNotFound'))
        this.activate(s)
        return { activeSessionId: s.id }
      }
      case 'switch_drawer': {
        if (action.drawer === 'ai') {
          this.openInspector('ai')
          return { inspector: 'ai' }
        }
        const page = (action.drawer || 'files') as DrawerPage
        if (!['files', 'transfers', 'snippets','tunnels','services','processes','network'].includes(page)) throw new Error(uiText('workspace.invalidBottomPanelTab'))
        this.switchDrawer(page)
        return { drawer: page }
      }
      case 'toggle_split':
        this.toggleSplit()
        return { split: this.split }
      case 'toggle_monitor':
        this.toggle('monitor')
        return { monitor: this.monitor }
      case 'set_theme': {
        if (!action.theme || !['dark', 'light', 'system'].includes(action.theme)) throw new Error(uiText('workspace.invalidThemeName'))
        this.preference('theme', action.theme)
        return { theme: action.theme }
      }
      case 'navigate_dir': {
        const s = action.sessionId?this.sessions.find(item => item.id===action.sessionId && item.state==='connected'):this.active
        if (!s || !action.path) throw new Error(uiText('workspace.missingSessionOrTargetPath'))
        void s.openDir(action.path)
        return { path: action.path }
      }
      case 'notify':
        if (action.message) this.notify('AI：' + action.message.slice(0, 140), 'info')
        return { notified: true }
      default:
        throw new Error(uiText('workspace.unsupportedUiAction'))
    }
  },

  handleBridgeRequest(req: AiBridgeRequest) {
    const reply = (ok: boolean, data?: unknown, error?: string) => {
      window.astra?.aiReplyBridge(req.requestId, { ok, data, error })
    }
    try {
      if (req.kind === 'hosts') reply(true, this.hosts.map(safeHost))
      else if (req.kind === 'sessions') reply(true, this.sessionSummaries())
      else if(req.kind==='connect_host'){
        const host=this.hosts.find(h=>h.id===req.hostId)
        if(!host)throw new Error(uiText('workspace.hostNotFound'))
        if(this.sheet || this.challenges.length){reply(true,{waiting:true,message:uiText('workspace.completeTheCurrentActionInTheDesktop')});return}
        void this.open(host).then(async session=>{
          if(!session){reply(true,{waiting:true,message:uiText('workspace.signInOnTheDesktopAppBefore')});return}
          const until=Date.now()+4500
          while(session.state==='connecting'&&!this.challenges.length&&Date.now()<until)await new Promise(r=>setTimeout(r,80))
          if(session.state==='disconnected'){reply(false,undefined,uiText('workspace.connectionFailedCheckTheDesktopAppFor'));return}
          reply(true,{sessionId:session.id,state:session.state,waiting:session.state!=='connected',message:session.state==='connected'?uiText('chrome.connected'):uiText('workspace.waitForTheConnectionAndConfirmAny')})
        }).catch(e=>reply(false,undefined,errorMessage(e)))
      }
      else if (req.kind === 'screen') {
        const s = this.sessions.find(item => item.id === req.sessionId)
        if (!s) throw new Error(uiText('workspace.sessionDoesNotExist'))
        reply(true, s.readScreen(req.lines))
      } else if (req.kind === 'ui_action') {
        reply(true, this.executeUiAction(req.action))
      } else reply(false, undefined, uiText('workspace.unknownBridgeRequest'))
    } catch (e) {
      reply(false, undefined, errorMessage(e))
    }
  },

  async setAiEnabled(enabled: boolean, port?: number) {
    if (this.aiBusy) return
    this.aiBusy = true
    this.update()
    try {
      if (window.astra) {
        this.aiStatus = await window.astra.aiSetEnabled(enabled, port)
        this.notify(enabled ? uiText('workspace.localAiApiEnabled') + this.aiStatus.endpoint : uiText('workspace.localAiApiDisabled'), enabled ? 'success' : 'info')
      } else {
        this.aiStatus = { ...this.aiStatus, enabled, running: enabled }
        this.notify(enabled ? uiText('workspace.demoAiConsoleEnabled') : uiText('workspace.demoAiConsoleDisabled'), 'info')
      }
    } catch (e) {
      this.notify(errorMessage(e), 'error')
    } finally {
      this.aiBusy = false
      this.update()
    }
  },

  async setAiPolicy(patch: Partial<AiPolicy>) {
    if (window.astra) {
      this.aiStatus = await window.astra.aiUpdatePolicy(patch)
    } else {
      this.aiStatus = { ...this.aiStatus, policy: { ...this.aiStatus.policy, ...patch } }
    }
    this.update()
  },

  async rotateAiToken() {
    if (window.astra) {
      this.aiStatus = await window.astra.aiRotateToken()
      this.notify(uiText('workspace.accessTokenRotatedTheOldTokenIs'))
    } else {
      this.aiStatus = { ...this.aiStatus, token: 'demo-' + id().slice(0, 16) }
      this.notify(uiText('workspace.demoTokenRotated'), 'info')
    }
    this.update()
  },

  async clearAiAudit() {
    if (window.astra) await window.astra.aiClearAudit()
    this.aiAudit = []
    this.update()
  },

  respondAiApproval(requestId: string, approved: boolean, fill = false) {
    if(this.sheet?.type!=='ai-approval'||this.sheet.request.id!==requestId)return
    const request = this.sheet.request
    if (fill) {
      const session = this.sessions.find(item => item.id === request.sessionId) ?? this.active
      if (session?.state === 'connected') session.sendRaw(request.command, false)
      window.astra?.aiApprove(requestId, false)
      this.sheet=null
      this.dismiss()
      this.notify(uiText('error.insertedIntoTheTerminalWithoutRunning'), 'info')
      return
    }
    window.astra?.aiApprove(requestId, approved)
    this.sheet=null
    this.dismiss()
    this.notify(approved ? uiText('workspace.aiCommandApproved') : uiText('workspace.highRiskCommandDenied'), approved ? 'info' : 'success')
  },

  fillStepCommand(step: AgentStepRecord) {
    const session = this.active
    const text = String(step.call.arguments?.command || step.call.arguments?.text || step.detail || '')
    if (!session || session.state !== 'connected' || !text) return
    session.sendRaw(text, false)
    this.resolveStepConfirm(step.id, false)
    this.notify(uiText('error.insertedIntoTheTerminalWithoutRunning'), 'info')
  },

  openAiContext() {
    this.show({ type: 'ai-context' })
  },

  filteredAudit(host = '', source: 'all' | 'user' | 'ai' | 'mcp' = 'all') {
    return filterAudit(this.aiAudit, { host, source })
  },

  exportAiAudit(host = '', source: 'all' | 'user' | 'ai' | 'mcp' = 'all') {
    const payload = exportAuditLog(this.filteredAudit(host, source), this.aiStatus.token)
    const blob = new Blob([payload], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'astrashell-audit.json'
    link.click()
    URL.revokeObjectURL(url)
    this.notify(uiText('error.auditLogExported'))
    return payload
  },

  async restoreAiBackup(backupId: string) {
    if (window.astra?.aiRestoreBackup) {
      await window.astra.aiRestoreBackup(backupId, this.activeId || undefined)
      await Promise.allSettled([
        ...this.connected.map(s => s.refresh()),
        window.astra.aiBackups?.().then(items => { this.aiBackups = items }),
        window.astra.aiUndoSummary?.().then(summary => { this.undoSummary = summary }),
      ])
      this.notify(uiText('undo.restoredNotice'))
      this.update()
      return
    }
    const backup = this.fileBackups.get(backupId)
    const session = this.sessions.find(item => item.id === (backup?.sessionId ?? this.activeId))
    if (!session || session.state !== 'connected') throw new Error(uiText('ops.sessionDisconnected'))
    if (!backup) {
      await sessionEdits(session).undo(backupId)
    } else if (backup.kind === 'trash' && session.demo && backup.trashDir && backup.trashPath) {
      session.demo.restoreFromTrash(backup.path, backup.trashDir, backup.trashPath)
      await session.refresh()
    } else if (backup.source === 'ai') {
      await sessionEdits(session).undo(backup.id)
    } else if (backup.created && session.demo) {
      session.demo.moveToTrash(backup.path, { directory: false, recursive: false })
      await session.refresh()
    } else if (backup.created) {
      throw new Error('远程回收站不可用，拒绝直接删除新建文件')
    } else {
      await session.change({ op: 'write', path: backup.path, text: backup.beforeText ?? '' })
    }
    if (backup) {
      this.fileBackups.update(backupId, { status: 'restored' })
      this.aiBackups = this.fileBackups.list()
      this.aiAudit = [
        {
          id: id(), time: Date.now(), method: 'LOCAL', path: '/undo/restore', tool: 'undo_restore',
          summary: uiText('undo.restore') + ' ' + backup.path, status: 'ok' as const, source: 'user' as const,
          sessionId: session.id, hostId: session.host.id, hostName: session.host.name,
          backupId: backup.id, undoKind: backup.kind, targetPath: backup.path,
        },
        ...this.aiAudit,
      ].slice(0, 200)
    }
    this.notify(uiText('error.restoredTheFileToItsPreviousSnapshot'))
    this.update()
  },

  async verifyAiUndo(backupId: string) {
    if (!window.astra?.aiVerifyUndo) return
    await window.astra.aiVerifyUndo(backupId, this.activeId || undefined)
    const items = await window.astra.aiBackups?.()
    if (items) this.aiBackups = items
    this.notify(uiText('undo.verifiedNotice'), 'info')
    this.update()
  },

  async purgeAiTrash(backupId: string) {
    if (window.astra?.aiPurgeTrash) {
      await window.astra.aiPurgeTrash(backupId, this.activeId || undefined)
      const [items, summary] = await Promise.all([
        window.astra.aiBackups?.(),
        window.astra.aiUndoSummary?.(),
      ])
      if (items) this.aiBackups = items
      if (summary) this.undoSummary = summary
      this.notify(uiText('undo.purgedNotice'))
      this.update()
      return
    }
    const backup = this.fileBackups.get(backupId)
    const session = this.sessions.find(item => item.id === (backup?.sessionId ?? this.activeId))
    if (!backup || backup.kind !== 'trash' || !backup.trashDir || !backup.trashPath || !session?.demo) {
      throw new Error('找不到对应的回收站条目')
    }
    session.demo.purgeFromTrash(backup.trashDir, backup.trashPath)
    await session.refresh()
    this.fileBackups.update(backupId, { status: 'purged' })
    this.aiBackups = this.fileBackups.list()
    this.aiAudit = [
      {
        id: id(), time: Date.now(), method: 'LOCAL', path: '/trash/purge', tool: 'trash_purge',
        summary: uiText('undo.purge') + ' ' + backup.path, status: 'ok' as const, source: 'user' as const,
        sessionId: session.id, hostId: session.host.id, hostName: session.host.name,
        backupId: backup.id, undoKind: 'trash' as const, targetPath: backup.path,
      },
      ...this.aiAudit,
    ].slice(0, 200)
    this.notify(uiText('undo.purgedNotice'))
    this.update()
  },

  async previewUndoRetention(patch: Partial<UndoRetentionPolicy>) {
    if (!window.astra?.aiUndoRetentionPreview) return { wouldPrune: 0, byAge: 0, byLimit: 0 }
    return window.astra.aiUndoRetentionPreview(patch)
  },

  async updateUndoRetention(patch: Partial<UndoRetentionPolicy>) {
    if (!window.astra?.aiUndoRetention) return
    const res = await window.astra.aiUndoRetention(patch)
    this.undoSummary = res.summary
    const items = await window.astra.aiBackups?.()
    if (items) this.aiBackups = items
    this.notify(uiText('undo.retentionSaved'))
    this.update()
  },

  async runUndoCleanup() {
    if (!window.astra?.aiUndoCleanup) return
    const res = await window.astra.aiUndoCleanup()
    this.undoSummary = res.summary
    const items = await window.astra.aiBackups?.()
    if (items) this.aiBackups = items
    this.notify(uiText('undo.cleanupSummary', res.cleanup.prunedCount, res.cleanup.prunedByAge, res.cleanup.prunedByLimit), 'info')
    this.update()
  },

  runAiDemoCheck() {
    const target = this.active
    if (!target?.demo || target.state !== 'connected') {
      this.notify(uiText('workspace.connectALocalSandboxSessionFirst'), 'info')
      return
    }
    const pushAudit = (entry: Omit<AiAuditEntry, 'id' | 'time'>) => {
      this.aiAudit = [{ id: id(), time: Date.now(), ...entry }, ...this.aiAudit].slice(0, 200)
      this.update()
    }
    const screen = target.readScreen(20)
    pushAudit({
      method: 'GET', path: `/v1/sessions/${target.id.slice(0, 8)}/screen`,
      tool: 'get_screen', sessionId: target.id,
      summary: uiText('workspace.simulatedReadP0ScreenP1Lines', target.host.name, screen.lines.length), status: 'ok',
      source: 'user', hostId: target.host.id, hostName: target.host.name,
    })
    target.sendRaw('uptime', true)
    pushAudit({
      method: 'LOCAL', path: '/sandbox/exec', tool: 'exec_command', sessionId: target.id,
      summary: uiText('workspace.simulatedEnterUptimeInTheLocalSandbox'), status: 'ok',
      source: 'user', hostId: target.host.id, hostName: target.host.name,
    })
    this.notify(uiText('workspace.simulatedInspectionInTheLocalSandbox'))
  },

} satisfies ThisType<Workspace>
