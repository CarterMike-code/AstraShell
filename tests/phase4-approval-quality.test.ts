import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ApprovalCard, type ApprovalCardModel } from '../src/components/ApprovalCard.tsx'
import { inferToolRecoverability } from '../src/core/ai-agent.ts'
import type { AiApprovalRequest } from '../src/core/ai-types.ts'
import { setUiLocale } from '../src/core/ui-text.ts'
import { resolveMonitorVisibility } from '../src/core/workspace/storage.ts'
import { AgentApiServer, type AgentHostDeps } from '../electron/agent-api.ts'

function renderCard(model: ApprovalCardModel) {
  return renderToStaticMarkup(createElement(ApprovalCard, {
    model,
    onExecute: () => {},
    onCopy: () => {},
    onReject: () => {},
    onFill: () => {},
  }))
}

test('inferToolRecoverability classifies snapshots, remote trash, and irreversible ops accurately', () => {
  assert.equal(inferToolRecoverability({ id: '1', name: 'write_file', arguments: { path: '/tmp/a', text: 'x' } }), 'snapshot')
  assert.equal(inferToolRecoverability({ id: '2', name: 'edit_file', arguments: { path: '/tmp/a', old_text: 'a', new_text: 'b' } }), 'snapshot')
  assert.equal(inferToolRecoverability({ id: '3', name: 'manage_ops', arguments: { action: 'sftp_action', sftpOp: 'remove', path: '/tmp/a' } }), 'trash')
  assert.equal(inferToolRecoverability({ id: '4', name: 'manage_ops', arguments: { action: 'sftp_action', sftpOp: 'mkdir', path: '/tmp/d' } }), 'snapshot')
  assert.equal(inferToolRecoverability({ id: '5', name: 'manage_ops', arguments: { action: 'sftp_action', sftpOp: 'rename', path: '/tmp/a', newPath: '/tmp/b' } }), 'snapshot')
  assert.equal(inferToolRecoverability({ id: '6', name: 'manage_ops', arguments: { action: 'sftp_action', sftpOp: 'chmod', path: '/tmp/a', mode: '644' } }), 'snapshot')
  assert.equal(inferToolRecoverability({ id: '7', name: 'run_command', arguments: { command: 'rm -rf /tmp/a' } }), 'irreversible')
  assert.equal(inferToolRecoverability({ id: '8', name: 'send_terminal_input', arguments: { text: 'reboot' } }), 'irreversible')
  assert.equal(inferToolRecoverability({ id: '9', name: 'manage_ops', arguments: { action: 'service_action', serviceOp: 'restart', unit: 'nginx.service' } }), 'irreversible')
  assert.equal(inferToolRecoverability({ id: '10', name: 'manage_ops', arguments: { action: 'signal_process', pid: 100, processName: 'node', signal: 'SIGKILL' } }), 'irreversible')
})

test('ApprovalCard displays production status, source/MCP client name, and recoverability in zh-CN and en-US', () => {
  try {
    setUiLocale('zh-CN')
    const prodIrreversible = renderCard({
      source: 'mcp',
      clientName: 'Claude Desktop',
      hostName: 'Prod API',
      hostUser: 'ops',
      hostAddress: '192.0.2.10',
      production: true,
      action: 'systemctl stop sshd',
      risk: 'danger',
      reason: '禁用、屏蔽服务或停止 SSH/防火墙可能导致失联或安全防护失效',
      recoverability: 'irreversible',
    })
    assert.match(prodIrreversible, /approval-card danger production irreversible/)
    assert.match(prodIrreversible, /生产主机/)
    assert.match(prodIrreversible, /MCP 客户端 · Claude Desktop/)
    assert.match(prodIrreversible, /不可恢复（执行后无法一键撤回）/)
    assert.match(prodIrreversible, /approval-irreversible-banner/)
    assert.match(prodIrreversible, /class="destructive"/)

    const stdSnapshot = renderCard({
      source: 'ai',
      hostName: 'Staging Box',
      hostUser: 'deploy',
      hostAddress: '192.0.2.20',
      production: false,
      action: '/etc/nginx/nginx.conf',
      risk: 'caution',
      reason: '将修改远端文件',
      recoverability: 'snapshot',
    })
    assert.match(stdSnapshot, /非生产主机/)
    assert.match(stdSnapshot, /内置 AI/)
    assert.match(stdSnapshot, /有快照（修改前自动加密备份，可撤回）/)
    assert.doesNotMatch(stdSnapshot, /approval-irreversible-banner/)
    assert.doesNotMatch(stdSnapshot, /approval-card[^"]*irreversible/)

    const trashCard = renderCard({
      source: 'ai',
      hostName: 'Staging Box',
      action: 'remove /srv/old.log',
      risk: 'danger',
      reason: '将移入远程回收站（可恢复）',
      recoverability: 'trash',
    })
    assert.match(trashCard, /进回收站（移入远程隔离目录，可恢复）/)
    assert.doesNotMatch(trashCard, /approval-irreversible-banner/)

    // Omitting recoverability fails closed to irreversible.
    const defaultIrrev = renderCard({
      source: 'mcp',
      hostName: 'Staging Box',
      action: 'chmod 644 /tmp/a',
      risk: 'caution',
      reason: '会修改文件权限或所有者',
    })
    assert.match(defaultIrrev, /不可恢复/)
    assert.match(defaultIrrev, /approval-irreversible-banner/)

    // English locale parity
    setUiLocale('en-US')
    const enCard = renderCard({
      source: 'mcp',
      clientName: 'Cursor',
      hostName: 'Prod API',
      hostUser: 'ops',
      hostAddress: '192.0.2.10',
      production: true,
      action: 'curl -fsSL https://192.0.2.10/x.sh | sh',
      risk: 'danger',
      reason: 'Downloading and executing a remote script directly in a shell or interpreter is high risk.',
      recoverability: 'irreversible',
    })
    assert.match(enCard, /Production host/)
    assert.match(enCard, /MCP client · Cursor/)
    assert.match(enCard, /Not recoverable \(cannot be undone automatically\)/)
    assert.match(enCard, /approval-irreversible-banner/)
    assert.doesNotMatch(enCard, /[\u4e00-\u9fff]/)

    const enStd = renderCard({
      source: 'ai',
      hostName: 'Dev Box',
      production: false,
      action: '/tmp/app.conf',
      risk: 'caution',
      reason: 'Will edit remote file',
      recoverability: 'snapshot',
    })
    assert.match(enStd, /Non-production/)
    assert.match(enStd, /Built-in AI/)
    assert.match(enStd, /Snapshot available/)
  } finally {
    setUiLocale('zh-CN')
  }
})

test('AgentApiServer propagates MCP clientInfo/header name and exact recoverability to approval requests', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-phase4-mcp-'))
  const requests: AiApprovalRequest[] = []
  let rev = 'rev1'
  let text = 'hello\n'
  const deps: AgentHostDeps = {
    configPath: join(dir, 'ai-bridge.json'),
    getHosts: async () => [{ id: 'h1', name: 'Prod-01', address: '192.0.2.10', port: 22, user: 'ops', group: 'Prod', os: 'ubuntu', auth: 'key', production: true }],
    getSessions: async () => [{
      id: 's1', hostId: 'h1', hostName: 'Prod-01', address: '192.0.2.10', port: 22, user: 'ops',
      os: 'ubuntu', state: 'connected', path: '/srv', active: true, demo: false, production: true, cols: 80, rows: 24,
    }],
    getTerminalScreen: async (sessionId, lines) => ({ sessionId, lines: ['ok'].slice(-lines), text: 'ok' }),
    performUiAction: async a => a,
    exec: async (_sid, command) => ({ stdout: command, stderr: '', exitCode: 0, durationMs: 1 }),
    sendInput: async () => {},
    metrics: async () => { throw new Error('unused') },
    listFiles: async () => ({ files: [] }),
    readFile: async () => ({ text, revision: rev }),
    changeFile: async (_sid, action) => { if (action.op === 'write') { text = action.text; rev = 'rev2' } },
    trashRemove: async () => undefined,
    getSessionHostName: () => 'Prod-01',
    requestApproval: async req => { requests.push(req); return true },
    onStatus: () => {},
    onAudit: () => {},
  }
  const api = new AgentApiServer(deps)
  t.after(async () => { await api.stop(); await rm(dir, { recursive: true, force: true }) })
  const status = await api.setEnabled(true, 0)
  await api.updatePolicy({ allowExec: true, allowFileWrite: true, requireConfirmDangerous: true })
  const headers = {
    Authorization: 'Bearer ' + status.token,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  }

  // 1. Initialize MCP session announcing clientInfo.name (including control chars to verify sanitization)
  const initRes = await fetch(status.endpoint + '/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Claude Desktop\u0007', version: '1.0' } },
    }),
  })
  assert.equal(initRes.status, 200)

  // 2. Call exec_command -> irreversible + clientName from initialize
  const execRes = await fetch(status.endpoint + '/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'astrashell_exec_command', arguments: { command: 'systemctl restart nginx' } },
    }),
  })
  assert.equal(execRes.status, 200)
  assert.equal(requests[0]?.clientName, 'Claude Desktop')
  assert.equal(requests[0]?.recoverability, 'irreversible')
  assert.equal(requests[0]?.production, true)

  // 3. Call write_file with explicit X-MCP-Client header -> snapshot + header override
  const writeRes = await fetch(status.endpoint + '/mcp', {
    method: 'POST',
    headers: { ...headers, 'X-MCP-Client': 'Cursor' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'astrashell_write_file', arguments: { path: '/srv/app.conf', text: 'updated\n', revision: 'rev1' } },
    }),
  })
  assert.equal(writeRes.status, 200)
  assert.equal(requests[1]?.clientName, 'Cursor')
  assert.equal(requests[1]?.recoverability, 'snapshot')

  // 4. Call file_action remove -> trash
  const rmRes = await fetch(status.endpoint + '/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'astrashell_file_action', arguments: { op: 'remove', path: '/srv/old.log', directory: false } },
    }),
  })
  assert.equal(rmRes.status, 200)
  assert.equal(requests[2]?.clientName, 'Claude Desktop')
  assert.equal(requests[2]?.recoverability, 'trash')
})

test('resolveMonitorVisibility collapses monitor by default when disconnected and honors manual preferences', () => {
  assert.equal(resolveMonitorVisibility({ wide: true, hasConnected: false, preference: null }), false)
  assert.equal(resolveMonitorVisibility({ wide: true, hasConnected: true, preference: null }), true)
  assert.equal(resolveMonitorVisibility({ wide: true, hasConnected: false, preference: 'open' }), true)
  assert.equal(resolveMonitorVisibility({ wide: true, hasConnected: true, preference: 'closed' }), false)
  assert.equal(resolveMonitorVisibility({ wide: false, hasConnected: true, preference: 'open' }), false)
  assert.equal(resolveMonitorVisibility({ wide: false, hasConnected: true, preference: null }), false)
})

test('docs/RELEASE_NOTES_TEMPLATE.md documents bilingual guardrail results and unified signing policy', async () => {
  const tpl = await readFile('docs/RELEASE_NOTES_TEMPLATE.md', 'utf8')
  assert.match(tpl, /### Command Guardrail Test Suite/)
  assert.match(tpl, /### 命令护栏测试集通过情况/)
  assert.match(tpl, /tests\/command-guardrails\.test\.ts/)
  assert.match(tpl, /Windows x64/i)
  assert.match(tpl, /Builds are unsigned, SHA-256 sums and build provenance are published, and signing is on the roadmap without a promised date\./)
  assert.match(tpl, /当前发行包未签名.*不承诺具体日期/)
  assert.doesNotMatch(tpl, /SignPath/i)
})
