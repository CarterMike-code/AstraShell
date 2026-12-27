import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AGENT_CONTEXT_OPTIONS, estimateMessageTokens, estimateTokens, fitHistory, normalizeContextTokens,
  resolveContextWindow, runAgentLoop, type RunAgentOptions,
} from '../src/core/ai-agent.ts'
import { APP_CONTROL_TOOL_NAMES, describeAppControlCall, type AppControlController } from '../src/core/ai-app-control.ts'
import {
  ASTRA_SOFTWARE_GUIDE, containsSecretLike, distillTurnMemory, findSimilarMemory,
  formatMemoriesForPrompt, isTrivialTurn, MEMORY_TOOL_NAMES, parseConsolidatedMemories,
  pruneNoisyMemories, readMemories, type AiMemoryEntry, type MemoryController,
} from '../src/core/ai-memory.ts'
import { parseSample } from '../electron/metrics.ts'
import { parseSystemdServices, validUnitName } from '../src/components/Ops.tsx'
import { buildRemoteSearchCommand, parseRemoteSearchOutput, planBatchRename } from '../src/core/sftp-tools.ts'
import { detectZmodemTrigger, highlightTerminalText, stripAnsi, updateAltScreenState } from '../src/core/highlight.ts'
import { buildContextualSuggestions, resolveInlineGhost } from '../src/core/ai-suggestions.ts'
import { decryptSyncBundle, encryptSyncBundle } from '../src/core/sync-crypto.ts'
import { generateSshKeyPair, readPublicKey, validKeyFileName } from '../electron/local-ssh.ts'
import { detectLocalShells } from '../electron/local-shell.ts'
import { CredentialStore, type SecretCipher } from '../electron/credential-store.ts'
import type { LlmMessage } from '../src/core/llm-types.ts'

test('token estimate counts CJK characters and other text separately', () => {
  assert.equal(estimateTokens(''), 0)
  assert.equal(estimateTokens('你好世界'), 4)
  assert.equal(estimateTokens('abcdefgh'), 2)
  assert.equal(estimateTokens('你好abcdefgh'), 4)
})

test('context window options validate and auto mode follows the model name', () => {
  assert.deepEqual(AGENT_CONTEXT_OPTIONS.map(o => o.value), [0, 16000, 32000, 64000, 128000, 200000, 1000000])
  assert.equal(normalizeContextTokens('32000'), 32000)
  assert.equal(normalizeContextTokens(123), 0)
  assert.equal(resolveContextWindow(32000, 'anything'), 32000)
  assert.equal(resolveContextWindow(0, 'unknown-model'), 64000)
  assert.equal(resolveContextWindow(0, 'claude-sonnet-4'), 200000)
  assert.equal(resolveContextWindow(0, 'gpt-4o-mini'), 128000)
  assert.equal(resolveContextWindow(0, 'gemini-2.5-pro'), 1000000)
})

test('fitHistory keeps the newest conversation groups and reports usage', () => {
  const big = 'x'.repeat(4000) // ~1000 tokens per message
  const history: LlmMessage[] = [
    { role: 'user', content: '旧问题 ' + big },
    { role: 'assistant', content: '旧回答 ' + big },
    { role: 'user', content: '当前问题' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 'run_command', arguments: { command: 'uptime' } }] },
    { role: 'tool', toolCallId: 'c1', toolName: 'run_command', content: 'ok' },
    { role: 'assistant', content: '当前回答' },
  ]
  const original = JSON.stringify(history)
  const fitted = fitHistory(history, 200, 3000)
  assert.equal(fitted.trimmed, true)
  assert.equal(fitted.usage.dropped, 2)
  assert.equal(fitted.usage.limit, 3000)
  assert.equal(fitted.messages[0].content, '当前问题')
  assert.equal(fitted.messages.length, 4)
  assert.equal(JSON.stringify(history), original)
})

test('fitHistory keeps everything when it fits and trims oversized tool output in the newest turn', () => {
  const history: LlmMessage[] = [
    { role: 'user', content: '查看日志' },
    { role: 'tool', toolCallId: 'c1', toolName: 'run_command', content: '日志 '.repeat(4000) },
  ]
  const roomy = fitHistory(history, 100, 64000)
  assert.equal(roomy.trimmed, false)
  assert.equal(roomy.messages.length, 2)
  assert.equal(roomy.usage.dropped, 0)
  assert.equal(roomy.messages[1].content, history[1].content)

  const tight = fitHistory(history, 100, 2000)
  assert.equal(tight.messages.length, 2)
  assert.ok(tight.messages[1].content.includes('较早输出已截断'))
  assert.ok(estimateMessageTokens(tight.messages[1]) < estimateMessageTokens(history[1]))
  assert.equal(history[1].content, '日志 '.repeat(4000))
})

test('memory helpers reject secrets and format the newest entries within budget', () => {
  assert.equal(containsSecretLike('password: hunter2'), true)
  for(const input of ['Bearer synthetic_only_5678','X-API-Key: synthetic', 'GITHUB_TOKEN=synthetic','https://test:synthetic@local.invalid','-----BEGIN OPENSSH PRIVATE KEY-----']){
    assert.ok(containsSecretLike(input))
  }
  assert.equal(containsSecretLike('我的密码是 12345678'), true)
  assert.equal(containsSecretLike('prefer backup before editing nginx'), false)
  const entries: AiMemoryEntry[] = [
    { id: 'a', kind: 'user', text: '偏好先备份', createdAt: 1, updatedAt: 1 },
    { id: 'b', kind: 'software', text: 'AI 助理在右侧面板', createdAt: 2, updatedAt: 2 },
  ]
  const prompt = formatMemoriesForPrompt(entries, 400)
  assert.ok(prompt.indexOf('[软件用法 b]') < prompt.indexOf('[用户偏好 a]'))
  assert.equal(readMemories([{ id: 'x', kind: 'user', text: 'password=abcdefg' }]).length, 0)
  assert.equal(readMemories([{ id: 'x', kind: 'nope', text: 'ok' }])[0].kind, 'lesson')
})

test('runAgentLoop exposes memory tools without approval and injects the software guide and memories', async () => {
  const memories: AiMemoryEntry[] = [{ id: 'm1', kind: 'user', text: '用户偏好深色主题和 2 秒监控', createdAt: 1, updatedAt: 1 }]
  const control: MemoryController = {
    list: () => memories,
    save: input => {
      const entry: AiMemoryEntry = { id: 'm2', kind: (input.kind as AiMemoryEntry['kind']) || 'lesson', text: input.text, createdAt: 2, updatedAt: 2 }
      memories.push(entry)
      return entry
    },
    forget: id => { const i = memories.findIndex(m => m.id === id); if (i < 0) return false; memories.splice(i, 1); return true },
  }
  const requests: any[] = []
  let approvals = 0
  let round = 0
  const opts: RunAgentOptions = {
    provider: { id: 'test', name: 'Test', protocol: 'openai-chat', baseUrl: 'http://127.0.0.1/v1', models: ['test'] },
    model: 'test',
    history: [{ role: 'user', content: '记住我喜欢深色主题' }],
    getSession: () => undefined,
    permission: 'ask',
    memory: control,
    confirmStep: async () => { approvals++; return false },
    onStepUpdate: () => {},
    isAborted: () => false,
    onContext: usage => { assert.ok(usage.limit > 0 && usage.used > 0) },
    callLlm: async req => {
      requests.push(structuredClone(req))
      if (round++ === 0) return { content: '', toolCalls: [
        { id: 't1', name: 'remember', arguments: { text: '用户喜欢深色主题', kind: 'user' } },
        { id: 't2', name: 'forget_memory', arguments: { id: 'm1' } },
      ] }
      return { content: '已记住', toolCalls: [] }
    },
  }
  const result = await runAgentLoop(opts)
  assert.equal(result.content, '已记住')
  assert.equal(approvals, 0)
  assert.deepEqual(requests[0].tools.filter((t: { name: string }) => MEMORY_TOOL_NAMES.includes(t.name)).map((t: { name: string }) => t.name), ['remember', 'forget_memory'])
  const system = requests[0].messages[0].content as string
  assert.ok(system.includes(ASTRA_SOFTWARE_GUIDE.slice(0, 30)))
  assert.ok(system.includes('用户偏好深色主题和 2 秒监控'))
  assert.deepEqual(memories.map(m => m.text), ['用户喜欢深色主题'])
  const toolMessages = requests[1].messages.filter((m: LlmMessage) => m.role === 'tool').map((m: LlmMessage) => m.content)
  assert.ok(toolMessages[0].includes('已记住') && toolMessages[1].includes('已删除'))
})

test('credential store encrypts passwords at rest and never writes plaintext', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-cred-'))
  const file = join(dir, 'saved-credentials.json')
  const cipher: SecretCipher = {
    available: () => true,
    encrypt: plain => 'enc:' + Buffer.from(plain, 'utf8').toString('base64'),
    decrypt: data => Buffer.from(data.slice(4), 'base64').toString('utf8'),
  }
  try {
    const store = new CredentialStore(file, cipher)
    await store.set('host-1', 's3cr3t-pass')
    const raw = await readFile(file, 'utf8')
    assert.equal(raw.includes('s3cr3t-pass'), false)
    assert.ok(raw.includes('"encrypted": true'))
    const reopened = new CredentialStore(file, cipher)
    assert.equal(await reopened.has('host-1'), true)
    assert.equal(await reopened.get('host-1'), 's3cr3t-pass')
    assert.equal(await reopened.has('host-2'), false)
    await reopened.remove('host-1')
    assert.equal(await new CredentialStore(file, cipher).has('host-1'), false)
    const noCipher = new CredentialStore(join(dir, 'other.json'), { available: () => false, encrypt: () => '', decrypt: () => '' })
    await assert.rejects(noCipher.set('host-1', 'x'), /安全存储不可用/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('smart memory distillation skips chitchat, extracts preferences/ops facts, and prunes legacy noise', () => {
  assert.equal(isTrivialTurn('hello', '你好！我已连接到主机'), true)
  assert.equal(isTrivialTurn('我刚才跟你说了什么', '你刚才发了一句 hello'), true)
  assert.equal(distillTurnMemory('hello', '你好！'), null)
  assert.equal(distillTurnMemory('我刚才让你记住什么', '你让我记住先备份'), null)
  assert.equal(distillTurnMemory('记一下：改 nginx 前先备份', '好的', { memoryToolUsed: true }), null)

  const pref = distillTurnMemory('记一下：改 nginx 前都先备份', '以后改 nginx 配置前先备份到 /root/backup')
  assert.ok(pref && pref.kind === 'user' && pref.text.includes('改 nginx') && !pref.text.includes('对话记录：'))

  const ops = distillTurnMemory('检查服务状态', 'nginx 监听 80 和 443 端口，配置位于 /etc/nginx/conf.d', { hostName: '洛杉矶', usedTools: true })
  assert.ok(ops && ops.kind === 'host' && ops.text.startsWith('[洛杉矶] '))

  const noisy: AiMemoryEntry[] = [
    { id: '1', kind: 'lesson', text: '对话记录：用户问「hello」→ 结论「你好！我是助手」', createdAt: 1, updatedAt: 1 },
    { id: '2', kind: 'lesson', text: '对话记录：用户问「我刚才说了什么」→ 结论「你刚才说了 hello」', createdAt: 2, updatedAt: 2 },
    { id: '3', kind: 'lesson', text: '对话记录：用户问「记一下：改 nginx 前先备份」→ 结论「以后改 nginx 配置前先备份到 /root/backup」', createdAt: 3, updatedAt: 3 },
  ]
  const pruned = pruneNoisyMemories(noisy)
  assert.equal(pruned.length, 1)
  assert.equal(pruned[0].kind, 'user')
  assert.ok(pruned[0].text.includes('nginx'))

  const dup = findSimilarMemory(pruned, '偏好：改 nginx 配置前先备份到 /root/backup 目录', 'user')
  assert.equal(dup?.id, '3')

  const consolidated = parseConsolidatedMemories('```json\n[{"kind":"host","text":"[洛杉矶] Ubuntu 22.04"},{"kind":"user","text":"password=leak1234"}]\n```')
  assert.equal(consolidated?.length, 1)
  assert.equal(consolidated?.[0].text, '[洛杉矶] Ubuntu 22.04')
})

test('systemd service parser extracts autostart state, sorts failed first, and rejects unsafe unit names', () => {
  assert.equal(validUnitName('nginx.service'), true)
  assert.equal(validUnitName('php8.3-fpm@main.service'), true)
  assert.equal(validUnitName('nginx.service; rm -rf /'), false)
  assert.equal(validUnitName('-evil.service'), false)

  const units = [
    'ssh.service loaded active running OpenBSD Secure Shell server',
    'nginx.service loaded failed failed A high performance web server',
    'docker.service loaded inactive dead Docker Application Container Engine',
  ].join('\n')
  const files = [
    'nginx.service enabled enabled',
    'ssh.service enabled enabled',
    'docker.service disabled enabled',
  ].join('\n')
  const rows = parseSystemdServices(units, files)
  assert.deepEqual(rows.map(r => r.name), ['nginx', 'ssh', 'docker'])
  assert.equal(rows[0].active, 'failed')
  assert.equal(rows[0].autostart, 'enabled')
  assert.equal(rows[2].autostart, 'disabled')
})

test('Linux metrics parser computes cumulative network totals and Disk I/O throughput deltas', () => {
  const mk = (rx: number, tx: number, dr: number, dw: number) => [
    'ASTRA1',
    'cpu 100 0 50 800 50 0 0 0',
    'cores 2',
    'mem 2048000 1024000',
    `net ${rx} ${tx}`,
    `diskio ${dr} ${dw}`,
    'up 3600.5',
    'load 0.10 0.20 0.15',
    'disk 20000000 5000000',
    'os "Ubuntu 24.04"',
    'kernel 6.8.0',
  ].join('\n')
  const first = parseSample(mk(1000000, 500000, 4000000, 2000000), 1000, 12)
  assert.equal(first.sample.rxTotal, 1000000)
  assert.equal(first.sample.txTotal, 500000)
  assert.equal(first.sample.diskRead, 0)
  assert.equal(first.sample.diskReadTotal, 4000000)

  const second = parseSample(mk(1200000, 550000, 5000000, 2400000), 3000, 10, first.counters)
  assert.equal(second.sample.rx, 100000)
  assert.equal(second.sample.tx, 25000)
  assert.equal(second.sample.diskRead, 500000)
  assert.equal(second.sample.diskWrite, 200000)
  assert.equal(second.sample.diskWriteTotal, 2400000)
})

test('runAgentLoop with appControl exposes all UI/connection/tunnel/ops tools, works offline, and enforces risk approvals', async () => {
  const calls: string[] = []
  const approvals: string[] = []
  const appControl: AppControlController = {
    controlUi: args => { calls.push('ui:' + args.action); return 'ui ok' },
    manageConnections: args => { calls.push('conn:' + args.action); return 'conn ok' },
    manageTunnels: args => { calls.push('tun:' + args.action); return 'tun ok' },
    manageOps: args => { calls.push('ops:' + args.action); return 'ops ok' },
  }
  assert.equal(describeAppControlCall({ id: '1', name: 'control_ui', arguments: { action: 'set_theme', theme: 'light' } })?.risk, 'safe')
  assert.equal(describeAppControlCall({ id: '2', name: 'manage_connections', arguments: { action: 'save_host', name: 'prod' } })?.risk, 'caution')
  assert.equal(describeAppControlCall({ id: '3', name: 'manage_ops', arguments: { action: 'service_action', serviceOp: 'stop', unit: 'nginx.service' } })?.risk, 'danger')
  assert.equal(describeAppControlCall({ id: '4', name: 'manage_ops', arguments: { action: 'signal_process', signal: 'SIGKILL', pid: 42 } })?.risk, 'danger')

  let round = 0
  const result = await runAgentLoop({
    provider: { id: 'test', name: 'Test', protocol: 'openai-chat', baseUrl: 'http://127.0.0.1/v1', models: ['test'] },
    model: 'test',
    history: [{ role: 'user', content: '切换浅色主题并停止 nginx' }],
    getSession: () => undefined,
    permission: 'auto',
    appControl,
    confirmStep: async step => { approvals.push(step.call.name + ':' + step.risk); return false },
    onStepUpdate: () => {},
    isAborted: () => false,
    callLlm: async req => {
      if (round++ === 0) {
        const names = (req.tools ?? []).map(t => t.name)
        for (const n of APP_CONTROL_TOOL_NAMES) assert.ok(names.includes(n), 'missing tool ' + n)
        return {
          content: '',
          toolCalls: [
            { id: 'c1', name: 'control_ui', arguments: { action: 'set_theme', theme: 'light' } },
            { id: 'c2', name: 'manage_ops', arguments: { action: 'service_action', serviceOp: 'stop', unit: 'nginx.service' } },
          ],
        }
      }
      return { content: '已切换浅色主题；停止 nginx 已按你的决定取消。', toolCalls: [] }
    },
  })
  assert.deepEqual(calls, ['ui:set_theme'])
  assert.deepEqual(approvals, ['manage_ops:danger'])
  assert.equal(result.steps[0].state, 'done')
  assert.equal(result.steps[1].state, 'denied')
  assert.ok(result.content.includes('已切换浅色主题'))
})

test('SFTP batch rename plans replace/affix/sequence safely and catches collisions', () => {
  const replace = planBatchRename(
    [{ name: 'app.dev.conf' }, { name: 'db.dev.conf' }],
    { mode: 'replace', find: '.dev.', replace: '.prod.' },
  )
  assert.deepEqual(replace.map(r => r.to), ['app.prod.conf', 'db.prod.conf'])
  assert.ok(replace.every(r => !r.error && r.changed))

  const seq = planBatchRename(
    [{ name: 'a.log' }, { name: 'b.log' }],
    { mode: 'sequence', base: 'srv-', start: 1, pad: 2 },
  )
  assert.deepEqual(seq.map(r => r.to), ['srv-01.log', 'srv-02.log'])

  const collision = planBatchRename(
    [{ name: 'a.txt' }, { name: 'b.txt' }],
    { mode: 'replace', find: 'a', replace: 'b' },
  )
  assert.ok(collision.some(r => r.error === '目标名称重复'))

  const cmd = buildRemoteSearchCommand('/etc/nginx', "error's", 'content')
  assert.ok(cmd.includes('grep -rnI') && cmd.includes("'/etc/nginx'"))
  const hits = parseRemoteSearchOutput('content', '/etc/nginx/nginx.conf:12:error_log /var/log/nginx/error.log;\n')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].line, 12)
  assert.equal(hits[0].dir, '/etc/nginx')
})

test('terminal keyword highlighter colors keywords/IPs without corrupting ANSI escapes or alt-screen', () => {
  const input = '\x1b[32mINFO\x1b[0m 10.0.0.15 ERROR failed on WARN'
  const out = highlightTerminalText(input)
  assert.ok(out.startsWith('\x1b[32mINFO\x1b[0m '))
  assert.ok(out.includes('\x1b[38;5;81m10.0.0.15\x1b[39m'))
  assert.ok(out.includes('\x1b[38;5;203mERROR\x1b[39m'))
  assert.ok(out.includes('\x1b[38;5;214mWARN\x1b[39m'))
  assert.equal(stripAnsi(out), 'INFO 10.0.0.15 ERROR failed on WARN')

  assert.equal(updateAltScreenState('\x1b[?1049hvim', false), true)
  assert.equal(updateAltScreenState('plain', true), true)
  assert.equal(updateAltScreenState('\x1b[?1049l', true), false)
})

test('local shell detection and Ed25519 SSH key generation never expose private keys', async () => {
  const shells = detectLocalShells()
  assert.ok(shells.length >= 1)
  assert.equal(validKeyFileName('id_ed25519_test'), true)
  assert.equal(validKeyFileName('../evil'), false)
  assert.equal(validKeyFileName('authorized_keys'), false)
  assert.equal(validKeyFileName('id_ed25519.pub'), false)

  const dir = await mkdtemp(join(tmpdir(), 'astra-keygen-'))
  try {
    const gen = await generateSshKeyPair(dir, { name: 'id_ed25519_unit', comment: 'unit@astra' })
    assert.ok(gen.publicKey.startsWith('ssh-ed25519 '))
    assert.ok(!gen.publicKey.includes('PRIVATE KEY'))
    const pub = await readPublicKey(dir, 'id_ed25519_unit')
    assert.equal(pub, gen.publicKey)
    await assert.rejects(generateSshKeyPair(dir, { name: 'id_ed25519_unit' }), /已存在/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('AES-256-GCM sync bundle roundtrips encrypted config and rejects wrong passphrase', async () => {
  const payload = { hosts: [{ name: 'Prod', address: '10.0.0.1' }], snippets: [{ id: '1', name: 'up', command: 'uptime' }] }
  const env = await encryptSyncBundle(payload, 'strong-sync-pass')
  assert.equal(env.format, 'AstraShell-Sync')
  assert.equal(env.ciphertext.includes('10.0.0.1'), false)
  const decoded = await decryptSyncBundle<typeof payload>(JSON.stringify(env), 'strong-sync-pass')
  assert.deepEqual(decoded, payload)
  await assert.rejects(decryptSyncBundle(JSON.stringify(env), 'wrong-pass'), /解密失败/)
})

test('AI contextual suggestions, Tab ghost completion, Zmodem detection, and per-NIC metrics', () => {
  const list = buildContextualSuggestions({
    connected: true,
    hostName: '洛杉矶',
    path: '/etc/nginx',
    lastBotText: 'nginx 服务出现 error 报错',
  })
  assert.ok(list.length >= 3)
  assert.ok(list.some(s => s.includes('nginx') || s.includes('Web')))
  const emptyGhost = resolveInlineGhost('', list, 0)
  assert.equal(emptyGhost?.full, list[0])
  const prefixGhost = resolveInlineGhost('帮我切', list, 0)
  assert.ok(prefixGhost && prefixGhost.full.startsWith('帮我切') && prefixGhost.suffix.length > 0)

  assert.equal(detectZmodemTrigger('**\x18B00000000000000\r\n'), 'rz')
  assert.equal(detectZmodemTrigger('**\x18B0100000023be50'), 'sz')
  assert.equal(detectZmodemTrigger('normal terminal text'), null)

  const sample1 = parseSample([
    'ASTRA1',
    'cpu 100 0 50 800 50 0 0 0',
    'cores 2',
    'mem 2048000 1024000',
    'netif eth0 10000 5000',
    'netif wg0 2000 1000',
    'net 12000 6000',
    'up 100',
    'load 0.1 0.1 0.1',
    'disk 1000 500',
    'os "Ubuntu"',
    'kernel 6.8',
  ].join('\n'), 1000, 10)
  const sample2 = parseSample([
    'ASTRA1',
    'cpu 120 0 50 880 50 0 0 0',
    'cores 2',
    'mem 2048000 1024000',
    'netif eth0 14000 7000',
    'netif wg0 3000 1500',
    'net 17000 8500',
    'up 102',
    'load 0.1 0.1 0.1',
    'disk 1000 500',
    'os "Ubuntu"',
    'kernel 6.8',
  ].join('\n'), 3000, 10, sample1.counters)
  assert.equal(sample2.sample.interfaces?.eth0?.rx, 2000)
  assert.equal(sample2.sample.interfaces?.wg0?.tx, 250)
})