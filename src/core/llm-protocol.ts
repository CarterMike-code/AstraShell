import { uiText } from './ui-text'
import type {
  AgentToolCall,
  AgentToolDef,
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmMessage,
  LlmProviderConfig,
} from './llm-types'
import { readCompletionStream } from './ai-stream'
import { parseImageDataUrl } from './ai-attachments'
import { reasoningFields } from './reasoning'
import { redactForChat } from './privacy'

type FetchLike = typeof globalThis.fetch

const trimSlash = (url: string) => url.trim().replace(/\/+$/, '')

class ApiHttpError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
  ) {
    super(uiText('error.apiRequestFailedP0P1', status, detail))
  }
}

function safeJsonParse(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
  if (typeof raw !== 'string' || !raw.trim()) throw new Error(uiText('demo.missingToolArgumentsCallStopped'))
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch { /* never print invalid arguments */ }
  throw new Error(uiText('demo.toolArgumentsMustBeAValidJson'))
}

export function splitThinkTags(raw: string): { content: string; reasoning: string } {
  if (!/<think>/i.test(raw)) return { content: raw, reasoning: '' }
  const thoughts: string[] = []
  const cleaned = raw.replace(/<think>([\s\S]*?)<\/think>/gi, (_m, inner: string) => {
    if (inner.trim()) thoughts.push(inner.trim())
    return ''
  })
  return { content: cleaned.replace(/<think>[\s\S]*$/i,'').trim(), reasoning: thoughts.join('\n\n') }
}

async function parseHttpResponse(res: Response,key=''): Promise<Record<string, unknown>> {
  const text = await res.text()
  let json: Record<string, unknown> | null = null
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object') json = parsed as Record<string, unknown>
  } catch {
    // non-json error body
  }
  if (!res.ok) {
    const errObj = (json?.error && typeof json.error === 'object' ? json.error : null) as Record<string, unknown> | null
    const detail =
      (typeof errObj?.message === 'string' && errObj.message) ||
      (typeof json?.error === 'string' && json.error) ||
      (typeof json?.message === 'string' && json.message) ||
      text.slice(0, 280) ||
      `HTTP ${res.status}`
    throw new ApiHttpError(res.status, redactForChat(detail,key).slice(0,500))
  }
  if (!json) throw new Error(uiText('demo.nonJsonApiResponse'))
  return json
}

export async function fetchAvailableModels(
  provider: Pick<LlmProviderConfig, 'protocol' | 'baseUrl'>,
  apiKey = '',
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<string[]> {
  const base = trimSlash(provider.baseUrl)
  const key = apiKey.trim()

  if (provider.protocol === 'google-gemini') {
    const headers: Record<string, string> = {}
    if (key) headers['x-goog-api-key'] = key
    const url = base.endsWith('/models') ? base : `${base}/models`
    const json = await parseHttpResponse(await fetchFn(url, { method: 'GET', headers, signal, redirect:'error' }),key)
    const list = Array.isArray(json.models) ? json.models : []
    return list
      .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
      .filter(m => {
        const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : null
        return !methods || methods.includes('generateContent')
      })
      .map(m => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean)
  }

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (provider.protocol === 'anthropic-messages') {
    if (key) headers['x-api-key'] = key
    headers['anthropic-version'] = '2023-06-01'
  } else if (key) {
    headers.Authorization = `Bearer ${key}`
  }

  const url = base.endsWith('/models') ? base : `${base}/models`
  const json = await parseHttpResponse(await fetchFn(url, { method: 'GET', headers, signal, redirect:'error' }),key)
  const list = Array.isArray(json.data) ? json.data : Array.isArray(json.models) ? json.models : []
  const ids = list
    .map(item =>
      typeof item === 'string'
        ? item
        : item && typeof item === 'object'
          ? String((item as Record<string, unknown>).id || (item as Record<string, unknown>).name || '')
          : '',
    )
    .map(s => s.trim())
    .filter(Boolean)
  return [...new Set(ids)]
}

export async function completeLlm(
  req: LlmCompletionRequest,
  fetchFn: FetchLike = fetch,
  signal?: AbortSignal,
  publish?: (text: string) => void,
): Promise<LlmCompletionResponse> {
  switch (req.provider.protocol) {
    case 'openai-chat':
      return completeOpenAiChat(req, fetchFn, signal, publish)
    case 'openai-responses':
      return completeOpenAiResponses(req, fetchFn, signal, publish)
    case 'anthropic-messages':
      return completeAnthropic(req, fetchFn, signal, publish)
    case 'google-gemini':
      return completeGemini(req, fetchFn, signal, publish)
    default:
      throw new Error(uiText('demo.unsupportedApiProtocol'))
  }
}

function attachmentTextNote(m: LlmMessage): string {
  const texts = (m.attachments ?? [])
    .filter(a => a.kind === 'text' && typeof a.text === 'string' && a.text.length > 0)
    .map(a => uiText('error.attachmentP0P1', a.name, a.text))
  if (!texts.length) return m.content
  return [m.content, ...texts].filter(Boolean).join('\n\n')
}

function buildOpenAiChatMessages(messages: LlmMessage[]) {
  return messages.map(m => {
    if (m.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: m.toolCallId || 'call_0',
        content: m.content,
      }
    }
    if (m.role === 'assistant' && m.toolCalls?.length) {
      return {
        role: 'assistant',
        content: m.content || null,
        ...(m.reasoning !== undefined ? { reasoning_content: m.reasoning } : {}),
        tool_calls: m.toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments ?? {}) },
        })),
      }
    }
    if (m.role === 'user' && m.attachments?.length) {
      const textBody = attachmentTextNote(m)
      const images = m.attachments.filter(a => a.kind === 'image' && a.dataUrl && parseImageDataUrl(a.dataUrl))
      if (images.length) {
        return {
          role: 'user',
          content: [
            ...(textBody ? [{ type: 'text', text: textBody }] : []),
            ...images.map(img => ({ type: 'image_url', image_url: { url: img.dataUrl! } })),
          ],
        }
      }
      return { role: 'user', content: textBody }
    }
    return { role: m.role, content: m.content }
  })
}

async function postCompletion(
  req: LlmCompletionRequest,
  url: string,
  headers: Record<string, string>,
  fields: Record<string, unknown>,
  fetchFn: FetchLike,
  signal?: AbortSignal,
  publish?: (text: string) => void,
) {
  const gemini = req.provider.protocol === 'google-gemini'
  if (publish) {
    headers.Accept = 'text/event-stream, application/json'
    if (gemini) url = url.replace(/:generateContent$/,':streamGenerateContent?alt=sse')
  }
  const body = { ...fields, ...(publish && !gemini ? {stream:true} : {}), ...reasoningFields(req.provider, req.model, req.reasoningEffort) }
  try {
    const key = req.apiKey?.trim() || ''
    const res = await fetchFn(url, { method: 'POST', headers, body: JSON.stringify(body), signal, redirect:'error' })
    const data = res.ok && publish && /^text\/event-stream\b/i.test(res.headers.get('content-type') || '')
      ? await readCompletionStream(res, req.provider.protocol, publish, signal, key)
      : await parseHttpResponse(res,key)
    signal?.throwIfAborted()
    // A compromised gateway must not smuggle our own key into the renderer,
    // a tool call, provider continuation or saved transcript.
    if (key && JSON.stringify(data).includes(key.length < 6 ? JSON.stringify(key) : JSON.stringify(key).slice(1,-1))) throw new Error(uiText('demo.blockedAModelResponseContainingCredentials'))
    return data
  } catch (err) {
    // Never silently remove a requested effort, retry an unrelated error, or double bill.
    if (req.reasoningEffort && req.reasoningEffort !== 'auto' && err instanceof ApiHttpError &&
        [400, 422].includes(err.status) && /reasoning(?!_content)|effort|thinking|budget_tokens|思考强度/i.test(err.detail)) {
      throw new Error(uiText('demo.theApiRejectedTheseReasoningSettingsChoose') + err.message)
    }
    throw err
  }
}

function tokenUsage(raw: unknown) {
  if (!raw || typeof raw !== 'object') return undefined
  const usage = raw as Record<string,unknown>
  const count = (n:unknown)=>typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined
  const inputTokens = count(usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokenCount)
  const outputTokens = count(usage.output_tokens ?? usage.completion_tokens ?? usage.candidatesTokenCount)
  return inputTokens != null || outputTokens != null ? {inputTokens,outputTokens} : undefined
}

function providerItems(items: unknown[]): Record<string, unknown>[] {
  return items.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
}

async function completeOpenAiChat(
  req: LlmCompletionRequest,
  fetchFn: FetchLike,
  signal?: AbortSignal,
  publish?: (text: string) => void,
): Promise<LlmCompletionResponse> {
  const base = trimSlash(req.provider.baseUrl)
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (req.apiKey?.trim()) headers.Authorization = `Bearer ${req.apiKey.trim()}`

  const body: Record<string, unknown> = {
    model: req.model,
    messages: buildOpenAiChatMessages(req.messages),
  }
  if (req.temperature !== undefined && (!req.reasoningEffort || req.reasoningEffort === 'auto')) {
    body.temperature = req.temperature
  }
  if (req.tools?.length) {
    body.tools = req.tools.map((t: AgentToolDef) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }))
  }
  const json = await postCompletion(req, url, headers, body, fetchFn, signal, publish)

  const choices = Array.isArray(json.choices) ? json.choices : []
  const first = (choices[0] as Record<string, unknown> | undefined)?.message as Record<string, unknown> | undefined
  if (!first) throw new Error(uiText('demo.noValidChoicesInTheModelResponse'))

  const rawContent = first.content
  const joinedContent =
    typeof rawContent === 'string'
      ? rawContent
      : Array.isArray(rawContent)
        ? rawContent
            .map(part => (part && typeof part === 'object' ? String((part as Record<string, unknown>).text || '') : ''))
            .join('')
        : ''

  const { content, reasoning: inline } = splitThinkTags(joinedContent)
  // Some compatible providers require this exact field on tool follow-ups.
  const reasoning = typeof first.reasoning_content === 'string' ? first.reasoning_content : undefined

  const rawCalls = Array.isArray(first.tool_calls) ? first.tool_calls : []
  const toolCalls: AgentToolCall[] = rawCalls
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .map((c, idx) => {
      const fn = (c.function || {}) as Record<string, unknown>
      return {
        id: String(c.id || `call_${idx}`),
        name: String(fn.name || ''),
        arguments: safeJsonParse(fn.arguments),
      }
    })
    .filter(c => Boolean(c.name))

  return {
    content,
    reasoning,
    displayReasoning: inline || undefined,
    toolCalls,
    model: typeof json.model === 'string' ? json.model : req.model,
    usage: tokenUsage(json.usage),
  }
}

async function completeOpenAiResponses(
  req: LlmCompletionRequest,
  fetchFn: FetchLike,
  signal?: AbortSignal,
  publish?: (text: string) => void,
): Promise<LlmCompletionResponse> {
  const base = trimSlash(req.provider.baseUrl)
  const url = base.endsWith('/responses') ? base : `${base}/responses`
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (req.apiKey?.trim()) headers.Authorization = `Bearer ${req.apiKey.trim()}`

  const systemParts = req.messages.filter(m => m.role === 'system').map(m => m.content)
  const input: Array<Record<string, unknown>> = []
  for (const m of req.messages) {
    if (m.role === 'system') continue
    if (m.role === 'user') {
      if (m.attachments?.length) {
        const textBody = attachmentTextNote(m)
        const images = m.attachments.filter(a => a.kind === 'image' && a.dataUrl && parseImageDataUrl(a.dataUrl))
        if (images.length) {
          input.push({
            role: 'user',
            content: [
              ...(textBody ? [{ type: 'input_text', text: textBody }] : []),
              ...images.map(img => ({ type: 'input_image', image_url: img.dataUrl! })),
            ],
          })
        } else {
          input.push({ role: 'user', content: textBody })
        }
      } else {
        input.push({ role: 'user', content: m.content })
      }
    } else if (m.role === 'assistant') {
      if (m.providerItems?.length) {
        input.push(...m.providerItems)
        continue
      }
      if (m.content) input.push({ role: 'assistant', content: m.content })
      for (const tc of m.toolCalls ?? []) {
        input.push({
          type: 'function_call',
          call_id: tc.id,
          name: tc.name,
          arguments: JSON.stringify(tc.arguments ?? {}),
        })
      }
    } else if (m.role === 'tool') {
      input.push({
        type: 'function_call_output',
        call_id: m.toolCallId || 'call_0',
        output: m.content,
      })
    }
  }

  const body: Record<string, unknown> = { model: req.model, input }
  if (systemParts.length) body.instructions = systemParts.join('\n\n')
  if (req.tools?.length) {
    body.tools = req.tools.map(t => ({
      type: 'function',
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }))
  }
  const json = await postCompletion(req, url, headers, body, fetchFn, signal, publish)

  const output = Array.isArray(json.output) ? json.output : []
  const textParts: string[] = []
  const reasoningParts: string[] = []
  const toolCalls: AgentToolCall[] = []

  if (typeof json.output_text === 'string' && json.output_text) {
    textParts.push(json.output_text)
  }

  for (const item of output) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (rec.type === 'reasoning' && Array.isArray(rec.summary)) {
      for (const s of rec.summary) {
        if (s && typeof s === 'object' && typeof (s as Record<string, unknown>).text === 'string') {
          reasoningParts.push(String((s as Record<string, unknown>).text))
        }
      }
    } else if (rec.type === 'message' && !json.output_text && Array.isArray(rec.content)) {
      for (const part of rec.content) {
        if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
          textParts.push(String((part as Record<string, unknown>).text))
        }
      }
    } else if (rec.type === 'function_call') {
      const name = String(rec.name || '')
      if (name) {
        toolCalls.push({
          id: String(rec.call_id || rec.id || `call_${toolCalls.length}`),
          name,
          arguments: safeJsonParse(rec.arguments),
        })
      }
    }
  }

  return {
    content: textParts.join('\n').trim(),
    providerItems: providerItems(output),
    usage: tokenUsage(json.usage),
    reasoning: reasoningParts.join('\n\n').trim() || undefined,
    toolCalls,
    model: typeof json.model === 'string' ? json.model : req.model,
  }
}

async function completeAnthropic(
  req: LlmCompletionRequest,
  fetchFn: FetchLike,
  signal?: AbortSignal,
  publish?: (text: string) => void,
): Promise<LlmCompletionResponse> {
  const base = trimSlash(req.provider.baseUrl)
  const url = base.endsWith('/messages') ? base : `${base}/messages`
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
  }
  if (req.apiKey?.trim()) headers['x-api-key'] = req.apiKey.trim()

  const system = req.messages
    .filter(m => m.role === 'system')
    .map(m => m.content)
    .join('\n\n')

  const buildMessages = () => {
    const anthMessages: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = []
    for (const m of req.messages) {
      if (m.role === 'system') continue
      if (m.role === 'user') {
        const blocks: Array<Record<string, unknown>> = []
        const textBody = attachmentTextNote(m)
        if (textBody) blocks.push({ type: 'text', text: textBody })
        for (const att of m.attachments ?? []) {
          if (att.kind === 'image' && att.dataUrl) {
            const parsed = parseImageDataUrl(att.dataUrl)
            if (parsed) blocks.push({ type: 'image', source: { type: 'base64', media_type: parsed.mimeType, data: parsed.base64 } })
          }
        }
        if (!blocks.length) blocks.push({ type: 'text', text: '' })
        anthMessages.push({ role: 'user', content: blocks })
      } else if (m.role === 'assistant') {
        const blocks: Array<Record<string, unknown>> = []
        if (m.providerItems?.length) {
          anthMessages.push({ role: 'assistant', content: m.providerItems })
          continue
        }
        if (m.content) blocks.push({ type: 'text', text: m.content })
        for (const tc of m.toolCalls ?? []) {
          blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments ?? {} })
        }
        if (blocks.length) anthMessages.push({ role: 'assistant', content: blocks })
      } else if (m.role === 'tool') {
        const block = { type: 'tool_result', tool_use_id: m.toolCallId || 'call_0', content: m.content }
        const prev = anthMessages.at(-1)
        if (prev && prev.role === 'user' && prev.content.every(b => b.type === 'tool_result')) {
          prev.content.push(block)
        } else {
          anthMessages.push({ role: 'user', content: [block] })
        }
      }
    }
    return anthMessages
  }

  const body: Record<string, unknown> = {
    model: req.model,
    max_tokens: req.reasoningEffort && !['auto', 'off'].includes(req.reasoningEffort) ? 16384 : 4096,
    messages: buildMessages(),
  }
  if (system) body.system = system
  if (req.tools?.length) {
    body.tools = req.tools.map(t => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }))
  }
  const json = await postCompletion(req, url, headers, body, fetchFn, signal, publish)

  const blocks = Array.isArray(json.content) ? json.content : []
  const texts: string[] = []
  const thoughts: string[] = []
  const toolCalls: AgentToolCall[] = []
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue
    const rec = b as Record<string, unknown>
    if (rec.type === 'thinking' && typeof rec.thinking === 'string') {
      thoughts.push(rec.thinking)
    }
    if (rec.type === 'text' && typeof rec.text === 'string') texts.push(rec.text)
    if (rec.type === 'tool_use' && typeof rec.name === 'string') {
      toolCalls.push({
        id: String(rec.id || `toolu_${toolCalls.length}`),
        name: rec.name,
        arguments: safeJsonParse(rec.input),
      })
    }
  }
  return {
    content: texts.join('\n').trim(),
    reasoning: thoughts.join('\n\n').trim() || undefined,
    providerItems: providerItems(blocks),
    usage: tokenUsage(json.usage),
    toolCalls,
    model: typeof json.model === 'string' ? json.model : req.model,
  }
}

async function completeGemini(
  req: LlmCompletionRequest,
  fetchFn: FetchLike,
  signal?: AbortSignal,
  publish?: (text: string) => void,
): Promise<LlmCompletionResponse> {
  const base = trimSlash(req.provider.baseUrl)
  const modelId = req.model.replace(/^models\//, '')
  const prefix = base.endsWith('/models') ? base : `${base}/models`
  const url = `${prefix}/${encodeURIComponent(modelId)}:generateContent`
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (req.apiKey?.trim()) headers['x-goog-api-key'] = req.apiKey.trim()

  const system = req.messages
    .filter(m => m.role === 'system')
    .map(m => m.content)
    .join('\n\n')

  const callIds = new Map<string, string>()
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = []
  for (const m of req.messages) {
    if (m.role === 'system') continue
    if (m.role === 'user') {
      const parts: Array<Record<string, unknown>> = []
      const textBody = attachmentTextNote(m)
      if (textBody) parts.push({ text: textBody })
      for (const att of m.attachments ?? []) {
        if (att.kind === 'image' && att.dataUrl) {
          const parsed = parseImageDataUrl(att.dataUrl)
          if (parsed) parts.push({ inlineData: { mimeType: parsed.mimeType, data: parsed.base64 } })
        }
      }
      if (!parts.length) parts.push({ text: '' })
      contents.push({ role: 'user', parts })
    } else if (m.role === 'assistant') {
      for (const tc of m.toolCalls ?? []) {
        if (tc.providerCallId) callIds.set(tc.id, tc.providerCallId)
      }
      if (m.providerItems?.length) {
        contents.push({ role: 'model', parts: m.providerItems })
        continue
      }
      const parts: Array<Record<string, unknown>> = []
      if (m.content) parts.push({ text: m.content })
      for (const tc of m.toolCalls ?? []) {
        parts.push({
          functionCall: { name: tc.name, args: tc.arguments ?? {} },
        })
      }
      if (parts.length) contents.push({ role: 'model', parts })
    } else if (m.role === 'tool') {
      const part = {
        functionResponse: {
          id: callIds.get(m.toolCallId || ''),
          name: m.toolName || 'tool',
          response: { output: m.content },
        },
      }
      const prev = contents.at(-1)
      if (prev && prev.role === 'user' && prev.parts.every(p => 'functionResponse' in p)) {
        prev.parts.push(part)
      } else {
        contents.push({ role: 'user', parts: [part] })
      }
    }
  }

  const body: Record<string, unknown> = { contents }
  if (system) body.systemInstruction = { parts: [{ text: system }] }
  if (req.tools?.length) {
    body.tools = [{
      functionDeclarations: req.tools.map(t => ({
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      })),
    }]
  }
  const json = await postCompletion(req, url, headers, body, fetchFn, signal, publish)

  const candidates = Array.isArray(json.candidates) ? json.candidates : []
  const contentObj = (candidates[0] as Record<string, unknown> | undefined)?.content as Record<string, unknown> | undefined
  const parts = Array.isArray(contentObj?.parts) ? contentObj.parts : []
  const texts: string[] = []
  const thoughts: string[] = []
  const toolCalls: AgentToolCall[] = []

  for (const p of parts) {
    if (!p || typeof p !== 'object') continue
    const rec = p as Record<string, unknown>
    if (rec.thought === true && typeof rec.text === 'string') {
      thoughts.push(rec.text)
      continue
    }
    if (typeof rec.text === 'string') texts.push(rec.text)
    if (rec.functionCall && typeof rec.functionCall === 'object') {
      const fc = rec.functionCall as Record<string, unknown>
      if (typeof fc.name === 'string') {
        toolCalls.push({
          id: `gem_${toolCalls.length}_${Date.now()}`,
          name: fc.name,
          arguments: safeJsonParse(fc.args),
          providerCallId: typeof fc.id === 'string' ? fc.id : undefined,
        })
      }
    }
  }

  return {
    content: texts.join('\n').trim(),
    reasoning: thoughts.join('\n\n').trim() || undefined,
    toolCalls,
    providerItems: providerItems(parts),
    usage: tokenUsage(json.usageMetadata),
    model: req.model,
  }
}
