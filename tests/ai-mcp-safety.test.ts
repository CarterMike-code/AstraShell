import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { actionNeedsApproval, detectRisk } from '../src/core/beginner.ts'
import { redactForChat, redactMessages } from '../src/core/privacy.ts'
import { exportAuditLog, filterAudit, inferAuditSource } from '../src/core/audit-log.ts'
import { FileBackupStore } from '../src/core/file-backups.ts'
import { AgentApiServer, type AgentHostDeps } from '../electron/agent-api.ts'
import { setUiLocale } from '../src/core/ui-text.ts'
import { describeAppControlCall } from '../src/core/ai-app-control.ts'

test('English removal previews require literal booleans and keep the supplied path intact', () => {
  setUiLocale('en-US')
  try {
    const preview = (recursive: unknown) => describeAppControlCall({
      name: 'manage_ops', id: 'remove', arguments: {
        action: 'sftp_action', sftpOp: 'remove', directory: true, recursive, path: '/tmp/$&{0}',
      },
    })
    assert.equal(preview('true')?.reason, 'Move /tmp/$&{0} to remote trash (recoverable).')
    assert.equal(preview(true)?.reason, 'Move directory /tmp/$&{0} and all its contents to remote trash (recoverable).')
    assert.equal(preview(true)?.risk, 'danger')
  } finally { setUiLocale('zh-CN') }
})

const HIGH_RISK = [
  'sed -i s/a/b/ /etc/nginx/nginx.conf',
  "sed -i 's/foo/bar/' app.conf",
  'echo value > /etc/nginx/nginx.conf',
  'echo value >> /etc/hosts',
  'tee /etc/example',
  'printf x | tee /tmp/out',
  'sh -c "echo hi"',
  'bash -c "id"',
  'python -c "print(1)"',
  'python3 -c "import os"',
  'iptables -F',
  'chmod -R 777 /var/www',
  'chmod 777 /opt/app',
  'chown -R root:root /var/www',
  'dd if=/dev/zero of=/dev/sda',
  'dd if=disk.img of=/tmp/out.img',
  'mkfs.ext4 /dev/sdb1',
]

test('Wave 4 high-risk commands are classified as danger with a concrete reason', () => {
  setUiLocale('zh-CN')
  for (const command of HIGH_RISK) {
    const risk = detectRisk(command)
    assert.equal(risk.level, 'danger', command)
    assert.ok(risk.reason && risk.reason.length > 4, command)
    assert.equal(actionNeedsApproval({ risk: risk.level, permission: 'auto', source: 'ai' }), true, command)
  }
  assert.equal(detectRisk('ls -lah').level, 'safe')
  assert.equal(detectRisk('sed -n 1p app.conf').level, 'caution')
  assert.equal(detectRisk('chmod 644 file.txt').level, 'caution')
})

test('Wave 4 high-risk reasons stay bilingual', () => {
  setUiLocale('en-US')
  assert.match(detectRisk('sed -i s/a/b/ app.conf').reason ?? '', /sed -i|in place/i)
  assert.match(detectRisk('python -c "print(1)"').reason ?? '', /python -c/i)
  setUiLocale('zh-CN')
})

test('production hosts require confirmation for caution actions even in auto mode', () => {
  assert.equal(actionNeedsApproval({ risk: 'caution', production: true, permission: 'auto', source: 'ai' }), true)
  assert.equal(actionNeedsApproval({ risk: 'safe', production: true, permission: 'auto', source: 'ai' }), false)
  assert.equal(actionNeedsApproval({ risk: 'caution', production: true, source: 'mcp', requireConfirmDangerous: false }), true)
  assert.equal(actionNeedsApproval({ risk: 'caution', production: false, source: 'mcp', requireConfirmDangerous: false }), false)
})

test('local redaction masks private keys, bearer tokens, API keys and password assignments', () => {
  const sample = [
    'Authorization: Bearer abcdefghijk',
    'password=super-secret',
    'api_key: abcd1234',
    '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----',
    'token sk-abcdefghijklmnopqrstuvwxyz',
  ].join('\n')
  const redacted = redactForChat(sample)
  assert.match(redacted, /私钥已隐藏|Private key hidden/)
  assert.doesNotMatch(redacted, /super-secret|abcdefghijk|sk-abcdefghijklmnopqrstuvwxyz/)
  const messages = redactMessages([{ role: 'user', content: sample }])
  assert.equal(messages[0].content, redacted)
})

test('audit filters by host and source and exports redacted JSON', () => {
  const entries = [
    { id: '1', time: 1, method: 'AGENT', path: '/', tool: 'run_command', summary: 'df -h', status: 'ok' as const, hostName: 'Web Server', source: 'ai' as const },
    { id: '2', time: 2, method: 'POST', path: '/mcp', tool: 'exec_command', summary: 'uptime', status: 'ok' as const, hostName: 'Database', source: 'mcp' as const },
    { id: '3', time: 3, method: 'LOCAL', path: '/sandbox', tool: 'exec_command', summary: 'password=hidden-me', status: 'ok' as const, hostName: 'Web Server', source: 'user' as const },
  ]
  assert.equal(inferAuditSource(entries[0]), 'ai')
  assert.deepEqual(filterAudit(entries, { host: 'Web Server' }).map(item => item.id), ['1', '3'])
  assert.deepEqual(filterAudit(entries, { source: 'mcp' }).map(item => item.id), ['2'])
  const exported = exportAuditLog(filterAudit(entries, { source: 'user' }))
  assert.match(exported, /"source": "user"/)
  assert.doesNotMatch(exported, /hidden-me/)
})

test('file backup store keeps pre-edit snapshots for one-click restore', () => {
  const store = new FileBackupStore()
  const backup = store.capture({
    sessionId: 's1', hostName: 'Web Server', path: '/etc/nginx/nginx.conf',
    created: false, beforeText: 'worker_processes auto;\n', source: 'ai',
  })
  assert.equal(store.get(backup.id)?.beforeText, 'worker_processes auto;\n')
  store.remove(backup.id)
  assert.equal(store.get(backup.id), undefined)
})

test('MCP production caution commands require approval and file writes keep a restorable backup', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-wave4-'))
  let approved = false
  let written = 'worker_processes auto;\n'
  const approvals: Array<{ production?: boolean; risk?: string; reason: string; command: string }> = []
  let revision = 'rev1'
  const deps: AgentHostDeps = {
    configPath: join(dir, 'ai-bridge.json'),
    getHosts: async () => [{ id: 'h1', name: 'Prod', address: '127.0.0.1', port: 22, user: 'root', group: 'Prod', os: 'ubuntu', auth: 'password', production: true }],
    getSessions: async () => [{
      id: 's1', hostId: 'h1', hostName: 'Prod', address: '127.0.0.1', port: 22, user: 'root',
      os: 'ubuntu', state: 'connected', path: '/root', active: true, demo: false, production: true, cols: 80, rows: 24,
    }],
    getTerminalScreen: async (sessionId, lines) => ({ sessionId, lines: ['ok'].slice(-lines), text: 'ok' }),
    performUiAction: async action => action,
    exec: async (_sid, command) => ({ stdout: command, stderr: '', exitCode: 0, durationMs: 1 }),
    sendInput: async () => {},
    metrics: async () => { throw new Error('unused') },
    listFiles: async () => ({ files: [] }),
    readFile: async () => ({ text: written, revision }),
    changeFile: async (_sid, action) => { if (action.op === 'write') { written = action.text; revision = 'rev-' + written.length } },
    getSessionHostName: () => 'Prod',
    requestApproval: async req => { approvals.push(req); return approved },
    onStatus: () => {},
    onAudit: () => {},
  }
  const api = new AgentApiServer(deps)
  t.after(async () => { await api.stop(); await rm(dir, { recursive: true, force: true }) })
  const status = await api.setEnabled(true, 0)
  await api.updatePolicy({ allowExec: true, allowFileWrite: true, requireConfirmDangerous: false })
  const headers = { Authorization: 'Bearer ' + status.token, 'Content-Type': 'application/json' }
  const denied = await fetch(status.endpoint + '/v1/sessions/s1/exec', { method: 'POST', headers, body: JSON.stringify({ command: 'chmod 644 /tmp/app' }) })
  assert.equal(denied.status, 403)
  assert.equal(approvals[0]?.production, true)
  assert.match(approvals[0]?.reason ?? '', /生产|Production/)
  approved = true
  const allowed = await fetch(status.endpoint + '/v1/sessions/s1/exec', { method: 'POST', headers, body: JSON.stringify({ command: 'chmod 644 /tmp/app' }) })
  assert.equal(allowed.status, 200)
  const write = await fetch(status.endpoint + '/v1/sessions/s1/file', { method: 'PUT', headers, body: JSON.stringify({ path: '/etc/nginx/nginx.conf', text: 'worker_processes 2;\n', revision: 'rev1' }) })
  assert.equal(write.status, 200)
  assert.equal(written, 'worker_processes 2;\n')
  assert.equal(api.fileBackups.length, 1)
  // Public backup summaries must never expose raw pre-edit file contents.
  assert.equal('beforeText' in api.fileBackups[0], false)
  // Restore must also require explicit approval.
  approved = false
  await assert.rejects(api.restoreBackup(api.fileBackups[0].id), /批准/)
  assert.equal(written, 'worker_processes 2;\n')
  approved = true
  await api.restoreBackup(api.fileBackups[0].id)
  assert.equal(written, 'worker_processes auto;\n')
})
