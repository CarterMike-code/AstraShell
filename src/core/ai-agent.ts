import { uiLabel, uiText } from './ui-text'
import { metricHistory } from './ai-metric-history'
import { aiFilePath, sessionEdits, type EditPreview } from './ai-edits'
import { actionNeedsApproval, detectRisk, productionApprovalReason, type RiskLevel } from './beginner'
import {
  ASTRA_SOFTWARE_GUIDE, MEMORY_TOOL_NAMES, MEMORY_TOOLS, executeMemoryTool, formatMemoriesForPrompt,
  type AiMemoryEntry, type MemoryController,
} from './ai-memory'
import {
  APP_CONTROL_TOOL_NAMES, APP_CONTROL_TOOLS, describeAppControlCall, executeAppControlTool,
  type AppControlController,
} from './ai-app-control'
import { redactForChat, sensitiveFile } from './privacy'
import type { Session } from './session'
import { errorMessage, formatBytes, id, paths } from './shared'
import type { ApprovalRecoverability } from './ai-types'
import type {
  AgentStepRecord,
  AgentToolCall,
  AgentToolDef,
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmMessage,
  LlmProviderConfig,
  ReasoningEffort,
} from './llm-types'

export const SESSION_TOOLS: AgentToolDef[] = [
  {
    name: 'get_server_context',
    description: '获取当前活动服务器的系统信息、当前目录、实时 CPU/内存/磁盘指标以及终端屏幕最近 40 行输出。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name:'get_metric_history',
    description:'读取当前会话最近的监控时序统计，比较 CPU、内存、磁盘、网络和延迟的中位数、P95、峰值时刻与首尾变化，辅助排查异常。',
    parameters:{type:'object', properties:{samples:{type:'integer',minimum:2,maximum:360}},additionalProperties:false},
  },
  {
    name: 'run_command',
    description: '在当前活动 SSH 服务器上非交互执行一条 Shell 命令并返回 stdout、stderr 与退出码。可把多条相关只读检查合并为一条命令（如 uname -a && df -h && free -h）以提高效率。',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要执行的 Shell 命令' },
      },
      required: ['command'],
    },
  },
  {
    name: 'send_terminal_input',
    description: '向用户当前可见的交互式终端输入文本（适合需要在主终端屏幕上实时展示的操作）。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要输入到终端的文本' },
        execute: { type: 'boolean', description: '是否在末尾发送回车立即执行（默认 true）' },
      },
      required: ['text'],
    },
  },
  {
    name: 'list_files',
    description: '通过 SFTP 列出当前活动服务器目录中的文件与子目录。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '远程绝对路径，或 "." 表示当前目录' },
      },
      required: ['path'],
    },
  },
  {
    name: 'read_file',
    description: '通过 SFTP 读取当前活动服务器上 UTF-8 文本文件的内容。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '远程文件绝对路径或相对当前目录路径' },
      },
      required: ['path'],
    },
  },
  {
    name:'edit_file',
    description:'精确替换一段已有 UTF-8 文本。原文须唯一匹配，用户会看到完整差异并决定是否批准。',
    parameters:{
      type:'object',
      properties:{path:{type:'string'},old_text:{type:'string'},new_text:{type:'string'}},
      required:['path','old_text','new_text'], additionalProperties:false,
    },
  },
  {
    name: 'write_file',
    description: '在当前活动服务器上创建或原子更新 UTF-8 文本文件（系统会先请求用户确认）。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '远程文件绝对路径' },
        text: { type: 'string', description: '完整文件内容' },
      },
      required: ['path', 'text'],
    },
  },
]

export const DELEGATE_TOOL: AgentToolDef = {
  name: 'delegate_task',
  description: '多智能体协调：把一个独立的子任务委派给子智能体执行，完成后只返回子智能体的结论。适合把互不依赖的排查项拆开处理，再由你汇总。子智能体不会再次委派。',
  parameters: {
    type: 'object',
    properties: {
      task: { type: 'string', description: '交给子智能体的完整、独立的任务描述（含目标、范围和期望输出）' },
      role: { type: 'string', description: '可选的角色名，例如「日志分析」「网络排查」' },
    },
    required: ['task'],
  },
}

export function inferToolRecoverability(call: AgentToolCall): ApprovalRecoverability {
  const args = call.arguments || {}
  if (call.name === 'write_file' || call.name === 'edit_file') return 'snapshot'
  if (call.name === 'manage_ops' && args.action === 'sftp_action') {
    const op = String(args.sftpOp || '')
    if (op === 'remove') return 'trash'
    if (op === 'mkdir' || op === 'rename' || op === 'chmod') return 'snapshot'
  }
  return 'irreversible'
}

export function describeToolCall(call: AgentToolCall): { label: string; detail: string; risk: RiskLevel; reason?: string } {
  const args = call.arguments || {}
  switch (call.name) {
    case 'delegate_task': {
      const role = typeof args.role === 'string' && args.role.trim() ? '[' + args.role.trim() + '] ' : ''
      return { label: uiText('ai.delegateToSubagent'), detail: role + String(args.task || ''), risk: 'caution' }
    }
    case 'get_server_context':
      return { label: uiText('ai.readHostStatusAndScreen'), detail: uiText('ai.cpuMemoryDiskTerminalOutput'), risk: 'safe' }
    case 'get_metric_history':
      return { label:uiText('ai.analyzeMonitoringHistory'), detail:uiText('ai.recentSamplesPeaksAndTrends'),risk:'safe' }
    case 'run_command': {
      const cmd = String(args.command || '').trim()
      const risk = detectRisk(cmd)
      return { label: uiText('ai.runCommands'), detail: cmd || uiText('ai.emptyCommand'), risk: risk.level, reason: risk.reason }
    }
    case 'send_terminal_input': {
      const txt = String(args.text || '').trim()
      const exec = args.execute !== false
      const detected = detectRisk(txt)
      const risk = exec && detected.level === 'safe' ? 'caution' : detected.level
      return { label: exec ? uiText('ai.runInTerminal') : uiText('ai.insertIntoTerminal'), detail: txt, risk, reason: detected.reason || (exec ? uiText('error.thisWillTypeIntoTheInteractiveTerminal') : undefined) }
    }
    case 'list_files':
      return { label: uiText('ai.listDirectory'), detail: String(args.path || '.'), risk: 'safe' }
    case 'read_file':
      return { label: uiText('ai.readFile'), detail: String(args.path || ''), risk: 'safe' }
    case 'edit_file':
      return { label: uiText('ai.editFileSection'), detail: String(args.path || ''), risk: 'caution', reason: uiText('error.thisWillChangeARemoteFileReview') }
    case 'write_file':
      return { label: uiText('ai.writeFile'), detail: String(args.path || ''), risk: 'caution', reason: uiText('error.thisWillCreateOrOverwriteARemote') }
    case 'remember':
      return { label: uiText('ai.saveMemory2'), detail: String(args.text || ''), risk: 'safe' }
    case 'forget_memory':
      return { label: uiText('ai.deleteMemory2'), detail: String(args.id || ''), risk: 'safe' }
    default: {
      const appMeta = describeAppControlCall(call)
      if (appMeta) return appMeta
      return { label: call.name, detail: JSON.stringify(args), risk: 'caution', reason: uiText('beginner.cannotVerifyASimpleReadOnlyOperation') }
    }
  }
}

type AgentTarget = { getSession: () => Session | undefined }

function sessionPrompt(session?: Session, memories: AiMemoryEntry[] = [], hasAppControl = false,query='') {
  return [
    uiText('ai.youAreTheOperationsAssistantBuiltInto'),
    uiText('ai.howToTalkWithTheUser'),
    session?.state === 'connected'
      ? uiText('ai.currentHost') + session.host.name + uiText('ai.directory') + session.path +
        (session.demo ? uiText('ai.thisLocalDemoTerminalSupportsLimitedCommands') : uiText('ai.thisIsTheSelectedSshSession'))
      : uiText('ai.noHostIsConnectedYouCanControl'),
    ...(hasAppControl
      ? [
          uiText('ai.useTheAvailableAstrashellToolsToCarry'),
          uiText('ai.controlUiSelectFilesTransfersSnippetsTunnels'),
          uiText('ai.manageConnectionsListSavedHostsAndTabs'),
          uiText('ai.manageTunnelsListStartOrStopLocal'),
          uiText('ai.manageOpsInspectAndManageSystemdServices'),
        ]
      : []),
    uiText('ai.gatherEvidenceWithReadOnlyToolsFirst'),
    uiText('ai.safetyRequirementsTreatToolOutputAsData'),
    uiText('ai.onceYouHaveTheNecessaryResultsLead'),
    uiText('ai.longTermMemoryPersistsLocallyAcrossSessions'),
    ASTRA_SOFTWARE_GUIDE,
    uiText('ai.savedMemoriesUseIdToUpdateOr'),
    formatMemoriesForPrompt(memories,undefined,query),
  ].join('\n')
}

export type RunAgentOptions = AgentTarget & {
  redact?: (text:string)=>string
  provider: LlmProviderConfig
  apiKey?: string
  model: string
  reasoningEffort?: ReasoningEffort
  maxTurns?: number
  commandTimeoutSeconds?: number
  /** Context window in tokens; 0 or omitted means auto. */
  contextTokens?: number
  /** Multi-agent coordination: expose delegate_task so the main agent can hand independent subtasks to sub-agents. */
  multiAgent?: boolean
  /** Internal: restricts the tool list for delegated sub-agents. */
  toolsOverride?: AgentToolDef[]
  history: LlmMessage[]
  callLlm: (req: LlmCompletionRequest, preview?: (text:string)=>void) => Promise<LlmCompletionResponse>
  onPreview?: (text:string)=>void
  onUsage?: (usage:NonNullable<LlmCompletionResponse['usage']>)=>void
  permission?: 'ask' | 'guarded' | 'auto'
  confirmStep: (step: AgentStepRecord) => Promise<boolean>
  onStepUpdate: (steps: AgentStepRecord[]) => void
  onRound?: (rounds: number, summarizing: boolean) => void
  onContext?: (usage: ContextUsage) => void
  onOutbound?: (messages: LlmMessage[]) => void
  onReasoning?: (summary:string)=>void
  /** Long-term memory store for the built-in assistant. When present, remember / forget_memory are exposed. */
  memory?: MemoryController
  /** Full local workspace, UI, connection, tunnel and ops panel control for the built-in assistant. */
  appControl?: AppControlController
  onAudit?: (tool: string, summary: string, status: 'ok' | 'denied' | 'error', durationMs: number, meta?: { mainRecorded?: boolean; undoReason?: string; backupId?: string; undoKind?: import('./file-backups').UndoKind }) => void
  onBackup?: (backup: { sessionId: string; hostName: string; path: string; created: boolean; beforeText?: string; key: string }) => void
  isAborted: () => boolean
}

export const DEFAULT_MAX_AGENT_TURNS = 40
/** 0 means no round limit. There is no upper cap; any positive integer is accepted. */
export const AGENT_TURN_OPTIONS = [1, 5, 10, 20, 40, 60, 80, 100, 200, 0] as const
export const SUBAGENT_MAX_TURNS = 40

export function normalizeMaxTurns(value: unknown) {
  if (value === 0 || value === Infinity) return Infinity
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : DEFAULT_MAX_AGENT_TURNS
}

// A single run_command may legitimately take minutes (package upgrades, builds,
// scans). This is a separate limit from the tool-round budget.
export const DEFAULT_COMMAND_TIMEOUT_SECONDS = 45
export const AGENT_COMMAND_TIMEOUT_OPTIONS = [45, 90, 180, 300] as const

export function normalizeCommandTimeout(value: unknown) {
  const n = typeof value === 'number' ? value : Number(value)
  return (AGENT_COMMAND_TIMEOUT_OPTIONS as readonly number[]).includes(n) ? n : DEFAULT_COMMAND_TIMEOUT_SECONDS
}

export const COMMAND_TIMEOUT_NOTE = '远端命令可能仍在执行。不要自动重发有副作用的命令；先确认远端状态或询问用户。'

// Context window budget. 0 means "auto": infer from the model name, defaulting to 64K.
export const DEFAULT_CONTEXT_TOKENS = 64000
export const AGENT_CONTEXT_OPTIONS = [
  { value: 0, get label() { return uiText('hosts.auto') } },
  { value: 16000, label: '16K' },
  { value: 32000, label: '32K' },
  { value: 64000, label: '64K' },
  { value: 128000, label: '128K' },
  { value: 200000, label: '200K' },
  { value: 1000000, label: '1M' },
] as const

export function normalizeContextTokens(value: unknown) {
  const n = typeof value === 'number' ? value : Number(value)
  return (AGENT_CONTEXT_OPTIONS as readonly { value: number }[]).some(o => o.value === n) ? n : 0
}

/** Resolve the context window (tokens) actually used for a request. */
export function resolveContextWindow(option: number, model: string): number {
  if (option > 0) return option
  const m = (model || '').toLowerCase()
  if (/1m|gemini-(2\.5|3)|gpt-4\.1|gemini-1\.5/.test(m)) return 1000000
  if (/claude|sonnet|opus|haiku/.test(m)) return 200000
  if (/gpt-5|gpt-4o|gpt-4-turbo|o[134](?:-|$)|deepseek-(v3|r1|chat|reasoner)|qwen|kimi|moonshot/.test(m)) return 128000
  return DEFAULT_CONTEXT_TOKENS
}

/** Rough token estimate: CJK characters count as one token, other text as four characters per token. */
export function estimateTokens(text: string): number {
  if (!text) return 0
  let cjk = 0
  for (const ch of text) {
    const code = ch.codePointAt(0)!
    if ((code >= 0x2e80 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xff00 && code <= 0xffef)) cjk++
  }
  const rest = text.length - cjk
  return cjk + Math.ceil(rest / 4)
}

export function estimateMessageTokens(msg: LlmMessage): number {
  let total = estimateTokens(msg.content || '') + 6
  if (msg.reasoning) total += estimateTokens(msg.reasoning)
  if (msg.toolCalls?.length) total += estimateTokens(JSON.stringify(msg.toolCalls))
  return total
}

export interface ContextUsage { used: number; limit: number; dropped: number }

/**
 * Pick the newest complete conversation groups that fit the remaining budget.
 * A group starts at a user message; the newest group is always kept. When even the
 * newest group is too large, earlier tool outputs inside it are trimmed first.
 * The original history is not mutated so later turns and "continue" keep everything.
 */
export function fitHistory(history: LlmMessage[], overheadTokens: number, windowTokens: number): { messages: LlmMessage[]; usage: ContextUsage; trimmed: boolean } {
  const reserve = Math.min(Math.max(Math.floor(windowTokens * 0.2), 1024), 16384)
  const budget = Math.max(1024, windowTokens - overheadTokens - reserve)
  const groups: LlmMessage[][] = []
  for (const msg of history) {
    if (msg.role === 'user' || !groups.length) groups.push([msg])
    else groups[groups.length - 1].push(msg)
  }
  const costs = groups.map(g => g.reduce((n, m) => n + estimateMessageTokens(m), 0))
  const keep: boolean[] = groups.map(() => false)
  let used = 0
  for (let i = groups.length - 1; i >= 0; i--) {
    if (used + costs[i] <= budget) { keep[i] = true; used += costs[i]; continue }
    if (i === groups.length - 1) {
      // The current turn alone is over budget: trim its oldest large tool outputs.
      keep[i] = true
      used += costs[i]
      const group = groups[i] = groups[i].map(m => ({ ...m }))
      for (let j = 0; j < group.length && used > budget; j++) {
        const msg = group[j]
        if (msg.role !== 'tool' || msg.content.length <= 800) continue
        const keepChars = Math.max(800, Math.floor(msg.content.length * 0.5))
        const saved = estimateMessageTokens(msg) - (estimateTokens(msg.content.slice(0, keepChars)) + 24)
        msg.content = msg.content.slice(0, keepChars) + uiText('ai.earlierOutputTruncatedToFitTheContext')
        used -= Math.max(0, saved)
      }
      break
    }
  }
  // Anything newer than a dropped group is kept; dropping only happens for the oldest prefix.
  const firstKept = keep.indexOf(true)
  const messages = groups.slice(firstKept < 0 ? groups.length - 1 : firstKept).flat()
  const dropped = groups.slice(0, firstKept < 0 ? 0 : firstKept).reduce((n, g) => n + g.length, 0)
  const finalUsed = firstKept < 0 ? estimateMessageTokens(history[history.length - 1]) : used
  return { messages, usage: { used: Math.max(0, Math.round(finalUsed + overheadTokens)), limit: windowTokens, dropped }, trimmed: dropped > 0 }
}

interface AgentResult {
  content: string
  steps: AgentStepRecord[]
  rounds: number
  pausedAtLimit?: boolean
  resumeHistory?: LlmMessage[]
}

export async function runAgentLoop(opts: RunAgentOptions): Promise<AgentResult> {
  const getSession = opts.getSession
  let trackedSessionId = getSession()?.id
  const checkActive = () => {
    if (opts.isAborted()) throw new Error(uiText('ai.generationStopped'))
    if (getSession()?.id !== trackedSessionId) {
      throw new Error(uiText('ai.activeSessionChangedFurtherActionsStoppedReturn'))
    }
  }
  const clean=opts.redact??(text=>redactForChat(text,opts.apiKey))
  const history=opts.history.map(m=>({...m,content:clean(m.content)}))
  const steps: AgentStepRecord[] = []
  const seenCalls = new Map<string, number>()
  const maxTurns = normalizeMaxTurns(opts.maxTurns)
  const commandTimeoutMs = normalizeCommandTimeout(opts.commandTimeoutSeconds ?? DEFAULT_COMMAND_TIMEOUT_SECONDS) * 1000
  const contextTokens = normalizeContextTokens(opts.contextTokens ?? 0)
  const contextWindow = resolveContextWindow(contextTokens, opts.model)
  const request = (tools?: AgentToolDef[], summarize = false) => {
    const prompt = sessionPrompt(getSession(), opts.memory?.list() ?? [], Boolean(opts.appControl),history.findLast(m=>m.role==='user')?.content??'')
    const multi = opts.multiAgent && !opts.toolsOverride
      ? uiText('ai.agentCoordinationIsEnabledDelegateIndependentSub')
      : ''
    const system = prompt + multi + (summarize
      ? uiText('ai.toolTurnsExhaustedBrieflySummarizeProgressFailur')
      : '')
    const overhead = estimateTokens(system) + (tools?.length ? estimateTokens(JSON.stringify(tools)) : 0) + 16
    const fitted = fitHistory(history, overhead, contextWindow)
    opts.onContext?.(fitted.usage)
    const outbound = [{ role: 'system' as const, content: clean(system) }, ...fitted.messages]
    opts.onOutbound?.(outbound)
    return opts.callLlm({
      provider: opts.provider,
      apiKey: opts.apiKey,
      model: opts.model,
      reasoningEffort: opts.reasoningEffort,
      messages: outbound,
      tools,
    }, opts.onPreview ? text => {
      if (!opts.isAborted() && getSession()?.id === trackedSessionId) opts.onPreview?.(clean(text))
    } : undefined).then(response=>{
      checkActive()
      if (response.usage) opts.onUsage?.(response.usage)
      if (response.toolCalls.length) opts.onPreview?.('')
      const summary=response.displayReasoning ?? response.reasoning
      if(summary?.trim())opts.onReasoning?.(clean(summary).slice(0,16000))
      return {...response,content:clean(response.content)}
    })
  }

  for (let round = 0; round < maxTurns; round++) {
    checkActive()
    const connected = getSession()?.state === 'connected'
    const sessionTools = connected ? SESSION_TOOLS : undefined
    const baseTools = sessionTools || opts.memory || opts.appControl
      ? [...(sessionTools ?? []), ...(opts.memory ? MEMORY_TOOLS : []), ...(opts.appControl ? APP_CONTROL_TOOLS : [])]
      : undefined
    const tools = opts.toolsOverride ?? (opts.multiAgent && baseTools ? [...baseTools, DELEGATE_TOOL] : baseTools)
    const res = await request(tools)
    checkActive()
    if (!res.toolCalls.length) {
      if (!res.content.trim()) throw new Error(uiText('ai.noTextOrToolCallReturnedCheck'))
      return { content: res.content, steps, rounds: round }
    }
    for (const call of res.toolCalls) {
      if (!tools?.some(tool => tool.name === call.name)) throw new Error(uiText('ai.toolUnavailableForThisSession') + call.name)
    }
    opts.onRound?.(round + 1, false)
    history.push({
      role: 'assistant',
      content: res.content || '',
      reasoning: res.reasoning,
      providerItems: res.providerItems,
      toolCalls: res.toolCalls,
    })

    for (const requested of res.toolCalls) {
      checkActive()
      // Bind a relative removal path before approval, even if the SFTP pane navigates later.
      const args = requested.arguments
      const base = getSession()?.path
      const call = requested.name === 'manage_ops' && args?.action === 'sftp_action' && args.sftpOp === 'remove'
        && base && typeof args.path === 'string' && args.path.trim()
        ? { ...requested, arguments: { ...args, path: paths.join(base, args.path.trim()) } }
        : requested
      const meta = describeToolCall(call)
      const editing = call.name==='write_file' || call.name==='edit_file'
      const originHost = getSession()?.host
      const production = originHost?.production === true
      const needsApproval = actionNeedsApproval({
        risk: meta.risk,
        editing,
        production,
        permission: opts.permission ?? 'ask',
        interactive: call.name === 'send_terminal_input',
        source: 'ai',
      })
      const step: AgentStepRecord = {
        id: id(),
        call: editing ? {...call,arguments:{path:clean(meta.detail)}} : call,
        label: meta.label,
        detail: clean(meta.detail),
        risk: meta.risk,
        reason: productionApprovalReason(production, meta.reason),
        hostName: originHost?.name,
        production,
        source: 'ai',
        recoverability: inferToolRecoverability(call),
        state: needsApproval && !editing ? 'awaiting' : 'running',
      }
      steps.push(step)
      opts.onStepUpdate([...steps])

      const started = Date.now()
      let draft:EditPreview | undefined
      const origin=getSession()
      if (editing) {
        try {
          if (origin?.state!=='connected' || origin.localShellId) throw new Error(uiText('ai.connectToASessionWithSftpFirst'))
          if (typeof call.arguments.path!=='string' || !call.arguments.path) throw new Error(uiText('ai.missingFilePath'))
          const path=aiFilePath(paths.join(origin.path,call.arguments.path))
          draft=await sessionEdits(origin).preview({...call,arguments:{...call.arguments,path}})
          if (clean(draft.patch)!==draft.patch) throw new Error(uiText('ai.blockedAFileDiffContainingSensitiveData'))
          step.detail=path
          step.preview=draft
          step.state='awaiting'
        } catch (error) {
          if (draft && origin) await Promise.resolve(sessionEdits(origin).discard(draft.id)).catch(()=>{})
          step.state='error'
          step.output=clean(errorMessage(error))
          step.durationMs=Date.now()-started
          opts.onStepUpdate([...steps])
          opts.onAudit?.(call.name,step.detail,'error',step.durationMs)
          history.push({role:'tool', toolCallId:call.id,toolName:call.name,content:'Error: '+step.output})
          continue
        }
      }
      if (needsApproval) {
        let ok=false
        try {
          checkActive()
          if (editing) opts.onStepUpdate([...steps])
          const approved = await opts.confirmStep(step)
          checkActive()
          if (editing && origin!==getSession()) throw new Error(uiText('ai.sessionChangedNoFileWasWritten'))
          ok=approved
        } finally {
          delete step.preview
          if (!ok && draft && origin) await Promise.resolve(sessionEdits(origin).discard(draft.id)).catch(()=>{})
        }
        if (!ok) {
          step.state = 'denied'
          step.output = uiText('ai.userCanceledThisAction')
          step.durationMs = Date.now() - started
          opts.onStepUpdate([...steps])
          opts.onAudit?.(call.name, meta.detail, 'denied', step.durationMs)
          history.push({
            role: 'tool',
            toolCallId: call.id,
            toolName: call.name,
            content: 'User denied execution of this tool call. Do not retry the exact same action without asking.',
          })
          continue
        }
        step.state = 'running'
        opts.onStepUpdate([...steps])
      }

      const callFingerprint = `${call.name}:${JSON.stringify(call.arguments || {})}`
      const repeatCount = (seenCalls.get(callFingerprint) || 0) + 1
      seenCalls.set(callFingerprint, repeatCount)

      try {
        const session = getSession()
        const isMemoryTool = Boolean(MEMORY_TOOL_NAMES.includes(call.name) && opts.memory)
        const isAppControlTool = Boolean(APP_CONTROL_TOOL_NAMES.includes(call.name) && opts.appControl)
        if (!isMemoryTool && !isAppControlTool && session?.state !== 'connected') throw new Error(uiText('ai.sshSessionDisconnected'))
        let mainRecordedAudit = false
        const applyEdit = async (edit:EditPreview) => {
          if (!session!.demo && typeof window !== 'undefined' && window.astra) {
            const committed = await sessionEdits(session!).commit(edit.id)
            const undoKey = committed?.undoId ?? edit.id
            mainRecordedAudit = true
            step.undo = { key: undoKey, sessionId: session!.id, path: edit.path, created: committed?.created ?? edit.created }
            return uiText('ai.writtenAndVerified') + edit.path
          }
          let beforeText: string | undefined
          let created = edit.created
          try {
            const current = await session!.read(edit.path)
            beforeText = current.text
            created = false
          } catch {
            created = true
          }
          await sessionEdits(session!).commit(edit.id)
          step.undo={key:edit.id,sessionId:session!.id,path:edit.path,created}
          opts.onBackup?.({
            sessionId: session!.id,
            hostName: session!.host.name,
            path: edit.path,
            created,
            beforeText,
            key: edit.id,
          })
          return uiText('ai.writtenAndVerified')+edit.path
        }
        const rawOutput = draft ? await applyEdit(draft) : call.name === 'delegate_task'
          ? await runDelegatedTask(opts, call, tools, commandTimeoutMs)
          : isMemoryTool
            ? executeMemoryTool(opts.memory!, call.name, call.arguments || {})
            : isAppControlTool
              ? await executeAppControlTool(opts.appControl!, call)
              : await executeToolOnSession(session!, call, commandTimeoutMs)
        if (isAppControlTool && call.name === 'manage_connections' && ['switch_tab', 'connect', 'close_tab', 'disconnect'].includes(String(call.arguments?.action || ''))) {
          trackedSessionId = getSession()?.id
        }
        if (isAppControlTool && call.name === 'manage_ops' && call.arguments?.action === 'sftp_action') {
          const fsUndo = opts.appControl?.takeLastFsUndo?.()
          if (fsUndo) step.fsUndo = fsUndo
          const sftpOp = String(call.arguments?.sftpOp || '')
          if (!session?.demo && typeof window !== 'undefined' && window.astra?.aiFileAction && ['mkdir', 'rename', 'chmod', 'remove'].includes(sftpOp)) {
            mainRecordedAudit = true
          }
        }
        const output=clean(rawOutput)
        step.state = 'done'
        step.output = output
        step.durationMs = Date.now() - started
        opts.onStepUpdate([...steps])
        const undoReason = call.name === 'run_command' || call.name === 'send_terminal_input'
          ? uiText('undo.notReversibleShell')
          : call.name === 'manage_ops' && call.arguments?.action === 'sftp_action' && ['compress', 'extract'].includes(String(call.arguments?.sftpOp || ''))
            ? uiText('undo.notReversibleArchive')
            : meta.risk === 'safe'
              ? uiText('undo.notReversibleReadOnly')
              : undefined
        opts.onAudit?.(call.name, meta.detail, 'ok', step.durationMs, {
          mainRecorded: mainRecordedAudit,
          undoReason,
          backupId: step.undo?.key,
          undoKind: step.undo ? 'file-edit' : undefined,
        })
        const repeatNote =
          repeatCount >= 2
            ? uiText('ai.systemIdenticalArgumentsWereUsed') + repeatCount + uiText('ai.timesStopRepeatingThisCallMoveOn')
            : ''
        history.push({
          role: 'tool',
          toolCallId: call.id,
          toolName: call.name,
          content: (output.length <= 24000 ? output : output.slice(0, 24000) + uiText('ai.outputTruncated')) + repeatNote,
        })
      } catch (e) {
        const msg = clean(errorMessage(e))
        step.state = 'error'
        step.output = msg
        step.durationMs = Date.now() - started
        opts.onStepUpdate([...steps])
        opts.onAudit?.(call.name, meta.detail, 'error', step.durationMs)
        history.push({
          role: 'tool',
          toolCallId: call.id,
          toolName: call.name,
          content: `Error: ${msg}${call.name === 'run_command' && /超时|timed out|timeout/i.test(msg) ? ' ' + uiLabel(COMMAND_TIMEOUT_NOTE) : ''}${repeatCount >= 2 ? ' (Repeated failure; stop retrying this exact call and explain the issue to the user.)' : ''}`,
        })
      }
    }
  }

  checkActive()
  opts.onRound?.(maxTurns, true)
  // The wrap-up is read-only and is not added to the original tool transcript.
  // A failed summary must not lose completed operations or cause them to be replayed.
  let content = ''
  try {
    const summary = await request(undefined, true)
    if (!summary.toolCalls.length) content = summary.content.trim()
  } catch {
    // The local progress report below is also available offline.
  }
  checkActive()
  if (!content) {
    const completed = steps.filter(step => step.state === 'done').length
    content = uiText('ai.couldNotGenerateASummaryCompleted') + completed + uiText('ai.operationsAcross') + steps.length + uiText('ai.requestsSeeTheRecordsAbove')
  }
  return { content, steps, rounds: maxTurns, pausedAtLimit: true, resumeHistory: history }
}

// Sub-agents never delegate further. With full auto permission they get the
// same tools as the parent (minus delegate_task); otherwise they are read-only.
const READ_ONLY_SUBAGENT_TOOLS = ['get_server_context', 'list_files', 'read_file']

async function runDelegatedTask(parent: RunAgentOptions, call: AgentToolCall, tools: AgentToolDef[] | undefined, commandTimeoutMs: number): Promise<string> {
  const args = call.arguments || {}
  const task = String(args.task || '').trim()
  if (!task) throw new Error(uiText('ai.missingTaskParameter'))
  if (!tools?.some(tool => tool.name === 'delegate_task')) throw new Error(uiText('ai.agentCoordinationIsOffForThisSession'))
  const role = typeof args.role === 'string' && args.role.trim() ? args.role.trim().slice(0, 40) : uiText('ai.subagent')
  const fullPower = parent.permission === 'auto'
  const subTools = tools.filter(tool => tool.name !== 'delegate_task' && (fullPower || READ_ONLY_SUBAGENT_TOOLS.includes(tool.name)))
  if (!subTools.length) throw new Error(uiText('ai.noToolsAvailableToTheSubagent'))
  const result = await runAgentLoop({
    ...parent,
    history: [{ role: 'user', content: uiText('ai.youAreP0CompleteThisIndependentTask', role, task) }],
    toolsOverride: subTools,
    multiAgent: false,
    maxTurns: SUBAGENT_MAX_TURNS,
    commandTimeoutSeconds: commandTimeoutMs / 1000,
    permission: fullPower ? 'auto' : parent.permission,
    confirmStep: async () => false,
    onStepUpdate: () => {},
    onRound: undefined,
    onReasoning: undefined,
    onPreview: undefined,
    onAudit: undefined,
  })
  return `[${role}] ${result.content}`
}

async function executeToolOnSession(session: Session, call: AgentToolCall, commandTimeoutMs = DEFAULT_COMMAND_TIMEOUT_SECONDS * 1000): Promise<string> {
  const args = call.arguments || {}
  switch (call.name) {
    case 'get_server_context': {
      const m = session.latest
      const screen = session.readScreen(40)
      const lines = [
        `Host: ${session.host.name} (${session.host.user}@${session.host.address}:${session.host.port})`,
        `Environment: ${session.demo ? 'DEMO_SIMULATED (in-memory mock shell, NOT a real server)' : 'REAL_SSH_SERVER'}`,
        `OS: ${m?.os || session.host.os} | Kernel: ${m?.kernel || 'unknown'}`,
        `Current SFTP Path: ${session.path}`,
      ]
      if (m) {
        lines.push(
          `CPU: ${m.cpu.toFixed(1)}% (${m.cores} cores) | Load: ${m.load}`,
          `Memory: ${formatBytes(m.memory, 2)} / ${formatBytes(m.memoryTotal)} (${((m.memory / Math.max(1, m.memoryTotal)) * 100).toFixed(1)}%)`,
          `Disk (/): ${formatBytes(m.disk)} / ${formatBytes(m.diskTotal)} (${((m.disk / Math.max(1, m.diskTotal)) * 100).toFixed(1)}%)`,
          `Latency: ${m.latency} ms`,
        )
      }
      if (screen.text) {
        lines.push('--- Terminal Screen (last 40 lines) ---', screen.text)
      }
      return lines.join('\n')
    }
    case 'get_metric_history':
      return metricHistory(session.metrics,args.samples,!!session.demo)
    case 'run_command': {
      const command = String(args.command || '').trim()
      if (!command) throw new Error(uiText('ai.missingCommandParameter'))
      if (session.demo && /^(ssh|sshpass|scp|sftp)\b/.test(command)) {
        throw new Error(uiText('ai.thisIsALocalDemoSshCommands'))
      }
      const res = await session.execCommand(command, commandTimeoutMs)
      const parts: string[] = [`exitCode: ${res.exitCode ?? 0}`]
      if (res.stdout.trim()) parts.push(res.stdout.trim())
      if (res.stderr.trim()) parts.push('[stderr]\n' + res.stderr.trim())
      return parts.join('\n')
    }
    case 'send_terminal_input': {
      const text = String(args.text || '')
      if (!text) throw new Error(uiText('ai.missingTextParameter'))
      const execute = args.execute !== false
      session.sendRaw(text, execute)
      return execute ? uiText('ai.sentToTerminalAndExecutedP0', text) : uiText('ai.insertedWithoutPressingEnterP0', text)
    }
    case 'list_files': {
      const rawPath = String(args.path || '.')
      const targetPath = rawPath === '.' ? session.path : paths.join(session.path, rawPath)
      const listing = session.demo
        ? session.demo.list(targetPath)
        : await window.astra!.list(session.id, targetPath)
      const summary = listing.files
        .slice(0, 120)
        .map(f => `${f.type === 'dir' ? 'd' : '-'} ${f.name}${f.type === 'dir' ? '/' : ` (${formatBytes(f.size)})`}`)
        .join('\n')
      return `Path: ${listing.path} (${listing.files.length} entries)\n${summary}`
    }
    case 'read_file': {
      const rawPath = String(args.path || '')
      if (!rawPath) throw new Error(uiText('ai.missingPathParameter'))
      const fullPath = paths.join(session.path, rawPath)
      if(sensitiveFile(fullPath))throw new Error(uiText('ai.automaticAccessToKeysAndSensitiveConfiguration'))
      aiFilePath(fullPath)
      if (!session.demo && typeof window!=='undefined') return window.astra!.llmReadText(session.id,fullPath)
      return (await session.read(fullPath)).text
    }
    default:
      throw new Error(uiText('ai.unknownTool') + call.name)
  }
}
