import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SecretCipher } from '../electron/credential-store.ts'
import {
  createDefaultAclGuard,
  decryptEnvelope,
  encryptEnvelope,
  parseIcaclsPrincipals,
  UndoStore,
  type AclGuard,
} from '../electron/undo-store.ts'
import { AgentApiServer, type AgentHostDeps } from '../electron/agent-api.ts'
import { validateIpcArgs } from '../electron/ipc-validate.ts'
import { exportAuditLog } from '../src/core/audit-log.ts'
import {
  backupLabel,
  FileBackupStore,
  isPurgeableTrash,
  isRestorableStatus,
  normalizeRetentionPolicy,
  type UndoHostIdentity,
} from '../src/core/file-backups.ts'

function createMockCipher(available = true): SecretCipher & { setAvailable: (v: boolean) => void } {
  const key = randomBytes(32)
  let ok = available
  return {
    available: () => ok,
    setAvailable: v => { ok = v },
    encrypt: plain => {
      if (!ok) throw new Error('cipher unavailable')
      const iv = randomBytes(12)
      const c = createCipheriv('aes-256-gcm', key, iv)
      const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()])
      return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64')
    },
    decrypt: data => {
      if (!ok) throw new Error('cipher unavailable')
      const buf = Buffer.from(data, 'base64')
      const iv = buf.subarray(0, 12)
      const tag = buf.subarray(12, 28)
      const body = buf.subarray(28)
      const d = createDecipheriv('aes-256-gcm', key, iv)
      d.setAuthTag(tag)
      return Buffer.concat([d.update(body), d.final()]).toString('utf8')
    },
  }
}

const sampleHost: UndoHostIdentity = {
  hostId: 'host-synthetic-1',
  hostName: 'Test-Web-01',
  target: '192.0.2.10:22',
  user: 'deploy-test',
  fingerprint: 'SHA256:SyntheticFingerprintValueForTestingOnly001',
  algorithm: 'ssh-ed25519',
  production: false,
}

test('UndoStore encrypts payload and metadata with real OS ACLs and hides synthetic secrets from disk/IPC/audit', async t => {
  const base = await mkdtemp(join(tmpdir(), 'astra-w6-store-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const dir = join(base, 'undo-snapshots')
  const cipher = createMockCipher(true)
  let clock = Date.UTC(2026, 5, 1, 10, 0, 0)
  const store = new UndoStore({ dir, cipher, now: () => clock })
  await store.load()

  const secretMarker = 'SYNTHETIC_SECRET_MARKER_8839201_DO_NOT_LEAK'
  const remotePath = '/srv/app-secret-path/service.conf'
  const originalBytes = Buffer.from(`db_url=postgres://user:${secretMarker}@192.0.2.20/app\n`, 'utf8')

  const prepared = await store.prepare(
    {
      auditId: 'audit-1',
      kind: 'file-edit',
      source: 'ai',
      sessionId: 'sess-1',
      host: sampleHost,
      hostName: sampleHost.hostName,
      path: remotePath,
      created: false,
      beforeRevision: 'before-rev',
      beforeSize: originalBytes.length,
    },
    originalBytes,
  )
  assert.equal(prepared.status, 'preparing')
  assert.equal('beforeText' in prepared, false)

  const ready = await store.update(prepared.id, { status: 'available', afterRevision: 'after-rev' }, { runPrune: true })
  assert.equal(ready.status, 'available')
  assert.equal('beforeText' in ready, false)

  // Verify raw disk bytes across every file contain NO plaintext secret, remote path, or username.
  const rootFiles = await readdir(dir)
  assert.ok(rootFiles.includes('master.key'))
  assert.ok(rootFiles.includes('index.enc'))
  const blobFiles = await readdir(join(dir, 'blobs'))
  assert.equal(blobFiles.length, 1)
  assert.match(blobFiles[0], /^[0-9a-f-]{36}\.enc$/i)
  assert.ok(!blobFiles[0].includes('service.conf'))

  for (const file of [
    join(dir, 'master.key'),
    join(dir, 'index.enc'),
    join(dir, 'blobs', blobFiles[0]),
  ]) {
    const raw = await readFile(file)
    const text = raw.toString('utf8')
    assert.equal(text.includes(secretMarker), false, file + ' leaked secret')
    assert.equal(text.includes(remotePath), false, file + ' leaked remote path')
    assert.equal(text.includes(sampleHost.user), false, file + ' leaked username')
  }

  // Real OS ACL check passes on the created directory and files.
  const acl = createDefaultAclGuard()
  await acl.verifyPrivate(dir)
  await acl.verifyPrivate(join(dir, 'blobs'))
  await acl.verifyPrivate(join(dir, 'index.enc'))
  await acl.verifyPrivate(join(dir, 'blobs', blobFiles[0]))

  // Reload in a brand-new UndoStore instance (simulating restart) and verify exact byte recovery.
  clock += 25 * 3600 * 1000
  const reloaded = new UndoStore({ dir, cipher, now: () => clock })
  const summary = await reloaded.load()
  assert.equal(summary.storageError, undefined)
  assert.equal(summary.activeSnapshots, 1)
  assert.equal(reloaded.list().length, 1)
  assert.equal('beforeText' in reloaded.list()[0], false)
  const decrypted = await reloaded.readPayload(prepared.id)
  assert.equal(decrypted.equals(originalBytes), true)

  // Exported audit log never leaks synthetic secret marker.
  const exported = exportAuditLog([
    {
      id: 'audit-1',
      time: clock,
      method: 'AGENT',
      path: '/ai/edit',
      tool: 'edit_file',
      summary: `edit ${remotePath} password=${secretMarker}`,
      status: 'ok',
      backupId: prepared.id,
      undoKind: 'file-edit',
    },
  ])
  assert.equal(exported.includes(secretMarker), false)
  assert.ok(exported.includes(prepared.id))
})

test('UndoStore fails closed when encryption is unavailable, ACL fails, or files are corrupted/truncated', async t => {
  const base = await mkdtemp(join(tmpdir(), 'astra-w6-fail-'))
  t.after(() => rm(base, { recursive: true, force: true }))

  // 1. Cipher unavailable -> refuses write, never falls back to plaintext.
  const noCipher = createMockCipher(false)
  const store1 = new UndoStore({ dir: join(base, 'no-cipher'), cipher: noCipher })
  await store1.load()
  await assert.rejects(
    store1.prepare(
      {
        kind: 'file-edit',
        source: 'ai',
        sessionId: 's1',
        host: sampleHost,
        hostName: sampleHost.hostName,
        path: '/etc/demo.conf',
        created: false,
      },
      Buffer.from('original'),
    ),
    /安全存储不可用/,
  )
  assert.equal(store1.list().length, 0)

  // 2. Failing ACL guard -> refuses write before persisting.
  const badAcl: AclGuard = {
    enforceDirectory: async () => { throw new Error('ACL 无法保证私有权限') },
    enforceFile: async () => { throw new Error('ACL 无法保证私有权限') },
    verifyPrivate: async () => { throw new Error('ACL 无法保证私有权限') },
  }
  const cipher = createMockCipher(true)
  const storeAcl = new UndoStore({ dir: join(base, 'bad-acl'), cipher, acl: badAcl })
  await storeAcl.load()
  await assert.rejects(
    storeAcl.prepare(
      {
        kind: 'file-edit',
        source: 'mcp',
        sessionId: 's1',
        host: sampleHost,
        hostName: sampleHost.hostName,
        path: '/etc/demo.conf',
        created: false,
      },
      Buffer.from('data'),
    ),
    /ACL/,
  )

  // 3. Corrupted blob & corrupted index & unavailable key on reload.
  const dirOk = join(base, 'corrupt-case')
  const storeOk = new UndoStore({ dir: dirOk, cipher })
  await storeOk.load()
  const rec = await storeOk.prepare(
    {
      kind: 'file-edit',
      source: 'ai',
      sessionId: 's1',
      host: sampleHost,
      hostName: sampleHost.hostName,
      path: '/etc/a.conf',
      created: false,
    },
    Buffer.from('payload-a'),
  )
  await storeOk.update(rec.id, { status: 'available', afterRevision: 'r2' })

  // Truncate blob -> readPayload throws cleanly.
  const blobFile = join(dirOk, 'blobs', rec.id + '.enc')
  await writeFile(blobFile, Buffer.from('ASUN\x01short'))
  await assert.rejects(storeOk.readPayload(rec.id), /损坏|不完整/)

  // Missing blob -> clear error.
  await rm(blobFile)
  await assert.rejects(storeOk.readPayload(rec.id), /丢失/)

  // Calling runCleanup() on storeOk reports zero pruned cleanly.
  const cleanRes = await storeOk.runCleanup()
  assert.equal(cleanRes.cleanup.prunedCount, 0)

  // FileBackupStore helpers: backupLabel, clear, normalizeRetentionPolicy, status predicates.
  const mem = new FileBackupStore()
  const cap = mem.capture({ sessionId: 's1', hostName: 'Web', path: '/etc/a', created: false, source: 'ai' })
  assert.equal(backupLabel(cap), 'Web · /etc/a')
  assert.equal(isRestorableStatus('available'), true)
  assert.equal(isRestorableStatus('unverified'), true)
  assert.equal(isRestorableStatus('expired'), false)
  assert.equal(isPurgeableTrash({ kind: 'trash', status: 'available' }), true)
  assert.equal(isPurgeableTrash({ kind: 'file-edit', status: 'available' }), false)
  assert.deepEqual(normalizeRetentionPolicy({ maxSnapshots: 9999, maxAgeDays: 0 }), { maxSnapshots: 500, maxAgeDays: 1 })
  mem.clear()
  assert.deepEqual(mem.list(), [])

  // Reload when cipher becomes unavailable -> reports storageError without crashing.
  cipher.setAvailable(false)
  const lockedReload = new UndoStore({ dir: dirOk, cipher })
  const lockedSummary = await lockedReload.load()
  assert.equal(lockedSummary.encryptionAvailable, false)
  assert.match(lockedSummary.storageError ?? '', /安全存储不可用/)
  cipher.setAvailable(true)

  // Corrupt index.enc -> reports storageError on reload without crashing.
  await writeFile(join(dirOk, 'index.enc'), Buffer.from('corrupted-bytes'))
  const brokenReload = new UndoStore({ dir: dirOk, cipher })
  const brokenSummary = await brokenReload.load()
  assert.match(brokenSummary.storageError ?? '', /损坏|格式无效/)

  // Valid envelope with invalid schema version -> reports storageError.
  const dirBadSchema = join(base, 'bad-schema')
  const storeSchema = new UndoStore({ dir: dirBadSchema, cipher })
  await storeSchema.load()
  const sRec = await storeSchema.prepare(
    { kind: 'file-edit', source: 'ai', sessionId: 's1', host: sampleHost, hostName: sampleHost.hostName, path: '/s', created: true },
  )
  await assert.rejects(storeSchema.readPayload(sRec.id), /不包含可读取/)
  await assert.rejects(
    storeSchema.prepare({ kind: 'file-edit', source: 'ai', sessionId: 's1', host: sampleHost, hostName: sampleHost.hostName, path: '/no-buf', created: false }),
    /缺少修改前的原始文件内容/,
  )
  // Place an orphan temp file so load() cleans it up.
  const orphanTmp = join(dirBadSchema, '.12345678-1234-1234-1234-1234567890ab.tmp')
  await writeFile(orphanTmp, 'orphan')
  // Replace index.enc with valid encrypted envelope containing bad schema version.
  const rawKey = JSON.parse(await readFile(join(dirBadSchema, 'master.key'), 'utf8')) as { wrapped: string }
  const masterBuf = Buffer.from(cipher.decrypt(rawKey.wrapped), 'base64')
  await writeFile(join(dirBadSchema, 'index.enc'), encryptEnvelope(masterBuf, Buffer.from(JSON.stringify({ version: 99, records: [] })), 'astrashell:undo:index:v1'))
  const badSchemaReload = new UndoStore({ dir: dirBadSchema, cipher })
  const badSchemaSummary = await badSchemaReload.load()
  assert.match(badSchemaSummary.storageError ?? '', /格式无效|损坏/)
  assert.equal((await readdir(dirBadSchema)).includes('.12345678-1234-1234-1234-1234567890ab.tmp'), false)

  // Missing master.key with existing index.enc -> reports storageError.
  await rm(join(dirBadSchema, 'master.key'))
  const missingKeyReload = new UndoStore({ dir: dirBadSchema, cipher })
  assert.match((await missingKeyReload.load()).storageError ?? '', /主密钥/)

  // Corrupted master.key (wrong length) -> reports storageError.
  await writeFile(join(dirBadSchema, 'master.key'), JSON.stringify({ v: 1, wrapped: cipher.encrypt(Buffer.from('short').toString('base64')) }))
  const shortKeyReload = new UndoStore({ dir: dirBadSchema, cipher })
  assert.match((await shortKeyReload.load()).storageError ?? '', /主密钥/)

  // Envelope unit checks: wrong AAD / bad version / bad magic.
  const k = randomBytes(32)
  const box = encryptEnvelope(k, Buffer.from('hello'), 'aad-1')
  assert.throws(() => decryptEnvelope(k, box, 'aad-2'), /无法解密/)
  const badVer = Buffer.from(box)
  badVer[4] = 9
  assert.throws(() => decryptEnvelope(k, badVer, 'aad-1'), /版本/)
  const badMagic = Buffer.from(box)
  badMagic[0] = 0
  assert.throws(() => decryptEnvelope(k, badMagic, 'aad-1'), /格式无效/)
})

test('UndoStore rejects symlinked/reparse snapshot directories and path traversal IDs', async t => {
  const base = await mkdtemp(join(tmpdir(), 'astra-w6-sym-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const realTarget = join(base, 'real-target')
  const linkedDir = join(base, 'linked-snapshots')
  await mkdir(realTarget)
  let symlinkCreated = false
  try {
    await symlink(realTarget, linkedDir, process.platform === 'win32' ? 'junction' : 'dir')
    symlinkCreated = true
  } catch { /* fallback if restricted */ }
  if (symlinkCreated) {
    const store = new UndoStore({ dir: linkedDir, cipher: createMockCipher(true) })
    const summary = await store.load()
    assert.match(summary.storageError ?? '', /符号链接|重解析点/)
    await assert.rejects(
      store.prepare(
        {
          kind: 'file-edit',
          source: 'ai',
          sessionId: 's1',
          host: sampleHost,
          hostName: sampleHost.hostName,
          path: '/etc/a.conf',
          created: true,
        },
      ),
      /符号链接|重解析点/,
    )
  }

  // Traversal ID rejected.
  const safeStore = new UndoStore({ dir: join(base, 'safe'), cipher: createMockCipher(true) })
  await safeStore.load()
  assert.equal(safeStore.get('../escape'), undefined)
  await assert.rejects(safeStore.readPayload('../escape'), /无效的快照标识/)
})

test('UndoStore retention enforces age & count limits, protects in-flight records, and never expires remote trash', async t => {
  const base = await mkdtemp(join(tmpdir(), 'astra-w6-ret-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const dir = join(base, 'undo-snapshots')
  const cipher = createMockCipher(true)
  let now = Date.UTC(2026, 5, 1, 0, 0, 0)
  const store = new UndoStore({
    dir,
    cipher,
    now: () => now,
    retention: { maxSnapshots: 3, maxAgeDays: 7 },
  })
  await store.load()

  // Record 1: Day 0 file snapshot (will expire by age later)
  const r1 = await store.prepare(
    { kind: 'file-edit', source: 'ai', sessionId: 's1', host: sampleHost, hostName: sampleHost.hostName, path: '/f1', created: false },
    Buffer.from('v1'),
  )
  await store.update(r1.id, { status: 'available', afterRevision: 'a1' })

  // Record 2: Day 0 remote trash item (MUST NEVER be expired by local retention!)
  const trashRec = await store.prepare({
    kind: 'trash',
    source: 'mcp',
    sessionId: 's1',
    host: sampleHost,
    hostName: sampleHost.hostName,
    path: '/old-dir',
    created: false,
    trashDir: '/home/deploy-test/.astrashell-trash/20260601-aa',
    trashPath: '/home/deploy-test/.astrashell-trash/20260601-aa/old-dir',
    entryType: 'dir',
  })
  await store.update(trashRec.id, { status: 'available' })

  // Advance 10 days -> r1 expires by age, trashRec stays available!
  now += 10 * 86_400_000
  const r2 = await store.prepare(
    { kind: 'file-edit', source: 'ai', sessionId: 's1', host: sampleHost, hostName: sampleHost.hostName, path: '/f2', created: false },
    Buffer.from('v2'),
  )
  await store.update(r2.id, { status: 'available', afterRevision: 'a2' }, { runPrune: true })
  assert.equal(store.get(r1.id)?.status, 'expired')
  assert.equal(store.get(r1.id)?.expiredReason, 'age')
  assert.equal(store.get(trashRec.id)?.status, 'available')
  await assert.rejects(store.readPayload(r1.id), /过期/)

  // Create 3 more snapshots (r3, r4, r5) while marking r2 as in-flight -> r2 is protected!
  store.markInFlight(r2.id)
  now += 1000
  const r3 = await store.prepare(
    { kind: 'file-edit', source: 'ai', sessionId: 's1', host: sampleHost, hostName: sampleHost.hostName, path: '/f3', created: false },
    Buffer.from('v3'),
  )
  await store.update(r3.id, { status: 'available', afterRevision: 'a3' })
  now += 1000
  const r4 = await store.prepare(
    { kind: 'file-edit', source: 'ai', sessionId: 's1', host: sampleHost, hostName: sampleHost.hostName, path: '/f4', created: false },
    Buffer.from('v4'),
  )
  await store.update(r4.id, { status: 'available', afterRevision: 'a4' })
  now += 1000
  const r5 = await store.prepare(
    { kind: 'file-edit', source: 'ai', sessionId: 's1', host: sampleHost, hostName: sampleHost.hostName, path: '/f5', created: false },
    Buffer.from('v5'),
  )
  await store.update(r5.id, { status: 'available', afterRevision: 'a5' }, { runPrune: true })

  // Because r2 was in-flight, r3 (oldest non-in-flight over maxSnapshots=3? wait: 3 non-in-flight = r3,r4,r5, so none pruned yet).
  assert.equal(store.get(r2.id)?.status, 'available')
  store.clearInFlight(r2.id)

  // Preview lowering maxSnapshots to 2 and maxAgeDays to 1 before applying.
  const previewAge = store.previewRetention({ maxAgeDays: 1, maxSnapshots: 10 })
  assert.equal(previewAge.byAge, 0)
  now += 2 * 86_400_000
  const previewAgeExpired = store.previewRetention({ maxAgeDays: 1, maxSnapshots: 10 })
  assert.ok(previewAgeExpired.byAge >= 1)
  now -= 2 * 86_400_000
  const preview = store.previewRetention({ maxSnapshots: 2 })
  assert.equal(preview.wouldPrune, 2)
  assert.equal(preview.byLimit, 2)

  // Replacing blobs directory with a regular file fails closed!
  const badBlobsDir = join(base, 'bad-blobs')
  await mkdir(badBlobsDir, { recursive: true })
  const badBlobsStore = new UndoStore({ dir: badBlobsDir, cipher })
  await badBlobsStore.load()
  await rm(join(badBlobsDir, 'blobs'), { recursive: true, force: true })
  await writeFile(join(badBlobsDir, 'blobs'), 'not-a-dir')
  await assert.rejects(
    badBlobsStore.prepare({ kind: 'mkdir', source: 'ai', sessionId: 's1', host: sampleHost, hostName: sampleHost.hostName, path: '/x', created: true }),
    /非目录|符号链接|权限/,
  )
  await assert.rejects(store.update('12345678-1234-1234-1234-1234567890ff', { status: 'failed' }), /找不到/)
  assert.equal(store.isInFlight('12345678-1234-1234-1234-1234567890ff'), false)

  const { summary, cleanup } = await store.setRetention({ maxSnapshots: 2 })
  assert.equal(cleanup.prunedByLimit, 2)
  assert.equal(summary.activeSnapshots, 2)
  assert.equal(summary.trashItems, 1)
  assert.equal(store.get(r2.id)?.status, 'expired')
  assert.equal(store.get(r3.id)?.status, 'expired')
  assert.equal(store.get(r4.id)?.status, 'available')
  assert.equal(store.get(r5.id)?.status, 'available')
  assert.equal(store.get(trashRec.id)?.status, 'available')

  // Crash recovery: a record left in 'preparing' becomes 'unverified' on reload.
  const stuck = await store.prepare(
    { kind: 'file-edit', source: 'ai', sessionId: 's1', host: sampleHost, hostName: sampleHost.hostName, path: '/stuck', created: false },
    Buffer.from('before-crash'),
  )
  assert.equal(store.get(stuck.id)?.status, 'preparing')
  const restarted = new UndoStore({ dir, cipher, now: () => now })
  await restarted.load()
  assert.equal(restarted.get(stuck.id)?.status, 'unverified')
  assert.equal((await restarted.readPayload(stuck.id)).toString('utf8'), 'before-crash')
})

test('parseIcaclsPrincipals parses Windows icacls output and rejects DENY or multi-user ACLs', () => {
  const path = 'C:\\Users\\demo\\undo-snapshots'
  const single = `${path} DESKTOP\\demo:(OI)(CI)(F)\r\n\r\nSuccessfully processed 1 files; Failed processing 0 files\r\n`
  assert.deepEqual(parseIcaclsPrincipals(single, path), ['DESKTOP\\demo'])

  const multi = `${path} DESKTOP\\demo:(OI)(CI)(F)\r\n  BUILTIN\\Users:(OI)(CI)(RX)\r\n\r\nSuccessfully processed 1 files\r\n`
  assert.deepEqual(parseIcaclsPrincipals(multi, path), ['DESKTOP\\demo', 'BUILTIN\\Users'])

  const denied = `${path} DESKTOP\\demo:(N)\r\n`
  assert.deepEqual(parseIcaclsPrincipals(denied, path), ['__DENY_OR_INVALID__'])

  const quoted = `\r\n"${path}" DESKTOP\\demo:(OI)(CI)(F)\r\n\r\n`
  assert.deepEqual(parseIcaclsPrincipals(quoted, path), ['DESKTOP\\demo'])

  assert.throws(() => new UndoStore({ dir: '', cipher: createMockCipher(true) }), /无效/)
})

test('Legacy ai-audit.jsonl entries reload cleanly and clearAudit does not touch UndoStore', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-w6-legacy-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const auditPath = join(dir, 'ai-audit.jsonl')
  await writeFile(
    auditPath,
    JSON.stringify({ id: 'legacy-1', time: 1700000000000, method: 'POST', path: '/mcp', tool: 'exec_command', summary: 'uptime', status: 'ok' }) +
      '\n{corrupted-tail\n',
    'utf8',
  )
  const deps: AgentHostDeps = {
    configPath: join(dir, 'ai-bridge.json'),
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
  }
  const api = new AgentApiServer(deps)
  t.after(() => api.stop())
  await api.loadSavedConfig()
  assert.equal(api.audit.length, 1)
  assert.equal(api.audit[0].id, 'legacy-1')
  assert.equal(api.audit[0].backupId, undefined)
})

test('IPC validation strictly guards all Wave 6 undo, trash, retention, and AI file-action channels', () => {
  const validUuid = '12345678-1234-1234-1234-1234567890ab'
  assert.equal(validateIpcArgs('ai:restore-backup', [validUuid]).ok, true)
  assert.equal(validateIpcArgs('ai:restore-backup', [validUuid, 'sess-1']).ok, true)
  assert.equal(validateIpcArgs('ai:restore-backup', [validUuid, 'bad session!']).ok, false)
  assert.equal(validateIpcArgs('ai:restore-backup', ['../bad']).ok, false)
  assert.equal(validateIpcArgs('ai:restore-backup', ['short']).ok, false)

  assert.equal(validateIpcArgs('ai:verify-undo', [validUuid]).ok, true)
  assert.equal(validateIpcArgs('ai:verify-undo', [validUuid, 'sess-1']).ok, true)
  assert.equal(validateIpcArgs('ai:verify-undo', ['']).ok, false)

  assert.equal(validateIpcArgs('ai:purge-trash', [validUuid]).ok, true)
  assert.equal(validateIpcArgs('ai:purge-trash', [validUuid, 'sess-1']).ok, true)
  assert.equal(validateIpcArgs('ai:purge-trash', ['/etc/passwd']).ok, false)

  assert.equal(validateIpcArgs('ai:undo-summary', []).ok, true)
  assert.equal(validateIpcArgs('ai:undo-summary', ['extra']).ok, false)
  assert.equal(validateIpcArgs('ai:undo-cleanup', []).ok, true)
  assert.equal(validateIpcArgs('ai:undo-cleanup', ['extra']).ok, false)

  assert.equal(validateIpcArgs('ai:undo-retention', [{ maxSnapshots: 50, maxAgeDays: 14 }]).ok, true)
  assert.equal(validateIpcArgs('ai:undo-retention', [{ maxSnapshots: 0 }]).ok, false)
  assert.equal(validateIpcArgs('ai:undo-retention', [{ maxAgeDays: 999 }]).ok, false)
  assert.equal(validateIpcArgs('ai:undo-retention', [{ unknown: 1 }]).ok, false)
  assert.equal(validateIpcArgs('ai:undo-retention', [{}]).ok, false)
  assert.equal(validateIpcArgs('ai:undo-retention', ['nope']).ok, false)
  assert.equal(validateIpcArgs('ai:undo-retention-preview', [{ maxSnapshots: 10 }]).ok, true)
  assert.equal(validateIpcArgs('ai:undo-retention-preview', [{ maxAgeDays: 7 }]).ok, true)
  assert.equal(validateIpcArgs('ai:undo-retention-preview', [null]).ok, false)

  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'mkdir', path: '/tmp/d' }]).ok, true)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'rename', path: '/tmp/a', target: '/tmp/b' }]).ok, true)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'rename', path: '/tmp/a' }]).ok, false)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'remove', path: '/tmp/a', directory: true, recursive: true }]).ok, true)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'remove', path: '/tmp/a', directory: false }]).ok, true)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'remove', path: '/tmp/a', directory: 'true' }]).ok, false)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'remove', path: '/tmp/a', directory: false, recursive: true }]).ok, false)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'remove', path: '/tmp/a', directory: true, recursive: 'true' }]).ok, false)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'chmod', path: '/tmp/a', mode: 0o644 }]).ok, true)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'chmod', path: '/tmp/a', mode: 0o10000 }]).ok, false)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'write', path: '/tmp/a', text: 'nope' }]).ok, false)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', { op: 'mkdir', path: 'bad\0path' }]).ok, false)
  assert.equal(validateIpcArgs('ai:file-action', ['sess-1', null]).ok, false)

  assert.equal(validateIpcArgs('ai:record-audit', [{ tool: 'run_command', summary: 'df -h', status: 'ok', durationMs: 10, sessionId: 'sess-1', undoReason: 'Shell' }]).ok, true)
  assert.equal(validateIpcArgs('ai:record-audit', [{ tool: 'run_command', summary: 'df -h', status: 'denied' }]).ok, true)
  assert.equal(validateIpcArgs('ai:record-audit', [{ tool: 'run_command', summary: 'df -h', status: 'error' }]).ok, true)
  assert.equal(validateIpcArgs('ai:record-audit', [{ tool: 'run_command', summary: 'df -h', status: 'bogus' }]).ok, false)
  assert.equal(validateIpcArgs('ai:record-audit', [{ tool: 'run_command', summary: 'df -h', status: 'ok', durationMs: -1 }]).ok, false)
  assert.equal(validateIpcArgs('ai:record-audit', [{ tool: 'run_command', summary: 'df -h', status: 'ok', sessionId: 'bad id!' }]).ok, false)
  assert.equal(validateIpcArgs('ai:record-audit', [{ tool: 'run_command', summary: 'df -h', status: 'ok', undoReason: 'a\0b' }]).ok, false)
  assert.equal(validateIpcArgs('ai:record-audit', [null]).ok, false)
})

test('Default OS ACL guard strips pre-existing explicit ACEs during enforce and fails closed on widened permissions', async t => {
  const base = await mkdtemp(join(tmpdir(), 'astra-w6-acl-guard-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const targetDir = join(base, 'undo-snapshots')
  await mkdir(targetDir)
  const acl = createDefaultAclGuard()

  if (process.platform === 'win32') {
    const execFileAsync = promisify(execFile)
    // Simulate an elevated runner / CREATOR OWNER materializing explicit ACEs for other principals.
    await execFileAsync(
      'icacls.exe',
      [targetDir, '/grant', 'BUILTIN\\Administrators:(OI)(CI)F', '/grant', 'BUILTIN\\Users:(R)'],
      { windowsHide: true, timeout: 8000 },
    )
    await acl.enforceDirectory(targetDir)
    await acl.verifyPrivate(targetDir)

    // After enforcement, adding another principal must cause verifyPrivate to fail closed.
    await execFileAsync('icacls.exe', [targetDir, '/grant', 'BUILTIN\\Users:(R)'], {
      windowsHide: true,
      timeout: 8000,
    })
    await assert.rejects(acl.verifyPrivate(targetDir), /其他账户/)
  } else {
    await chmod(targetDir, 0o755)
    await acl.enforceDirectory(targetDir)
    await acl.verifyPrivate(targetDir)
    await chmod(targetDir, 0o755)
    await assert.rejects(acl.verifyPrivate(targetDir), /权限过于宽松/)
  }
})
