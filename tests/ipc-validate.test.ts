import test from 'node:test'
import assert from 'node:assert/strict'
import { validateIpcArgs, ipcChannels } from '../electron/ipc-validate.ts'
import { parseIpcError } from '../src/core/ipc-errors.ts'

const host = { id: 'h1', name: 'demo', address: '192.0.2.10', port: 22, user: 'root', os: 'linux', group: 'Default', auth: 'password' }

test('typed IPC handlers accept well-formed payloads', () => {
  assert.equal(validateIpcArgs('ssh:connect', ['sess-1', host, {}, { cols: 80, rows: 24 }]).ok, true)
  assert.equal(validateIpcArgs('ssh:input', ['sess-1', 'ls\n']).ok, true)
  assert.equal(validateIpcArgs('fs:list', ['sess-1', '/var/log']).ok, true)
  assert.equal(validateIpcArgs('window:control', ['minimize']).ok, true)
  assert.ok(ipcChannels().includes('ssh:connect'))
})

test('no-argument IPC handlers accept only empty or undefined arguments', () => {
  for (const channel of ['update:check', 'ai:status', 'lock:now']) {
    for (const args of [[], [undefined], [undefined, undefined]]) {
      assert.equal(validateIpcArgs(channel, args).ok, true)
    }
    for (const extra of [null, false, 0, '', {}, []]) {
      const result = validateIpcArgs(channel, [undefined, extra])
      assert.equal(result.ok, false)
      if (!result.ok) assert.equal(result.error.code, 'IPC_INVALID')
    }
  }
})

test('MCP enable accepts automatic loopback allocation or a valid unprivileged port', () => {
  for (const port of [undefined, 0, 1024, 65535]) {
    assert.equal(validateIpcArgs('ai:enable', [true, port]).ok, true)
  }
  for (const port of [-1, 1, 1023, 1024.5, 65536, NaN, '0', null]) {
    assert.equal(validateIpcArgs('ai:enable', [true, port]).ok, false)
  }
  assert.equal(validateIpcArgs('ai:enable', ['true', 0]).ok, false)
})

test('malformed IPC payloads fail safely with a structured IPC_INVALID error', () => {
  const badConnect = validateIpcArgs('ssh:connect', ['', host, {}, { cols: 80, rows: 24 }])
  assert.equal(badConnect.ok, false)
  if (!badConnect.ok) {
    const parsed = parseIpcError(badConnect.error.message)
    assert.equal(parsed.code, 'IPC_INVALID')
    assert.match(parsed.message, /连接参数无效/)
  }

  const badResize = validateIpcArgs('ssh:resize', ['sess-1', { cols: -1, rows: 24 }])
  assert.equal(badResize.ok, false)
  if (!badResize.ok) assert.equal(badResize.error.code, 'IPC_INVALID')

  const badClipboard = validateIpcArgs('clipboard:write-text', ['ok\0nope'])
  assert.equal(badClipboard.ok, false)

  const unknown = validateIpcArgs('not:a-channel', [])
  assert.equal(unknown.ok, false)
  if (!unknown.ok) assert.equal(unknown.error.code, 'IPC_INVALID')
})
