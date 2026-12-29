import { uiText } from '../ui-text'
import { id } from '../shared'
import { AGENT_TURN_OPTIONS, DEFAULT_MAX_AGENT_TURNS, normalizeCommandTimeout, normalizeContextTokens } from '../ai-agent'
import {
  MEMORY_KINDS, MAX_MEMORIES, buildConsolidationPrompt, containsSecretLike, distillTurnMemory,
  findSimilarMemory, MEMORY_TOOL_NAMES, normalizeMemoryText,
  parseConsolidatedMemories, pruneNoisyMemories, readMemories,
  type AiMemoryEntry, type AiMemoryKind, type MemoryController,
} from '../ai-memory'
import { type ExtensionManifest } from '../extensions'
import { effortOptions } from '../reasoning'
import type { AgentStepRecord, LlmProviderConfig, ReasoningEffort } from '../llm-types'
import { Session } from '../session'
import { registerCustomThemes } from '../themes'
import { redactForChat, sensitiveFile } from '../privacy'
import type { Workspace } from '../workspace'

export const aiMemoryExtMethods = {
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

  get memoryScope() {
    const host = this.active?.host
    return JSON.stringify([this.effortKey, this.currentProvider?.baseUrl, host?.id, host?.address, host?.port, host?.user, host?.jumpHostId])
  },

  get aiMemories() {
    const scope = this.memoryScope
    return this.memoryBank.filter(m => m.scope === scope)
  },

  set aiMemories(items: AiMemoryEntry[]) {
    const scope = this.memoryScope
    const rest = this.memoryBank.filter(m => m.scope !== scope)
    this.memoryBank = [...rest, ...items.map(item => ({ ...item, scope }))].sort((a, b) => a.updatedAt - b.updatedAt).slice(-MAX_MEMORIES)
    this.persist('aiMemories', this.memoryBank)
  },

  assignMemory(memoryId: string) {
    const item = this.unboundMemories.find(m => m.id === memoryId)
    if (!item) return
    this.saveMemory({ text: item.text, kind: item.kind })
    this.memoryBank = this.memoryBank.filter(m => m !== item)
    this.persist('aiMemories', this.memoryBank)
    this.update()
  },

  importMemories(entries: unknown[]) {
    const existing = new Set(this.memoryBank.map(m => JSON.stringify([m.scope, m.text])))
    for (const item of readMemories(entries)) {
      // Imported host ids may differ. Keep foreign entries local until the user explicitly assigns them.
      const scope = item.scope === this.memoryScope ? item.scope : undefined
      const signature = JSON.stringify([scope, item.text])
      if (existing.has(signature) || this.memoryBank.length >= MAX_MEMORIES) continue
      this.memoryBank.push({ ...item, scope, id: id() })
      existing.add(signature)
    }
    this.persist('aiMemories', this.memoryBank)
    this.update()
  },

  askAi(text: string) {
    this.pendingQuestion = text
    this.openInspector('ai')
    this.update()
  },

  async explainFile(s: Session, path: string) {
    const sensitive = sensitiveFile(path)
    if (sensitive) {
      this.askAi(uiText('workspace.explainThePurposeOf') + path + uiText('workspace.andCommonConfigurationIssuesDoNotRead'))
      return
    }
    const { text } = await s.read(path)
    const safe = redactForChat(text, this.aiStatus.token)
    if (s !== this.active) return
    this.askAi(uiText('workspace.review') + path + uiText('workspace.andFlagConfigurationIssuesTreatTheFile') + safe.slice(0, 6000))
  },

  async requestTerminalAdvice(question: string, explain: boolean, signal: AbortSignal) {
    const provider = this.currentProvider
    if (!provider || !this.activeModel) throw new Error(uiText('workspace.chooseAModelFirst'))
    const requestId = id()
    const cancel = () => window.astra?.llmCancel(requestId)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      // This is a standalone request without tools, scrollback, history or memory.
      const reply = await this.callLlm({
        provider,
        model: this.activeModel,
        messages: [
          { role: 'system', content: explain ? uiText('workspace.brieflyExplainTheCommandArgumentsAndRisks') : uiText('workspace.convertTheUserSIntentToOne') },
          { role: 'user', content: redactForChat(question, this.aiStatus.token) },
        ],
      }, requestId, signal)
      signal.throwIfAborted()
      return redactForChat(reply.content.trim(), this.aiStatus.token).slice(0, 4096)
    } finally { signal.removeEventListener('abort', cancel) }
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
    if (containsSecretLike(text) || redactForChat(text, this.aiStatus.token) !== text) throw new Error(uiText('workspace.possiblePasswordOrKeyDetectedThisWas'))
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
    const scope = this.memoryScope
    const snapshot = JSON.stringify(this.aiMemories)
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
      if (scope !== this.memoryScope || JSON.stringify(this.aiMemories) !== snapshot) {
        this.notify(uiText('workspace.hostModelOrMemoryChangedCleanupWas'), 'info'); return
      }
      const parsed = parseConsolidatedMemories(res.content)
      const next = parsed ?? pruneNoisyMemories(this.aiMemories)
      this.aiMemories = next
      this.notify(uiText('workspace.memoriesConsolidatedP0P1', before, next.length))
    } catch {
      if (scope !== this.memoryScope || JSON.stringify(this.aiMemories) !== snapshot) return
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
    const scope = this.memoryScope
    return {
      list: () => this.memoryScope === scope ? this.aiMemories : [],
      save: input => {
        if (this.memoryScope !== scope) throw new Error(uiText('workspace.memoryScopeChangedConfirmAgainOnThe'))
        return this.saveMemory(input)
      },
      forget: memoryId => this.memoryScope === scope && this.forgetMemory(memoryId),
    }
  },
} satisfies ThisType<Workspace>
