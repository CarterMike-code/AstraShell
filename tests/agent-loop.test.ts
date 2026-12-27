import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_COMMAND_TIMEOUT_SECONDS, normalizeCommandTimeout, normalizeMaxTurns, runAgentLoop, type RunAgentOptions } from '../src/core/ai-agent.ts'
import type { LlmCompletionRequest, LlmCompletionResponse } from '../src/core/llm-types.ts'
import type { Session } from '../src/core/session.ts'

function fixture() {
  const executed: string[] = []
  const session = {
    id: 'demo-1',
    state: 'connected',
    host: { name: 'Web', user: 'demo', address: 'localhost', port: 22, os: 'ubuntu' },
    path: '/demo',
    demo: true,
    execCommand: async (cmd: string) => {
      executed.push(cmd)
      return { stdout: 'ran:' + cmd, stderr: '', exitCode: 0, durationMs: 3 }
    },
  } as unknown as Session
  const opts: RunAgentOptions = {
    provider: { id: 'test', name: 'Test', protocol: 'openai-chat', baseUrl: 'http://127.0.0.1/v1', models: ['test'] },
    model: 'test',
    history: [{ role: 'user', content: '检查' }],
    getSession: () => session,
    callLlm: async () => ({ content: '完成', toolCalls: [] }),
    confirmStep: async () => false,
    onStepUpdate: () => {},
    isAborted: () => false,
  }
  return { opts, executed, session }
}

function call(id: string, command = 'echo ' + id) {
  return { id, name: 'run_command', arguments: { command } }
}
const done: LlmCompletionResponse = { content: '完成', toolCalls: [] }

test('recognizable credentials do not reach a model through the screen, tool output, or direct chat text',async()=>{
  const {opts,session}=fixture()
  const canary='fixtureOnly493672'
  opts.history=[{role:'user',content:'请检查\nAuthorization: Bearer '+canary}]
  session.readScreen=()=>({sessionId:session.id,text:'API_KEY='+canary,lines:[]})
  session.execCommand=async()=>({stdout:'user=ops\nurl=https://ops:'+canary+'@test.invalid',stderr:'',exitCode:0,durationMs:1})
  const sent:LlmCompletionRequest[]=[]
  const result=await runAgentLoop({...opts,maxTurns:1,callLlm:async req=>{
    sent.push(req)
    return req.tools?{content:'',toolCalls:[{id:'1',name:'get_server_context',arguments:{}},call('2','echo sample')]}:done
  }})
  assert.equal(sent.length,2)
  assert.ok(!JSON.stringify(sent).includes(canary))
  assert.ok(!JSON.stringify(result.steps).includes(canary))
  assert.match(JSON.stringify(sent[1]),/user=ops/)
})
test('AI read_file will not read sensitive configuration or private keys, even in automatic mode',async()=>{
  const {opts,session}=fixture()
  let reads=0
  session.read=async()=>{reads++;return {text:'secret',revision:'1'}}
  const files=['.env.local','/home/user/.ssh/id_ed25519','/etc/shadow','/var/private.pem','/home/me/.aws/credentials','../.netrc']
  const result=await runAgentLoop({...opts,maxTurns:1,permission:'auto',callLlm:async req=>req.tools?{
    content:'',toolCalls:files.map((path,index)=>({id:String(index),name:'read_file',arguments:{path}}))
  }:done})
  assert.equal(reads,0)
  assert.ok(result.steps.every(item=>item.state==='error'))
})

test('one response with two tools costs one round, both results reach the no-tools summary and resume', async () => {
  const { opts, executed } = fixture()
  const requests: LlmCompletionRequest[] = []
  const result = await runAgentLoop({
    ...opts, reasoningEffort: 'high', maxTurns: 1,
    callLlm: async req => {
      requests.push(structuredClone(req))
      return req.tools ? { content: '', toolCalls: [call('a'), call('b')] } : done
    },
  })
  assert.equal(result.rounds, 1)
  assert.equal(result.pausedAtLimit, true)
  assert.equal(result.steps.length, 2)
  assert.deepEqual(executed, ['echo a', 'echo b'])
  assert.deepEqual(requests.map(r => r.reasoningEffort), ['high', 'high'])
  assert.deepEqual(requests[0].tools?.map(t=>t.name),['get_server_context','get_metric_history','run_command','send_terminal_input','list_files','read_file','edit_file','write_file'])
  assert.equal(requests[1].tools, undefined)
  assert.equal(requests[1].messages.filter(m => m.role === 'tool').length, 2)
  assert.ok(result.resumeHistory)
  const resumed = await runAgentLoop({
    ...opts, history: result.resumeHistory,
    callLlm: async req => {
      assert.equal(req.messages.filter(m => m.role === 'system').length, 1)
      assert.deepEqual(req.messages.slice(-2).map(m => m.toolCallId), ['a', 'b'])
      return done
    },
  })
  assert.equal(resumed.content, '完成')
  assert.equal(resumed.rounds, 0)
  assert.equal(resumed.resumeHistory, undefined)
  assert.deepEqual(executed, ['echo a', 'echo b'])
})

test('a failed summary never invalidates the tool history or executes further calls', async () => {
  const { opts, executed } = fixture()
  const result = await runAgentLoop({
    ...opts, maxTurns: 1,
    callLlm: async req => {
      if (!req.tools) throw new Error('summary unavailable')
      return { content: '', toolCalls: [call('a')] }
    },
  })
  assert.match(result.content, /总结/)
  assert.equal(result.resumeHistory?.at(-1)?.content, 'exitCode: 0\nran:echo a')
  assert.deepEqual(executed, ['echo a'])
})

test('a stopped request cannot run late tools or return a stale answer', async () => {
  const { opts, executed } = fixture()
  let stopped = false
  await assert.rejects(runAgentLoop({
    ...opts, isAborted: () => stopped,
    callLlm: async () => { stopped = true; return done },
  }), /停止/)
  assert.deepEqual(executed, [])
})

test('cancelling an approval or switching sessions while waiting never runs a command', async () => {
  for (const switchHost of [false, true]) {
    const { opts, executed, session } = fixture()
    let stopped = false
    let active = session
    await assert.rejects(runAgentLoop({
      ...opts,
      getSession: () => active,
      isAborted: () => stopped,
      callLlm: async () => ({ content: '', toolCalls: [call('ask', 'sudo uptime')] }),
      confirmStep: async () => {
        if (switchHost) active = { ...session, id: 'other' } as Session
        else stopped = true
        return true
      },
    }), switchHost ? /会话/ : /停止/)
    assert.deepEqual(executed, [])
  }
})

test('no connected session exposes no tools and no other hosts', async () => {
  const { opts } = fixture()
  const result = await runAgentLoop({
    ...opts,
    getSession: () => undefined,
    callLlm: async req => {
      assert.equal(req.tools, undefined)
      assert.doesNotMatch(req.messages[0].content, /connect_ssh|已保存的真实主机/)
      return done
    },
  })
  assert.equal(result.content, done.content)
})

test('default budget is 40 rounds, including when a saved limit is invalid', async () => {
  const { opts, executed } = fixture()
  let requests = 0
  const result = await runAgentLoop({
    ...opts, maxTurns: NaN,
    callLlm: async req => {
      requests++
      return req.tools ? { content: '', toolCalls: [call(String(requests))] } : done
    },
  })
  assert.equal(requests, 41)
  assert.equal(result.rounds, 40)
  assert.equal(executed.length, 40)
  assert.equal(result.pausedAtLimit, true)
})

test('the assistant cannot execute unpublished workspace actions or invent success from empty text', async () => {
  const { opts } = fixture()
  await assert.rejects(runAgentLoop({
    ...opts, callLlm: async () => ({ content: '', toolCalls: [{ id: 'bad', name: 'connect_ssh', arguments: {} }] }),
  }), /不可用|未授权/)
  await assert.rejects(runAgentLoop({
    ...opts, callLlm: async () => ({ content: '', toolCalls: [] }),
  }), /未返回/)
})

function permissionFixture() {
  const executed: string[] = []
  const written: string[] = []
  const typed: string[] = []
  const session = {
    id: 's-1', state: 'connected', demo: false, path: '/tmp',
    host: { name: 'Web', user: 'root', address: '203.0.113.10', port: 22, os: 'ubuntu' },
    execCommand: async (cmd: string) => { executed.push(cmd); return { stdout: 'ok', stderr: '', exitCode: 0, durationMs: 1 } },
    sendRaw: (text: string) => { typed.push(text) },
    read: async () => { throw new Error('missing') },
    change: async (action: { path: string }) => { written.push(action.path) },
  } as unknown as Session
  return { session, executed, written, typed }
}

const modes = ['ask', 'guarded', 'auto'] as const
const calls = [
  { id: 'safe', name: 'run_command', arguments: { command: 'echo ok' }, risk: 'safe' },
  { id: 'caution', name: 'run_command', arguments: { command: 'sudo uptime' }, risk: 'caution' },
  { id: 'danger', name: 'run_command', arguments: { command: 'rm -rf /tmp/scratch' }, risk: 'danger' },
  { id: 'write', name: 'write_file', arguments: { path: '/tmp/new.conf', text: 'a=1' }, risk: 'caution' },
  { id: 'input', name: 'send_terminal_input', arguments: { text: 'uptime', execute: true }, risk: 'caution' },
  { id: 'input-danger', name: 'send_terminal_input', arguments: { text: 'reboot', execute: true }, risk: 'danger' },
]

for (const mode of modes) {
  test(`permission ${mode}: only the risk levels it allows run without asking`, async () => {
    for (const item of calls) {
      const { session, executed, written, typed } = permissionFixture()
      let approvals = 0
      let sent = false
      const { opts } = fixture()
      await runAgentLoop({
        ...opts, getSession: () => session, permission: mode,
        callLlm: async req => {
          if (req.tools && !sent) {
            sent = true
            return { content: '', toolCalls: [{ id: 'x', name: item.name, arguments: item.arguments }] }
          }
          return { content: '完成', toolCalls: [] }
        },
        confirmStep: async () => { approvals++; return false },
      })
      const expected = Number(item.risk==='danger'||item.name==='write_file'||
        (item.risk!=='safe'&&(mode==='ask'||mode==='guarded'&&item.name==='send_terminal_input')))
      assert.equal(approvals, expected, `${mode} / ${item.id}`)
      const ran = executed.length + written.length + typed.length
      assert.equal(ran, expected ? 0 : 1, `${mode} / ${item.id} side effects`)
    }
  })
}

test('denying a guarded or ask approval records a denial and runs nothing', async () => {
  const { session, executed, written } = permissionFixture()
  const audits: string[] = []
  const { opts } = fixture()
  let sent = false
  const result = await runAgentLoop({
    ...opts, getSession: () => session, permission: 'ask',
    callLlm: async req => {
      if (req.tools && !sent) {
        sent = true
        return { content: '', toolCalls: [{ id: 'w', name: 'write_file', arguments: { path: '/tmp/a', text: 'x' } }] }
      }
      return { content: '完成', toolCalls: [] }
    },
    confirmStep: async () => false,
    onAudit: (_tool, _summary, status) => { audits.push(status) },
  })
  assert.equal(result.steps[0].state, 'denied')
  assert.equal(executed.length + written.length, 0)
  assert.ok(audits.includes('denied'))
})

test('a stopped run never executes an auto-approved command', async () => {
  const { session, executed } = permissionFixture()
  const { opts } = fixture()
  let stopped = false
  await assert.rejects(runAgentLoop({
    ...opts, getSession: () => session, permission: 'auto', isAborted: () => stopped,
    callLlm: async () => { stopped = true; return { content: '', toolCalls: [call('a', 'sudo uptime')] } },
  }), /停止/)
  assert.equal(executed.length, 0)
})

test('single command timeout defaults to 45s, offers only the documented values and passes through to exec', async () => {
  assert.equal(DEFAULT_COMMAND_TIMEOUT_SECONDS, 45)
  assert.equal(normalizeCommandTimeout(undefined), 45)
  assert.equal(normalizeCommandTimeout(60), 45)
  assert.equal(normalizeCommandTimeout(300), 300)
  for (const seconds of [45, 90, 180, 300]) {
    const { session } = permissionFixture()
    const seen: number[] = []
    ;(session as unknown as { execCommand: (c: string, t: number) => Promise<unknown> }).execCommand = async (_c, t) => {
      seen.push(t)
      return { stdout: 'ok', stderr: '', exitCode: 0, durationMs: 1 }
    }
    const { opts } = fixture()
    let sent = false
    await runAgentLoop({
      ...opts, getSession: () => session, permission: 'auto', commandTimeoutSeconds: seconds,
      callLlm: async req => {
        if (req.tools && !sent) { sent = true; return { content: '', toolCalls: [call('t', 'echo t')] } }
        return done
      },
    })
    assert.deepEqual(seen, [seconds * 1000])
  }
})

test('a timed-out command reports that the remote side may still run and is never resent automatically', async () => {
  const { session, executed } = permissionFixture()
  ;(session as unknown as { execCommand: (c: string, t: number) => Promise<unknown> }).execCommand = async (cmd: string, t: number) => {
    executed.push(cmd + ' @' + t)
    throw new Error('命令执行超时（45 秒）')
  }
  const { opts } = fixture()
  const requests: LlmCompletionRequest[] = []
  let first = true
  const result = await runAgentLoop({
    ...opts, getSession: () => session, permission: 'auto', commandTimeoutSeconds: 45,
    callLlm: async req => {
      requests.push(structuredClone(req))
      if (req.tools && first) { first = false; return { content: '', toolCalls: [call('slow', 'apt-get upgrade -y')] } }
      return done
    },
  })
  assert.deepEqual(executed, ['apt-get upgrade -y @45000'])
  const followUp = requests.at(-1)
  const toolMsg = followUp?.messages.find(m => m.role === 'tool')
  assert.match(String(toolMsg?.content), /可能仍在执行/)
  assert.match(String(toolMsg?.content), /不要自动重发/)
  assert.equal(result.steps[0].state, 'error')
})

test('tool rounds have no upper cap: 0 means unlimited and large explicit budgets are accepted', async () => {
  assert.equal(normalizeMaxTurns(0), Infinity)
  assert.equal(normalizeMaxTurns(Infinity), Infinity)
  assert.equal(normalizeMaxTurns(500), 500)
  assert.equal(normalizeMaxTurns(1), 1)
  assert.equal(normalizeMaxTurns(undefined), 40)
  assert.equal(normalizeMaxTurns(-1), 40)
  const { opts, executed } = fixture()
  let requests = 0
  const result = await runAgentLoop({
    ...opts, maxTurns: 0,
    callLlm: async () => {
      requests++
      if (requests <= 250) return { content: '', toolCalls: [call(String(requests))] }
      return done
    },
  })
  assert.equal(result.rounds, 250)
  assert.equal(result.pausedAtLimit, undefined)
  assert.equal(executed.length, 250)
  assert.equal(requests, 251)
})

test('multi-agent coordination exposes delegate_task and runs a sub-agent that cannot delegate again', async () => {
  const { opts, executed } = fixture()
  const seen: string[][] = []
  let mainStep = 0
  const result = await runAgentLoop({
    ...opts, permission: 'auto', multiAgent: true,
    callLlm: async req => {
      const names = (req.tools ?? []).map(t => t.name)
      seen.push(names)
      if (names.includes('delegate_task')) {
        mainStep++
        if (mainStep === 1) return { content: '', toolCalls: [{ id: 'd1', name: 'delegate_task', arguments: { task: '检查系统运行时间', role: '系统检查' } }] }
        return done
      }
      // Sub-agent: no delegate_task, has the same tools otherwise.
      assert.equal(names.some(n => n === 'delegate_task'), false)
      assert.ok(names.includes('run_command'))
      assert.deepEqual(names,['get_server_context','get_metric_history','run_command','send_terminal_input','list_files','read_file','edit_file','write_file'])
      const hasToolResult = req.messages.some(m => m.role === 'tool')
      return hasToolResult ? { content: '子智能体结论：运行正常', toolCalls: [] }
        : { content: '', toolCalls: [call('s1', 'uptime')] }
    },
  })
  assert.deepEqual(executed, ['uptime'])
  assert.match(String(result.steps[0].output), /\[系统检查\] 子智能体结论：运行正常/)
  assert.equal(seen[0].includes('delegate_task'), true)
})

test('without the multi-agent switch no delegate_task tool is offered', async () => {
  const { opts } = fixture()
  await runAgentLoop({
    ...opts,
    callLlm: async req => {
      assert.equal((req.tools ?? []).some(t => t.name === 'delegate_task'), false)
      return done
    },
  })
})

test('with ask permission delegation needs approval and sub-agents are read-only', async () => {
  const { opts } = fixture()
  const approvals: string[] = []
  let mainStep = 0
  let subTools: string[] = []
  const result = await runAgentLoop({
    ...opts, permission: 'ask', multiAgent: true,
    confirmStep: async step => { approvals.push(step.label); return true },
    callLlm: async req => {
      const names = (req.tools ?? []).map(t => t.name)
      if (names.includes('delegate_task')) {
        mainStep++
        if (mainStep === 1) return { content: '', toolCalls: [{ id: 'd', name: 'delegate_task', arguments: { task: '列出文件' } }] }
        return done
      }
      subTools = names
      return req.messages.some(m => m.role === 'tool') ? { content: '已列目录', toolCalls: [] }
        : { content: '', toolCalls: [{ id: 'l', name: 'list_files', arguments: { path: '/demo' } }] }
    },
  })
  assert.deepEqual(approvals, ['委派子智能体'])
  assert.deepEqual([...subTools].sort(), ['get_server_context', 'list_files', 'read_file'])
  assert.match(String(result.steps[0].output), /已列目录/)
})

test('#4 #11 #18 risk approval blocks unknown writes, wraps returned summaries and only advertises active tools',async()=>{
  const {opts,executed}=fixture()
  const reviews:string[]=[],shown:string[]=[]
  const result=await runAgentLoop({...opts,permission:'ask',maxTurns:1,
    onReasoning:summary=>shown.push(summary),
    callLlm:async req=>{
      assert.ok(!req.tools?.some(tool=>tool.name==='connect_ssh'))
      return req.tools?{content:'',reasoning:'provider step',toolCalls:[{id:'review',name:'run_command',arguments:{command:'sed -i s/a/b/ app.conf'}}]}:
        {content:'finished',reasoning:'provider summary',toolCalls:[]}
    },
    confirmStep:async step=>{reviews.push(step.detail);return false}
  })
  assert.equal(result.content,'finished')
  assert.equal(reviews.length,1)
  assert.deepEqual(executed,[])
  assert.deepEqual(shown,['provider step','provider summary'])
})

