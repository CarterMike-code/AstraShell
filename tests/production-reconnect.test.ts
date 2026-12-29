import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import ssh2, { type Connection } from 'ssh2'
import { RemoteConnection } from '../electron/connection.ts'
import { Challenges } from '../electron/challenges.ts'
import { validateIpcArgs } from '../electron/ipc-validate.ts'
import { describeKey } from '../electron/known-hosts.ts'
import { target } from '../src/core/shared.ts'
import type { DesktopEvent, Host } from '../src/core/types.ts'

const host: Host = {
  id: 'fixture', name: 'Orders', address: '192.0.2.31', port: 2202, user: 'operator',
  os: 'linux', group: 'Sample', auth: 'password', production: true, proxy: { type: 'direct' },
}
const size = { cols: 80, rows: 24 }

test('SSH connect IPC accepts only the explicit reconnect marker or no marker', () => {
  const args = ['session', host, {}, size, []]
  for (const marker of [null, true, false, 1, {}, 'new', 'reconnect ']) {
    assert.equal(validateIpcArgs('ssh:connect', [...args, marker]).ok, false)
  }
  assert.equal(validateIpcArgs('ssh:connect', [...args, 'reconnect', true]).ok, false)
  assert.equal(validateIpcArgs('ssh:connect', [...args, 'reconnect']).ok, true)
  assert.equal(validateIpcArgs('ssh:connect', args).ok, true)
})

async function until(check: () => boolean, message: string) {
  for (let i = 0; i < 250 && !check(); i++) await wait(20)
  assert.ok(check(), message)
}

// A real SSH handshake with an ephemeral key. Count authentication attempts on the server.
async function fixture(t: TestContext, production = true) {
  const peers: Connection[] = []
  const events: DesktopEvent[] = []
  const logins: string[] = []
  const output: string[] = []
  const key = ssh2.utils.generateKeyPairSync('ed25519')
  const server = new ssh2.Server({ hostKeys: [key.private] }, client => {
    peers.push(client)
    client.on('error', () => { /* The fixture deliberately interrupts transports. */ })
    client.on('authentication', ctx => { logins.push(ctx.username); ctx.accept() })
    client.on('session', accept => {
      const channel = accept()
      channel.on('pty', allow => allow?.())
      channel.on('shell', allow => {
        const stream = allow()
        stream.on('data', (data: Buffer) => output.push(data.toString()))
      })
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as { port: number }).port
  const profile = { ...host, production, address: '127.0.0.1', port }
  const emit = (event: DesktopEvent) => { events.push(event) }
  const conn = new RemoteConnection('fixture-session', profile, emit, () => {})
  const challenges = new Challenges(emit, 10000)
  const verified: string[] = []
  const verify = async (hop: Host, presented: Buffer) => {
    const identity = describeKey(target(hop), presented)
    assert.equal(presented.toString('base64'), key.public.split(' ')[1])
    verified.push(identity.fingerprint)
  }
  const open = (manualReconnect = false) => conn.open({}, size, verify, {
    manualReconnect,
    confirmProductionReconnect: async (identity, signal) => {
      assert.equal(identity.fingerprint, verified.at(-1))
      return await challenges.request({
        type: 'production-reconnect', sessionId: conn.id, hostName: profile.name,
        target: profile.user + '@' + identity.target, fingerprint: identity.fingerprint,
      }, signal) === true
    },
  })
  const checks = () => events.flatMap(event => event.kind === 'challenge' ? [event.request] : [])
  t.after(async () => {
    challenges.cancelAll()
    conn.disconnect()
    for (const peer of peers) peer.end()
    await new Promise<void>(resolve => server.close(() => resolve()))
  })
  return { conn, peers, logins, events, checks, challenges, output, open, verify, verified }
}

test('production automatic reconnect waits before authentication, drops input and never reuses consent', async t => {
  const { conn, peers, logins, events, checks, challenges, output, open, verified } = await fixture(t)
  await open()
  assert.equal(checks().length, 0)
  assert.equal(logins.length, 1)
  peers[0].end()
  await until(() => checks().length === 1 || logins.length > 1, 'automatic retry')
  assert.equal(logins.length, 1, 'a verified host key alone does not authorize production login')
  assert.equal(verified.length, 2)
  assert.equal(conn.connected, false)
  assert.equal(conn.retryNow(), false, 'retry cannot create a parallel transport while reviewing')
  conn.write('discard\r')
  await assert.rejects(conn.exec('pwd'), /未连接/)
  await assert.rejects(conn.files(), /未连接/)
  const id = checks()[0].id
  challenges.answer(id, true)
  await until(() => conn.connected, 'confirmed reconnect should open a new shell')
  assert.equal(logins.length, 2)
  conn.write('new\r')
  await until(() => output.length > 0, 'accepted terminal input')
  assert.equal(output.join(''), 'new\r')
  peers[1].end()
  await until(() => checks().length === 2, 'each reconnect needs a fresh decision')
  assert.notEqual(checks()[1].id, id)
  challenges.answer(id, true)
  challenges.answer(checks()[1].id, false)
  await until(() => events.some(event => event.kind === 'closed'), 'denial must end retry')
  assert.equal(logins.length, 2)
  assert.equal(events.filter(event => event.kind === 'reconnected').length, 1)
  assert.equal(events.filter(event => event.kind === 'reconnecting').length, 2)
})

test('production manual reconnect also waits for confirmation, cancellation sends no credentials', async t => {
  const { open, logins, checks, challenges, conn } = await fixture(t)
  const outcome = open(true).then(() => 'connected', (err: Error) => err.message)
  await until(() => checks().length === 1 || logins.length > 0, 'manual reconnect')
  assert.equal(logins.length, 0)
  challenges.answer(checks()[0].id, null)
  assert.match(await outcome, /生产/)
  assert.equal(conn.connected, false)
  assert.equal(logins.length, 0)
})

test('production reconnect cannot skip confirmation when no reviewer is available', async t => {
  const { conn, logins, verify } = await fixture(t)
  await assert.rejects(conn.open({}, size, verify, { manualReconnect: true }), /生产/)
  assert.equal(logins.length, 0)
})

test('manual reconnect to a host without the production flag keeps the normal login flow', async t => {
  const { open, checks, logins, conn } = await fixture(t, false)
  await open(true)
  assert.equal(conn.connected, true)
  assert.equal(checks().length, 0)
  assert.equal(logins.length, 1)
})
