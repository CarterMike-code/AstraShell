import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentApiServer } from '../electron/agent-api.ts'
import type { AiApprovalRequest } from '../src/core/ai-types.ts'
import { RemoteFiles } from '../electron/files.ts'
import { paths } from '../src/core/shared.ts'

type Kind = 'dir' | 'file' | 'link'
interface Node {
  kind: Kind
  mode: number
  uid: number
  gid: number
  size: number
  mtime: number
  target?: string
  data?: string
}

function stats(node: Node): Stats {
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

function missing() {
  return Object.assign(new Error('No such file'), { code: 2 })
}

class MemorySftp {
  nodes = new Map<string, Node>()
  unlinked: string[] = []
  removedDirs: string[] = []
  followed: string[] = []
  constructor() {
    this.mkdir('/')
  }
  mkdir(path: string, attrs?: { mode?: number } | ((err?: Error | null) => void), done?: (err?: Error | null) => void) {
    const cb = typeof attrs === 'function' ? attrs : done
    const mode = typeof attrs === 'object' && attrs?.mode !== undefined ? (0o040000 | (attrs.mode & 0o7777)) : 0o040755
    if (this.nodes.has(path)) {
      if (cb) { cb(Object.assign(new Error('Already exists'), { code: 4 })); return }
    }
    this.nodes.set(path, { kind: 'dir', mode, uid: 1000, gid: 1000, size: 0, mtime: 1 })
    cb?.()
  }
  chmod(path: string, mode: number, done: (err?: Error | null) => void) {
    try {
      const node = this.node(path)
      node.mode = (node.mode & ~0o7777) | (mode & 0o7777)
      done()
    } catch (err) { done(err as Error) }
  }
  rename(from: string, to: string, done: (err?: Error | null) => void) {
    try {
      this.node(from)
      if (this.nodes.has(to)) throw Object.assign(new Error('Already exists'), { code: 4 })
      const entries = [...this.nodes.entries()].filter(([k]) => k === from || k.startsWith(from + '/'))
      for (const [k, v] of entries) {
        this.nodes.delete(k)
        this.nodes.set(to + k.slice(from.length), v)
      }
      done()
    } catch (err) { done(err as Error) }
  }
  write(path: string, data: string) {
    this.nodes.set(path, { kind: 'file', mode: 0o100644, uid: 1000, gid: 1000, size: data.length, mtime: 1, data })
  }
  symlink(path: string, target: string) {
    this.nodes.set(path, { kind: 'link', mode: 0o120777, uid: 1000, gid: 1000, size: target.length, mtime: 1, target })
  }
  private node(path: string) {
    const found = this.nodes.get(path)
    if (!found) throw missing()
    return found
  }
  lstat(path: string, done: (err: Error | undefined, stats: Stats) => void) {
    try { done(undefined, stats(this.node(path))) }
    catch (err) { done(err as Error, undefined as unknown as Stats) }
  }
  realpath(path: string, done: (err: Error | undefined, resolved: string) => void): void {
    try {
      const resolvedPath = path === '.' ? '/' : path
      const node = this.node(resolvedPath)
      if (node.kind === 'link') {
        this.followed.push(resolvedPath)
        const target = node.target!.startsWith('/') ? node.target! : paths.join(paths.parent(resolvedPath), node.target!)
        this.realpath(target, done)
        return
      }
      done(undefined, resolvedPath)
    } catch (err) { done(err as Error, '') }
  }
  readdir(path: string, done: (err: Error | undefined, list: FileEntryWithStats[]) => void) {
    try {
      const node = this.node(path)
      if (node.kind !== 'dir') throw new Error('Not a directory')
      const prefix = path === '/' ? '/' : path + '/'
      const list: FileEntryWithStats[] = []
      for (const [child, attrs] of this.nodes) {
        if (child === path || !child.startsWith(prefix)) continue
        const rest = child.slice(prefix.length)
        if (!rest || rest.includes('/')) continue
        list.push({ filename: rest, longname: rest, attrs: stats(attrs) })
      }
      done(undefined, list)
    } catch (err) { done(err as Error, []) }
  }
  unlink(path: string, done: (err?: Error | null) => void) {
    try {
      const node = this.node(path)
      if (node.kind === 'dir') throw new Error('Is a directory')
      this.nodes.delete(path)
      this.unlinked.push(path)
      done()
    } catch (err) { done(err as Error) }
  }
  rmdir(path: string, done: (err?: Error | null) => void) {
    try {
      const node = this.node(path)
      if (node.kind !== 'dir') throw new Error('Not a directory')
      const prefix = path === '/' ? '/' : path + '/'
      for (const child of this.nodes.keys()) {
        if (child !== path && child.startsWith(prefix)) throw Object.assign(new Error('Directory not empty'), { code: 4 })
      }
      this.nodes.delete(path)
      this.removedDirs.push(path)
      done()
    } catch (err) { done(err as Error) }
  }
  readlink(path: string, done: (err: Error | undefined, target: string) => void) {
    try {
      const node = this.node(path)
      if (node.kind !== 'link' || !node.target) throw new Error('Not a link')
      done(undefined, node.target)
    } catch (err) { done(err as Error, '') }
  }
}

function files(tree: MemorySftp, approve: (check: { kind: string; path: string; count?: number }) => Promise<boolean> = async () => true) {
  return new RemoteFiles(tree as unknown as SFTPWrapper, approve)
}

test('MCP removal needs explicit recursion, danger approval and the SFTP tree check', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-remove-'))
  const tree = new MemorySftp()
  tree.mkdir('/tree')
  tree.mkdir('/empty')
  tree.write('/tree/file', 'keep')
  const checks: string[] = []
  const fs = files(tree, async check => { checks.push(check.path); return true })
  const approvals: AiApprovalRequest[] = []
  let allow = true
  const api = new AgentApiServer({
    configPath: join(dir, 'bridge.json'),
    getHosts: async () => [],
    getSessions: async () => [{
      id: 's', hostId: 'h', hostName: 'Test', address: 'localhost', user: 'test', port: 22,
      os: 'linux', state: 'connected', active: true, demo: false, path: '/', rows: 24, cols: 80,
    }],
    getSessionHostName: () => 'Test',
    getTerminalScreen: async () => ({ sessionId: 's', lines: [], text: '' }),
    performUiAction: async () => {}, sendInput: async () => {}, onStatus: () => {}, onAudit: () => {},
    metrics: async () => assert.fail(), exec: async () => assert.fail(),
    listFiles: async (_, path) => fs.list(path),
    readFile: async (_, path) => fs.read(path),
    changeFile: async (_, action) => fs.change(action),
    getFiles: async () => fs,
    requestApproval: async req => { approvals.push(req); return allow },
  })
  t.after(async () => { await api.stop(); await rm(dir, { recursive: true, force: true }) })
  const { endpoint, token } = await api.setEnabled(true, 0)
  await api.updatePolicy({ allowFileWrite: true, requireConfirmDangerous: false })
  const remove = async (args: Record<string, unknown>) => {
    const response = await fetch(endpoint + '/mcp', {
      method: 'POST', headers: { 'X-API-Key': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'astrashell_file_action', arguments: { op: 'remove', path: '/tree', directory: true, ...args },
      } }),
    })
    return response.json()
  }

  for (const flags of [{}, { recursive: false }]) {
    const { result } = await remove(flags)
    assert.equal(result.isError, true)
    assert.match(result.content[0].text, /recursive=true/)
    assert.equal(approvals.at(-1)?.reason, '将 /tree 移入远程回收站（可恢复）')
    assert.equal(approvals.at(-1)?.risk, 'danger')
    assert.ok(tree.nodes.has('/tree/file'))
  }
  assert.equal((await remove({ recursive: 'true' })).error.code, -32602)
  assert.equal((await remove({ directory: false, recursive: true })).error.code, -32602)
  assert.equal(approvals.length, 2)
  assert.equal((await remove({ path: '/empty' })).result.isError, undefined)
  assert.ok(!tree.nodes.has('/empty'))
  allow = false
  assert.equal((await remove({ recursive: true })).result.isError, true)
  assert.ok(tree.nodes.has('/tree/file'))
  assert.deepEqual(checks, [])
  allow = true
  assert.equal((await remove({ recursive: true })).result.isError, undefined)
  assert.equal(approvals.at(-1)?.reason, '将目录 /tree 及其全部内容移入远程回收站（可恢复）')
  assert.equal(approvals.at(-1)?.risk, 'danger')
  // Controlled SFTP rename into remote trash never invokes permanent removeTree/unlink/rmdir on the target.
  assert.deepEqual(checks, [])
  assert.deepEqual(tree.unlinked, [])
  assert.deepEqual(tree.removedDirs, [])
  assert.ok(!tree.nodes.has('/tree'))
  assert.ok(!tree.nodes.has('/tree/file'))
  const trashEntries = api.fileBackups.filter(item => item.kind === 'trash')
  assert.equal(trashEntries.length, 2)
  const treeTrash = trashEntries.find(item => item.path === '/tree')
  assert.ok(treeTrash?.trashPath)
  assert.ok(tree.nodes.has(treeTrash.trashPath + '/file'))
  assert.equal(api.fileBackups.filter(item => item.kind === 'file-edit').length, 0)
})

test('recursive delete removes a non-empty tree depth-first after confirmation', async () => {
  const tree = new MemorySftp()
  tree.mkdir('/tree')
  tree.mkdir('/tree/sub')
  tree.write('/tree/sub/a.txt', 'a')
  tree.write('/tree/b.txt', 'b')
  const checks: string[] = []
  const fs = files(tree, async check => { checks.push(check.kind + ':' + check.count); return true })
  await assert.rejects(fs.change({ op: 'remove', path: '/tree', directory: true }), /非空|递归/)
  await fs.change({ op: 'remove', path: '/tree', directory: true, recursive: true })
  assert.deepEqual(checks, ['recursive:4'])
  assert.equal(tree.nodes.has('/tree'), false)
  assert.equal(tree.nodes.has('/tree/sub/a.txt'), false)
  assert.ok(tree.removedDirs.indexOf('/tree/sub') < tree.removedDirs.indexOf('/tree'))
})

test('recursive delete unlinks symlinks and never walks into the target directory', async () => {
  const tree = new MemorySftp()
  tree.mkdir('/outside')
  tree.write('/outside/secret.txt', 'keep-me')
  tree.mkdir('/tree')
  tree.symlink('/tree/escape', '/outside')
  tree.write('/tree/local.txt', 'gone')
  const fs = files(tree)
  await fs.change({ op: 'remove', path: '/tree', directory: true, recursive: true })
  assert.equal(tree.nodes.has('/tree'), false)
  assert.equal(tree.nodes.has('/tree/escape'), false)
  assert.equal(tree.nodes.get('/outside/secret.txt')?.data, 'keep-me')
  assert.ok(tree.unlinked.includes('/tree/escape'))
  assert.equal(tree.followed.includes('/tree/escape'), false)
})

test('recursive delete refuses the root, cancelled approval, and a swapped symlink root', async () => {
  const tree = new MemorySftp()
  tree.mkdir('/tree')
  tree.write('/tree/a.txt', 'a')
  const fs = files(tree, async () => false)
  await assert.rejects(fs.change({ op: 'remove', path: '/', directory: true, recursive: true }))
  await assert.rejects(fs.change({ op: 'remove', path: '/tree', directory: true, recursive: true }), /取消/)
  assert.equal(tree.nodes.has('/tree/a.txt'), true)
  tree.nodes.delete('/tree')
  tree.symlink('/tree', '/outside')
  tree.mkdir('/outside')
  tree.write('/outside/keep.txt', 'keep')
  await files(tree).change({ op: 'remove', path: '/tree', directory: true, recursive: true })
  assert.equal(tree.nodes.has('/tree'), false)
  assert.equal(tree.nodes.get('/outside/keep.txt')?.data, 'keep')
})

test('listing classifies symlink-to-directory as a link so delete cannot recurse through it', async () => {
  const tree = new MemorySftp()
  tree.mkdir('/data')
  tree.write('/data/keep.txt', 'keep')
  tree.symlink('/link-dir', '/data')
  const listing = await files(tree).list('/')
  const link = listing.files.find(entry => entry.name === 'link-dir')
  assert.equal(link?.type, 'link')
  await files(tree).change({ op: 'remove', path: '/link-dir', directory: false })
  assert.equal(tree.nodes.has('/link-dir'), false)
  assert.equal(tree.nodes.get('/data/keep.txt')?.data, 'keep')
})

test('recursive delete stops when a child changes between listing and removal', async () => {
  const tree = new MemorySftp()
  tree.mkdir('/tree')
  tree.write('/tree/a.txt', 'a')
  const original = tree.lstat.bind(tree)
  let seen = 0
  tree.lstat = (path, done) => {
    original(path, (err, attrs) => {
      if (!err && path === '/tree/a.txt' && ++seen > 1) attrs.size = 99
      done(err, attrs)
    })
  }
  await assert.rejects(files(tree).change({ op: 'remove', path: '/tree', directory: true, recursive: true }), /变化/)
  assert.equal(tree.nodes.has('/tree/a.txt'), true)
})
