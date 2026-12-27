import { uiText } from './ui-text'
import {
  REASONING_EFFORT_OPTIONS, type LlmProviderConfig, type ReasoningEffort,
} from './llm-types'

// A custom gateway can use arbitrary model aliases. Only select a vendor extension
// for its own endpoint or an explicitly selected provider preset.
function dialect(provider: LlmProviderConfig, model: string) {
  const name = model.toLowerCase()
  const host = new URL(provider.baseUrl).hostname
  const isDeepSeek = provider.builtin === 'deepseek' || host === 'api.deepseek.com'
  if (provider.protocol === 'openai-chat') {
    if (isDeepSeek) return 'deepseek'
    if (provider.builtin === 'openrouter' || host === 'openrouter.ai') return 'openrouter'
    if ((provider.builtin === 'dashscope' || /(^|\.)((dashscope[\w-]*|maas)\.)aliyuncs\.com$/.test(host))
      && /(^|\/)qwen/.test(name)) return 'dashscope'
    return 'chat'
  }
  if (provider.protocol === 'openai-responses') return isDeepSeek ? 'deepseek-responses' : 'responses'
  if (provider.protocol === 'google-gemini') {
    return /gemini-(?:[3-9]\b|helium)/.test(name) ? 'gemini-level' : 'gemini-budget'
  }
  if (isDeepSeek) return 'deepseek-messages'
  if (/(?:opus|sonnet|haiku|fable|mythos)[-.](?:4[-.][6-9]\b|[5-9]\b)/.test(name)) return 'adaptive'
  return 'budget'
}

export function effortOptions(provider: LlmProviderConfig, model: string) {
  const name = model.toLowerCase()
  const modes = (...levels: ReasoningEffort[]) =>
    REASONING_EFFORT_OPTIONS.filter(option => option.value === 'auto' || levels.includes(option.value))
  switch (dialect(provider, model)) {
    case 'deepseek':
    case 'deepseek-responses':
    case 'deepseek-messages':
      return modes('off', 'low', 'high', 'max')
    case 'openrouter':
      return modes('off', 'minimal', 'low', 'medium', 'high', 'xhigh')
    case 'adaptive':
      return REASONING_EFFORT_OPTIONS.filter(({ value }) => {
        if (value === 'minimal') return false
        if (value === 'xhigh') return !/4[-.]6\b/.test(name)
        if (value === 'off') return !/fable|mythos/.test(name)
        return true
      })
    case 'gemini-level':
      if (/gemini-3-pro/.test(name)) return modes('low', 'high')
      if (/gemini-helium/.test(name)) return modes('minimal', 'low', 'medium', 'high', 'xhigh')
      if (/gemini-4-(?:neon|hydrogen)/.test(name)) return modes('low', 'medium', 'high', 'xhigh')
      if (/flash/.test(name)) return modes('minimal', 'low', 'medium', 'high')
      return modes('low', 'medium', 'high')
    case 'gemini-budget':
      if (/gemini-2\.5-pro/.test(name)) return modes('low', 'medium', 'high', 'xhigh')
      return modes('off', 'low', 'medium', 'high', 'xhigh')
    case 'budget':
    case 'dashscope':
      return modes('off', 'low', 'medium', 'high', 'xhigh')
    default:
      return REASONING_EFFORT_OPTIONS
  }
}

const budgets = { low: 2048, medium: 8192, high: 16384, xhigh: 24576 }

export function reasoningFields(provider: LlmProviderConfig, model: string, effort: ReasoningEffort = 'auto'): Record<string, unknown> {
  if (effort === 'auto') return {}
  if (!effortOptions(provider, model).some(option => option.value === effort)) {
    throw new Error(uiText('reasoning.thisModelDoesNotSupportThatReasoning'))
  }
  const off = effort === 'off'
  const value = off ? 'none' : effort
  const thinking = { type: off ? 'disabled' : 'enabled' }
  const budget = off || effort === 'minimal' || effort === 'max' ? 0 : budgets[effort]
  switch (dialect(provider, model)) {
    case 'chat':
      return { reasoning_effort: value }
    case 'openrouter':
    case 'responses':
    case 'deepseek-responses':
      return { reasoning: { effort: value } }
    case 'deepseek':
      return off ? { thinking } : { thinking, reasoning_effort: value }
    case 'deepseek-messages':
      return off ? { thinking } : { thinking, output_config: { effort: value } }
    case 'dashscope':
      return off ? { enable_thinking: false } : { enable_thinking: true, thinking_budget: budget }
    case 'adaptive':
      return off ? { thinking } : { thinking: { type: 'adaptive' }, output_config: { effort: value } }
    case 'budget':
      return off ? { thinking } : {
        thinking: { type: 'enabled', budget_tokens: budget }, max_tokens: budget + 4096,
      }
    case 'gemini-level':
      return { generationConfig: { thinkingConfig: { thinkingLevel: value.toUpperCase() } } }
    case 'gemini-budget':
      return { generationConfig: { thinkingConfig: { thinkingBudget: budget } } }
  }
}
