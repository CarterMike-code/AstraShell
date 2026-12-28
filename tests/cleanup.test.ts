import assert from 'node:assert/strict'
import { Server, Socket } from 'node:net'
import test from 'node:test'
import { Client } from 'ssh2'
import { RemoteConnection } from '../electron/connection.ts'
import { TunnelManager } from '../electron/tunnels.ts'
import type { Host } from '../src/core/types.ts'

const host: Host = {
  id: 'target',
  name: 'fixture',
  address: '192.0.2.1',
  port: 22,
  user: 'fixture',
  group: 'test',
  os: 'linux',
  auth: 'key',
  proxy: { type: 'direct' },
}

function failCleanup(): never {
  throw new Error('fixture detail that must not reach diagnostics')
}

test('disconnect wipes target and jump buffers and forces a failed graceful close exactly once', async t => {
  const key = Buffer.alloc(8, 1)
  const jumpKey = Buffer.alloc(8, 2)
  const cleanup = t.mock.fn()
  const end = t.mock.method(Client.prototype, 'end', failCleanup)
  const destroy = t.mock.method(Client.prototype, 'destroy', failCleanup)
  const warn = t.mock.method(console, 'warn', () => {})
  const connection = new RemoteConnection('test', host, () => {}, cleanup)
  const opening = connection.open({ privateKey: key }, { cols: 80, rows: 24 }, async () => {}, {
    chain: [{ host: { ...host, id: 'jump', address: '192.0.2.2' }, logon: { privateKey: jumpKey } }],
  })
  // Cancel synchronously, before the first transport is created.
  connection.disconnect()
  connection.disconnect()
  await assert.rejects(opening, /连接已断开/)
  assert.deepEqual(key, Buffer.alloc(8))
  assert.deepEqual(jumpKey, Buffer.alloc(8))
  assert.equal(cleanup.mock.callCount(), 1)
  assert.equal(end.mock.callCount(), 1)
  assert.equal(destroy.mock.callCount(), 1)
  assert.deepEqual(
    warn.mock.calls.map(call => call.arguments),
    [['SSH client destruction failed']],
  )
})

test('one failed buffer wipe cannot prevent other wipes or disclose exception details', async t => {
  const key = Buffer.alloc(8, 1)
  const jumpKey = Buffer.alloc(8, 2)
  t.mock.method(key, 'fill', failCleanup)
  const warn = t.mock.method(console, 'warn', () => {})
  const connection = new RemoteConnection(
    'test',
    host,
    () => {},
    () => {},
  )
  const opening = connection.open({ privateKey: key }, { cols: 80, rows: 24 }, async () => {}, {
    chain: [{ host: { ...host, id: 'jump', address: '192.0.2.2' }, logon: { privateKey: jumpKey } }],
  })
  connection.disconnect()
  await assert.rejects(opening, /连接已断开/)
  assert.deepEqual(jumpKey, Buffer.alloc(8))
  assert.deepEqual(
    warn.mock.calls.map(call => call.arguments),
    [['SSH private key buffer could not be cleared']],
  )
})

test('tunnel shutdown continues after listener and socket failures with fixed diagnostics', async t => {
  const warn = t.mock.method(console, 'warn', () => {})
  // Exercise the normal start and stop paths without binding a network port.
  const listen = t.mock.method(Server.prototype, 'listen', function (this: Server) {
    this.emit('listening')
    return this
  })
  t.mock.method(Server.prototype, 'address', () => ({ port: 1042, address: 'localhost', family: 'IPv4' }))
  t.mock.method(Server.prototype, 'close', failCleanup)
  const manager = new TunnelManager(
    () => {},
    () => ({ connected: true }) as RemoteConnection,
  )
  const [status] = await manager.start('s', {
    id: 't',
    type: 'dynamic',
    bindAddress: 'localhost',
    bindPort: 0,
  })
  assert.equal(status.state, 'running')
  const broken = new Socket()
  const healthy = new Socket()
  t.mock.method(broken, 'destroy', failCleanup)
  const listener = listen.mock.calls[0].result
  assert.ok(listener)
  listener.emit('connection', broken)
  listener.emit('connection', healthy)
  assert.deepEqual(await manager.stop('s', 't'), [])
  broken.emit('close')
  assert.ok(healthy.destroyed)
  assert.deepEqual(
    warn.mock.calls.map(call => call.arguments),
    [['Tunnel listener shutdown failed'], ['Tunnel endpoint destruction failed']],
  )
})
