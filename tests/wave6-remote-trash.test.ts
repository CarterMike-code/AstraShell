import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2'
import type { SecretCipher } from '../electron/credential-store.ts'
import { RemoteConnection } from '../electron/connection.ts'
import { RemoteFiles } from '../electron/files.ts'
import { KnownHosts } from '../electron/known-hosts.ts'
import { AgentApiServer } from '../electron/agent-api.ts'
import {
  isUncertainTransportError,
  planMoveToTrash,
  purgeFromTrash,
  reconcileTrashMove,
  restoreFromTrash,
  TrashError,
} from '../electron/remote-trash.ts'
import { UndoManager, type ConnectedUndoSession } from '../electron/undo-manager.ts'
import { UndoStore } from '../electron/undo-store.ts'
import type { AiApprovalRequest, AiAuditEntry } from '../src/core/ai-types.ts'
import type { UndoHostIdentity } from '../src/core/file-backups.ts'
import { paths, target } from '../src/core/shared.ts'
import type { Host } from '../src/core/types.ts'

function createMockCipher(): SecretCipher {
  const key = randomBytes(32)
  return {
    available: () => true,
    encrypt: plain => {
      const iv = randomBytes(12)
      const c = createCipheriv('aes-256-gcm', key, iv)
      return Buffer.concat([iv, c.update(plain, 'utf8'), c.final(), c.getAuthTag()]).toString('base64')
    },
    decrypt: data => {
      const buf = Buffer.from(data, 'base64')
      const iv = buf.subarray(0, 12)
      const tag = buf.subarray(buf.length - 16)
      const body = buf.subarray(12, buf.length - 16)
      const d = createDecipheriv('aes-256-gcm', key, iv)
      d.setAuthTag(tag)
      return Buffer.concat([d.update(body), d.final()]).toString('utf8')
    },
  }
}

type Kind = 'dir' | 'file' | 'link'
interface MemNode {
  kind: Kind
  mode: number
  uid: number
  gid: number
  size: number
  mtime: number
  target?: string
  data?: Buffer
}

function makeStats(node: MemNode): Stats {
  return {
    mode: node.mode,
    uid: node.uid,
    gid: node.gid,
    size: node.size,
    atime: node.mtime,
    mtime: node.mtime,
    isDirectory: () => node.kind === 'dir',
    isFile: () => node.kind === 'file',
    isSymbolicLink: () => node.kind === 'link',
    isBlockDevice: () => false,
    isCharacterDevice: () => false,
    isFIFO: () => false,
    isSocket: () => false,
  }
}

function enoent() {
  return Object.assign(new Error('No such file'), { code: 2 })
}

class FaultableMemorySftp {
  nodes = new Map<string, MemNode>()
  unlinked: string[] = []
  removedDirs: string[] = []
  followed: string[] = []
  readTargets: string[] = []
  renameFault?: (from: string, to: string, apply: () => void) => Error | undefined
  readFault?: (path: string) => Error | undefined
  lstatFault?: (path: string) => Error | undefined

  constructor(readonly home = '/home/tester') {
    this.mkdirSync('/')
    this.mkdirSync('/home')
    this.mkdirSync(home, 0o040750)
  }
  mkdirSync(path: string, mode = 0o040755, uid = 1000) {
    this.nodes.set(path, { kind: 'dir', mode, uid, gid: 1000, size: 0, mtime: 1 })
  }
  writeSync(path: string, data: string | Buffer, mode = 0o100644) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')
    this.nodes.set(path, { kind: 'file', mode, uid: 1000, gid: 1000, size: buf.length, mtime: 1, data: buf })
  }
  symlinkSync(path: string, targetPath: string) {
    this.nodes.set(path, { kind: 'link', mode: 0o120777, uid: 1000, gid: 1000, size: targetPath.length, mtime: 1, target: targetPath })
  }
  private getNode(path: string) {
    const n = this.nodes.get(path)
    if (!n) throw enoent()
    return n
  }
  lstat(path: string, done: (err: Error | undefined, stats: Stats) => void) {
    const fault = this.lstatFault?.(path)
    if (fault) return done(fault, undefined as unknown as Stats)
    try { done(undefined, makeStats(this.getNode(path))) }
    catch (err) { done(err as Error, undefined as unknown as Stats) }
  }
  realpath(path: string, done: (err: Error | undefined, resolved: string) => void): void {
    try {
      const p = path === '.' ? this.home : path
      // Walk segments to simulate real POSIX realpath resolving intermediate symlinks!
      const parts = p.split('/').filter(Boolean)
      let cur = ''
      for (let i = 0; i < parts.length; i++) {
        cur = cur + '/' + parts[i]
        const n = this.getNode(cur)
        if (n.kind === 'link') {
          this.followed.push(cur)
          const rest = parts.slice(i + 1).join('/')
          const nextTarget = n.target!.startsWith('/') ? n.target! : paths.join(paths.parent(cur), n.target!)
          const joined = rest ? paths.join(nextTarget, rest) : nextTarget
          this.realpath(joined, done)
          return
        }
      }
      done(undefined, cur || '/')
    } catch (err) { done(err as Error, '') }
  }
  readdir(path: string, done: (err: Error | undefined, list: FileEntryWithStats[]) => void) {
    try {
      const n = this.getNode(path)
      if (n.kind !== 'dir') throw new Error('Not a directory')
      const prefix = path === '/' ? '/' : path + '/'
      const list: FileEntryWithStats[] = []
      for (const [child, attrs] of this.nodes) {
        if (child === path || !child.startsWith(prefix)) continue
        const rest = child.slice(prefix.length)
        if (!rest || rest.includes('/')) continue
        list.push({ filename: rest, longname: rest, attrs: makeStats(attrs) })
      }
      done(undefined, list)
    } catch (err) { done(err as Error, []) }
  }
  mkdir(path: string, attrs: { mode?: number } | ((err?: Error | null) => void), done?: (err?: Error | null) => void) {
    const cb = typeof attrs === 'function' ? attrs : done
    const mode = typeof attrs === 'object' && attrs?.mode !== undefined ? (0o040000 | (attrs.mode & 0o7777)) : 0o040755
    if (this.nodes.has(path)) { cb?.(Object.assign(new Error('Already exists'), { code: 4 })); return }
    this.nodes.set(path, { kind: 'dir', mode, uid: 1000, gid: 1000, size: 0, mtime: 1 })
    cb?.()
  }
  chmod(path: string, mode: number, done: (err?: Error | null) => void) {
    try {
      const n = this.getNode(path)
      n.mode = (n.mode & ~0o7777) | (mode & 0o7777)
      done()
    } catch (err) { done(err as Error) }
  }
  rename(from: string, to: string, done: (err?: Error | null) => void) {
    const apply = () => {
      this.getNode(from)
      if (this.nodes.has(to)) throw Object.assign(new Error('Target exists'), { code: 4 })
      const moving = [...this.nodes.entries()].filter(([k]) => k === from || k.startsWith(from + '/'))
      for (const [k, v] of moving) {
        this.nodes.delete(k)
        this.nodes.set(to + k.slice(from.length), v)
      }
    }
    try {
      if (this.renameFault) {
        const err = this.renameFault(from, to, apply)
        if (err) { done(err); return }
      }
      apply()
      done()
    } catch (err) { done(err as Error) }
  }
  ext_openssh_rename(from: string, to: string, done: (err?: Error | null) => void) {
    try {
      const n = this.getNode(from)
      this.nodes.delete(from)
      this.nodes.set(to, n)
      done()
    } catch (err) { done(err as Error) }
  }
  unlink(path: string, done: (err?: Error | null) => void) {
    try {
      const n = this.getNode(path)
      if (n.kind === 'dir') throw new Error('Is a directory')
      this.nodes.delete(path)
      this.unlinked.push(path)
      done()
    } catch (err) { done(err as Error) }
  }
  rmdir(path: string, done: (err?: Error | null) => void) {
    try {
      const n = this.getNode(path)
      if (n.kind !== 'dir') throw new Error('Not a directory')
      const prefix = path === '/' ? '/' : path + '/'
      for (const child of this.nodes.keys()) {
        if (child !== path && child.startsWith(prefix)) throw Object.assign(new Error('Not empty'), { code: 4 })
      }
      this.nodes.delete(path)
      this.removedDirs.push(path)
      done()
    } catch (err) { done(err as Error) }
  }
  readlink(path: string, done: (err: Error | undefined, target: string) => void) {
    try {
      const n = this.getNode(path)
      if (n.kind !== 'link' || !n.target) throw new Error('Not a link')
      done(undefined, n.target)
    } catch (err) { done(err as Error, '') }
  }
  writeFile(path: string, data: string | Buffer, opts: { flag?: string; mode?: number }, done: (err?: Error | null) => void) {
    try {
      if (opts?.flag === 'wx' && this.nodes.has(path)) throw Object.assign(new Error('Exists'), { code: 4 })
      this.writeSync(path, data, 0o100000 | ((opts?.mode ?? 0o600) & 0o7777))
      done()
    } catch (err) { done(err as Error) }
  }
  async *createReadStream(path: string) {
    const fault = this.readFault?.(path)
    if (fault) throw fault
    this.readTargets.push(path)
    const n = this.getNode(path)
    if (n.kind !== 'file') throw new Error('Not a file')
    yield n.data ?? Buffer.alloc(0)
  }
}

function makeUndoHarness(dir: string, sftp: FaultableMemorySftp, hostOverrides?: Partial<UndoHostIdentity>) {
  const host: UndoHostIdentity = {
    hostId: 'h-1',
    hostName: 'Lab-01',
    target: '192.0.2.50:22',
    user: 'tester',
    fingerprint: 'SHA256:FakeHostKeyFingerprintForUnitTestingOnly01',
    algorithm: 'ssh-ed25519',
    production: false,
    ...hostOverrides,
  }
  const fs = new RemoteFiles(sftp as unknown as SFTPWrapper)
  let connected = true
  let locked = false
  let approveNext: (req: AiApprovalRequest) => Promise<boolean> | boolean = () => true
  const approvals: AiApprovalRequest[] = []
  const audits: AiAuditEntry[] = []
  let activeSessions: ConnectedUndoSession[] = [
    { sessionId: 'sess-1', host, isConnected: () => connected, files: async () => fs },
  ]
  const store = new UndoStore({ dir: join(dir, 'undo-snapshots'), cipher: createMockCipher() })
  const manager = new UndoManager({
    store,
    listSessions: () => activeSessions,
    getSession: sid => activeSessions.find(s => s.sessionId === sid),
    isLocked: () => locked,
    requestApproval: async req => { approvals.push(req); return await approveNext(req) },
    recordAudit: entry => {
      const full: AiAuditEntry = { id: 'aud-' + (audits.length + 1), time: Date.now(), ...entry }
      audits.unshift(full)
      return full
    },
    updateAudit: (id, patch) => {
      const idx = audits.findIndex(a => a.id === id)
      if (idx >= 0) audits[idx] = { ...audits[idx], ...patch }
    },
  })
  return {
    host,
    fs,
    store,
    manager,
    approvals,
    audits,
    setConnected: (v: boolean) => { connected = v },
    setLocked: (v: boolean) => { locked = v },
    setApprove: (fn: (req: AiApprovalRequest) => Promise<boolean> | boolean) => { approveNext = fn },
    setSessions: (list: ConnectedUndoSession[]) => { activeSessions = list },
  }
}

// =============================================================================
// SCENARIO 2: Recursive directory tree full restore (REAL loopback AsyncSSH!)
// =============================================================================
test('Scenario 2 (real loopback SFTP): recursive directory tree moves to remote trash, restores intact, refuses overwrite, and guards purge', { skip: !process.env.TEST_SSH, timeout: 30000 }, async t => {
  await mkdir('.cache', { recursive: true })
  const base = await mkdtemp('.cache/w6-tree-')
  const remote = join(base, 'remote')
  await mkdir(remote)

  // Build multi-level tree: nested dirs, empty dir, binary bytes with NULs, hidden file, UTF-8 file.
  const treeRoot = join(remote, 'release')
  await mkdir(join(treeRoot, 'nested', 'deep'), { recursive: true })
  await mkdir(join(treeRoot, 'empty-dir'), { recursive: true })
  const binaryPayload = Buffer.from([0x00, 0xff, 0x01, 0x7f, 0x80, 0x42, 0x00, 0x10, 0xde, 0xad, 0xbe, 0xef])
  const binaryHash = createHash('sha256').update(binaryPayload).digest('hex')
  await writeFile(join(treeRoot, 'nested', 'deep', 'blob.bin'), binaryPayload)
  await writeFile(join(treeRoot, '.hidden-env'), 'MODE=sandbox\n')
  await writeFile(join(treeRoot, 'readme.txt'), 'AstraShell Wave 6 Tree\n')
  let createdLink = false
  try {
    await symlink('readme.txt', join(treeRoot, 'readme-link'))
    createdLink = true
  } catch { /* Windows without symlink privilege; covered unconditionally in Scenario 3 */ }

  const proc = spawn(process.env.PYTHON || 'python3', ['tests/fixture.py', remote], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true })
  let ssh: RemoteConnection | undefined
  t.after(async () => {
    ssh?.disconnect()
    proc.stdin.end()
    if (proc.exitCode === null) await once(proc, 'exit')
    await rm(base, { recursive: true, force: true, maxRetries: 3 })
  })
  const line = await createInterface({ input: proc.stdout })[Symbol.asyncIterator]().next()
  assert.ok(!line.done)
  const { port, fingerprint, password } = JSON.parse(line.value)
  const host: Host = { id: 'h-tree', address: '127.0.0.1', port, name: 'TreeHost', group: 'test', user: 'tester', os: 'linux', auth: 'password', proxy: { type: 'direct' } }
  const trust = new KnownHosts(join(base, 'known.json'))
  ssh = new RemoteConnection('s-tree', host, () => {}, () => {})
  await ssh.open({ password }, { rows: 24, cols: 80 }, (_, key) => trust.verify(target(host), key, async info => info.fingerprint === fingerprint))

  const undoStore = new UndoStore({ dir: join(base, 'undo-store'), cipher: createMockCipher() })
  await undoStore.load()
  const approvals: AiApprovalRequest[] = []
  const audits: AiAuditEntry[] = []
  let approveDecision = true
  const sessionObj: ConnectedUndoSession = {
    sessionId: 's-tree',
    host: {
      hostId: host.id,
      hostName: host.name,
      target: target(host),
      user: host.user,
      fingerprint: ssh.verifiedHostKey!.fingerprint,
      algorithm: ssh.verifiedHostKey!.algorithm,
    },
    isConnected: () => Boolean(ssh?.connected),
    files: () => ssh!.files(),
  }
  const manager = new UndoManager({
    store: undoStore,
    listSessions: () => [sessionObj],
    getSession: sid => (sid === 's-tree' ? sessionObj : undefined),
    requestApproval: async req => { approvals.push(req); return approveDecision },
    recordAudit: entry => {
      const full: AiAuditEntry = { id: 'a-' + (audits.length + 1), time: Date.now(), ...entry }
      audits.unshift(full)
      return full
    },
    updateAudit: (id, patch) => {
      const idx = audits.findIndex(a => a.id === id)
      if (idx >= 0) audits[idx] = { ...audits[idx], ...patch }
    },
  })

  // 1. Without recursive=true -> refused, original tree intact!
  await assert.rejects(
    manager.removeToTrash({ sessionId: 's-tree', path: '/release', directory: true, recursive: false, source: 'mcp' }),
    /recursive=true/,
  )
  assert.equal((await readFile(join(treeRoot, 'readme.txt'), 'utf8')), 'AstraShell Wave 6 Tree\n')

  // 2. With recursive=true -> original disappears, isolated item exists in /.astrashell-trash!
  const trashRec = await manager.removeToTrash({ sessionId: 's-tree', path: '/release', directory: true, recursive: true, source: 'mcp' })
  assert.equal(trashRec.kind, 'trash')
  assert.equal(trashRec.status, 'available')
  await assert.rejects(stat(treeRoot))
  const trashDirs = await readdir(join(remote, '.astrashell-trash'))
  assert.equal(trashDirs.length, 1)

  // 3. Occupy original path -> restore MUST refuse overwrite!
  await writeFile(treeRoot, 'occupant')
  await assert.rejects(manager.restore(trashRec.id), /已存在|覆盖/)
  assert.equal(await readFile(treeRoot, 'utf8'), 'occupant')
  await rm(treeRoot)

  // 4. Restore with approval -> compare every relative path, type, binary digest, hidden file, empty dir!
  approveDecision = true
  const restored = await manager.restore(trashRec.id)
  assert.equal(restored.status, 'restored')
  assert.equal(await readFile(join(treeRoot, 'readme.txt'), 'utf8'), 'AstraShell Wave 6 Tree\n')
  assert.equal(await readFile(join(treeRoot, '.hidden-env'), 'utf8'), 'MODE=sandbox\n')
  const restoredBin = await readFile(join(treeRoot, 'nested', 'deep', 'blob.bin'))
  assert.equal(createHash('sha256').update(restoredBin).digest('hex'), binaryHash)
  assert.equal((await stat(join(treeRoot, 'empty-dir'))).isDirectory(), true)
  assert.deepEqual(await readdir(join(treeRoot, 'empty-dir')), [])
  if (createdLink) {
    assert.equal((await (await ssh.files()).stat('/release/readme-link')).isSymbolicLink(), true)
  }

  // 5. Move again, test purgeTrash: denied keeps trashed item, danger-approved permanently removes it.
  const trashRec2 = await manager.removeToTrash({ sessionId: 's-tree', path: '/release', directory: true, recursive: true, source: 'ai' })
  approveDecision = false
  await assert.rejects(manager.purgeTrash(trashRec2.id), /未获用户批准/)
  assert.equal(approvals.at(-1)?.risk, 'danger')
  assert.match(approvals.at(-1)?.reason ?? '', /不可恢复/)
  assert.equal(undoStore.get(trashRec2.id)?.status, 'available')

  approveDecision = true
  const purged = await manager.purgeTrash(trashRec2.id)
  assert.equal(purged.status, 'purged')
  assert.deepEqual(await readdir(join(remote, '.astrashell-trash')), [])
  await assert.rejects(manager.restore(trashRec2.id), /已彻底删除/)
})

// =============================================================================
// SCENARIO 3: Symlinks (file link, dir link, outside link, dangling link, swapped parent/trash)
// =============================================================================
test('Scenario 3: symlinks move/restore/purge only the link itself and never follow targets; swapped parent/trash rejected', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-w6-sym-sftp-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const sftp = new FaultableMemorySftp('/home/tester')
  sftp.mkdirSync('/outside')
  sftp.writeSync('/outside/secret.txt', 'OUTSIDE_DATA')
  sftp.mkdirSync('/home/tester/work')
  sftp.writeSync('/home/tester/work/real.txt', 'REAL_FILE')
  sftp.mkdirSync('/home/tester/work/real-dir')
  sftp.writeSync('/home/tester/work/real-dir/inside.txt', 'INSIDE_DIR')

  // Four symlink types: to file, to dir, outside tree, and dangling.
  sftp.symlinkSync('/home/tester/work/link-file', 'real.txt')
  sftp.symlinkSync('/home/tester/work/link-dir', '/home/tester/work/real-dir')
  sftp.symlinkSync('/home/tester/work/link-outside', '/outside/secret.txt')
  sftp.symlinkSync('/home/tester/work/link-dangling', '/does/not/exist/nowhere')

  const h = makeUndoHarness(dir, sftp)
  await h.manager.load()

  for (const [linkPath, expectedTarget] of [
    ['/home/tester/work/link-file', 'real.txt'],
    ['/home/tester/work/link-dir', '/home/tester/work/real-dir'],
    ['/home/tester/work/link-outside', '/outside/secret.txt'],
    ['/home/tester/work/link-dangling', '/does/not/exist/nowhere'],
  ]) {
    const rec = await h.manager.removeToTrash({
      sessionId: 'sess-1',
      path: linkPath,
      directory: linkPath.endsWith('link-dir'),
      recursive: true,
      source: 'mcp',
    })
    assert.equal(rec.entryType, 'link')
    assert.equal(rec.linkTarget, expectedTarget)
    assert.equal(sftp.nodes.has(linkPath), false)
    assert.equal(sftp.nodes.get(rec.trashPath!)?.kind, 'link')
    assert.equal(sftp.nodes.get(rec.trashPath!)?.target, expectedTarget)
    // Target was NEVER followed, read, or deleted!
    assert.equal(sftp.followed.includes(linkPath), false)
    assert.equal(sftp.readTargets.length, 0)
    assert.equal(sftp.nodes.get('/outside/secret.txt')?.data?.toString('utf8'), 'OUTSIDE_DATA')
    assert.equal(sftp.nodes.get('/home/tester/work/real-dir/inside.txt')?.data?.toString('utf8'), 'INSIDE_DIR')

    // Restore link -> original link text intact, target still never touched!
    const restored = await h.manager.restore(rec.id)
    assert.equal(restored.status, 'restored')
    assert.equal(sftp.nodes.get(linkPath)?.kind, 'link')
    assert.equal(sftp.nodes.get(linkPath)?.target, expectedTarget)
    assert.equal(sftp.followed.includes(linkPath), false)
  }

  // Purge a trashed directory tree that contains a symlink pointing to /outside -> NEVER deletes /outside!
  sftp.mkdirSync('/home/tester/tree-with-link')
  sftp.symlinkSync('/home/tester/tree-with-link/escape', '/outside')
  sftp.writeSync('/home/tester/tree-with-link/local.txt', 'bye')
  const treeRec = await h.manager.removeToTrash({
    sessionId: 'sess-1',
    path: '/home/tester/tree-with-link',
    directory: true,
    recursive: true,
    source: 'ai',
  })
  await h.manager.purgeTrash(treeRec.id)
  assert.equal(sftp.nodes.get('/outside/secret.txt')?.data?.toString('utf8'), 'OUTSIDE_DATA')
  assert.equal(sftp.nodes.has('/outside'), true)

  // Swapped parent directory replaced by symlink -> refused!
  sftp.symlinkSync('/home/tester/fake-parent', '/outside')
  await assert.rejects(
    planMoveToTrash(h.fs, '/home/tester/fake-parent/secret.txt', { directory: false, recursive: false }),
    /符号链接|不是真实目录/,
  )

  // Swapped .astrashell-trash directory replaced by symlink -> refused!
  const sftpBadTrash = new FaultableMemorySftp('/home/tester')
  sftpBadTrash.writeSync('/home/tester/a.txt', 'keep')
  sftpBadTrash.symlinkSync('/home/tester/.astrashell-trash', '/outside')
  const fsBad = new RemoteFiles(sftpBadTrash as unknown as SFTPWrapper)
  await assert.rejects(
    planMoveToTrash(fsBad, '/home/tester/a.txt', { directory: false, recursive: false }),
    /符号链接|不是真实目录/,
  )

  // Unsafe 0777 permissions or wrong uid on existing .astrashell-trash -> refused!
  const sftpPermTrash = new FaultableMemorySftp('/home/tester')
  sftpPermTrash.writeSync('/home/tester/a.txt', 'keep')
  sftpPermTrash.mkdirSync('/home/tester/.astrashell-trash', 0o040777, 1000)
  const fsPerm = new RemoteFiles(sftpPermTrash as unknown as SFTPWrapper)
  await assert.rejects(
    planMoveToTrash(fsPerm, '/home/tester/a.txt', { directory: false, recursive: false }),
    /权限过于宽松/,
  )
  const sftpUidTrash = new FaultableMemorySftp('/home/tester')
  sftpUidTrash.writeSync('/home/tester/a.txt', 'keep')
  sftpUidTrash.mkdirSync('/home/tester/.astrashell-trash', 0o040700, 9999)
  const fsUid = new RemoteFiles(sftpUidTrash as unknown as SFTPWrapper)
  await assert.rejects(
    planMoveToTrash(fsUid, '/home/tester/a.txt', { directory: false, recursive: false }),
    /所有者.*不符/,
  )

  // Direct restoreFromTrash / purgeFromTrash rejects arbitrary path outside trashRoot.
  await assert.rejects(
    restoreFromTrash(h.fs, '/home/tester/work/real.txt', '/outside', '/outside/secret.txt'),
    /隔离目录/,
  )
  await assert.rejects(
    purgeFromTrash(h.fs, '/outside', '/outside/secret.txt'),
    /隔离目录/,
  )
})

// =============================================================================
// SCENARIO 4: Cross-filesystem EXDEV, permission denied, generic failure, disconnect & reconciliation
// =============================================================================
test('Scenario 4: EXDEV, EACCES, generic failure, and disconnect never fall back to delete; lost-ack reconciles safely', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-w6-exdev-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const sftp = new FaultableMemorySftp('/home/tester')
  sftp.mkdirSync('/mnt')
  sftp.writeSync('/mnt/important.dat', 'DO_NOT_DELETE_EVER')
  const h = makeUndoHarness(dir, sftp)
  await h.manager.load()

  const faults: Array<{ name: string; err: Error; match: RegExp; forbidMatch?: RegExp }> = [
    { name: 'EXDEV', err: Object.assign(new Error('EXDEV: cross-device link not permitted'), { code: 'EXDEV' }), match: /跨分区|同一文件系统/ },
    { name: 'EACCES', err: Object.assign(new Error('Permission denied'), { code: 3 }), match: /权限不足/ },
    { name: 'ENOSPC', err: Object.assign(new Error('No space left on device'), { code: 'ENOSPC' }), match: /空间不足/ },
    { name: 'Generic SFTP 4', err: Object.assign(new Error('Failure'), { code: 4 }), match: /无法将目标移入远程回收站/, forbidMatch: /^目标与远程回收站不在同一文件系统/ },
  ]

  for (const f of faults) {
    sftp.renameFault = () => f.err
    await assert.rejects(
      h.manager.removeToTrash({ sessionId: 'sess-1', path: '/mnt/important.dat', directory: false, recursive: false, source: 'mcp' }),
      (err: Error) => {
        assert.match(err.message, f.match, f.name)
        if (f.forbidMatch) assert.doesNotMatch(err.message, f.forbidMatch, f.name)
        return true
      },
    )
    // Original path & bytes completely untouched, ZERO unlink calls, ZERO rmdir on /mnt, no fake 'available' record!
    assert.equal(sftp.nodes.get('/mnt/important.dat')?.data?.toString('utf8'), 'DO_NOT_DELETE_EVER')
    assert.deepEqual(sftp.unlinked, [])
    assert.equal(sftp.removedDirs.includes('/mnt'), false)
    assert.equal(h.store.list().filter(r => r.status === 'available').length, 0)
  }

  // Disconnect where server DID complete rename, but acknowledgement was lost!
  sftp.renameFault = (_from, _to, apply) => {
    apply() // Server actually completed the rename!
    return Object.assign(new Error('Connection closed while waiting for SFTP response'), { code: 'ECONNRESET' })
  }
  await assert.rejects(
    h.manager.removeToTrash({ sessionId: 'sess-1', path: '/mnt/important.dat', directory: false, recursive: false, source: 'ai' }),
    (err: unknown) => err instanceof TrashError && err.uncertain === true,
  )
  // Must NOT claim original is still intact; must keep index in 'unverified' state!
  const unverifiedRec = h.store.list().find(r => r.status === 'unverified')
  assert.ok(unverifiedRec, 'expected an unverified record after disconnect')
  assert.equal(sftp.nodes.has('/mnt/important.dat'), false)
  assert.equal(sftp.nodes.get(unverifiedRec.trashPath!)?.data?.toString('utf8'), 'DO_NOT_DELETE_EVER')

  // Clear fault (reconnected) -> verifyRecord reconciles both ends -> transitions to 'available' -> restore recovers exact bytes!
  sftp.renameFault = undefined
  const verified = await h.manager.verifyRecord(unverifiedRec.id)
  assert.equal(verified.status, 'available')
  const restored = await h.manager.restore(unverifiedRec.id)
  assert.equal(restored.status, 'restored')
  assert.equal(sftp.nodes.get('/mnt/important.dat')?.data?.toString('utf8'), 'DO_NOT_DELETE_EVER')
  assert.deepEqual(sftp.unlinked, [])
})

// =============================================================================
// Additional security & lifecycle invariants for UndoManager
// =============================================================================
test('UndoManager enforces ENOENT vs EACCES, empty file vs new file, host identity, version conflict, concurrency, lock, and fs ops', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-w6-mgr-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const sftp = new FaultableMemorySftp('/home/tester')
  sftp.writeSync('/home/tester/empty.txt', '') // 0-byte existing file!
  sftp.writeSync('/home/tester/protected.txt', 'secret')
  const h = makeUndoHarness(dir, sftp)
  await h.manager.load()

  // 1. Permission error reading existing file must ABORT, never be misclassified as newly created!
  sftp.readFault = p => (p === '/home/tester/protected.txt' ? Object.assign(new Error('Permission denied'), { code: 3 }) : undefined)
  await assert.rejects(
    h.manager.writeFileWithSnapshot({
      sessionId: 'sess-1',
      path: '/home/tester/protected.txt',
      source: 'mcp',
      performWrite: async fs => fs.change({ op: 'write', path: '/home/tester/protected.txt', text: 'overwritten' }),
    }),
    /Permission denied/,
  )
  assert.equal(sftp.nodes.get('/home/tester/protected.txt')?.data?.toString('utf8'), 'secret')
  sftp.readFault = undefined

  // 2. Empty existing file (0 bytes) vs non-existent file strictly distinguished!
  const emptyRec = await h.manager.writeFileWithSnapshot({
    sessionId: 'sess-1',
    path: '/home/tester/empty.txt',
    source: 'ai',
    performWrite: async fs => fs.change({ op: 'write', path: '/home/tester/empty.txt', text: 'filled', overwrite: true }),
  })
  assert.equal(emptyRec.created, false)
  assert.equal(emptyRec.beforeSize, 0)
  await h.manager.restore(emptyRec.id)
  assert.equal(sftp.nodes.get('/home/tester/empty.txt')?.data?.length, 0)
  assert.equal(sftp.nodes.has('/home/tester/empty.txt'), true)

  // 3. Newly created file undo moves it to remote trash (NEVER unlink)!
  const createdRec = await h.manager.writeFileWithSnapshot({
    sessionId: 'sess-1',
    path: '/home/tester/brand-new.txt',
    source: 'ai',
    performWrite: async fs => fs.change({ op: 'write', path: '/home/tester/brand-new.txt', text: 'hello new' }),
  })
  assert.equal(createdRec.created, true)
  await h.manager.restore(createdRec.id)
  assert.equal(sftp.nodes.has('/home/tester/brand-new.txt'), false)
  assert.deepEqual(sftp.unlinked, [])
  const trashedCreate = h.store.list().find(r => r.kind === 'trash' && r.path === '/home/tester/brand-new.txt')
  assert.ok(trashedCreate?.trashPath)
  assert.equal(sftp.nodes.get(trashedCreate.trashPath)?.data?.toString('utf8'), 'hello new')

  // 4. Version conflict after edit & during approval stops restore and keeps snapshot intact!
  sftp.writeSync('/home/tester/app.conf', 'v1')
  const editRec = await h.manager.writeFileWithSnapshot({
    sessionId: 'sess-1',
    path: '/home/tester/app.conf',
    source: 'mcp',
    performWrite: async fs => fs.change({ op: 'write', path: '/home/tester/app.conf', text: 'v2', overwrite: true }),
  })
  sftp.writeSync('/home/tester/app.conf', 'v3-manual-edit')
  await assert.rejects(h.manager.restore(editRec.id), /已被修改|覆盖/)
  assert.equal(h.store.get(editRec.id)?.status, 'available')
  assert.equal(sftp.nodes.get('/home/tester/app.conf')?.data?.toString('utf8'), 'v3-manual-edit')

  // Restore exact v2 back, then test wrong host fingerprint / wrong user / screen lock / concurrent click!
  sftp.writeSync('/home/tester/app.conf', 'v2')
  h.setSessions([{
    sessionId: 'sess-wrong-key',
    host: { ...h.host, fingerprint: 'SHA256:DifferentServerKeyFingerprint999' },
    isConnected: () => true,
    files: async () => h.fs,
  }])
  await assert.rejects(h.manager.restore(editRec.id), /指纹与原记录不符/)

  h.setSessions([{
    sessionId: 'sess-wrong-user',
    host: { ...h.host, user: 'other-user' },
    isConnected: () => true,
    files: async () => h.fs,
  }])
  await assert.rejects(h.manager.restore(editRec.id), /账号.*不符/)

  // Valid reconnected session with a NEW sessionId works!
  const reconnected: ConnectedUndoSession = {
    sessionId: 'sess-reconnected-2',
    host: h.host,
    isConnected: () => true,
    files: async () => h.fs,
  }
  h.setSessions([reconnected])

  // Screen lock blocks restore!
  h.setLocked(true)
  await assert.rejects(h.manager.restore(editRec.id), /已锁定/)
  h.setLocked(false)

  // Concurrent duplicate clicks rejected!
  let releaseApproval!: (v: boolean) => void
  h.setApprove(() => new Promise<boolean>(resolve => { releaseApproval = resolve }))
  const firstRestore = h.manager.restore(editRec.id)
  await new Promise(r => setTimeout(r, 15))
  await assert.rejects(h.manager.restore(editRec.id), /正在进行中|重复/)
  // Deny first restore -> audit records 'denied', snapshot stays 'available'!
  releaseApproval(false)
  await assert.rejects(firstRestore, /未获用户批准/)
  assert.equal(h.audits[0].status, 'denied')
  assert.equal(h.store.get(editRec.id)?.status, 'available')

  // Approve -> succeeds, then duplicate restore rejected!
  h.setApprove(() => true)
  await h.manager.restore(editRec.id)
  assert.equal(sftp.nodes.get('/home/tester/app.conf')?.data?.toString('utf8'), 'v1')
  await assert.rejects(h.manager.restore(editRec.id), /已经恢复过/)

  // 5. mkdir rollback refuses if user added files inside later; succeeds if still empty!
  const mkRec = await h.manager.runFsMutation({ sessionId: 'sess-reconnected-2', action: { op: 'mkdir', path: '/home/tester/newdir' }, source: 'ai' })
  sftp.writeSync('/home/tester/newdir/user-file.txt', 'keep')
  await assert.rejects(h.manager.restore(mkRec.id), /新增的内容/)
  sftp.nodes.delete('/home/tester/newdir/user-file.txt')
  await h.manager.restore(mkRec.id)
  assert.equal(sftp.nodes.has('/home/tester/newdir'), false)

  // 6. rename & chmod undo!
  sftp.writeSync('/home/tester/orig.txt', 'rename-me', 0o100640)
  const rnRec = await h.manager.runFsMutation({ sessionId: 'sess-reconnected-2', action: { op: 'rename', path: '/home/tester/orig.txt', target: '/home/tester/moved.txt' }, source: 'mcp' })
  await h.manager.restore(rnRec.id)
  assert.equal(sftp.nodes.has('/home/tester/orig.txt'), true)
  assert.equal(sftp.nodes.has('/home/tester/moved.txt'), false)

  const chRec = await h.manager.runFsMutation({ sessionId: 'sess-reconnected-2', action: { op: 'chmod', path: '/home/tester/orig.txt', mode: 0o600 }, source: 'ai' })
  assert.equal((sftp.nodes.get('/home/tester/orig.txt')!.mode & 0o777), 0o600)
  await h.manager.restore(chRec.id)
  assert.equal((sftp.nodes.get('/home/tester/orig.txt')!.mode & 0o777), 0o640)

  // 7. Blocking AI/MCP tampering with .astrashell-trash!
  await assert.rejects(
    h.manager.writeFileWithSnapshot({
      sessionId: 'sess-reconnected-2',
      path: '/home/tester/.astrashell-trash/evil.txt',
      source: 'mcp',
      performWrite: async () => {},
    }),
    /回收站/,
  )
  await assert.rejects(
    h.manager.runFsMutation({
      sessionId: 'sess-reconnected-2',
      action: { op: 'rename', path: '/home/tester/orig.txt', target: '/home/tester/.astrashell-trash/hijack' },
      source: 'ai',
    }),
    /回收站/,
  )
})

test('AgentApiServer wired with UndoManager exercises full MCP write/mkdir/rename/chmod/remove/trash/restore lifecycle and guards', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-w6-api-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const sftp = new FaultableMemorySftp('/home/tester')
  sftp.writeSync('/home/tester/cfg.txt', 'alpha=1\n')
  const fs = new RemoteFiles(sftp as unknown as SFTPWrapper)
  const host: UndoHostIdentity = {
    hostId: 'h-api',
    hostName: 'ApiHost',
    target: '192.0.2.88:22',
    user: 'tester',
    fingerprint: 'SHA256:SyntheticApiHostFingerprintForTesting00001',
    algorithm: 'ssh-ed25519',
    production: false,
  }
  let approveAll = true
  const sessionObj: ConnectedUndoSession = {
    sessionId: 's-api',
    host,
    isConnected: () => true,
    files: async () => fs,
  }
  const store = new UndoStore({ dir: join(dir, 'undo-snapshots'), cipher: createMockCipher() })
  await store.load()
  let api!: AgentApiServer
  const manager = new UndoManager({
    store,
    listSessions: () => [sessionObj],
    getSession: sid => (sid === 's-api' ? sessionObj : undefined),
    requestApproval: async () => approveAll,
    recordAudit: entry => api.recordExternalAudit(entry),
    updateAudit: (id, patch) => api.updateExternalAudit(id, patch),
  })
  api = new AgentApiServer({
    configPath: join(dir, 'ai-bridge.json'),
    auditPath: join(dir, 'ai-audit.jsonl'),
    getHosts: async () => [],
    getSessions: async () => [{
      id: 's-api', hostId: host.hostId, hostName: host.hostName, address: '192.0.2.88', port: 22,
      user: host.user, os: 'linux', state: 'connected', path: '/home/tester', active: true, demo: false, cols: 80, rows: 24,
    }],
    getTerminalScreen: async sid => ({ sessionId: sid, lines: [], text: '' }),
    performUiAction: async () => ({}),
    exec: async () => ({ stdout: '', stderr: '', exitCode: 0, durationMs: 1 }),
    sendInput: async () => {},
    metrics: async () => { throw new Error('unused') },
    listFiles: async (_, p) => fs.list(p),
    readFile: async (_, p) => fs.read(p),
    changeFile: async (_, a) => fs.change(a),
    getFiles: async () => fs,
    undoManager: manager,
    getSessionHostName: () => host.hostName,
    requestApproval: async () => approveAll,
    onStatus: () => {},
    onAudit: () => {},
  })
  t.after(() => api.stop())
  const { endpoint, token } = await api.setEnabled(true, 0)
  await api.updatePolicy({ allowFileWrite: true, requireConfirmDangerous: false })
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
  const callMcp = async (name: string, args: object) => {
    const res = await fetch(endpoint + '/mcp', {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'astrashell_' + name, arguments: args } }),
    })
    return (await res.json()).result
  }

  // Block accessing .astrashell-trash via list_files, read_file, write_file, rename, remove.
  assert.equal((await callMcp('list_files', { path: '/home/tester/.astrashell-trash' })).isError, true)
  assert.equal((await callMcp('read_file', { path: '/home/tester/.astrashell-trash/x' })).isError, true)
  assert.equal((await callMcp('write_file', { path: '/home/tester/.astrashell-trash/x', text: 'bad' })).isError, true)
  assert.equal((await callMcp('file_action', { op: 'rename', path: '/home/tester/cfg.txt', target: '/home/tester/.astrashell-trash/x' })).isError, true)

  // MCP write_file -> encrypted snapshot + audit linkage -> restore via api.restoreBackup!
  const before = await fs.read('/home/tester/cfg.txt')
  const writeRes = await callMcp('write_file', { path: '/home/tester/cfg.txt', text: 'alpha=2\n', revision: before.revision })
  assert.equal(writeRes.isError, undefined)
  const writePayload = JSON.parse(writeRes.content[0].text)
  assert.ok(writePayload.undoId)
  assert.equal(api.fileBackups.some(b => b.id === writePayload.undoId && !('beforeText' in b)), true)
  await api.restoreBackup(writePayload.undoId)
  assert.equal((await fs.read('/home/tester/cfg.txt')).text, 'alpha=1\n')

  // MCP mkdir, rename, chmod, remove -> all tracked and restorable via UndoManager!
  const mkRes = JSON.parse((await callMcp('file_action', { op: 'mkdir', path: '/home/tester/sub' })).content[0].text)
  const rnRes = JSON.parse((await callMcp('file_action', { op: 'rename', path: '/home/tester/cfg.txt', target: '/home/tester/cfg2.txt' })).content[0].text)
  const chRes = JSON.parse((await callMcp('file_action', { op: 'chmod', path: '/home/tester/cfg2.txt', mode: 0o600 })).content[0].text)
  const rmRes = JSON.parse((await callMcp('file_action', { op: 'remove', path: '/home/tester/cfg2.txt', directory: false })).content[0].text)
  assert.ok(rmRes.trashPath)
  assert.equal(sftp.nodes.has('/home/tester/cfg2.txt'), false)

  // Restore in reverse order: trash -> chmod -> rename -> mkdir!
  await api.restoreBackup(rmRes.undoId)
  await api.restoreBackup(chRes.undoId)
  await api.restoreBackup(rnRes.undoId)
  await api.restoreBackup(mkRes.undoId)
  assert.equal((await fs.read('/home/tester/cfg.txt')).text, 'alpha=1\n')
  assert.equal(sftp.nodes.has('/home/tester/sub'), false)

  // clearAudit clears audit log ONLY, never clears UndoStore snapshots or trash records!
  const countBeforeClear = api.fileBackups.length
  api.clearAudit()
  await api.flushAudit()
  assert.equal(api.audit.length, 0)
  assert.equal(api.fileBackups.length, countBeforeClear)
})

test('RemoteTrash and UndoManager edge cases: boundary checks, reconciliation states, purge guards, and retention helpers', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-w6-edge-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const sftp = new FaultableMemorySftp('/home/tester')
  sftp.mkdirSync('/home/tester/folder')
  sftp.writeSync('/home/tester/file.txt', 'hello')
  const h = makeUndoHarness(dir, sftp)
  await h.manager.load()

  // RemoteTrash boundary rejections: root, realHome, ancestor of trashRoot, wrong type flags.
  await assert.rejects(planMoveToTrash(h.fs, '/', { directory: true, recursive: true }), /无效|禁止/)
  await assert.rejects(planMoveToTrash(h.fs, '/home/tester', { directory: true, recursive: true }), /祖先|禁止/)
  await assert.rejects(planMoveToTrash(h.fs, '/home', { directory: true, recursive: true }), /祖先|禁止/)
  await assert.rejects(planMoveToTrash(h.fs, '/home/tester/folder', { directory: false, recursive: false }), /目标是目录/)
  await assert.rejects(planMoveToTrash(h.fs, '/home/tester/file.txt', { directory: true, recursive: false }), /不是目录/)

  // reconcileTrashMove covers all 4 states.
  sftp.writeSync('/home/tester/both-orig', 'a')
  sftp.writeSync('/home/tester/both-trash', 'a')
  assert.equal((await reconcileTrashMove(h.fs, '/home/tester/both-orig', '/home/tester/both-trash')).state, 'conflict')
  assert.equal((await reconcileTrashMove(h.fs, '/home/tester/both-orig', '/home/tester/missing-trash')).state, 'not-moved')
  assert.equal((await reconcileTrashMove(h.fs, '/home/tester/missing-orig', '/home/tester/both-trash')).state, 'moved')
  assert.equal((await reconcileTrashMove(h.fs, '/home/tester/missing-orig', '/home/tester/missing-trash')).state, 'missing')

  assert.equal(isUncertainTransportError(Object.assign(new Error('Failure'), { code: 4 })), false)
  assert.equal(isUncertainTransportError(Object.assign(new Error('reset'), { code: 'ECONNRESET' })), true)
  assert.equal(isUncertainTransportError(new Error('channel closed')), true)

  // UndoManager retention & summary delegation.
  assert.equal(h.manager.summary().encryptionAvailable, true)
  assert.equal(h.manager.previewRetention({ maxSnapshots: 5 }).wouldPrune, 0)
  await h.manager.setRetention({ maxSnapshots: 50, maxAgeDays: 14 })
  await h.manager.runCleanup()
  assert.equal(h.manager.summary().retention.maxSnapshots, 50)

  // Ambiguous duplicate sessions rejected unless preferredSessionId picks one; disconnected rejected.
  const rec = await h.manager.writeFileWithSnapshot({
    sessionId: 'sess-1',
    path: '/home/tester/file.txt',
    source: 'ai',
    performWrite: async fs => fs.change({ op: 'write', path: '/home/tester/file.txt', text: 'changed', overwrite: true }),
  })
  const dupA: ConnectedUndoSession = { sessionId: 'dup-a', host: h.host, isConnected: () => true, files: async () => h.fs }
  const dupB: ConnectedUndoSession = { sessionId: 'dup-b', host: h.host, isConnected: () => true, files: async () => h.fs }
  h.setSessions([dupA, dupB])
  await assert.rejects(h.manager.restore(rec.id), /多个匹配/)
  // With preferredSessionId selecting dup-b, succeeds!
  await h.manager.restore(rec.id, { sessionId: 'dup-b' })
  assert.equal(sftp.nodes.get('/home/tester/file.txt')?.data?.toString('utf8'), 'hello')

  // Unverified file-edit verification branches (unchanged -> failed, missing -> missing, modified -> conflict).
  sftp.writeSync('/home/tester/u1.txt', 'orig')
  await assert.rejects(
    h.manager.writeFileWithSnapshot({
      sessionId: 'dup-a',
      path: '/home/tester/u1.txt',
      source: 'ai',
      performWrite: async () => { throw Object.assign(new Error('socket closed'), { code: 'ECONNRESET' }) },
    }),
  )
  const u1 = h.manager.list().find(r => r.path === '/home/tester/u1.txt')!
  assert.equal(u1.status, 'unverified')
  const v1 = await h.manager.verifyRecord(u1.id, 'dup-a')
  assert.equal(v1.status, 'failed')
  await assert.rejects(h.manager.restore(u1.id, { sessionId: 'dup-a' }), /未成功完成/)

  // Purge on single file & symlink & missing trash item.
  const fTrash = await h.manager.removeToTrash({ sessionId: 'dup-a', path: '/home/tester/file.txt', directory: false, recursive: false, source: 'ai' })
  // Manually remove trashed item to test 'missing' status!
  sftp.nodes.delete(fTrash.trashPath!)
  await assert.rejects(h.manager.purgeTrash(fTrash.id, { sessionId: 'dup-a' }), /丢失|清理/)
  assert.equal(h.manager.get(fTrash.id)?.status, 'missing')
  await assert.rejects(h.manager.restore(fTrash.id, { sessionId: 'dup-a' }), /丢失/)

  // Single file normal purge succeeds.
  sftp.writeSync('/home/tester/single.txt', 'bye')
  const sTrash = await h.manager.removeToTrash({ sessionId: 'dup-a', path: '/home/tester/single.txt', directory: false, recursive: false, source: 'mcp' })
  await h.manager.purgeTrash(sTrash.id, { sessionId: 'dup-a' })
  assert.equal(h.manager.get(sTrash.id)?.status, 'purged')
  await assert.rejects(h.manager.purgeTrash(sTrash.id, { sessionId: 'dup-a' }), /不允许彻底删除/)

  // Session disconnect during approval cancels restore safely.
  sftp.writeSync('/home/tester/drop.txt', 'before')
  const dropRec = await h.manager.writeFileWithSnapshot({
    sessionId: 'dup-a',
    path: '/home/tester/drop.txt',
    source: 'ai',
    performWrite: async fs => fs.change({ op: 'write', path: '/home/tester/drop.txt', text: 'after', overwrite: true }),
  })
  let dropConnected = true
  const dropSess: ConnectedUndoSession = { sessionId: 'drop-s', host: h.host, isConnected: () => dropConnected, files: async () => h.fs }
  h.setSessions([dropSess])
  h.setApprove(() => { dropConnected = false; return true })
  await assert.rejects(h.manager.restore(dropRec.id), /断开|切换/)
  assert.equal(h.manager.get(dropRec.id)?.status, 'available')

  // Verify remaining UndoManager error/conflict/reconciliation paths.
  h.setSessions([dupA])
  h.setApprove(() => true)

  // expectedRevision mismatch before write aborts before touching remote.
  await assert.rejects(
    h.manager.writeFileWithSnapshot({
      sessionId: 'dup-a',
      path: '/home/tester/drop.txt',
      source: 'ai',
      expectedRevision: 'wrong-revision',
      performWrite: async () => {},
    }),
    /已发生变更/,
  )

  // Non-transport write error marks record 'failed' and deletes encrypted blob.
  await assert.rejects(
    h.manager.writeFileWithSnapshot({
      sessionId: 'dup-a',
      path: '/home/tester/drop.txt',
      source: 'ai',
      performWrite: async () => { throw Object.assign(new Error('Permission denied'), { code: 3 }) },
    }),
    /Permission denied/,
  )
  const failedWrite = h.manager.list().find(r => r.path === '/home/tester/drop.txt' && r.status === 'failed')
  assert.ok(failedWrite)

  // Post-write read failure marks record 'unverified' and retains snapshot.
  sftp.writeSync('/home/tester/postfail.txt', 'v0')
  let writesDone = 0
  sftp.readFault = p => (p === '/home/tester/postfail.txt' && writesDone > 0 ? Object.assign(new Error('socket closed'), { code: 'ECONNRESET' }) : undefined)
  await assert.rejects(
    h.manager.writeFileWithSnapshot({
      sessionId: 'dup-a',
      path: '/home/tester/postfail.txt',
      source: 'ai',
      performWrite: async fs => {
        writesDone++
        await fs.change({ op: 'write', path: '/home/tester/postfail.txt', text: 'v1', overwrite: true })
      },
    }),
  )
  sftp.readFault = undefined
  const postUnv = h.manager.list().find(r => r.path === '/home/tester/postfail.txt')!
  assert.equal(postUnv.status, 'unverified')
  // Reconcile post-write unverified -> conflict (modified without afterRevision), missing when deleted!
  assert.equal((await h.manager.verifyRecord(postUnv.id, 'dup-a')).status, 'conflict')
  await assert.rejects(h.manager.restore(postUnv.id, { sessionId: 'dup-a' }), /人工核查|冲突/)
  sftp.nodes.delete('/home/tester/postfail.txt')
  assert.equal((await h.manager.verifyRecord(postUnv.id, 'dup-a')).status, 'missing')

  // Unverified trash reconciliation: not-moved, conflict, missing.
  const tNotMoved = await h.store.prepare({
    kind: 'trash', source: 'ai', sessionId: 'dup-a', host: h.host, hostName: h.host.hostName,
    path: '/home/tester/nm.txt', created: false, trashDir: '/home/tester/.astrashell-trash/d1', trashPath: '/home/tester/.astrashell-trash/d1/nm.txt',
  })
  sftp.writeSync('/home/tester/nm.txt', 'still-here')
  assert.equal((await h.manager.verifyRecord(tNotMoved.id, 'dup-a')).status, 'failed')

  const tConflict = await h.store.prepare({
    kind: 'trash', source: 'ai', sessionId: 'dup-a', host: h.host, hostName: h.host.hostName,
    path: '/home/tester/cf.txt', created: false, trashDir: '/home/tester/.astrashell-trash/d2', trashPath: '/home/tester/.astrashell-trash/d2/cf.txt',
  })
  sftp.writeSync('/home/tester/cf.txt', 'a')
  sftp.writeSync('/home/tester/.astrashell-trash/d2/cf.txt', 'b')
  assert.equal((await h.manager.verifyRecord(tConflict.id, 'dup-a')).status, 'conflict')

  const tMissing = await h.store.prepare({
    kind: 'trash', source: 'ai', sessionId: 'dup-a', host: h.host, hostName: h.host.hostName,
    path: '/home/tester/ms.txt', created: false, trashDir: '/home/tester/.astrashell-trash/d3', trashPath: '/home/tester/.astrashell-trash/d3/ms.txt',
  })
  assert.equal((await h.manager.verifyRecord(tMissing.id, 'dup-a')).status, 'missing')

  // runFsMutation error guards: existing mkdir, chmod on symlink, rename conflict on restore, chmod external change.
  await assert.rejects(
    h.manager.runFsMutation({ sessionId: 'dup-a', action: { op: 'mkdir', path: '/home/tester/folder' }, source: 'ai' }),
    /已存在/,
  )
  sftp.symlinkSync('/home/tester/sym-chmod', '/home/tester/drop.txt')
  await assert.rejects(
    h.manager.runFsMutation({ sessionId: 'dup-a', action: { op: 'chmod', path: '/home/tester/sym-chmod', mode: 0o600 }, source: 'ai' }),
    /符号链接/,
  )

  sftp.writeSync('/home/tester/r1.txt', 'orig-r1')
  const rnRec = await h.manager.runFsMutation({ sessionId: 'dup-a', action: { op: 'rename', path: '/home/tester/r1.txt', target: '/home/tester/r2.txt' }, source: 'ai' })
  sftp.writeSync('/home/tester/r2.txt', 'modified-after-rename')
  await assert.rejects(h.manager.restore(rnRec.id, { sessionId: 'dup-a' }), /已被修改/)
  sftp.writeSync('/home/tester/r2.txt', 'orig-r1')
  sftp.writeSync('/home/tester/r1.txt', 'occupant')
  await assert.rejects(h.manager.restore(rnRec.id, { sessionId: 'dup-a' }), /已存在|覆盖/)

  sftp.writeSync('/home/tester/ch.txt', 'x', 0o100644)
  const chRec = await h.manager.runFsMutation({ sessionId: 'dup-a', action: { op: 'chmod', path: '/home/tester/ch.txt', mode: 0o600 }, source: 'ai' })
  sftp.nodes.get('/home/tester/ch.txt')!.mode = 0o100755
  await assert.rejects(h.manager.restore(chRec.id, { sessionId: 'dup-a' }), /权限.*外部修改/)

  // Restore status guards: unknown id, preparing, expired, disconnected host.
  await assert.rejects(h.manager.restore('nonexistent-id-123456'), /失效/)
  const prepRec = await h.store.prepare({
    kind: 'mkdir', source: 'ai', sessionId: 'dup-a', host: h.host, hostName: h.host.hostName, path: '/home/tester/prep', created: true,
  })
  await assert.rejects(h.manager.restore(prepRec.id, { sessionId: 'dup-a' }), /尚未完成/)
  const expRec = await h.store.update(prepRec.id, { status: 'expired', reason: '已过期' })
  await assert.rejects(h.manager.restore(expRec.id, { sessionId: 'dup-a' }), /过期/)

  // Purge guards: non-trash record, locked screen, session drop during purge approval.
  await assert.rejects(h.manager.purgeTrash(expRec.id, { sessionId: 'dup-a' }), /找不到/)
  sftp.writeSync('/home/tester/pdrop.txt', 'p')
  const pTrash = await h.manager.removeToTrash({ sessionId: 'dup-a', path: '/home/tester/pdrop.txt', directory: false, recursive: false, source: 'ai' })
  h.setLocked(true)
  await assert.rejects(h.manager.purgeTrash(pTrash.id, { sessionId: 'dup-a' }), /已锁定/)
  h.setLocked(false)
  let pConn = true
  const pSess: ConnectedUndoSession = { sessionId: 'p-s', host: h.host, isConnected: () => pConn, files: async () => h.fs }
  h.setSessions([pSess])
  h.setApprove(() => { pConn = false; return true })
  await assert.rejects(h.manager.purgeTrash(pTrash.id), /断开|切换/)
})

test('RemoteTrash and AgentApiServer fallback paths cover symlink-target change, ENOENT/EACCES writes, and created-file trash undo', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-w6-fb-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const sftp = new FaultableMemorySftp('/home/tester')
  sftp.symlinkSync('/home/tester/l1', '/outside/one')
  const fs = new RemoteFiles(sftp as unknown as SFTPWrapper)

  // Move symlink to trash, tamper with its target inside trash -> restoreFromTrash refuses!
  const plan = await planMoveToTrash(fs, '/home/tester/l1', { directory: false, recursive: false })
  await sftp.mkdir(plan.trashDir, { mode: 0o700 }, () => {})
  await new Promise<void>((res, rej) => sftp.rename('/home/tester/l1', plan.trashPath, e => (e ? rej(e) : res())))
  sftp.nodes.get(plan.trashPath)!.target = '/outside/tampered'
  await assert.rejects(restoreFromTrash(fs, '/home/tester/l1', plan.trashDir, plan.trashPath, '/outside/one'), /目标已变化/)
  // Missing item on restore/purge -> TrashError('missing')
  await assert.rejects(restoreFromTrash(fs, '/home/tester/l1', plan.trashDir, plan.trashDir + '/nope'), /丢失/)
  await assert.rejects(purgeFromTrash(fs, plan.trashDir, plan.trashDir + '/nope'), /丢失|不存在/)

  // AgentApiServer without UndoManager: ENOENT creates file, EACCES aborts, restore created moves to trash, version conflict aborts!
  let allow = true
  const trashed: string[] = []
  const api = new AgentApiServer({
    configPath: join(dir, 'bridge.json'),
    getHosts: async () => [],
    getSessions: async () => [{
      id: 's1', hostId: 'h1', hostName: 'FallbackHost', address: '192.0.2.99', port: 22, user: 'tester',
      os: 'linux', state: 'connected', path: '/home/tester', active: true, demo: false, cols: 80, rows: 24,
    }],
    getTerminalScreen: async sid => ({ sessionId: sid, lines: [], text: '' }),
    performUiAction: async () => ({}),
    exec: async () => ({ stdout: '', stderr: '', exitCode: 0, durationMs: 1 }),
    sendInput: async () => {},
    metrics: async () => { throw new Error('unused') },
    listFiles: async (_, p) => fs.list(p),
    readFile: async (_, p) => fs.read(p),
    changeFile: async (_, a) => fs.change(a),
    getFiles: async () => fs,
    trashRemove: async (_, a) => {
      trashed.push(a.path)
      sftp.nodes.delete(a.path)
      return {
        id: 'trash-rec-' + trashed.length,
        kind: 'trash',
        status: 'available',
        sessionId: 's1',
        hostName: 'FallbackHost',
        path: a.path,
        created: false,
        trashPath: '/home/tester/.astrashell-trash/x/' + paths.basename(a.path),
        time: Date.now(),
        source: 'mcp',
      }
    },
    getSessionHostName: () => 'FallbackHost',
    requestApproval: async () => allow,
    onStatus: () => {},
    onAudit: () => {},
  })
  t.after(() => api.stop())
  const { endpoint, token } = await api.setEnabled(true, 0)
  await api.updatePolicy({ allowFileWrite: true, requireConfirmDangerous: false })
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }

  // Create brand-new file (ENOENT -> created=true), then restore -> calls trashRemove (NEVER unlink)!
  const createRes = await fetch(endpoint + '/v1/sessions/s1/file', {
    method: 'PUT', headers, body: JSON.stringify({ path: '/home/tester/fresh.txt', text: 'new-file' }),
  })
  assert.equal(createRes.status, 200)
  const { undoId } = await createRes.json()
  await api.restoreBackup(undoId)
  assert.deepEqual(trashed, ['/home/tester/fresh.txt'])

  // EACCES while reading existing file -> aborts write!
  sftp.writeSync('/home/tester/no-read.txt', 'secret')
  sftp.readFault = p => (p === '/home/tester/no-read.txt' ? Object.assign(new Error('Permission denied'), { code: 3 }) : undefined)
  const deniedWrite = await fetch(endpoint + '/v1/sessions/s1/file', {
    method: 'PUT', headers, body: JSON.stringify({ path: '/home/tester/no-read.txt', text: 'hack' }),
  })
  assert.equal(deniedWrite.status, 400)
  sftp.readFault = undefined

  // Version conflict on fallback restore stops overwrite!
  sftp.writeSync('/home/tester/editme.txt', 'orig')
  const rev = (await fs.read('/home/tester/editme.txt')).revision
  const editRes = await fetch(endpoint + '/v1/sessions/s1/file', {
    method: 'PUT', headers, body: JSON.stringify({ path: '/home/tester/editme.txt', text: 'edited', revision: rev }),
  })
  const { undoId: editUndoId } = await editRes.json()
  sftp.writeSync('/home/tester/editme.txt', 'later-edit')
  await assert.rejects(api.restoreBackup(editUndoId), /已被修改|覆盖/)

  // MCP remove via trashRemove returns undoId & trashPath!
  sftp.writeSync('/home/tester/rm-me.txt', 'bye')
  const rmRes = await fetch(endpoint + '/v1/sessions/s1/file-action', {
    method: 'POST', headers, body: JSON.stringify({ op: 'remove', path: '/home/tester/rm-me.txt', directory: false }),
  })
  assert.equal(rmRes.status, 200)
  assert.ok((await rmRes.json()).trashPath)

  // Fallback write_file failure rolls back preparing backup.
  let failWrite = true
  const apiFail = new AgentApiServer({
    configPath: join(dir, 'bridge2.json'),
    getHosts: async () => [],
    getSessions: async () => [{
      id: 's1', hostId: 'h1', hostName: 'FallbackHost2', address: '192.0.2.98', port: 22, user: 'tester',
      os: 'linux', state: 'connected', path: '/home/tester', active: true, demo: false, cols: 80, rows: 24,
    }],
    getTerminalScreen: async sid => ({ sessionId: sid, lines: [], text: '' }),
    performUiAction: async () => ({}),
    exec: async () => ({ stdout: '', stderr: '', exitCode: 0, durationMs: 1 }),
    sendInput: async () => {},
    metrics: async () => { throw new Error('unused') },
    listFiles: async (_, p) => fs.list(p),
    readFile: async (_, p) => fs.read(p),
    changeFile: async (_, a) => {
      if (failWrite) throw new Error('disk full on remote')
      await fs.change(a)
    },
    getFiles: async () => fs,
    getSessionHostName: () => 'FallbackHost2',
    requestApproval: async () => true,
    onStatus: () => {},
    onAudit: () => {},
  })
  t.after(() => apiFail.stop())
  const st2 = await apiFail.setEnabled(true, 0)
  await apiFail.updatePolicy({ allowFileWrite: true, requireConfirmDangerous: false })
  const h2 = { Authorization: 'Bearer ' + st2.token, 'Content-Type': 'application/json' }
  const wFail = await fetch(st2.endpoint + '/v1/sessions/s1/file', {
    method: 'PUT', headers: h2, body: JSON.stringify({ path: '/home/tester/failnew.txt', text: 'x' }),
  })
  assert.equal(wFail.status, 400)
  assert.equal(apiFail.fileBackups.length, 0)

  // Fallback create + restore using getFiles (moves newly created file to remote trash!)
  failWrite = false
  const wOk = await fetch(st2.endpoint + '/v1/sessions/s1/file', {
    method: 'PUT', headers: h2, body: JSON.stringify({ path: '/home/tester/via-getfiles.txt', text: 'y' }),
  })
  assert.equal(wOk.status, 200)
  const { undoId: gfUndoId } = await wOk.json()
  await apiFail.restoreBackup(gfUndoId)
  assert.equal(sftp.nodes.has('/home/tester/via-getfiles.txt'), false)
  assert.deepEqual(sftp.unlinked, [])

  // Fallback restore when no trash capability exists refuses to delete created file.
  const apiNoTrash = new AgentApiServer({
    configPath: join(dir, 'bridge3.json'),
    getHosts: async () => [],
    getSessions: async () => [{
      id: 's1', hostId: 'h1', hostName: 'NoTrashHost', address: '192.0.2.97', port: 22, user: 'tester',
      os: 'linux', state: 'connected', path: '/home/tester', active: true, demo: false, cols: 80, rows: 24,
    }],
    getTerminalScreen: async sid => ({ sessionId: sid, lines: [], text: '' }),
    performUiAction: async () => ({}),
    exec: async () => ({ stdout: '', stderr: '', exitCode: 0, durationMs: 1 }),
    sendInput: async () => {},
    metrics: async () => { throw new Error('unused') },
    listFiles: async (_, p) => fs.list(p),
    readFile: async (_, p) => fs.read(p),
    changeFile: async (_, a) => fs.change(a),
    getSessionHostName: () => 'NoTrashHost',
    requestApproval: async () => true,
    onStatus: () => {},
    onAudit: () => {},
  })
  t.after(() => apiNoTrash.stop())
  const st3 = await apiNoTrash.setEnabled(true, 0)
  await apiNoTrash.updatePolicy({ allowFileWrite: true, requireConfirmDangerous: false })
  const h3 = { Authorization: 'Bearer ' + st3.token, 'Content-Type': 'application/json' }
  const wNoTrash = await fetch(st3.endpoint + '/v1/sessions/s1/file', {
    method: 'PUT', headers: h3, body: JSON.stringify({ path: '/home/tester/notrash.txt', text: 'z' }),
  })
  assert.equal(wNoTrash.status, 200)
  const { undoId: ntUndoId } = await wNoTrash.json()
  await assert.rejects(apiNoTrash.restoreBackup(ntUndoId), /回收站/)
})

test('RemoteTrash and UndoManager deeper error paths: mkdir failure, post-lstat loss, auto-verify restore, and hostId mismatch', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-w6-deep-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const sftp = new FaultableMemorySftp('/home/tester')
  sftp.writeSync('/home/tester/a.txt', 'alpha')
  const h = makeUndoHarness(dir, sftp)
  await h.manager.load()

  // 1. ensureTrashRoot mkdir failure -> permission error!
  const origMkdir = sftp.mkdir.bind(sftp)
  sftp.mkdir = (p, attrs, done) => {
    const cb = typeof attrs === 'function' ? attrs : done
    if (p.endsWith('.astrashell-trash')) { cb?.(Object.assign(new Error('Permission denied'), { code: 3 })); return }
    origMkdir(p, attrs, done)
  }
  await assert.rejects(
    h.manager.removeToTrash({ sessionId: 'sess-1', path: '/home/tester/a.txt', directory: false, recursive: false, source: 'ai' }),
    /无法创建远程回收站/,
  )
  sftp.mkdir = origMkdir

  // 2. executeMoveToTrash post-rename lstat missing -> uncertain TrashError!
  const recTrashOk = await h.manager.removeToTrash({ sessionId: 'sess-1', path: '/home/tester/a.txt', directory: false, recursive: false, source: 'ai' })
  assert.equal(recTrashOk.status, 'available')
  // Restore into .astrashell-trash itself -> refused!
  await assert.rejects(
    restoreFromTrash(h.fs, '/home/tester/.astrashell-trash/bad', recTrashOk.trashDir!, recTrashOk.trashPath!),
    /禁止恢复到回收站/,
  )
  // Restore when expectedLinkTarget given for a non-symlink -> conflict!
  await assert.rejects(
    restoreFromTrash(h.fs, '/home/tester/a.txt', recTrashOk.trashDir!, recTrashOk.trashPath!, '/some/target'),
    /不再是原符号链接/,
  )
  // Auto-verify an 'unverified' trash record directly inside restore()!
  await h.store.update(recTrashOk.id, { status: 'unverified' })
  const autoRestored = await h.manager.restore(recTrashOk.id)
  assert.equal(autoRestored.status, 'restored')
  assert.equal(sftp.nodes.get('/home/tester/a.txt')?.data?.toString('utf8'), 'alpha')

  // 3. Auto-verify an 'unverified' file-edit that matches afterRevision -> restores cleanly!
  const editRec = await h.manager.writeFileWithSnapshot({
    sessionId: 'sess-1',
    path: '/home/tester/a.txt',
    source: 'ai',
    performWrite: async fs => fs.change({ op: 'write', path: '/home/tester/a.txt', text: 'beta', overwrite: true }),
  })
  await h.store.update(editRec.id, { status: 'unverified' })
  const verifiedEdit = await h.manager.verifyRecord(editRec.id)
  assert.equal(verifiedEdit.status, 'available')

  // 4. hostId mismatch with identical target/user/fingerprint, and no connected sessions!
  h.setSessions([{ sessionId: 'wrong-hid', host: { ...h.host, hostId: 'different-id' }, isConnected: () => true, files: async () => h.fs }])
  await assert.rejects(h.manager.restore(editRec.id), /主机配置与原记录不匹配/)
  h.setSessions([])
  await assert.rejects(h.manager.restore(editRec.id), /未连接到目标主机/)

  // 5. Restore execution failure records 'error' audit and keeps record available!
  h.setSessions([{ sessionId: 'sess-1', host: h.host, isConnected: () => true, files: async () => h.fs }])
  sftp.nodes.delete('/home/tester/a.txt')
  await assert.rejects(h.manager.restore(editRec.id), /已不存在/)
  assert.equal(h.manager.get(editRec.id)?.status, 'available')

  // 6. runFsMutation failure records 'failed' (definite) or 'unverified' (transport) and rethrows.
  await assert.rejects(
    h.manager.runFsMutation({ sessionId: 'sess-1', action: { op: 'mkdir', path: '/home/tester/.astrashell-trash/no' }, source: 'ai' }),
    /回收站/,
  )
  sftp.writeSync('/home/tester/f-err.txt', 'x')
  sftp.renameFault = () => Object.assign(new Error('socket closed'), { code: 'ECONNRESET' })
  await assert.rejects(
    h.manager.runFsMutation({ sessionId: 'sess-1', action: { op: 'rename', path: '/home/tester/f-err.txt', target: '/home/tester/f-err2.txt' }, source: 'mcp' }),
  )
  sftp.renameFault = undefined
  const unvRn = h.manager.list().find(r => r.kind === 'rename' && r.path === '/home/tester/f-err.txt')!
  assert.equal(unvRn.status, 'unverified')
  // verifyRecord on non-trash/non-file-edit returns record unchanged.
  assert.equal((await h.manager.verifyRecord(unvRn.id)).id, unvRn.id)

  // 7. Special non-file/non-dir/non-link entry rejected by planMoveToTrash & purgeFromTrash.
  const fakeFifo = { ...makeStats({ kind: 'file', mode: 0o010644, uid: 1000, gid: 1000, size: 0, mtime: 1 }), isFile: () => false }
  const origLstat = sftp.lstat.bind(sftp)
  sftp.lstat = (p, done) => {
    if (p === '/home/tester/fifo') { done(undefined, fakeFifo); return }
    origLstat(p, done)
  }
  await assert.rejects(planMoveToTrash(h.fs, '/home/tester/fifo', { directory: false, recursive: false }), /特殊设备/)
  sftp.lstat = origLstat

  // 8. Directory with unsafe filename containing backslash rejected in inspectTreeForTrash & purgeFromTrash.
  sftp.mkdirSync('/home/tester/badtree')
  sftp.writeSync('/home/tester/badtree/ok\\bad', 'x')
  await assert.rejects(
    planMoveToTrash(h.fs, '/home/tester/badtree', { directory: true, recursive: true }),
    /不安全的目录项/,
  )

  // 9. RemoteTrash: executeMoveToTrash trashDir mkdir fail / conflict / post-lstat loss, restoreFromTrash rename fail & post-lstat loss, purgeFromTrash unsafe subdir.
  const { executeMoveToTrash } = await import('../electron/remote-trash.ts')
  sftp.writeSync('/home/tester/mv.txt', 'mv')
  const mvPlan = await planMoveToTrash(h.fs, '/home/tester/mv.txt', { directory: false, recursive: false })
  // Pre-create trashDir -> conflict!
  sftp.mkdirSync(mvPlan.trashDir, 0o040700)
  await assert.rejects(executeMoveToTrash(h.fs, '/home/tester/mv.txt', mvPlan), /已存在/)
  sftp.nodes.delete(mvPlan.trashDir)

  // mkdir fails on trashDir -> classified error
  const origMk2 = sftp.mkdir.bind(sftp)
  sftp.mkdir = (p, attrs, done) => {
    const cb = typeof attrs === 'function' ? attrs : done
    if (p === mvPlan.trashDir) { cb?.(Object.assign(new Error('No space left on device'), { code: 'ENOSPC' })); return }
    origMk2(p, attrs, done)
  }
  await assert.rejects(executeMoveToTrash(h.fs, '/home/tester/mv.txt', mvPlan), /空间不足/)
  sftp.mkdir = origMk2

  // Post-rename lstat returns ENOENT -> uncertain!
  sftp.lstatFault = p => (p === mvPlan.trashPath && sftp.nodes.has(mvPlan.trashPath) ? Object.assign(new Error('No such file'), { code: 2 }) : undefined)
  await assert.rejects(executeMoveToTrash(h.fs, '/home/tester/mv.txt', mvPlan), /未能核实/)
  sftp.lstatFault = undefined

  // restoreFromTrash: rename throws EXDEV -> classified error; post-restore lstat missing -> uncertain!
  sftp.renameFault = () => Object.assign(new Error('EXDEV: cross-device'), { code: 'EXDEV' })
  await assert.rejects(restoreFromTrash(h.fs, '/home/tester/mv.txt', mvPlan.trashDir, mvPlan.trashPath), /跨分区/)
  sftp.renameFault = undefined
  sftp.lstatFault = p => (p === '/home/tester/mv.txt' && sftp.nodes.has('/home/tester/mv.txt') ? Object.assign(new Error('No such file'), { code: 2 }) : undefined)
  await assert.rejects(restoreFromTrash(h.fs, '/home/tester/mv.txt', mvPlan.trashDir, mvPlan.trashPath), /无法验证/)
  sftp.lstatFault = undefined

  // purgeFromTrash on special device & directory with unsafe child name
  const trashBadDir = '/home/tester/.astrashell-trash/20260601-bad'
  const trashBadTree = trashBadDir + '/badtree'
  sftp.mkdirSync(trashBadDir, 0o040700)
  sftp.mkdirSync(trashBadTree, 0o040755)
  sftp.writeSync(trashBadTree + '/bad\\name', 'x')
  await assert.rejects(purgeFromTrash(h.fs, trashBadDir, trashBadTree), /不安全的文件名/)
  sftp.nodes.delete(trashBadTree + '/bad\\name')
  sftp.nodes.delete(trashBadTree)

  const origLstat2 = sftp.lstat.bind(sftp)
  sftp.lstat = (p, done) => {
    if (p === trashBadDir + '/devnode') { done(undefined, fakeFifo); return }
    origLstat2(p, done)
  }
  await assert.rejects(purgeFromTrash(h.fs, trashBadDir, trashBadDir + '/devnode'), /不支持清理/)
  sftp.lstat = origLstat2

  // 10. UndoManager: production host danger approval, lock during approval, restore/purge execution failure, rename symlink, mkdir swapped to file, non-stream read fallback.
  assert.equal(h.manager.store, h.store)
  const prodHost: UndoHostIdentity = { ...h.host, production: true }
  const prodSess: ConnectedUndoSession = { sessionId: 'prod-s', host: prodHost, isConnected: () => true, files: async () => h.fs }
  h.setSessions([prodSess])
  h.setApprove(() => true)

  // Rename symlink & restore on production host (exercises risk='danger' + symlink rename metadata).
  sftp.symlinkSync('/home/tester/sym-rn', '/outside/one')
  const symRn = await h.manager.runFsMutation({ sessionId: 'prod-s', action: { op: 'rename', path: '/home/tester/sym-rn', target: '/home/tester/sym-rn2' }, source: 'ai' })
  assert.equal(symRn.entryType, 'link')
  assert.equal(symRn.linkTarget, '/outside/one')
  await h.manager.restore(symRn.id)
  assert.equal(h.approvals.at(-1)?.risk, 'danger')

  // Lock during approval cancels restore AND purge cleanly!
  sftp.writeSync('/home/tester/lock-test.txt', 'before')
  const lockRec = await h.manager.writeFileWithSnapshot({
    sessionId: 'prod-s',
    path: '/home/tester/lock-test.txt',
    source: 'ai',
    performWrite: async fs => fs.change({ op: 'write', path: '/home/tester/lock-test.txt', text: 'after', overwrite: true }),
  })
  h.setApprove(() => { h.setLocked(true); return true })
  await assert.rejects(h.manager.restore(lockRec.id), /已锁定/)
  h.setLocked(false)

  // Restore on unverified record that verifies to 'failed' -> rejects!
  await h.store.update(lockRec.id, { status: 'unverified' })
  sftp.writeSync('/home/tester/lock-test.txt', 'before')
  await assert.rejects(h.manager.restore(lockRec.id), /未生效|无法自动恢复/)

  // mkdir swapped to file before restore -> verifyPreRestoreState rejects!
  const mk2 = await h.manager.runFsMutation({ sessionId: 'prod-s', action: { op: 'mkdir', path: '/home/tester/mk-swap' }, source: 'ai' })
  sftp.nodes.delete('/home/tester/mk-swap')
  sftp.writeSync('/home/tester/mk-swap', 'not-a-dir')
  h.setApprove(() => true)
  await assert.rejects(h.manager.restore(mk2.id), /类型已变更/)

  // rename target deleted before restore -> verifyPreRestoreState rejects!
  sftp.writeSync('/home/tester/rn-miss.txt', 'x')
  const rnMiss = await h.manager.runFsMutation({ sessionId: 'prod-s', action: { op: 'rename', path: '/home/tester/rn-miss.txt', target: '/home/tester/rn-miss2.txt' }, source: 'ai' })
  sftp.nodes.delete('/home/tester/rn-miss2.txt')
  await assert.rejects(h.manager.restore(rnMiss.id), /已不存在/)

  // chmod target swapped to symlink before restore -> rejects!
  sftp.writeSync('/home/tester/ch-sym.txt', 'x', 0o100644)
  const chSym = await h.manager.runFsMutation({ sessionId: 'prod-s', action: { op: 'chmod', path: '/home/tester/ch-sym.txt', mode: 0o600 }, source: 'ai' })
  sftp.nodes.delete('/home/tester/ch-sym.txt')
  sftp.symlinkSync('/home/tester/ch-sym.txt', '/outside/one')
  await assert.rejects(h.manager.restore(chSym.id), /符号链接/)

  // Lock during purge approval + purge execution error!
  sftp.writeSync('/home/tester/p-err.txt', 'p')
  const pErr = await h.manager.removeToTrash({ sessionId: 'prod-s', path: '/home/tester/p-err.txt', directory: false, recursive: false, source: 'ai' })
  h.setApprove(() => { h.setLocked(true); return true })
  await assert.rejects(h.manager.purgeTrash(pErr.id), /已锁定/)
  h.setLocked(false)
  h.setApprove(() => true)
  const origUnlink = sftp.unlink.bind(sftp)
  sftp.unlink = (p, done) => {
    if (p === pErr.trashPath) { done(Object.assign(new Error('Permission denied'), { code: 3 })); return }
    origUnlink(p, done)
  }
  await assert.rejects(h.manager.purgeTrash(pErr.id), /Permission denied/)
  sftp.unlink = origUnlink
  assert.equal(h.audits[0].status, 'error')

  // Reject writing over a symlink or oversized (>1MB) file in writeFileWithSnapshot!
  sftp.symlinkSync('/home/tester/write-sym', '/outside/one')
  await assert.rejects(
    h.manager.writeFileWithSnapshot({ sessionId: 'prod-s', path: '/home/tester/write-sym', source: 'ai', performWrite: async () => {} }),
    /普通文件|符号链接/,
  )
  sftp.writeSync('/home/tester/huge.txt', Buffer.alloc(1024 * 1024 + 5, 0x61))
  await assert.rejects(
    h.manager.writeFileWithSnapshot({ sessionId: 'prod-s', path: '/home/tester/huge.txt', source: 'ai', performWrite: async () => {} }),
    /1 MB/,
  )

  // 11. Additional RemoteTrash & UndoManager branch coverage:
  // - ensureTrashRoot created with unwritable chmod (remains 0777 on POSIX) -> refused!
  const sftpNoChmod = new FaultableMemorySftp('/home/tester')
  sftpNoChmod.writeSync('/home/tester/x.txt', 'x')
  sftpNoChmod.mkdir = (p, _attrs, done) => {
    const cb = typeof _attrs === 'function' ? _attrs : done
    sftpNoChmod.nodes.set(p, { kind: 'dir', mode: 0o040777, uid: 1000, gid: 1000, size: 0, mtime: 1 })
    cb?.()
  }
  sftpNoChmod.chmod = (_p, _m, done) => done()
  await assert.rejects(
    planMoveToTrash(new RemoteFiles(sftpNoChmod as unknown as SFTPWrapper), '/home/tester/x.txt', { directory: false, recursive: false }),
    /私有权限/,
  )

  // - assertSafeRemoveTarget rejects path inside .astrashell-trash, and restoreFromTrash rejects occupied destination!
  await assert.rejects(
    planMoveToTrash(h.fs, '/home/tester/.astrashell-trash/item', { directory: false, recursive: false }),
    /回收站/,
  )
  sftp.writeSync('/home/tester/occ.txt', 'v1')
  const occRec = await h.manager.removeToTrash({ sessionId: 'prod-s', path: '/home/tester/occ.txt', directory: false, recursive: false, source: 'ai' })
  sftp.writeSync('/home/tester/occ.txt', 'new-occupant')
  await assert.rejects(restoreFromTrash(h.fs, '/home/tester/occ.txt', occRec.trashDir!, occRec.trashPath!), /已存在|覆盖/)

  // - verifyPreRestoreState on trash when trashPath deleted before restore -> marks 'missing' and throws!
  sftp.nodes.delete(occRec.trashPath!)
  await assert.rejects(h.manager.restore(occRec.id), /丢失|清理/)
  assert.equal(h.manager.get(occRec.id)?.status, 'missing')

  // - purgeTrash when trashPath disappears DURING approval -> marks 'missing' and records error audit!
  sftp.writeSync('/home/tester/vanish.txt', 'v')
  const vanRec = await h.manager.removeToTrash({ sessionId: 'prod-s', path: '/home/tester/vanish.txt', directory: false, recursive: false, source: 'ai' })
  h.setApprove(() => { sftp.nodes.delete(vanRec.trashPath!); return true })
  await assert.rejects(h.manager.purgeTrash(vanRec.id), /丢失|清理/)
  assert.equal(h.manager.get(vanRec.id)?.status, 'missing')
  h.setApprove(() => true)

  // - verifyRecord on created=true file-edit when missing -> 'failed'; and with afterRevision mismatch -> 'conflict'!
  const crUnv = await h.store.prepare({
    kind: 'file-edit', source: 'ai', sessionId: 'prod-s', host: prodHost, hostName: prodHost.hostName,
    path: '/home/tester/never-created.txt', created: true,
  })
  assert.equal((await h.manager.verifyRecord(crUnv.id)).status, 'failed')

  sftp.writeSync('/home/tester/conf-rev.txt', 'v1')
  const cfRec = await h.manager.writeFileWithSnapshot({
    sessionId: 'prod-s',
    path: '/home/tester/conf-rev.txt',
    source: 'ai',
    performWrite: async fs => fs.change({ op: 'write', path: '/home/tester/conf-rev.txt', text: 'v2', overwrite: true }),
  })
  sftp.writeSync('/home/tester/conf-rev.txt', 'v3-external')
  assert.equal((await h.manager.verifyRecord(cfRec.id)).status, 'conflict')

  // - restore execution failure (rmdir error during mkdir undo) records error audit and keeps record available!
  const mkErr = await h.manager.runFsMutation({ sessionId: 'prod-s', action: { op: 'mkdir', path: '/home/tester/mk-fail' }, source: 'ai' })
  const origRmdir = sftp.rmdir.bind(sftp)
  sftp.rmdir = (p, done) => {
    if (p === '/home/tester/mk-fail') { done(Object.assign(new Error('Permission denied'), { code: 3 })); return }
    origRmdir(p, done)
  }
  await assert.rejects(h.manager.restore(mkErr.id), /Permission denied/)
  sftp.rmdir = origRmdir
  assert.equal(h.manager.get(mkErr.id)?.status, 'available')
  assert.equal(h.audits[0].status, 'error')

  // - runFsMutation definite (non-transport) failure marks record 'failed'.
  sftp.writeSync('/home/tester/rn-def.txt', 'x')
  sftp.renameFault = () => Object.assign(new Error('Permission denied'), { code: 3 })
  await assert.rejects(
    h.manager.runFsMutation({ sessionId: 'prod-s', action: { op: 'rename', path: '/home/tester/rn-def.txt', target: '/home/tester/rn-def2.txt' }, source: 'ai' }),
    /Permission denied/,
  )
  sftp.renameFault = undefined
  assert.equal(h.manager.list().find(r => r.kind === 'rename' && r.path === '/home/tester/rn-def.txt')?.status, 'failed')

  // - writeFileWithSnapshot works when SFTP stub omits createReadStream (falls back to fs.read).
  const noStreamSftp = new FaultableMemorySftp('/home/tester')
  noStreamSftp.writeSync('/home/tester/plain.txt', 'hello')
  ;(noStreamSftp as unknown as { createReadStream?: unknown }).createReadStream = undefined
  const noStreamFs = new RemoteFiles(noStreamSftp as unknown as SFTPWrapper)
  const noStreamSess: ConnectedUndoSession = { sessionId: 'ns-s', host: prodHost, isConnected: () => true, files: async () => noStreamFs }
  h.setSessions([noStreamSess])
  // Stub fs.read directly since RemoteFiles.read itself uses createReadStream.
  noStreamFs.read = async () => ({ text: 'hello', revision: createHash('sha256').update('hello').digest('hex') })
  const nsRec = await h.manager.writeFileWithSnapshot({
    sessionId: 'ns-s',
    path: '/home/tester/plain.txt',
    source: 'ai',
    performWrite: async () => { noStreamSftp.writeSync('/home/tester/plain.txt', 'hello') },
  })
  assert.equal(nsRec.status, 'available')
})
