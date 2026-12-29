import { uiText } from '../ui-text'
import { errorMessage, id } from '../shared'
import { redactForChat, redactMessages } from '../privacy'
import { runAgentLoop } from '../ai-agent'
import { stripAttachmentPayloads } from '../ai-attachments'
import { streamPreview } from '../ai-stream'
import { completeLlm, fetchAvailableModels } from '../llm-protocol'
import {
  validBaseUrl, validProviderId,
  type AgentStepRecord, type ChatTurnItem, type LlmAttachment, type LlmCompletionRequest,
  type LlmMessage, type LlmProviderConfig, type LlmProviderInput,
} from '../llm-types'
import type { Workspace } from '../workspace'
import { createEmptyThread } from './storage'

export const aiChatMethods = {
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
    const last = this.chatTurns.at(-1)
    return !!last && last.scope !== this.chatScope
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
    if (this.chatRunning) { this.notify(uiText('workspace.stopTheCurrentReplyBeforeSwitchingModels'), 'info'); return }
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
        hasKey = await window.astra.llmSetKey(idVal, input.apiKey.trim(), input.baseUrl)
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

  async callLlm(req: LlmCompletionRequest, requestId: string, signal: AbortSignal, preview?: (text: string) => void) {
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
    const prompt = redactForChat(rawPrompt.trim(), this.aiStatus.token) || (cleanAttachments ? uiText('workspace.analyzeTheAttachedFilesOrScreenshots') : '')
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
    const usage: NonNullable<ChatTurnItem['usage']> = { requests: 0 }
    const patchBot = (patch: Partial<ChatTurnItem>) => {
      if (this.activeRun !== run) return
      this.chatTurns = this.chatTurns.map(t => t.id === botTurn.id ? { ...t, ...patch } : t)
      this.update()
    }

    try {
      const contextTokens = this.agentContextTokens
      const agentPermission = this.agentPermission
      const result = await runAgentLoop({
        provider, model, history, redact: text => redactForChat(text, this.aiStatus.token), reasoningEffort: effort, maxTurns, commandTimeoutSeconds, contextTokens, multiAgent: this.agentMultiAgent, permission: agentPermission,
        memory: this.memoryController,
        appControl: this.appController,
        getSession: () => this.active,
        callLlm: (req, preview) => this.callLlm(req, run.id, run.controller.signal, preview),
        onPreview: text => {
          if (scope === this.chatScope) patchBot({ content: streamPreview(text, this.aiStatus.token) })
        },
        onUsage: sample => {
          usage.requests++
          if (sample.inputTokens != null) usage.inputTokens = (usage.inputTokens ?? 0) + sample.inputTokens
          if (sample.outputTokens != null) usage.outputTokens = (usage.outputTokens ?? 0) + sample.outputTokens
          patchBot({ usage: { ...usage } })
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
          returnedSummary = (returnedSummary ? returnedSummary + '\n\n' + summary : summary).slice(-16000)
          patchBot({ reasoning: returnedSummary })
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
      patchBot({
        content: result.content, steps: result.steps, rounds: result.rounds,
        pausedAtLimit: result.pausedAtLimit, summarizing: false,
      })
      if (scope === this.chatScope) this.recordConversationMemory(rawPrompt, result.content, result.steps)
    } catch (e) {
      const steps = this.chatTurns.find(t => t.id === run.id)?.steps
      patchBot({
        content: '', error: redactForChat(errorMessage(e), this.aiStatus.token), steps: steps?.map(step =>
          step.state === 'awaiting' ? { ...step, state: 'stopped', output: uiText('workspace.canceledBeforeExecution') } : step),
      })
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
} satisfies ThisType<Workspace>
