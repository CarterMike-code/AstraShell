import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveJumpChain, safeHost, validHost, validTunnelRule } from '../src/core/shared.ts'
import { exportProfiles, importProfiles } from '../src/core/config.ts'
import { isTransientFailure, RECONNECT_DELAYS, RECONNECT_LIMIT } from '../electron/connection.ts'
import type { Host, TunnelRule } from '../src/core/types.ts'

const base = (id: string, patch: Partial<Host> = {}): Host => ({
  id, name: id, address: '192.0.2.' + (id.length % 200 + 1), port: 22, user: 'root', group: 'Test',
  os: 'linux', auth: 'password', ...patch,
})

test('jump chain resolves in connection order and rejects missing, cyclic and too-deep chains', () => {
  const c = base('c', { jumpHostId: 'b' })
  const b = base('b', { jumpHostId: 'a' })
  const a = base('a')
  assert.deepEqual(resolveJumpChain(c, [a, b, c]).map(h => h.id), ['a', 'b'])
  assert.deepEqual(resolveJumpChain(a, [a, b, c]), [])
  assert.throws(() => resolveJumpChain(base('x', { jumpHostId: 'missing' }), [a]), /找不到跳板机/)
  assert.throws(() => resolveJumpChain(base('x', { jumpHostId: 'x' }), [base('x', { jumpHostId: 'x' })]), /循环/)
  const loop1 = base('l1', { jumpHostId: 'l2' })
  const loop2 = base('l2', { jumpHostId: 'l1' })
  assert.throws(() => resolveJumpChain(loop1, [loop1, loop2]), /循环/)
  const d1 = base('d1', { jumpHostId: 'd2' }), d2 = base('d2', { jumpHostId: 'd3' }), d3 = base('d3', { jumpHostId: 'd4' }), d4 = base('d4')
  assert.deepEqual(resolveJumpChain(d1, [d1, d2, d3, d4]).map(h => h.id), ['d4', 'd3', 'd2'])
  const d0 = base('d0', { jumpHostId: 'd1' })
  assert.throws(() => resolveJumpChain(d0, [d0, d1, d2, d3, d4]), /最多支持 3 级/)
})

test('host validation accepts jumpHostId and tunnel rules, and export never carries credentials', () => {
  const rule: TunnelRule = { id: 't1', type: 'local', bindAddress: '127.0.0.1', bindPort: 15432, targetAddress: '127.0.0.1', targetPort: 5432, autoStart: true }
  const dynamic: TunnelRule = { id: 't2', type: 'dynamic', bindAddress: '127.0.0.1', bindPort: 1080 }
  const host = base('h', {
    proxy: { type: 'socks5', address: '127.0.0.1', port: 10808, username: 'alice', password: 'secret' } as never,
    jumpHostId: 'a', tunnels: [rule, dynamic],
  })
  assert.equal(validHost(host), true)
  assert.equal(validHost({ ...host, jumpHostId: 'bad\u0000id' }), false)
  assert.equal(validHost({ ...host, tunnels: [{ ...rule, bindPort: 0 }] }), true)
  assert.equal(validHost({ ...host, tunnels: [{ ...rule, bindPort: -1 }] }), false)
  assert.equal(validHost({ ...host, tunnels: [{ ...rule, targetPort: 0 }] }), false)
  assert.equal(validHost({ ...host, tunnels: [{ ...dynamic, bindAddress: '0.0.0.0' }] }), false)
  assert.equal(validHost({ ...host, tunnels: [{ ...rule, bindAddress: '0.0.0.0/0' }] }), false)
  assert.equal(validHost({ ...host, tunnels: [{ ...dynamic, targetAddress: '127.0.0.1' }] }), false)
  assert.equal(validTunnelRule({ ...rule, targetPort: 70000 }), false)
  const safe = safeHost(host)
  assert.deepEqual(safe.proxy, { type: 'socks5', address: '127.0.0.1', port: 10808, username: 'alice' })
  assert.equal(safe.jumpHostId, 'a')
  assert.equal(safe.tunnels?.length, 2)
  const raw = exportProfiles([host])
  assert.doesNotMatch(raw, /secret/)
  const imported = importProfiles(raw, [])
  assert.equal(imported[0].jumpHostId, 'a')
  assert.equal(imported[0].tunnels?.[0].autoStart, true)
})

test('reconnect classification: only transient network failures retry, with capped backoff', () => {
  assert.deepEqual(RECONNECT_DELAYS, [1, 2, 4, 8, 16, 30])
  assert.equal(RECONNECT_LIMIT, 10)
  assert.equal(isTransientFailure(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })), true)
  assert.equal(isTransientFailure(new Error('Keepalive timeout')), true)
  assert.equal(isTransientFailure(new Error('Connection timed out during banner exchange')), true)
  assert.equal(isTransientFailure(Object.assign(new Error('auth'), { level: 'client-authentication' })), false)
  assert.equal(isTransientFailure(new Error('身份验证失败，请核对用户名和登录凭据')), false)
  assert.equal(isTransientFailure(new Error('服务器主机指纹与本机记录不一致，已阻止连接')), false)
  assert.equal(isTransientFailure(new Error('主机配置无效')), false)
})
