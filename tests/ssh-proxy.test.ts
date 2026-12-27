import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Socket } from 'node:net'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import ssh2 from 'ssh2'
import { exportProfiles, importProfiles } from '../src/core/config.ts'
import { validHost } from '../src/core/shared.ts'
import type { Host, SshProxy } from '../src/core/types.ts'
import { connectThroughProxy, proxyFromOpenSsh, resolveSshRoute } from '../electron/ssh-proxy.ts'
import { RemoteConnection, probeSsh } from '../electron/connection.ts'

const host: Host = { id: 'site', name: 'Site', address: '192.0.2.8', port: 22, user: 'demo', group: 'Test', os: 'ubuntu', auth: 'password' }
const config = [
  'Host 192.0.2.8',
  '    HostName 192.0.2.8',
  '    User demo',
  '    Port 22',
  '    ProxyCommand "C:/Program Files/Git/mingw64/bin/connect.exe" -S 127.0.0.1:10808 %h %p',
  '    ServerAliveInterval 30',
].join('\r\n')

test('automatic routing matches one literal host and port, runs no commands, never follows wildcard or shell syntax', async () => {
  const route = { type: 'socks5', address: '127.0.0.1', port: 10808 }
  assert.deepEqual(proxyFromOpenSsh(config, host), route)
  assert.deepEqual(proxyFromOpenSsh(config.replace('-S', '-H'), host), { ...route, type: 'http' })
  assert.equal(proxyFromOpenSsh(config, { ...host, port: 2222 }), undefined)
  assert.equal(proxyFromOpenSsh(config, { ...host, user: 'other' }), undefined)
  assert.equal(proxyFromOpenSsh(config, { ...host, address: '192.0.2.80' }), undefined)
  assert.equal(proxyFromOpenSsh(config.replace('Host 192.0.2.8', 'Host *'), host), undefined)
  assert.equal(proxyFromOpenSsh('Host other\n  ProxyCommand invalid', host), undefined)
  for (const unsafe of ['%h %p && echo nope', '%h %p | anything', '%h %p extra']) {
    assert.throws(() => proxyFromOpenSsh(config.replace('%h %p', unsafe), host), /手动/)
  }
  assert.throws(() => proxyFromOpenSsh(config.replace('127.0.0.1', 'example.org'), host), /手动/)
  assert.deepEqual(await resolveSshRoute({ ...host, proxy: { type: 'direct' } }), { type: 'direct' })
  assert.deepEqual(await resolveSshRoute({ ...host, proxy: { type: 'http', address: 'localhost', port: 7890 } }),
    { type: 'http', address: 'localhost', port: 7890 })
})

test('host validation and import/export whitelist proxy settings, never executable strings or credentials', () => {
  const proxy = { type: 'socks5' as const, address: '127.0.0.1', port: 10808, password: 'excluded', command: 'excluded' }
  const raw = exportProfiles([{ ...host, proxy }])
  assert.doesNotMatch(raw, /excluded/)
  assert.deepEqual(importProfiles(raw, [])[0].proxy, { type: 'socks5', address: '127.0.0.1', port: 10808 })
  assert.equal(validHost(host), true)
  for (const p of [null, { ...proxy, type: 'exec' }, { ...proxy, port: 0 }, { ...proxy, port: 1.5 },
    { ...proxy, port: 65536 }, { ...proxy, address: 'bad\r\nhost' }, { ...proxy, address: 'user:pass@server' }]) {
    assert.equal(validHost({ ...host, proxy: p as SshProxy }), false)
  }
})

async function proxyServer(t: TestContext, onClient: (socket: Socket) => void) {
  const sockets = new Set<Socket>()
  const server = createServer(socket => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.on('close', () => sockets.delete(socket))
    onClient(socket)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { for (const s of sockets) s.destroy(); server.close() })
  const bound = server.address()
  assert.ok(bound && typeof bound !== 'string')
  return { address: '127.0.0.1', port: bound.port }
}

const banner = Buffer.from('SSH-2.0-test\r\n')
const readBanner = async (socket: Socket) => {
  const pending = once(socket, 'data', { signal: AbortSignal.timeout(2000) })
  socket.resume()
  const [first] = await pending
  socket.destroy()
  assert.deepEqual(first, banner)
}

test('SOCKS5 handles fragmented negotiation, address formats and banners in the same packet', async t => {
  for (const [address, expected] of [
    ['192.0.2.8', [1, 192, 0, 2, 8]],
    ['test.example', [3, 12, ...Buffer.from('test.example')]],
    ['2001:db8::8', [4, 32, 1, 13, 184, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8]],
  ] as const) {
    const received: Buffer[] = []
    const endpoint = await proxyServer(t, s => {
      s.once('data', hello => {
        received.push(hello)
        s.write(Buffer.from([5]))
        setImmediate(() => s.write(Buffer.from([0])))
        s.once('data', request => {
          received.push(request)
          s.write(Buffer.from([5, 0, 0, 3]))
          setImmediate(() => s.write(Buffer.concat([Buffer.from([1, 120, 0, 22]), banner])))
        })
      })
    })
    const socket = await connectThroughProxy({ type: 'socks5', ...endpoint }, { address, port: 2022 })
    await readBanner(socket)
    assert.deepEqual(received[0], Buffer.from([5, 1, 0]))
    assert.deepEqual(received[1], Buffer.from([5, 1, 0, ...expected, 7, 230]))
  }
})

test('HTTP CONNECT preserves the incoming SSH banner, uses IPv6 brackets and no authentication headers', async t => {
  let connect = ''
  const endpoint = await proxyServer(t, s => s.once('data', data => {
    connect = data.toString()
    s.write('HTTP/1.1 200 Connection established\r\n')
    setImmediate(() => s.write(Buffer.concat([Buffer.from('\r\n'), banner])))
  }))
  await readBanner(await connectThroughProxy({ type: 'http', ...endpoint }, { address: '::1', port: 22 }))
  assert.equal(connect, 'CONNECT [::1]:22 HTTP/1.1\r\nHost: [::1]:22\r\n\r\n')
})

test('proxy rejection, timeout and cancellation fail promptly without a direct retry', async t => {
  const auth = await proxyServer(t, socket => socket.once('data', () => socket.write(Buffer.from([5, 255]))))
  await assert.rejects(connectThroughProxy({ type: 'socks5', ...auth }, host), /认证/)
  const http = await proxyServer(t, socket => socket.once('data', () => socket.write('HTTP/1.1 407 Authorization required\r\n\r\n')))
  await assert.rejects(connectThroughProxy({ type: 'http', ...http }, host), /407/)
  const silent = await proxyServer(t, () => {})
  await assert.rejects(connectThroughProxy({ type: 'socks5', ...silent }, host, undefined, 90), /代理.*超时/)
  const c = new AbortController()
  const wait = connectThroughProxy({ type: 'socks5', ...silent }, host, c.signal)
  c.abort()
  await assert.rejects(wait, /取消/)
})

test('cancelling RemoteConnection during SOCKS5 negotiation closes the socket and cleans up exactly once', async t => {
  let closeCount = 0
  let observed!: () => void
  const greeting = new Promise<void>(resolve => { observed = resolve })
  const endpoint = await proxyServer(t, s => {
    s.once('data', () => observed())
    s.once('close', () => { closeCount++ })
  })
  let cleanup = 0
  const conn = new RemoteConnection('one', { ...host, proxy: { type: 'socks5', ...endpoint } }, () => {}, () => cleanup++)
  const opened = conn.open({}, { cols: 80, rows: 25 }, async () => { throw new Error('unexpected') })
  await greeting
  conn.disconnect()
  await assert.rejects(opened, /断开/)
  for (let i = 0; i < 30 && !closeCount; i++) await delay(10)
  assert.equal(closeCount, 1)
  assert.equal(cleanup, 1)
})

test('SSH route probe checks the selected server key and always stops before authentication', async t => {
  const key = ssh2.utils.generateKeyPairSync('ed25519')
  let loginAttempts = 0
  const server = new ssh2.Server({ hostKeys: [key.private] }, client => {
    client.on('error', () => {})
    client.on('authentication', request => { loginAttempts++; request.reject() })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close() })
  const bound = server.address()
  assert.ok(bound && typeof bound !== 'string')
  const local = { ...host, address: '127.0.0.1', port: bound.port, proxy: { type: 'direct' as const } }
  const first = await probeSsh(local)
  assert.match(first.fingerprint, /^SHA256:/)
  assert.equal(first.verified, false)
  assert.equal((await probeSsh(local, first.fingerprint)).verified, true)
  await assert.rejects(probeSsh(local, 'SHA256:wrong'), /指纹/)
  assert.equal(loginAttempts, 0)
})

test('SOCKS5 username/password negotiation (RFC 1929) authenticates before CONNECT', async t => {
  const packets: Buffer[] = []
  const endpoint = await proxyServer(t, s => {
    s.once('data', hello => {
      packets.push(hello)
      s.write(Buffer.from([5, 2]))
      s.once('data', auth => {
        packets.push(auth)
        s.write(Buffer.from([1, 0]))
        s.once('data', request => {
          packets.push(request)
          s.write(Buffer.concat([Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]), banner]))
        })
      })
    })
  })
  const socket = await connectThroughProxy({ type: 'socks5', ...endpoint }, { address: '192.0.2.8', port: 22 }, undefined, 4000, { username: 'alice', password: 's3cret' })
  await readBanner(socket)
  assert.deepEqual(packets[0], Buffer.from([5, 2, 0, 2]))
  assert.deepEqual(packets[1], Buffer.concat([Buffer.from([1, 5]), Buffer.from('alice'), Buffer.from([6]), Buffer.from('s3cret')]))
  assert.deepEqual(packets[2], Buffer.from([5, 1, 0, 1, 192, 0, 2, 8, 0, 22]))
})

test('SOCKS5 wrong password, missing credentials and method rejection fail without falling back to direct', async t => {
  const rejecting = await proxyServer(t, s => {
    s.once('data', () => {
      s.write(Buffer.from([5, 2]))
      s.once('data', () => s.write(Buffer.from([1, 1])))
    })
  })
  await assert.rejects(connectThroughProxy({ type: 'socks5', ...rejecting }, host, undefined, 4000, { username: 'alice', password: 'wrong' }), /用户名或密码错误/)
  const requiresAuth = await proxyServer(t, s => s.once('data', () => s.write(Buffer.from([5, 2]))))
  await assert.rejects(connectThroughProxy({ type: 'socks5', ...requiresAuth }, host), /需要用户名密码认证/)
  const rejectsBoth = await proxyServer(t, s => s.once('data', () => s.write(Buffer.from([5, 255]))))
  await assert.rejects(connectThroughProxy({ type: 'socks5', ...rejectsBoth }, host, undefined, 4000, { username: 'alice', password: 'x' }), /不接受/)
})

test('HTTP CONNECT sends Proxy-Authorization and reports 407 clearly', async t => {
  let connect = ''
  const endpoint = await proxyServer(t, s => s.once('data', data => {
    connect = data.toString()
    s.write('HTTP/1.1 200 Connection established\r\n\r\n')
    s.write(banner)
  }))
  await readBanner(await connectThroughProxy({ type: 'http', ...endpoint }, { address: '192.0.2.8', port: 22 }, undefined, 4000, { username: 'alice', password: 's3cret' }))
  assert.match(connect, /^CONNECT 192\.0\.2\.8:22 HTTP\/1\.1\r\n/)
  assert.match(connect, new RegExp('Proxy-Authorization: Basic ' + Buffer.from('alice:s3cret').toString('base64') + '\r\n'))
  const denied = await proxyServer(t, s => s.once('data', () => s.write('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')))
  await assert.rejects(connectThroughProxy({ type: 'http', ...denied }, host, undefined, 4000, { username: 'alice', password: 'wrong' }), /用户名或密码错误/)
})
