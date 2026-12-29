import test from 'node:test'
import assert from 'node:assert/strict'
import { runAgentLoop, type RunAgentOptions } from '../src/core/ai-agent.ts'
import { setUiLocale } from '../src/core/ui-text.ts'

// Capture the exact system prompt the built-in assistant sends to the model,
// in both UI languages, and pin the human-friendly communication rules.
// This is a prompt regression test with a fake model - it does not measure
// real model behaviour.
async function captureSystemPrompt(locale: 'zh-CN' | 'en-US'): Promise<string> {
  setUiLocale(locale)
  let system = ''
  const opts: RunAgentOptions = {
    provider: { id: 'test', name: 'Test', protocol: 'openai-chat', baseUrl: 'http://192.0.2.1/v1', models: ['test'] },
    model: 'test',
    history: [{ role: 'user', content: 'example question' }],
    getSession: () => undefined,
    permission: 'ask',
    confirmStep: async () => false,
    onStepUpdate: () => {},
    isAborted: () => false,
    callLlm: async req => {
      system = req.messages[0].content as string
      return { content: 'ok', toolCalls: [] }
    },
  }
  await runAgentLoop(opts)
  assert.ok(system.length > 0)
  return system
}

test('zh system prompt teaches plain, friendly communication', async () => {
  const system = await captureSystemPrompt('zh-CN')
  // New communication principles are present.
  for (const phrase of [
    '没有运维经验的普通电脑用户',
    '懂技术的朋友',
    '先回答用户真正关心的事',
    '能一句话说清就一句话',
    '点哪里、选什么、填什么',
    '换一种更简单的说法重新解释',
    '优先推荐最适合他的那一种',
    '不要每次结尾都机械地问',
    '不要刻意讨好、不要官腔、不要说教',
    '明确要专业分析时，给完整的技术细节',
    '只是问方法时，只讲方法，不要擅自改他的配置',
    '内存还剩一半',
  ]) {
    assert.ok(system.includes(phrase), `missing zh principle: ${phrase}`)
  }
  // The old forced report template is gone.
  for (const phrase of ['先用加粗给出核心结论', '**结论：', '将关键指标、风险点与下一步操作用加粗']) {
    assert.equal(system.includes(phrase), false, `old template still present: ${phrase}`)
  }
  // Safety and approval constraints survive, in plain words.
  for (const phrase of [
    '绝不索要、读取或保存密码、私钥、令牌',
    '写操作/高危操作受权限与确认机制保护',
    '用户拒绝的操作不得重试',
    '没验证过的事不要说已经验证',
    '不要承诺绝对安全',
    '备用登录方式',
    '不要关闭当前窗口',
  ]) {
    assert.ok(system.includes(phrase), `missing zh safety constraint: ${phrase}`)
  }
})

test('en system prompt teaches plain, friendly communication', async () => {
  const system = await captureSystemPrompt('en-US')
  for (const phrase of [
    'no operations experience',
    'knowledgeable friend sitting next to them',
    'Answer what they actually care about first',
    'If one sentence is enough, use one sentence',
    'what to click, select and fill in',
    'explain it again in simpler words',
    'recommend the one that suits them best',
    'Do not mechanically end every reply',
    'Do not flatter, sound bureaucratic, or lecture',
    'explicitly ask for a professional analysis, give the full technical detail',
    'do not change their configuration on your own',
    'about half the memory is still free',
  ]) {
    assert.ok(system.includes(phrase), `missing en principle: ${phrase}`)
  }
  for (const phrase of ['lead with a bold conclusion', 'Highlight key metrics, risks and next steps']) {
    assert.equal(system.includes(phrase), false, `old template still present: ${phrase}`)
  }
  for (const phrase of [
    'Never request, read or store passwords, private keys or tokens',
    'Writes and high-risk operations are subject to permissions and confirmation',
    'Never retry a denied action',
    'never claim something is verified when it is not',
    'never promise absolute safety',
    'backup way to log in',
    'not to close the current window',
  ]) {
    assert.ok(system.includes(phrase), `missing en safety constraint: ${phrase}`)
  }
  setUiLocale('zh-CN')
})
