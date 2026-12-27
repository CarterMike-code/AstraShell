import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  prepareImageAttachment,
  prepareTextAttachment,
  stripAttachmentPayloads,
} from '../src/core/ai-attachments'
import { FsUndoStore } from '../src/core/ai-edits'
import { t } from '../src/core/i18n'
import { completeLlm } from '../src/core/llm-protocol'
import type { LlmProtocol } from '../src/core/llm-types'
import type { FileAction } from '../src/core/types'
import { dispatchMcp, type McpProgressNotification } from '../electron/mcp'

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
const TINY_PNG_URL = `data:image/png;base64,${TINY_PNG_B64}`

test('R7 attachments validate MIME/size, block sensitive files, redact tokens, and strip payloads', () => {
  assert.throws(() => prepareImageAttachment({ name: '.env', mimeType: 'image/png', size: 100, dataUrl: TINY_PNG_URL }), /敏感/)
  assert.throws(() => prepareImageAttachment({ name: 'bad.gif', mimeType: 'image/gif', size: 100, dataUrl: 'data:image/gif;base64,AAAA' }), /PNG/)
  assert.throws(() => prepareImageAttachment({ name: 'big.png', mimeType: 'image/png', size: 3 * 1024 * 1024, dataUrl: TINY_PNG_URL }), /2 MB/)

  const img = prepareImageAttachment({ name: 'screen.png', mimeType: 'image/png', size: 120, dataUrl: TINY_PNG_URL })
  assert.equal(img.kind, 'image')
  assert.equal(img.dataUrl, TINY_PNG_URL)

  assert.throws(() => prepareTextAttachment({ name: 'id_rsa', size: 20, text: 'hello' }), /敏感/)
  assert.throws(() => prepareTextAttachment({ name: 'bin.dat', size: 20, text: 'abc\0def' }), /二进制/)
  const log = prepareTextAttachment({ name: 'nginx.log', size: 80, text: 'Authorization: Bearer secret_tok_99999999999999' }, 'secret_tok_99999999999999')
  assert.equal(log.kind, 'text')
  assert.ok(!log.text!.includes('secret_tok_99999999999999'))

  const stripped = stripAttachmentPayloads([img, log])!
  assert.equal(stripped.length, 2)
  assert.equal(stripped[0].dataUrl, undefined)
  assert.equal(stripped[1].text, undefined)
})

test('R7 multimodal attachments serialize natively across all 4 LLM protocols', async () => {
  const img = prepareImageAttachment({ name: 'err.png', mimeType: 'image/png', size: 96, dataUrl: TINY_PNG_URL })
  const log = prepareTextAttachment({ name: 'app.log', size: 24, text: 'ERROR 502 bad gateway' })

  const protocols: { protocol: LlmProtocol; baseUrl: string; mockResponse: unknown; check: (body: Record<string, unknown>) => void }[] = [
    {
      protocol: 'openai-chat',
      baseUrl: 'https://example.test/v1',
      mockResponse: { choices: [{ message: { content: 'ok' } }] },
      check: body => {
        const msgs = body.messages as Array<{ role: string; content: unknown }>
        const user = msgs.find(m => m.role === 'user')!
        assert.ok(Array.isArray(user.content))
        assert.ok((user.content as Array<{ type: string }>).some(p => p.type === 'image_url'))
        const textPart = (user.content as Array<{ type: string; text?: string }>).find(p => p.type === 'text')
        assert.ok(textPart?.text?.includes('ERROR 502 bad gateway'))
      },
    },
    {
      protocol: 'openai-responses',
      baseUrl: 'https://example.test/v1',
      mockResponse: { output_text: 'ok', output: [] },
      check: body => {
        const input = body.input as Array<{ role: string; content: unknown }>
        const user = input.find(m => m.role === 'user')!
        assert.ok(Array.isArray(user.content))
        assert.ok((user.content as Array<{ type: string }>).some(p => p.type === 'input_image'))
      },
    },
    {
      protocol: 'anthropic-messages',
      baseUrl: 'https://example.test/v1',
      mockResponse: { content: [{ type: 'text', text: 'ok' }] },
      check: body => {
        const msgs = body.messages as Array<{ role: string; content: Array<{ type: string; source?: { data: string } }> }>
        const imgBlock = msgs[0].content.find(b => b.type === 'image')
        assert.equal(imgBlock?.source?.data, TINY_PNG_B64)
      },
    },
    {
      protocol: 'google-gemini',
      baseUrl: 'https://example.test/v1beta',
      mockResponse: { candidates: [{ content: { parts: [{ text: 'ok' }] } }] },
      check: body => {
        const contents = body.contents as Array<{ parts: Array<{ inlineData?: { mimeType: string; data: string } }> }>
        const inline = contents[0].parts.find(p => p.inlineData)
        assert.equal(inline?.inlineData?.mimeType, 'image/png')
        assert.equal(inline?.inlineData?.data, TINY_PNG_B64)
      },
    },
  ]

  for (const item of protocols) {
    let capturedBody: Record<string, unknown> | null = null
    const mockFetch: typeof fetch = async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body || '{}'))
      return new Response(JSON.stringify(item.mockResponse), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const res = await completeLlm({
      provider: { id: 'p', name: 'P', protocol: item.protocol, baseUrl: item.baseUrl, models: ['m'] },
      model: 'm',
      messages: [{ role: 'user', content: 'diagnose', attachments: [img, log] }],
    }, mockFetch)
    assert.equal(res.content, 'ok')
    assert.ok(capturedBody)
    item.check(capturedBody!)
  }
})

test('R7 FsUndoStore records and cleanly reverses mkdir, rename, and chmod with bounded capacity', async () => {
  const store = new FsUndoStore()
  const applied: FileAction[] = []
  const change = async (a: FileAction) => { applied.push(a) }

  const mk = store.record({ sessionId: 's1', op: 'mkdir', path: '/srv/newdir' })
  const rn = store.record({ sessionId: 's1', op: 'rename', path: '/srv/a.conf', target: '/srv/b.conf' })
  const ch = store.record({ sessionId: 's1', op: 'chmod', path: '/srv/run.sh', previousMode: 0o644 })

  await store.undo(mk.key, change)
  await store.undo(rn.key, change)
  await store.undo(ch.key, change)

  assert.deepEqual(applied, [
    { op: 'remove', path: '/srv/newdir', directory: true, recursive: false },
    { op: 'rename', path: '/srv/b.conf', target: '/srv/a.conf' },
    { op: 'chmod', path: '/srv/run.sh', mode: 0o644 },
  ])
  await assert.rejects(() => store.undo(mk.key, change), /失效/)

  const keys: string[] = []
  for (let i = 0; i < 10; i++) keys.push(store.record({ sessionId: 's1', op: 'mkdir', path: `/tmp/d${i}` }).key)
  assert.equal(store.get(keys[0]), undefined)
  assert.equal(store.get(keys[1]), undefined)
  assert.ok(store.get(keys[9]))
})

test('R7 MCP tools/call with _meta.progressToken emits notifications/progress start and completion', async () => {
  const events: McpProgressNotification[] = []
  const reply = await dispatchMcp({
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: {
      name: 'astrashell_status',
      arguments: {},
      _meta: { progressToken: 'tok-42' },
    },
  }, async () => ({ running: true }), note => events.push(note))

  assert.ok(reply && 'result' in reply)
  assert.equal(events.length, 2)
  assert.equal(events[0].method, 'notifications/progress')
  assert.equal(events[0].params.progressToken, 'tok-42')
  assert.equal(events[0].params.progress, 0)
  assert.equal(events[1].params.progress, 1)
})

test('R7 deep English i18n and Quake/attachment/progress wiring checks', () => {
  assert.equal(t('en-US', 'settings.quake'), 'Global Quake Hotkey')
  assert.equal(t('en-US', 'ext.sandboxTitle'), 'Declarative Extensions & AI Skill Sandbox (Zero Code Execution)')
  assert.equal(t('en-US', 'runbook.title'), 'Fleet Ops & Runbook')
  assert.equal(t('en-US', 'drawer.colName'), 'Name')
  assert.equal(t('en-US', 'monitor.topMemory'), 'Top 10 Memory')
  assert.equal(t('en-US', 'ai.attach'), 'Attach image or log')

  const mainSrc = readFileSync('electron/main.ts', 'utf8')
  const agentApiSrc = readFileSync('electron/agent-api.ts', 'utf8')
  const aiSrc = readFileSync('src/components/AiAssistant.tsx', 'utf8')
  assert.ok(mainSrc.includes("handle('window:quake'"))
  assert.ok(mainSrc.includes('globalShortcut.unregisterAll'))
  assert.ok(agentApiSrc.includes("this.broadcast('progress'"))
  assert.ok(aiSrc.includes('prepareImageAttachment'))
  assert.ok(aiSrc.includes('sessionFsUndos'))
})
