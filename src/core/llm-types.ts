import { uiText } from './ui-text'
export type LlmProtocol =
  | 'openai-chat'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'google-gemini'

export const PROTOCOL_LABELS: Record<LlmProtocol, string> = {
  'openai-chat': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
  'google-gemini': 'Google Gemini',
}

export const REASONING_EFFORT_OPTIONS = [
  { value: 'auto', get label() { return uiText('chrome.default') }, get hint() { return uiText('llm.useTheModelDefaultWithoutReasoningParameters') } },
  { value: 'off', get label() { return uiText('palette.close') }, get hint() { return uiText('llm.requestReasoningOffIfSupported') } },
  { value: 'minimal', get label() { return uiText('llm.minimal') }, get hint() { return uiText('llm.prioritizeResponseSpeed') } },
  { value: 'low', get label() { return uiText('llm.low') }, get hint() { return uiText('llm.forSimpleQuestions') } },
  { value: 'medium', get label() { return uiText('llm.medium') }, get hint() { return uiText('llm.forRoutineTroubleshooting') } },
  { value: 'high', get label() { return uiText('llm.high') }, get hint() { return uiText('llm.forMultiStepDiagnostics') } },
  { value: 'xhigh', get label() { return uiText('llm.extraHigh') }, get hint() { return uiText('llm.mayBeSlowerAndConsumeMoreQuota') } },
  { value: 'max', get label() { return uiText('llm.maximum') }, get hint() { return uiText('llm.limitedModelSupportMaySignificantlyIncreaseUsage') } },
] as const
export type ReasoningEffort = (typeof REASONING_EFFORT_OPTIONS)[number]['value']

export function effortLabel(effort?: ReasoningEffort) {
  return REASONING_EFFORT_OPTIONS.find(option => option.value === effort)?.label ?? uiText('chrome.default')
}

export interface LlmProviderConfig {
  id: string
  name: string
  protocol: LlmProtocol
  baseUrl: string
  models: string[]
  builtin?: string
  hasKey?: boolean
}

export interface LlmProviderInput extends LlmProviderConfig {
  apiKey?: string
}

export interface ThirdPartyPreset {
  id: string
  name: string
  protocol: LlmProtocol
  baseUrl: string
  models: string[]
  region: 'cn' | 'global' | 'local'
  keyOptional?: boolean
  hint: string
}

export const THIRD_PARTY_PRESETS: ThirdPartyPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    region: 'cn',
    get hint() { return uiText('llm.platformDeepseekComToolCallsAndReasoning') },
  },
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'o4-mini'],
    region: 'global',
    get hint() { return uiText('llm.platformOpenaiComChatCompletions') },
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com/v1',
    models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
    region: 'global',
    get hint() { return uiText('llm.consoleAnthropicComNativeMessagesApi') },
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    protocol: 'google-gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    region: 'global',
    get hint() { return uiText('llm.aistudioGoogleComNativeGeminiApi') },
  },
  {
    id: 'siliconflow',
    get name() { return uiText('llm.siliconflow') },
    protocol: 'openai-chat',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct'],
    region: 'cn',
    get hint() { return uiText('llm.cloudSiliconflowCnHostedOpenModels') },
  },
  {
    id: 'dashscope',
    get name() { return uiText('llm.alibabaCloudModelStudio') },
    protocol: 'openai-chat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-max', 'qwen-plus', 'qwen-coder-plus'],
    region: 'cn',
    get hint() { return uiText('llm.bailianConsoleAliyunComQwenCompatibleApi') },
  },
  {
    id: 'volcengine',
    get name() { return uiText('llm.volcengineArkDoubao') },
    protocol: 'openai-chat',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-seed-1-6-250615', 'deepseek-v3-250324'],
    region: 'cn',
    get hint() { return uiText('llm.consoleVolcengineComArkInferenceEndpointIds') },
  },
  {
    id: 'moonshot',
    name: 'Kimi (Moonshot)',
    protocol: 'openai-chat',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['kimi-k2-0711-preview', 'moonshot-v1-32k'],
    region: 'cn',
    get hint() { return uiText('llm.platformMoonshotCnLongContextAndTool') },
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai-chat',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: ['anthropic/claude-sonnet-4', 'openai/gpt-4.1', 'google/gemini-2.5-pro'],
    region: 'global',
    get hint() { return uiText('llm.openrouterAiMultipleModelsWithOneKey') },
  },
  {
    id: 'ollama',
    get name() { return uiText('llm.ollamaLocal') },
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    models: ['qwen2.5-coder:7b', 'llama3.1:8b'],
    region: 'local',
    keyOptional: true,
    get hint() { return uiText('llm.localPort11434NoApiKeyNeeded') },
  },
]

export const validProviderId = (value: string) => /^[a-z][a-z0-9-_]{1,47}$/.test(value)

export function validBaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim())
    return !parsed.username && !parsed.password && !parsed.search && !parsed.hash && (parsed.protocol === 'https:' || parsed.protocol === 'http:')
  } catch {
    return false
  }
}

export interface AgentToolDef {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface AgentToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
  providerCallId?: string
}

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool'

export interface LlmAttachment {
  id: string
  kind: 'image' | 'text'
  name: string
  mimeType: string
  size: number
  dataUrl?: string
  text?: string
}

export interface LlmMessage {
  role: ChatRole
  content: string
  attachments?: LlmAttachment[]
  reasoning?: string
  // Original signed provider blocks remain in memory for the current tool sequence only.
  providerItems?: Record<string, unknown>[]
  toolCalls?: AgentToolCall[]
  toolCallId?: string
  toolName?: string
}

export interface LlmCompletionRequest {
  provider: LlmProviderConfig
  apiKey?: string
  model: string
  messages: LlmMessage[]
  tools?: AgentToolDef[]
  temperature?: number
  reasoningEffort?: ReasoningEffort
}

export interface LlmCompletionResponse {
  content: string
  /** Transient display text, never a tool follow-up field. */
  displayReasoning?: string
  reasoning?: string
  providerItems?: Record<string, unknown>[]
  toolCalls: AgentToolCall[]
  model?: string
  usage?: { inputTokens?: number; outputTokens?: number }
}

export interface ChatTurnItem {
  id: string
  scope?: string
  role: 'user' | 'assistant'
  content: string
  attachments?: LlmAttachment[]
  reasoning?: string
  time: number
  model?: string
  effort?: ReasoningEffort
  error?: string
  rounds?: number
  maxTurns?: number
  summarizing?: boolean
  pausedAtLimit?: boolean
  usage?: { inputTokens?: number; outputTokens?: number; requests: number }
  /** Latest context usage reported by the agent loop (estimated tokens). */
  context?: { used: number; limit: number; dropped: number }
  steps?: AgentStepRecord[]
}

export interface AgentStepRecord {
  id: string
  call: AgentToolCall
  preview?: import('./ai-edits').EditPreview
  undo?: { key:string; sessionId:string; path:string; created:boolean }
  fsUndo?: import('./ai-edits').FsUndoEntry
  label: string
  detail: string
  risk: 'safe' | 'caution' | 'danger'
  reason?: string
  hostName?: string
  production?: boolean
  source?: 'ai' | 'mcp'
  recoverability?: import('./ai-types').ApprovalRecoverability
  state: 'running' | 'awaiting' | 'done' | 'denied' | 'error' | 'stopped'
  output?: string
  durationMs?: number
}

export interface AiContextSnapshot {
  time: number
  model: string
  hostName?: string
  messages: Array<{ role: string; content: string; attachments?: string[] }>
}
