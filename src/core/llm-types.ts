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
  { value: 'auto', get label() { return uiText('默认') }, get hint() { return uiText('跟随模型，不附加思考参数') } },
  { value: 'off', get label() { return uiText('关闭') }, get hint() { return uiText('请求关闭思考，需模型支持') } },
  { value: 'minimal', get label() { return uiText('极低') }, get hint() { return uiText('以快速响应为主') } },
  { value: 'low', get label() { return uiText('低') }, get hint() { return uiText('适合简单查询') } },
  { value: 'medium', get label() { return uiText('中') }, get hint() { return uiText('适合日常排查') } },
  { value: 'high', get label() { return uiText('高') }, get hint() { return uiText('适合多步诊断') } },
  { value: 'xhigh', get label() { return uiText('超高') }, get hint() { return uiText('可能更慢并消耗更多额度') } },
  { value: 'max', get label() { return uiText('最高') }, get hint() { return uiText('仅部分模型支持，可能大幅增加用量') } },
] as const
export type ReasoningEffort = (typeof REASONING_EFFORT_OPTIONS)[number]['value']

export function effortLabel(effort?: ReasoningEffort) {
  return REASONING_EFFORT_OPTIONS.find(option => option.value === effort)?.label ?? uiText('默认')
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
    get hint() { return uiText('platform.deepseek.com · 支持工具调用与推理') },
  },
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'o4-mini'],
    region: 'global',
    get hint() { return uiText('platform.openai.com · 官方 Chat Completions') },
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com/v1',
    models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
    region: 'global',
    get hint() { return uiText('console.anthropic.com · 原生 Messages 协议') },
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    protocol: 'google-gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    region: 'global',
    get hint() { return uiText('aistudio.google.com · 原生 Gemini 协议') },
  },
  {
    id: 'siliconflow',
    get name() { return uiText('硅基流动 SiliconFlow') },
    protocol: 'openai-chat',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct'],
    region: 'cn',
    get hint() { return uiText('cloud.siliconflow.cn · 国内高速开源模型聚合') },
  },
  {
    id: 'dashscope',
    get name() { return uiText('阿里云百炼') },
    protocol: 'openai-chat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-max', 'qwen-plus', 'qwen-coder-plus'],
    region: 'cn',
    get hint() { return uiText('bailian.console.aliyun.com · 通义千问兼容接口') },
  },
  {
    id: 'volcengine',
    get name() { return uiText('火山方舟 (豆包)') },
    protocol: 'openai-chat',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-seed-1-6-250615', 'deepseek-v3-250324'],
    region: 'cn',
    get hint() { return uiText('console.volcengine.com/ark · 支持推理接入点 ID') },
  },
  {
    id: 'moonshot',
    name: 'Kimi (Moonshot)',
    protocol: 'openai-chat',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['kimi-k2-0711-preview', 'moonshot-v1-32k'],
    region: 'cn',
    get hint() { return uiText('platform.moonshot.cn · 长上下文与工具调用') },
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai-chat',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: ['anthropic/claude-sonnet-4', 'openai/gpt-4.1', 'google/gemini-2.5-pro'],
    region: 'global',
    get hint() { return uiText('openrouter.ai · 单密钥聚合全球模型') },
  },
  {
    id: 'ollama',
    get name() { return uiText('Ollama 本地模型') },
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    models: ['qwen2.5-coder:7b', 'llama3.1:8b'],
    region: 'local',
    keyOptional: true,
    get hint() { return uiText('本机 11434 端口 · 无需填写 API 密钥') },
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
