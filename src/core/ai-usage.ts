// Local-only token usage and cost estimation tracker. Zero telemetry, zero external calls.

export interface ModelPrice {
  /** USD per 1M input tokens */
  inputPerMillion: number
  /** USD per 1M output tokens */
  outputPerMillion: number
}

export interface UsageSample {
  time: number
  providerId: string
  model: string
  sessionId?: string
  promptTokens: number
  completionTokens: number
  estimatedUsd: number
}

export interface UsageSummary {
  requests: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  estimatedUsd: number
  byModel: Record<string, { requests: number; promptTokens: number; completionTokens: number; estimatedUsd: number }>
}

const DEFAULT_PRICES: Array<[RegExp, ModelPrice]> = [
  [/gpt-5|gpt-4o(?!-mini)/i, { inputPerMillion: 2.5, outputPerMillion: 10 }],
  [/gpt-4o-mini|gpt-4\.1-mini/i, { inputPerMillion: 0.15, outputPerMillion: 0.6 }],
  [/claude-3\.5|claude-3\.7|claude-sonnet|claude-4/i, { inputPerMillion: 3, outputPerMillion: 15 }],
  [/claude-haiku/i, { inputPerMillion: 0.8, outputPerMillion: 4 }],
  [/gemini.*flash/i, { inputPerMillion: 0.1, outputPerMillion: 0.4 }],
  [/gemini.*pro/i, { inputPerMillion: 1.25, outputPerMillion: 5 }],
  [/deepseek-reasoner|deepseek-r1/i, { inputPerMillion: 0.55, outputPerMillion: 2.19 }],
  [/deepseek/i, { inputPerMillion: 0.27, outputPerMillion: 1.1 }],
  [/ollama|local|llama|qwen|mistral/i, { inputPerMillion: 0, outputPerMillion: 0 }],
]

export function estimateCostUsd(model: string, promptTokens: number, completionTokens: number, customPrices?: Record<string, ModelPrice>): number {
  const pIn = Math.max(0, Number(promptTokens) || 0)
  const pOut = Math.max(0, Number(completionTokens) || 0)
  const exact = customPrices?.[model]
  const matched = exact ?? DEFAULT_PRICES.find(([re]) => re.test(model))?.[1]
  if (!matched) return 0
  return Number(((pIn * matched.inputPerMillion + pOut * matched.outputPerMillion) / 1_000_000).toFixed(6))
}

export class AiUsageTracker {
  private samples: UsageSample[] = []
  constructor(private maxSamples = 1000, private customPrices: Record<string, ModelPrice> = {}) {}

  record(input: { providerId: string; model: string; sessionId?: string; promptTokens: number; completionTokens: number; time?: number }): UsageSample {
    const promptTokens = Math.max(0, Math.trunc(Number(input.promptTokens) || 0))
    const completionTokens = Math.max(0, Math.trunc(Number(input.completionTokens) || 0))
    const sample: UsageSample = {
      time: input.time ?? Date.now(),
      providerId: input.providerId,
      model: input.model,
      sessionId: input.sessionId,
      promptTokens,
      completionTokens,
      estimatedUsd: estimateCostUsd(input.model, promptTokens, completionTokens, this.customPrices),
    }
    this.samples.push(sample)
    if (this.samples.length > this.maxSamples) this.samples.splice(0, this.samples.length - this.maxSamples)
    return sample
  }

  summarize(filter?: { sessionId?: string; since?: number }): UsageSummary {
    const byModel: UsageSummary['byModel'] = Object.create(null)
    let requests = 0, promptTokens = 0, completionTokens = 0, estimatedUsd = 0
    for (const s of this.samples) {
      if (filter?.sessionId && s.sessionId !== filter.sessionId) continue
      if (filter?.since && s.time < filter.since) continue
      requests++
      promptTokens += s.promptTokens
      completionTokens += s.completionTokens
      estimatedUsd += s.estimatedUsd
      const bucket = byModel[s.model] ?? (byModel[s.model] = { requests: 0, promptTokens: 0, completionTokens: 0, estimatedUsd: 0 })
      bucket.requests++
      bucket.promptTokens += s.promptTokens
      bucket.completionTokens += s.completionTokens
      bucket.estimatedUsd = Number((bucket.estimatedUsd + s.estimatedUsd).toFixed(6))
    }
    return {
      requests,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens,
      estimatedUsd: Number(estimatedUsd.toFixed(6)),
      byModel,
    }
  }

  clear() { this.samples = [] }
}
