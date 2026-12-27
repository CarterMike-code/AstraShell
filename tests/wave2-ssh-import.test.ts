import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHmac } from 'node:crypto'
import {
  hostListMatches, loadSshConfig, parseProxyJump, parseSshConfig, parseSshConfigBlocks, resolveAliasOptions,
} from '../electron/ssh-config.ts'
import { parseKnownHosts, mergeKnownHosts } from '../electron/known-hosts-import.ts'
import { diffImportedHosts, applyImportedHosts } from '../src/core/ssh-import.ts'
import { parseIpcError, formatIpcError, IpcError } from '../src/core/ipc-errors.ts'
import { connectionFailureKind } from '../src/core/connection-errors.ts'
import { KnownHosts } from '../electron/known-hosts.ts'
import type { Host } from '../src/core/types.ts'

test('OpenSSH parser applies Host * defaults, first-match-wins, Include files and ProxyJump chains', async t => {
  const home = await mkdtemp(join(tmpdir(), 'as-wave2-ssh-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const ssh = join(home, '.ssh')
  await mkdir(join(ssh, 'config.d'), { recursive: true })
  await writeFile(join(ssh, 'config.d', 'jumps'), [
    'Host bastion',
    '  HostName 10.0.0.8',
    '  User jump',
    'Host inner',
    '  HostName 10.0.0.9',
    '  User inner',
    '  ProxyJump bastion',
  ].join('\n'))
  await writeFile(join(ssh, 'config'), [
    'Include config.d/*',
    'Host app',
    '  HostName 10.1.2.3',
    '  ProxyJump inner',
    'Host *',
    '  User ubuntu',
    '  Port 2200',
    '  IdentityFile ~/.ssh/id_ed25519',
    'Host app',
    '  User ignored',
  ].join('\n'))
  await writeFile(join(ssh, 'id_ed25519'), 'SYNTHETIC')

  const parsed = parseSshConfig([
    'Host app',
    '  HostName 10.1.2.3',
    '  ProxyJump inner',
    'Host inner',
    '  HostName 10.0.0.9',
    '  User inner',
    '  ProxyJump bastion',
    'Host bastion',
    '  HostName 10.0.0.8',
    '  User jump',
    'Host *',
    '  User ubuntu',
    '  Port 2200',
  ].join('\n'))
  const byName = Object.fromEntries(parsed.map(row => [row.host.name, row]))
  assert.equal(byName.app.host.user, 'ubuntu')
  assert.equal(byName.app.host.port, 2200)
  assert.equal(byName.app.host.address, '10.1.2.3')
  assert.deepEqual(byName.app.jumpChain, ['inner'])
  assert.equal(byName.app.host.jumpHostId, byName.inner.host.id)
  assert.equal(byName.inner.host.jumpHostId, byName.bastion.host.id)
  assert.equal(byName.bastion.host.user, 'jump')

  const loaded = await loadSshConfig(home, 'root')
  const loadedNames = loaded.rows.map(row => row.host.name).sort()
  assert.deepEqual(loadedNames, ['app', 'bastion', 'inner'])
  const app = loaded.rows.find(row => row.host.name === 'app')!
  assert.equal(app.host.user, 'ubuntu')
  assert.equal(app.host.port, 2200)
  assert.equal(app.identityFile, '~/.ssh/id_ed25519')
  assert.equal(app.host.auth, 'key')
  const inner = loaded.rows.find(row => row.host.name === 'inner')!
  const bastion = loaded.rows.find(row => row.host.name === 'bastion')!
  assert.equal(app.host.jumpHostId, inner.host.id)
  assert.equal(inner.host.jumpHostId, bastion.host.id)
})

test('Include expansion rejects cycles, path escape and keeps Host negation', async t => {
  const home = await mkdtemp(join(tmpdir(), 'as-wave2-inc-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const ssh = join(home, '.ssh')
  await mkdir(ssh)
  await writeFile(join(ssh, 'config'), 'Include extra\nInclude ../outside\nHost web\n  HostName web.example\n')
  await writeFile(join(ssh, 'extra'), 'Include config\nHost db\n  HostName db.example\n')
  await writeFile(join(home, 'outside'), 'Host leaked\n  HostName leaked.example\n')
  const loaded = await loadSshConfig(home)
  assert.deepEqual(loaded.rows.map(row => row.host.name).sort(), ['db', 'web'])
  assert.ok(loaded.notes.some(note => /循环|越界/.test(note)))
  assert.equal(hostListMatches(['*', '!db', 'db*'], 'db1'), true)
  assert.equal(hostListMatches(['*', '!db'], 'db'), false)
  const { blocks } = parseSshConfigBlocks('Host *.example !secret.example\n  User ops\nHost *\n  User root\n')
  assert.equal(resolveAliasOptions(blocks, 'app.example').options.get('user'), 'ops')
  assert.equal(resolveAliasOptions(blocks, 'secret.example').options.get('user'), 'root')
})

test('ProxyJump parser accepts user@host:port chains and rejects oversized hop lists at materialize time', () => {
  assert.deepEqual(parseProxyJump('none'), 'none')
  const hops = parseProxyJump('jump@10.0.0.1:2222,inner')
  assert.ok(hops && hops !== 'none')
  assert.equal(hops[0].user, 'jump')
  assert.equal(hops[0].port, 2222)
  const rows = parseSshConfig('Host a\n  ProxyJump b,c,d,e\nHost b\nHost c\nHost d\nHost e\n')
  const a = rows.find(row => row.host.name === 'a')!
  assert.match(a.warning ?? '', /3/)
  assert.equal(a.host.jumpHostId, undefined)
})

test('import preview lists unrecognized directives and diffs against saved aliases', () => {
  const rows = parseSshConfig('Host app\n  HostName 10.1.2.3\n  User ubuntu\n  Match exec foo\n  CanonicalizeHostname yes\n')
  assert.ok(rows[0].unrecognized?.some(item => /canonicalizehostname|Match/i.test(item)))
  const saved: Host = { ...rows[0].host, id: 'saved', sshAlias: 'app' }
  const preview = diffImportedHosts(rows, [saved])
  assert.equal(preview[0].status, 'unchanged')
  const changed = diffImportedHosts(parseSshConfig('Host app\n  HostName 10.9.9.9\n  User ubuntu\n'), [saved])
  assert.equal(changed[0].status, 'changed')
  const merged = applyImportedHosts([saved], [{ ...changed[0].host, id: 'saved' }])
  assert.equal(merged[0].address, '10.9.9.9')
})

test('known_hosts import reads plain and hashed names and never overwrites a stored fingerprint', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'as-wave2-kh-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const key = Buffer.from([0, 0, 0, 11, ...Buffer.from('ssh-ed25519'), 0, 0, 0, 3, 1, 2, 3])
  const blob = key.toString('base64')
  const salt = Buffer.from('salt-value-16b!')
  const digest = createHmac('sha1', salt).update('lab.example').digest()
  const hashed = '|1|' + salt.toString('base64') + '|' + digest.toString('base64')
  const parsed = parseKnownHosts([
    'lab.example ssh-ed25519 ' + blob,
    hashed + ' ssh-ed25519 ' + blob,
    '@cert-authority *.example ssh-ed25519 ' + blob,
  ].join('\n'), [{ address: 'lab.example', port: 22 }])
  assert.ok(parsed.records.length >= 1)
  assert.equal(parsed.hashed, 1)
  const known = new KnownHosts(join(dir, 'trusted.json'))
  const first = known.importMissing(parsed.records)
  assert.equal(first.imported, 1)
  const conflict = known.importMissing(parsed.records.map(record => ({ ...record, fingerprint: 'SHA256:other' })))
  assert.equal(conflict.conflicts, 1)
  assert.equal(known.list()[0].fingerprint, parsed.records[0].fingerprint)
  assert.equal(parsed.records.length, 2)
  const merged = mergeKnownHosts([], [parsed.records[0]])
  assert.equal(merged.imported, 1)
  assert.equal(mergeKnownHosts(merged.records, [parsed.records[0]]).unchanged, 1)
})

test('typed IPC error codes classify jump and auth failures without locale-specific matching alone', () => {
  const jump = new IpcError('SSH_JUMP_UNREACHABLE', '跳板机 bastion：无法访问该主机，请检查网络', 'bastion')
  assert.equal(parseIpcError(jump.message).code, 'SSH_JUMP_UNREACHABLE')
  assert.equal(connectionFailureKind(jump.message), 'jump')
  assert.equal(connectionFailureKind(formatIpcError('SSH_AUTH', '身份验证失败，请核对用户名和登录凭据')), 'auth')
  assert.equal(connectionFailureKind('[SSH_JUMP_AUTH] 跳板机 bastion：身份验证失败，请核对用户名和登录凭据'), 'jump')
})
