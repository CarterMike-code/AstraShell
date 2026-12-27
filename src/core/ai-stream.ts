import { uiText } from './ui-text'
import type { LlmProtocol } from './llm-types'
import { redactForChat } from './privacy'

type Row = Record<string, unknown>
const object = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}
const rows = (v: unknown): Row[] => Array.isArray(v) ? v.map(object) : []
const str = (v: unknown) => typeof v === 'string' ? v : ''
const invalid = () => new Error(uiText('demo.invalidModelStreamIncompleteToolRequestsWere'))
const interrupted = () => new Error(uiText('demo.modelStreamEndedUnexpectedlyCheckTheConnection'))
function decode(value: string): Row {
  try {
    const record = JSON.parse(value)
    if (record && typeof record === 'object' && !Array.isArray(record)) return record
  } catch { /* Never expose JSON fragments, tool parameters or provider errors. */ }
  throw invalid()
}
function index(v: unknown) {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= 512) throw invalid()
  return v
}

// Only the visible answer crosses the progress channel. Hold back incomplete
// tags and credentials split across network frames. Full replies are processed
// separately and signed tool continuations are never rendered as streaming text.
export function streamPreview(raw: string, key = '') {
  let text = raw.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').replace(/<t?h?i?n?k?$/i,'')
  if (key) {
    if (key.length > 1024) return ''
    for (let n=Math.min(text.length,key.length); n>0; n--) {
      if (text.endsWith(key.slice(0,n))) { text = text.slice(0,-n); break }
    }
  }
  text = text.replace(/\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AIza)[\w-]*$/i, '')
    .replace(/\b(?:bearer|basic)\s+[\w.+/=_-]*$/i,'')
    .replace(/\b[a-z][a-z\d+.-]*:\/\/[^/\s:@]{1,256}:[^@/\s]*$/i,'')
  return redactForChat(text,key)
}

/** Parse actual SSE records (not fetch chunks). The same bounded reader is
 * used for all four protocols so UTF-8, CRLF, comments and abort agree. */
async function* messages(res: Response, signal?: AbortSignal) {
  if (!res.body) throw interrupted()
  const reader = res.body.getReader()
  const abort = () => { void reader.cancel().catch(()=>{}) }
  const decoder = new TextDecoder('utf-8', {fatal:true})
  let pending = '', event = '', data: string[] = [], bytes = 0
  signal?.addEventListener('abort', abort, {once:true})
  try {
    for (;;) {
      signal?.throwIfAborted()
      const {done, value} = await reader.read()
      signal?.throwIfAborted()
      bytes += value?.length ?? 0
      if (bytes > 8 * 1024 * 1024) throw new Error(uiText('demo.modelStreamExceeded8MbStreamStopped'))
      pending += decoder.decode(value, {stream: !done})
      const lines = pending.split(/\r\n|\n|\r(?!$)/)
      pending = lines.pop() ?? ''
      if (done) lines.push(pending.replace(/\r$/,''), '')
      for (const line of lines) {
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /,''))
        else if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (!line) {
          if (data.length) yield {event, data:data.join('\n')}
          data = []
          event = ''
        }
      }
      if (done) break
    }
  } finally {
    signal?.removeEventListener('abort',abort)
    await reader.cancel().catch(()=>{})
    reader.releaseLock()
  }
}

export async function readCompletionStream(
  response: Response, protocol: LlmProtocol, publish: (text:string)=>void,
  signal?: AbortSignal, apiKey = '',
): Promise<Row> {
  let model = '', answer = '', reasoning = '', last = '', next = 0
  let completed = false, finished = false, usage:Row = {}
  const tools = new Map<number, { id:string; function:{ name:string; arguments:string } }>()
  const blocks:Row[] = []
  const partial = new Map<number, string>()
  const preview = (force = false) => {
    if ((!force && Date.now() < next) || !answer || answer.length > 128_000) return
    const visible = streamPreview(answer, apiKey)
    if (visible && visible !== last) {
      last = visible
      next = Date.now() + 48
      publish(visible)
    }
  }
  for await (const frame of messages(response,signal)) {
    signal?.throwIfAborted()
    if (frame.data.trim() === '[DONE]') {
      if (protocol === 'openai-chat') completed = true
      break
    }
    const obj = decode(frame.data)
    const type = str(obj.type) || frame.event
    if (obj.error || type === 'error' || type === 'response.failed' || type === 'response.incomplete') throw interrupted()
    model = str(obj.model) || model
    if (protocol === 'openai-chat') {
      const choice = rows(obj.choices).find(c => c.index == null || c.index === 0)
      if (obj.usage) usage = object(obj.usage)
      if (!choice) continue
      if (finished) throw invalid()
      const delta = object(choice.delta)
      answer += str(delta.content)
      reasoning += str(delta.reasoning_content)
      for (const item of rows(delta.tool_calls)) {
        const i = index(item.index ?? 0)
        const tool = tools.get(i) ?? { id:'', function:{name:'', arguments:''} }
        if (tool.id && item.id && tool.id !== item.id) throw invalid()
        tool.id ||= str(item.id)
        tool.function.name += str(object(item.function).name)
        tool.function.arguments += str(object(item.function).arguments)
        tools.set(i,tool)
      }
      if (choice.finish_reason) {
        if (!['stop','tool_calls'].includes(str(choice.finish_reason))) throw interrupted()
        finished = true
      }
    } else if (protocol === 'openai-responses') {
      if (type === 'response.output_text.delta') answer += str(obj.delta)
      if (type === 'response.completed') {
        const result = object(obj.response)
        if (result.status && result.status !== 'completed') throw interrupted()
        // The authoritative final output contains signed reasoning items,
        // complete function arguments and call IDs, in provider order.
        if (!Array.isArray(result.output) && !result.output_text) throw invalid()
        preview(true)
        return result
      }
    } else if (protocol === 'anthropic-messages') {
      if (type === 'message_start') {
        model = str(object(obj.message).model)
        usage = object(object(obj.message).usage)
      } else if (type === 'content_block_start') {
        const i = index(obj.index)
        if (blocks.length !== i) throw invalid()
        const block = object(obj.content_block)
        blocks.push(block)
        partial.set(i,'')
        if (block.type === 'text') answer += str(block.text)
      } else if (type === 'content_block_delta') {
        const i = index(obj.index)
        if (!partial.has(i)) throw invalid()
        const block = blocks[i], delta = object(obj.delta)
        if (delta.type === 'text_delta' && block.type === 'text') {
          answer += str(delta.text)
          block.text = str(block.text) + str(delta.text)
        } else if (delta.type === 'thinking_delta') block.thinking = str(block.thinking) + str(delta.thinking)
        else if (delta.type === 'signature_delta') block.signature = str(block.signature) + str(delta.signature)
        else if (delta.type === 'input_json_delta' && block.type === 'tool_use') partial.set(i, partial.get(i)! + str(delta.partial_json))
        else if (block.type === 'tool_use') throw invalid()
      } else if (type === 'content_block_stop') {
        const i = index(obj.index)
        if (!partial.has(i)) throw invalid()
        if (partial.get(i)) blocks[i].input = decode(partial.get(i)!)
        partial.delete(i)
      } else if (type === 'message_delta') {
        const reason = str(object(obj.delta).stop_reason)
        if (reason && !['end_turn','tool_use','stop_sequence'].includes(reason)) throw interrupted()
        usage = {...usage, ...object(obj.usage)}
      } else if (type === 'message_stop') {
        if (partial.size) throw interrupted()
        completed = true
        break
      }
    } else {
      const candidate = rows(obj.candidates).find(c => c.index == null || c.index === 0)
      if (obj.usageMetadata) usage = object(obj.usageMetadata)
      if (!candidate) continue
      if (completed) throw invalid()
      for (const item of rows(object(candidate.content).parts)) {
        if (!item.thought) answer += str(item.text)
        const lastPart = blocks.at(-1)
        if (lastPart && typeof lastPart.text === 'string' && typeof item.text === 'string'
            && !!lastPart.thought === !!item.thought && !lastPart.thoughtSignature && !item.thoughtSignature)
          lastPart.text += item.text
        else blocks.push(item)
      }
      if (candidate.finishReason) {
        if (candidate.finishReason !== 'STOP') throw interrupted()
        completed = true
      }
    }
    preview()
  }
  signal?.throwIfAborted()
  if (!completed && !finished) throw interrupted()
  preview(true)
  if (protocol === 'openai-chat') {
    const tool_calls = [...tools].sort(([a],[b])=>a-b).map(([,call])=>{
      if (!call.function.name) throw invalid()
      decode(call.function.arguments)
      return call
    })
    return {model, usage, choices:[{message:{content:answer, reasoning_content:reasoning || undefined, tool_calls}}]}
  }
  if (protocol === 'anthropic-messages') return {model, usage, content:blocks}
  if (protocol === 'google-gemini') return {usageMetadata:usage, candidates:[{content:{parts:blocks}}]}
  throw interrupted()
}
