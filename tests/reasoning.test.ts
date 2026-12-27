import { test } from 'node:test'
import assert from 'node:assert/strict'
import { completeLlm } from '../src/core/llm-protocol.ts'
import type { LlmCompletionRequest, LlmProtocol, ReasoningEffort } from '../src/core/llm-types.ts'

function request(protocol: LlmProtocol, reasoningEffort: ReasoningEffort, model = 'test', baseUrl = 'https://relay.example/v1'): LlmCompletionRequest {
  return { model, reasoningEffort, provider: { id: 'custom', name: 'Test', protocol, baseUrl, models: [model] },
    messages: [{ role: 'user', content: 'hello' }] }
}

async function payload(req: LlmCompletionRequest) {
  let body
  await completeLlm(req, async (_url, init) => {
    body = JSON.parse(String(init?.body))
    return Response.json({ choices: [{ message: { content: 'ok' } }], output_text: 'ok',
      content: [{ type: 'text', text: 'ok' }], candidates: [{ content: { parts: [{ text: 'ok' }] } }] })
  })
  return body as unknown as Record<string, any>
}

test('Chat sends the exact selected effort and Responses uses reasoning.effort without a required summary', async () => {
  for (const level of ['auto', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const) {
    const value = level === 'off' ? 'none' : level === 'auto' ? undefined : level
    const chat = await payload(request('openai-chat', level))
    assert.equal(chat.reasoning_effort, value)
    assert.equal(chat.reasoning, undefined)
    assert.equal(chat.temperature, undefined)
    const responses = await payload(request('openai-responses', level))
    assert.deepEqual(responses.reasoning, value ? { effort: value } : undefined)
    assert.equal(responses.reasoning_effort, undefined)
  }
})

test('native provider formats match the endpoint and do not hijack custom Chat model aliases', async () => {
  const native = (base: string, effort: ReasoningEffort) => payload(request('openai-chat', effort, 'test', base))
  const ds = await native('https://api.deepseek.com/v1', 'max')
  assert.deepEqual(ds.thinking, { type: 'enabled' })
  assert.equal(ds.reasoning_effort, 'max')
  const off = await native('https://api.deepseek.com/v1', 'off')
  assert.deepEqual(off.thinking, { type: 'disabled' })
  assert.equal(off.reasoning_effort, undefined)
  const ali = await payload(request('openai-chat', 'medium', 'qwen3.5-plus', 'https://dashscope.aliyuncs.com/compatible-mode/v1'))
  assert.equal(ali.enable_thinking, true)
  assert.equal(ali.thinking_budget, 8192)
  assert.equal(ali.reasoning_effort, undefined)
  const router = await native('https://openrouter.ai/api/v1', 'high')
  assert.deepEqual(router.reasoning, { effort: 'high' })
  const custom = await payload(request('openai-chat', 'xhigh', 'deepseek-something'))
  assert.equal(custom.reasoning_effort, 'xhigh')
  assert.equal(custom.thinking, undefined)
})

test('Anthropic uses budgets for legacy models and adaptive effort for recent ones', async () => {
  const legacy = await payload(request('anthropic-messages', 'high', 'claude-sonnet-4-20250514'))
  assert.deepEqual(legacy.thinking, { type: 'enabled', budget_tokens: 16384 })
  assert.ok(legacy.max_tokens > legacy.thinking.budget_tokens)
  const modern = await payload(request('anthropic-messages', 'medium', 'claude-sonnet-4-6'))
  assert.deepEqual(modern.thinking, { type: 'adaptive' })
  assert.deepEqual(modern.output_config, { effort: 'medium' })
  assert.deepEqual((await payload(request('anthropic-messages', 'off'))).thinking, { type: 'disabled' })
  assert.equal((await payload(request('anthropic-messages', 'auto'))).thinking, undefined)
})

test('Gemini 2.5 uses a thinking budget and newer models use a level', async () => {
  const cfg = async (model: string, effort: ReasoningEffort) =>
    (await payload(request('google-gemini', effort, model))).generationConfig?.thinkingConfig
  assert.equal((await cfg('gemini-2.5-flash', 'off')).thinkingBudget, 0)
  assert.equal((await cfg('gemini-2.5-pro', 'high')).thinkingBudget, 16384)
  const g3 = await cfg('models/gemini-3-flash-preview', 'medium')
  assert.equal(g3.thinkingLevel, 'MEDIUM')
  assert.equal(g3.thinkingBudget, undefined)
  assert.equal(await cfg('gemini-3.1-pro-preview', 'auto'), undefined)
})

test('unsupported reasoning is explained, never silently retried at another effort or on unrelated errors', async () => {
  for (const protocol of ['openai-chat', 'openai-responses', 'anthropic-messages', 'google-gemini'] as const) {
    for (const [status, message, match] of [
      [400, 'Unsupported reasoning_effort / thinking / thinkingConfig', /思考强度.*默认/],
      [422, 'unsupported tools', /unsupported tools/],
      [401, 'bad key', /401/], [429, 'rate limit', /429/], [500, 'service error', /500/],
    ] as const) {
      let tries = 0
      await assert.rejects(completeLlm(request(protocol, 'high'), async () => {
        tries++
        return Response.json({ error: { message } }, { status })
      }), match)
      assert.equal(tries, 1)
    }
  }
})

test('native signed reasoning, function calls and tool results survive a second request in original order', async () => {
  const responses = [
    { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'opaque' },
    { type: 'function_call', call_id: 'c1', id: 'fc_1', name: 'get_server_context', arguments: '{}' },
  ]
  const anthropic = [
    { type: 'thinking', thinking: ' block 1 ', signature: 'sig1' },
    { type: 'redacted_thinking', data: 'opaque' },
    { type: 'tool_use', id: 'c1', name: 'get_server_context', input: {} },
  ]
  const gemini = [
    { text: 'context', thoughtSignature: 'sig0' },
    { functionCall: { name: 'get_server_context', id: 'c1', args: {} }, thoughtSignature: 'sig1' },
  ]
  for (const protocol of ['openai-responses', 'anthropic-messages', 'google-gemini', 'openai-chat'] as const) {
    const req = request(protocol, 'high')
    const res = await completeLlm(req, async () => Response.json({
      output: responses, content: anthropic, candidates: [{ content: { parts: gemini } }],
      choices: [{ message: { content: '', reasoning_content: '  keep exactly  ', tool_calls: [
        { id: 'c1', type: 'function', function: { name: 'get_server_context', arguments: '{}' } }
      ] } }],
    }))
    req.messages.push({ role: 'assistant', ...res }, { role: 'tool', toolName: 'get_server_context', toolCallId: res.toolCalls[0].id, content: 'ok' })
    const body = await payload(req)
    if (protocol === 'openai-responses') assert.deepEqual(body.input.slice(1, -1), responses)
    if (protocol === 'anthropic-messages') assert.deepEqual(body.messages[1].content, anthropic)
    if (protocol === 'google-gemini') {
      assert.deepEqual(body.contents[1].parts, gemini)
      assert.equal(body.contents[2].parts[0].functionResponse.id, 'c1')
    }
    if (protocol === 'openai-chat') assert.equal(body.messages[1].reasoning_content, '  keep exactly  ')
  }
})

test('#11 Chat separates provider-returned think tags and never replays inline display text as a protocol field',async()=>{
  const req=request('openai-chat','auto')
  const res=await completeLlm(req,async()=>Response.json({choices:[{message:{content:'<think>fixture summary</think>\nvisible response'}}]}))
  assert.equal(res.content,'visible response')
  assert.equal(res.displayReasoning,'fixture summary')
  assert.equal(res.reasoning,undefined)
})

