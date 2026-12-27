import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentApiServer } from '../electron/agent-api.ts'
import { AiUsageTracker, estimateCostUsd } from '../src/core/ai-usage.ts'
import { executeFleetRunbook, parseRunbookJson, serializeRunbook, type OpsRunbook } from '../src/core/ai-runbook.ts'
import { exportMemoriesJson, importMemoriesJson, rankMemories, type AiMemoryEntry } from '../src/core/ai-memory.ts'

test('R5-P2: AgentApiServer persists redacted MCP audit across restarts and rotates token cleanly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'r5-mcp-audit-'))
  const configPath = join(dir, 'ai-bridge.json')
  const auditPath = join(dir, 'ai-audit.jsonl')
  const makeServer = () => new AgentApiServer({
    configPath,
    auditPath,
    getHosts: async () => [],
    getSessions: async () => [],
    getTerminalScreen: async id => ({ sessionId: id, lines: [], text: '' }),
    performUiAction: async () => ({}),
    exec: async () => ({ stdout: '', stderr: '', exitCode: 0, durationMs: 1 }),
    sendInput: async () => {},
    metrics: async () => { throw new Error('unused') },
    listFiles: async () => ({}),
    readFile: async () => ({}),
    changeFile: async () => {},
    getSessionHostName: () => undefined,
    requestApproval: async () => false,
    onStatus: () => {},
    onAudit: () => {},
  })

  const s1 = makeServer()
  try {
    await s1.setEnabled(true, 0)
    const oldToken = s1.status.token
    const res1 = await fetch(s1.status.endpoint + '/v1/status', { headers: { Authorization: 'Bearer ' + oldToken } })
    assert.equal(res1.status, 200)

    await s1.rotateToken()
    const newToken = s1.status.token
    assert.notEqual(newToken, oldToken)
    const resOld = await fetch(s1.status.endpoint + '/v1/status', { headers: { Authorization: 'Bearer ' + oldToken } })
    assert.equal(resOld.status, 401)
    const resNew = await fetch(s1.status.endpoint + '/v1/status', { headers: { Authorization: 'Bearer ' + newToken } })
    assert.equal(resNew.status, 200)

    await s1.flushAudit()
    const rawDisk = await readFile(auditPath, 'utf8')
    assert.ok(!rawDisk.includes(oldToken))
    assert.ok(!rawDisk.includes(newToken))
    assert.ok(rawDisk.includes('rotate_token'))
    await s1.stop()

    // Restart server and verify persisted audit reloads
    const s2 = makeServer()
    await s2.loadSavedConfig()
    try {
      assert.ok(s2.audit.some(e => e.tool === 'rotate_token'))
      assert.ok(s2.audit.some(e => e.tool === 'status'))
      s2.clearAudit()
      await s2.flushAudit()
      assert.equal(s2.audit.length, 0)
    } finally {
      await s2.stop()
    }
  } finally {
    await s1.stop()
    await rm(dir, { recursive: true, force: true })
  }
})

test('R5-P2: AiUsageTracker aggregates tokens and estimates local vs cloud costs', () => {
  assert.equal(estimateCostUsd('ollama/qwen2.5:14b', 10000, 2000), 0)
  assert.ok(estimateCostUsd('gpt-4o-mini', 1_000_000, 1_000_000) > 0.7)

  const tracker = new AiUsageTracker()
  tracker.record({ providerId: 'p1', model: 'gpt-4o-mini', sessionId: 's1', promptTokens: 2000, completionTokens: 500 })
  tracker.record({ providerId: 'p2', model: 'ollama/llama3', sessionId: 's1', promptTokens: 4000, completionTokens: 1000 })
  tracker.record({ providerId: 'p1', model: 'gpt-4o-mini', sessionId: 's2', promptTokens: 1000, completionTokens: 500 })

  const all = tracker.summarize()
  assert.equal(all.requests, 3)
  assert.equal(all.totalTokens, 9000)
  assert.equal(all.byModel['ollama/llama3'].estimatedUsd, 0)
  assert.ok(all.byModel['gpt-4o-mini'].estimatedUsd > 0)

  const s1Only = tracker.summarize({ sessionId: 's1' })
  assert.equal(s1Only.requests, 2)
  assert.equal(s1Only.totalTokens, 7500)
})

test('R5-P2: Controlled Fleet Ops enforces canary circuit-breaker, human approval on prod/mutations, and secret filtering', async () => {
  const rb: OpsRunbook = {
    id: 'nginx-check',
    name: 'Nginx 健康巡检与重载',
    canaryCount: 1,
    stopOnCanaryFailure: true,
    steps: [
      { id: 's1', title: '检查磁盘', command: 'df -h' },
      { id: 's2', title: '重载服务', command: 'systemctl reload nginx' },
    ],
  }
  const serialized = serializeRunbook(rb)
  const parsed = parseRunbookJson(serialized)
  assert.equal(parsed.steps.length, 2)

  // Reject secrets inside runbook
  assert.throws(() => serializeRunbook({ ...rb, steps: [{ id: 'x', title: 'bad', command: 'export API_KEY=sk-1234567890abcdef' }] }))

  const approvals: string[] = []
  const execCalls: string[] = []
  const targets = [
    { sessionId: 'c1', hostId: 'h1', hostName: 'Canary-1', production: false },
    { sessionId: 'r1', hostId: 'h2', hostName: 'Prod-1', production: true },
  ]

  // Scenario A: Canary fails on reload -> rollout to Prod-1 is aborted automatically
  const reportFail = await executeFleetRunbook(rb, targets, {
    token: 'tok-secret-999',
    approve: async req => { approvals.push(req.target.hostName + ':' + req.step.id); return true },
    exec: async (sid, cmd) => {
      execCalls.push(sid + ':' + cmd)
      if (cmd.includes('reload')) return { stdout: 'token tok-secret-999 failed', stderr: 'err', exitCode: 1, durationMs: 12 }
      return { stdout: 'ok', stderr: '', exitCode: 0, durationMs: 5 }
    },
  })
  assert.equal(reportFail.abortedAfterCanary, true)
  assert.equal(reportFail.hosts[0].status, 'failed')
  assert.equal(reportFail.hosts[1].status, 'aborted')
  assert.ok(!reportFail.hosts[0].steps[1].output?.includes('tok-secret-999'))
  assert.deepEqual(approvals, ['Canary-1:s2']) // safe step s1 skipped approval on non-prod; mutation s2 required approval

  // Scenario B: Canary succeeds, Prod-1 requires approval even on read-only step s1
  approvals.length = 0
  const reportOk = await executeFleetRunbook(rb, targets, {
    approve: async req => { approvals.push(req.target.hostName + ':' + req.step.id); return req.step.id !== 's2' || req.target.hostName !== 'Prod-1' },
    exec: async () => ({ stdout: 'ok', stderr: '', exitCode: 0, durationMs: 4 }),
  })
  assert.equal(reportOk.abortedAfterCanary, false)
  assert.equal(reportOk.hosts[0].status, 'ok')
  assert.equal(reportOk.hosts[1].status, 'denied')
  assert.deepEqual(approvals, ['Canary-1:s2', 'Prod-1:s1', 'Prod-1:s2'])
})

test('R5-P2: Hybrid memory retrieval and scope-isolated JSON export/import', () => {
  const entries: AiMemoryEntry[] = [
    { id: '1', scope: 'host-a', kind: 'host', text: 'Nginx 反向代理配置位于 /etc/nginx/conf.d，修改后需要 reload', createdAt: 1, updatedAt: 10 },
    { id: '2', scope: 'host-a', kind: 'lesson', text: 'PostgreSQL 慢查询日志在 /var/log/postgresql', createdAt: 1, updatedAt: 20 },
    { id: '3', scope: 'host-b', kind: 'host', text: 'Redis 缓存端口 6379，绑定内网', createdAt: 1, updatedAt: 30 },
  ]
  const ranked = rankMemories(entries.filter(e => e.scope === 'host-a'), 'nginx 代理配置在哪')
  assert.equal(ranked[0].id, '1')

  // Export only host-a
  const json = exportMemoriesJson(entries, 'host-a')
  assert.ok(json.includes('Nginx'))
  assert.ok(!json.includes('Redis'))

  // Import into host-c binds strictly to host-c and strips secrets / duplicates
  const payload = JSON.stringify({
    format: 'AstraShell-Memories',
    version: 1,
    items: [
      { kind: 'host', text: 'Nginx 反向代理配置位于 /etc/nginx/conf.d' },
      { kind: 'host', text: 'password=supersecretvalue1234' },
      { kind: 'host', text: 'Nginx 反向代理配置位于 /etc/nginx/conf.d' },
    ],
  })
  const imported = importMemoriesJson(payload, 'host-c', entries)
  assert.equal(imported.added, 1)
  assert.equal(imported.skipped, 2)
  assert.equal(imported.merged.at(-1)?.scope, 'host-c')
})
