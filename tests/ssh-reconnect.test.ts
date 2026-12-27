import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateKeyPairSync } from 'node:crypto'
import ssh2 from 'ssh2'
import { SessionLogs } from '../electron/session-log.ts'
import { RemoteConnection } from '../electron/connection.ts'
import { KnownHosts } from '../electron/known-hosts.ts'
import { describeKey } from '../electron/known-hosts.ts'
import type { DesktopEvent, Host } from '../src/core/types.ts'

test('session logs pause across reconnect and resume into the same file with a marker', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'as-wave2-log-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'session.log')
  const logs = new SessionLogs(() => '', () => {})
  await logs.start('s1', file, 'log', { cols: 80, rows: 24 }, () => true)
  logs.output('s1', Buffer.from('before drop\n'))
  assert.equal(logs.pause('s1'), true)
  logs.output('s1', Buffer.from('during drop\n'))
  assert.equal(logs.resume('s1', '连接已恢复，继续录制'), true)
  logs.output('s1', Buffer.from('after drop\n'))
  await logs.stop('s1')
  const text = await readFile(file, 'utf8')
  assert.match(text, /before drop/)
  assert.doesNotMatch(text, /during drop/)
  assert.match(text, /连接已恢复，继续录制/)
  assert.match(text, /after drop/)
})

test('fingerprint mismatch never sends authentication to the SSH server', async t => {
  const hostKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' })
  let authAttempts = 0
  const server = new ssh2.Server({ hostKeys: [hostKey] }, client => {
    client.on('authentication', ctx => {
      authAttempts++
      ctx.reject()
    })
    client.on('error', () => {})
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())))
  const port = (server.address() as { port: number }).port
  const dir = await mkdtemp(join(tmpdir(), 'as-wave2-fp-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const known = new KnownHosts(join(dir, 'trusted.json'))
  const host: Host = { id: 'h', name: 'lab', address: '127.0.0.1', port, user: 'tester', group: 't', os: 'linux', auth: 'password', proxy: { type: 'direct' } }
  const parsed = ssh2.utils.parseKey(hostKey)
  if (parsed instanceof Error) throw parsed
  const presented = parsed.getPublicSSH() as Buffer
  const target = host.address + ':' + port
  const actual = describeKey(target, presented)
  known.importMissing([{ ...actual, fingerprint: 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }])
  const events: DesktopEvent[] = []
  const conn = new RemoteConnection('s', host, event => events.push(event), () => {})
  await assert.rejects(conn.open({ password: 'secret-password' }, { cols: 80, rows: 24 }, async (_hop, key) => {
    await known.verify(target, key, async () => { throw new Error('mismatch must not prompt for acceptance') }, () => {})
  }))
  await new Promise(resolve => setTimeout(resolve, 80))
  assert.equal(authAttempts, 0)
  assert.ok(events.some(event => event.kind === 'closed'))
})

test('retryNow is ignored unless the session is already reconnecting', () => {
  const host: Host = { id: 'h', name: 'lab', address: '127.0.0.1', port: 22, user: 'tester', group: 't', os: 'linux', auth: 'password' }
  const conn = new RemoteConnection('s', host, () => {}, () => {})
  assert.equal(conn.retryNow(), false)
})
