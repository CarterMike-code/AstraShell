import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { assessHealth, detectRisk, diagnoseConnectionError, looksLikeQuickConnect, parseSshInput } from '../src/core/beginner.ts'
import { connectionFailureKind, isCleanDisconnect, shouldPromptCredentials } from '../src/core/connection-errors.ts'
import { setUiLocale } from '../src/core/ui-text.ts'
import { buildMcpConfigJson } from '../src/core/ai-types.ts'
import { completeLlm, fetchAvailableModels } from '../src/core/llm-protocol.ts'

test('model HTTP clients disallow redirects, remove reflected keys and never expose gateway credentials',async()=>{
  const key='fixtureOnly493672'
  const modes:RequestRedirect[]=[]
  const f:typeof fetch=async(_url,opts)=>{
    if(opts?.redirect)modes.push(opts.redirect)
    return Response.json({error:{message:'rejected '+key}},{status:401})
  }
  const draft={id:'test',name:'test',protocol:'openai-chat' as const,baseUrl:'http://127.0.0.1:3333/v1',models:['test']}
  const safe=(e:unknown)=>e instanceof Error&&e.message.includes('401')&&!e.message.includes(key)
  await assert.rejects(fetchAvailableModels(draft,key,f),safe)
  await assert.rejects(completeLlm({provider:draft,model:'test',apiKey:key,messages:[{role:'user',content:'test'}]},f),safe)
  assert.deepEqual(modes,['error','error'])
})
import { describeToolCall, runAgentLoop } from '../src/core/ai-agent.ts'
import { validBaseUrl, validProviderId } from '../src/core/llm-types.ts'
import { AgentApiServer } from '../electron/agent-api.ts'
import type { Metrics } from '../src/core/types.ts'

test('parseSshInput parses full ssh commands, URIs, and user@host:port', () => {
  const cli = parseSshInput('ssh -p 2222 -i ~/.ssh/id_ed25519 ubuntu@203.0.113.10')
  assert.equal(cli.address, '203.0.113.10')
  assert.equal(cli.user, 'ubuntu')
  assert.equal(cli.port, '2222')
  assert.equal(cli.auth, 'key')
  assert.equal(cli.matched, true)

  const flagL = parseSshInput('ssh -l admin -p2200 lab.example.com')
  assert.equal(flagL.address, 'lab.example.com')
  assert.equal(flagL.user, 'admin')
  assert.equal(flagL.port, '2200')

  const simple = parseSshInput('root@192.168.1.8:22')
  assert.equal(simple.address, '192.168.1.8')
  assert.equal(simple.user, 'root')
  assert.equal(simple.port, '22')

  const plain = parseSshInput('192.168.1.8')
  assert.equal(plain.address, '192.168.1.8')
  assert.equal(plain.matched, undefined)
})

test('detectRisk classifies safe, caution, and dangerous commands', () => {
  assert.equal(detectRisk('ls -lah').level, 'safe')
  assert.equal(detectRisk('df -h').level, 'safe')
  assert.equal(detectRisk('systemctl reload nginx').level, 'caution')
  assert.equal(detectRisk('sudo apt update').level, 'caution')
  assert.equal(detectRisk('rm -rf /tmp/old').level, 'danger')
  assert.equal(detectRisk('reboot').level, 'danger')
  assert.equal(detectRisk('chmod -R 777 /var/www').level, 'danger')
})

test('assessHealth and diagnoseConnectionError give beginner-friendly guidance', () => {
  const base: Metrics = {
    time: Date.now(), cpu: 20, cores: 4, memory: 2e9, memoryTotal: 8e9,
    disk: 20e9, diskTotal: 100e9, rx: 0, tx: 0, uptime: 3600,
    load: '0.2 0.2 0.2', os: 'Ubuntu', kernel: '6.8', latency: 12,
  }
  assert.equal(assessHealth(base).level, 'healthy')
  assert.equal(assessHealth({ ...base, cpu: 78 }).level, 'warn')
  assert.equal(assessHealth({ ...base, disk: 94e9 }).level, 'critical')
  assert.ok(diagnoseConnectionError('连接超时').some(t => t.includes('安全组')))
  assert.ok(diagnoseConnectionError('身份验证失败').some(t => t.includes('ubuntu')))
  assert.ok(diagnoseConnectionError('主机指纹发生变化').some(t => t.includes('指纹')))
})

test('connection diagnosis and clean-disconnect checks work in both locales', () => {
  setUiLocale('zh-CN')
  assert.equal(connectionFailureKind('身份验证失败，请核对用户名和登录凭据'), 'auth')
  assert.equal(connectionFailureKind('连接超时，请检查网络和主机地址'), 'timeout')
  assert.equal(isCleanDisconnect('连接已断开'), true)
  assert.equal(shouldPromptCredentials('身份验证失败，请核对用户名和登录凭据'), true)
  setUiLocale('en-US')
  assert.equal(connectionFailureKind('Authentication failed. Check username and credentials.'), 'auth')
  assert.equal(connectionFailureKind('Connection timed out. Check network and host address.'), 'timeout')
  assert.equal(connectionFailureKind('Connection refused. Check the SSH port.'), 'refused')
  assert.equal(isCleanDisconnect('Disconnected'), true)
  assert.equal(isCleanDisconnect('Remote session ended'), true)
  assert.ok(diagnoseConnectionError('Authentication failed. Check username and credentials.').some(t => /ubuntu|username/i.test(t)))
  assert.ok(diagnoseConnectionError('Connection timed out. Check network and host address.').length >= 2)
  setUiLocale('zh-CN')
})

test('looksLikeQuickConnect accepts host, port, IPv6 and ssh CLI forms', () => {
  assert.equal(looksLikeQuickConnect('root@192.168.1.8:22'), true)
  assert.equal(looksLikeQuickConnect('192.168.1.8'), true)
  assert.equal(looksLikeQuickConnect('lab.example.com:2222'), true)
  assert.equal(looksLikeQuickConnect('ssh -p 2222 ubuntu@203.0.113.10'), true)
  assert.equal(looksLikeQuickConnect('[2001:db8::1]:2222'), true)
  assert.equal(looksLikeQuickConnect('user:secret@host'), false)
  assert.equal(looksLikeQuickConnect('Deploy nginx'), false)
  assert.equal(looksLikeQuickConnect('Loopback'), false)
  assert.equal(looksLikeQuickConnect(''), false)
})

test('AgentApiServer enforces auth, origin check, policies, approvals, and cleanup', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-ai-'))
  const configPath = join(dir, 'ai-bridge.json')
  let approvalResult = false
  let lastWritten = ''

  const api = new AgentApiServer({
    configPath,
    getHosts: async () => [{ id: 'h1', name: 'Demo', address: '127.0.0.1', port: 22, user: 'root', group: 'Lab', os: 'ubuntu', auth: 'password' }],
    getSessions: async () => [{
      id: 's1', hostId: 'h1', hostName: 'Demo', address: '127.0.0.1', port: 22, user: 'root',
      os: 'ubuntu', state: 'connected', path: '/root', active: true, demo: false, cols: 80, rows: 24,
    }],
    getTerminalScreen: async (sessionId, lines) => ({ sessionId, lines: ['line1', 'line2'].slice(-lines), text: 'line1\nline2' }),
    performUiAction: async action => ({ echoed: action.action }),
    exec: async (_sid, command) => ({ stdout: 'ok:' + command, stderr: '', exitCode: 0, durationMs: 5 }),
    sendInput: async () => {},
    metrics: async () => ({
      time: Date.now(), cpu: 15.5, cores: 4, memory: 2e9, memoryTotal: 8e9,
      disk: 10e9, diskTotal: 100e9, rx: 100, tx: 50, uptime: 600,
      load: '0.1 0.1 0.1', os: 'Ubuntu', kernel: '6.8', latency: 5,
    }),
    listFiles: async (_sid, path) => ({ path, files: [] }),
    readFile: async () => ({ text: 'hello', revision: 'rev1' }),
    changeFile: async (_sid, action) => { if (action.op === 'write') lastWritten = action.text },
    getSessionHostName: () => 'Demo',
    requestApproval: async () => approvalResult,
    onStatus: () => {},
    onAudit: () => {},
  })

  t.after(async () => {
    await api.stop()
    await rm(dir, { recursive: true, force: true })
  })

  const status = await api.setEnabled(true, 0)
  assert.equal(status.running, true)
  const diskConfig = JSON.parse(await readFile(configPath, 'utf8'))
  assert.equal(diskConfig.token, status.token)
  assert.equal(diskConfig.endpoint, status.endpoint)

  const headers = { Authorization: 'Bearer ' + status.token }
  for(const route of ['/v1/health','/v1/openapi.json']){
    assert.equal((await fetch(status.endpoint+route)).status,401)
    assert.equal((await fetch(status.endpoint+route,{headers})).status,200)
  }

  // Reject unauthenticated
  const unauth = await fetch(status.endpoint + '/v1/sessions')
  assert.equal(unauth.status, 401)

  // Reject cross-origin browser requests
  const cross = await fetch(status.endpoint + '/v1/sessions', {
    headers: { Authorization: `Bearer ${status.token}`, Origin: 'https://evil.example' },
  })
  assert.equal(cross.status, 403)

  const auth = { Authorization: `Bearer ${status.token}`, 'Content-Type': 'application/json' }

  // Read sessions and screen
  const sessionsRes = await fetch(status.endpoint + '/v1/sessions', { headers: auth })
  assert.equal(sessionsRes.status, 200)
  assert.equal((await sessionsRes.json()).sessions.length, 1)

  const screenRes = await fetch(status.endpoint + '/v1/sessions/s1/screen?lines=10', { headers: auth })
  assert.equal((await screenRes.json()).text, 'line1\nline2')

  const blocked = await fetch(status.endpoint + '/v1/sessions/s1/exec', {method:'POST',headers:auth,body:JSON.stringify({command:'uptime'})})
  assert.equal(blocked.status,403)
  await api.updatePolicy({allowExec:true})
  // Execute safe command
  const execRes = await fetch(status.endpoint + '/v1/sessions/s1/exec', {
    method: 'POST', headers: auth, body: JSON.stringify({ command: 'uptime' }),
  })
  assert.equal(execRes.status, 200)
  assert.equal((await execRes.json()).stdout, 'ok:uptime')

  // Dangerous command paused & rejected
  const deniedDanger = await fetch(status.endpoint + '/v1/sessions/s1/exec', {
    method: 'POST', headers: auth, body: JSON.stringify({ command: 'rm -rf /tmp/foo' }),
  })
  assert.equal(deniedDanger.status, 403)

  // Dangerous command approved
  approvalResult = true
  const allowedDanger = await fetch(status.endpoint + '/v1/sessions/s1/exec', {
    method: 'POST', headers: auth, body: JSON.stringify({ command: 'rm -rf /tmp/foo' }),
  })
  assert.equal(allowedDanger.status, 200)

  // File write blocked by default
  const blockedWrite = await fetch(status.endpoint + '/v1/sessions/s1/file', {
    method: 'PUT', headers: auth, body: JSON.stringify({ path: '/tmp/a.txt', text: 'abc' }),
  })
  assert.equal(blockedWrite.status, 403)

  // File write allowed once toggled
  await api.updatePolicy({ allowFileWrite: true })
  const allowedWrite = await fetch(status.endpoint + '/v1/sessions/s1/file', {
    method: 'PUT', headers: auth, body: JSON.stringify({ path: '/tmp/a.txt', text: 'abc' }),
  })
  assert.equal(allowedWrite.status, 200)
  assert.equal(lastWritten, 'abc')

  // Rotate token invalidates old token
  const rotated = await api.rotateToken()
  assert.notEqual(rotated.token, status.token)
  const stale = await fetch(status.endpoint + '/v1/sessions', { headers: auth })
  assert.equal(stale.status, 401)
  const fresh = await fetch(status.endpoint + '/v1/sessions', { headers: { Authorization: `Bearer ${rotated.token}` } })
  assert.equal(fresh.status, 200)

  // Config snippet includes valid JSON
  const mcpJson = JSON.parse(buildMcpConfigJson(rotated.endpoint, rotated.token, rotated.mcpScriptPath))
  assert.equal(mcpJson.mcpServers.astrashell.env.ASTRASHELL_API_URL, rotated.endpoint)

  await api.stop()
  const saved=JSON.parse(await readFile(configPath,'utf8'))
  assert.equal(saved.running,false)
  assert.equal(saved.enabled,true)
  assert.equal(saved.token,rotated.token)
})

test('LLM multi-protocol adapters handle OpenAI Chat, Responses, Anthropic, Gemini, and model discovery', async () => {
  assert.equal(validProviderId('acme-gateway'), true)
  assert.equal(validProviderId('123-bad'), false)
  assert.equal(validBaseUrl('https://gateway.example/v1'), true)
  assert.equal(validBaseUrl('ftp://bad'), false)

  // 1. OpenAI /models & /chat/completions with tool_calls
  const openAiModels = await fetchAvailableModels(
    { protocol: 'openai-chat', baseUrl: 'https://gateway.example/v1' },
    'sk-test',
    (async (url, init) => {
      assert.equal(url, 'https://gateway.example/v1/models')
      assert.ok(init?.headers)
      assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer sk-test')
      return new Response(JSON.stringify({ data: [{ id: 'gpt-4.1' }, { id: 'deepseek-chat' }] }), { status: 200 })
    }) as typeof fetch,
  )
  assert.deepEqual(openAiModels, ['gpt-4.1', 'deepseek-chat'])

  const openAiChat = await completeLlm(
    {
      provider: { id: 'acme', name: 'Acme', protocol: 'openai-chat', baseUrl: 'https://gateway.example/v1', models: ['gpt-4.1'] },
      apiKey: 'sk-test',
      model: 'gpt-4.1',
      messages: [{ role: 'user', content: 'check disk' }],
    },
    (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: '',
                tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'run_command', arguments: '{"command":"df -h"}' } }],
              },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  )
  assert.equal(openAiChat.toolCalls[0].name, 'run_command')
  assert.equal(openAiChat.toolCalls[0].arguments.command, 'df -h')

  // 2. OpenAI Responses protocol
  const responsesOut = await completeLlm(
    {
      provider: { id: 'resp', name: 'Resp', protocol: 'openai-responses', baseUrl: 'https://gateway.example/v1', models: ['o4-mini'] },
      apiKey: 'sk-test',
      model: 'o4-mini',
      messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }],
    },
    (async () =>
      new Response(
        JSON.stringify({
          output: [
            { type: 'function_call', call_id: 'fc_1', name: 'get_server_context', arguments: '{}' },
            { type: 'message', content: [{ type: 'output_text', text: 'Checking context' }] },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  )
  assert.equal(responsesOut.content, 'Checking context')
  assert.equal(responsesOut.toolCalls[0].name, 'get_server_context')

  // 3. Anthropic Messages protocol
  const anthOut = await completeLlm(
    {
      provider: { id: 'anth', name: 'Anthropic', protocol: 'anthropic-messages', baseUrl: 'https://api.anthropic.com/v1', models: ['claude'] },
      apiKey: 'sk-ant',
      model: 'claude',
      messages: [{ role: 'user', content: 'ping' }],
    },
    (async (_url, init) => {
      assert.ok(init?.headers)
      assert.equal((init.headers as Record<string, string>)['x-api-key'], 'sk-ant')
      return new Response(
        JSON.stringify({
          content: [
            { type: 'text', text: 'Running uptime' },
            { type: 'tool_use', id: 'toolu_1', name: 'run_command', input: { command: 'uptime' } },
          ],
        }),
        { status: 200 },
      )
    }) as typeof fetch,
  )
  assert.equal(anthOut.content, 'Running uptime')
  assert.equal(anthOut.toolCalls[0].arguments.command, 'uptime')

  // 4. Google Gemini protocol
  const gemModels = await fetchAvailableModels(
    { protocol: 'google-gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
    'gem-key',
    (async () =>
      new Response(
        JSON.stringify({
          models: [
            { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/embedding-001', supportedGenerationMethods: ['embedContent'] },
          ],
        }),
        { status: 200 },
      )) as typeof fetch,
  )
  assert.deepEqual(gemModels, ['gemini-2.5-pro'])

  const gemOut = await completeLlm(
    {
      provider: { id: 'gem', name: 'Gemini', protocol: 'google-gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', models: ['gemini-2.5-pro'] },
      apiKey: 'gem-key',
      model: 'gemini-2.5-pro',
      messages: [{ role: 'user', content: 'hello' }],
    },
    (async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'All systems nominal.' }] } }],
        }),
        { status: 200 },
      )) as typeof fetch,
  )
  assert.equal(gemOut.content, 'All systems nominal.')

  // 5. Agent loop risk gating
  assert.equal(describeToolCall({ id: '1', name: 'run_command', arguments: { command: 'df -h' } }).risk, 'safe')
  assert.equal(describeToolCall({ id: '2', name: 'run_command', arguments: { command: 'rm -rf /tmp/x' } }).risk, 'danger')
  let callIndex = 0
  const loopRes = await runAgentLoop({
    provider: { id: 'acme', name: 'Acme', protocol: 'openai-chat', baseUrl: 'https://gateway.example/v1', models: ['gpt-4.1'] },
    model: 'gpt-4.1',
    history: [{ role: 'user', content: 'clean up' }],
    getSession: () =>
      ({
        state: 'connected',
        host: { name: 'Web', user: 'root', address: '10.0.0.1', port: 22, os: 'ubuntu' },
        path: '/root',
        demo: true,
        execCommand: async (cmd: string) => ({ stdout: 'ran:' + cmd, stderr: '', exitCode: 0, durationMs: 3 }),
      }) as never,
    callLlm: async () => {
      callIndex++
      if (callIndex === 1) {
        return {
          content: '',
          toolCalls: [
            { id: 'c1', name: 'run_command', arguments: { command: 'df -h' } },
            { id: 'c2', name: 'run_command', arguments: { command: 'rm -rf /tmp/old' } },
          ],
        }
      }
      return { content: '磁盘充足，且已按你意愿跳过删除操作。', toolCalls: [] }
    },
    confirmStep: async () => false, // user denies dangerous rm -rf
    onStepUpdate: () => {},
    isAborted: () => false,
  })
  assert.equal(loopRes.steps.length, 2)
  assert.equal(loopRes.steps[0].state, 'done')
  assert.equal(loopRes.steps[1].state, 'denied')
  assert.match(loopRes.content, /磁盘充足/)
})
