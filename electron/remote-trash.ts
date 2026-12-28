import { randomBytes } from 'node:crypto'
import type { FileEntryWithStats, Stats } from 'ssh2'
import { isRemoteTrashPath, REMOTE_TRASH_DIR } from '../src/core/file-removal'
import { paths, validName } from '../src/core/shared'
import { uiText } from '../src/core/ui-text'
import { assertPath, sftpCall, type RemoteFiles } from './files'

export type TrashErrorCode =
  | 'unsafe-path'
  | 'permission'
  | 'cross-device'
  | 'no-space'
  | 'missing'
  | 'conflict'
  | 'uncertain'
  | 'move-failed'

export class TrashError extends Error {
  constructor(
    readonly code: TrashErrorCode,
    message: string,
    readonly uncertain = false,
  ) {
    super(message)
  }
}

export interface TrashRootInfo {
  realHome: string
  trashRoot: string
  homeUid?: number
  homeMode: number
}

export interface TrashMovePlan {
  realHome: string
  trashRoot: string
  trashDir: string
  trashPath: string
  entryType: 'file' | 'dir' | 'link'
  linkTarget?: string
  size: number
  mode: number
  itemCount: number
}

export interface TrashReconcileResult {
  state: 'moved' | 'not-moved' | 'conflict' | 'missing'
  originalExists: boolean
  trashExists: boolean
}

export function isUncertainTransportError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const { code, message } = err as { code?: unknown; message?: unknown }
  // SFTP status codes 1..8 are explicit server protocol responses, not disconnects.
  if (typeof code === 'number' && code >= 1 && code <= 8) return false
  const text = typeof message === 'string' ? message : ''
  if (typeof code === 'string' && ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ECONNABORTED', 'ERR_STREAM_PREMATURE_CLOSE'].includes(code)) {
    return true
  }
  return /no response|channel closed|connection closed|socket closed|disconnected|timed out|timeout|reset|eof|broken pipe|会话未连接|连接已断开|意外断开/i.test(text)
}

function classifyRenameError(err: unknown): TrashError {
  if (isUncertainTransportError(err)) {
    return new TrashError(
      'uncertain',
      '移入远程回收站期间连接中断，无法确认远端重命名是否已生效。已保留恢复索引，请重连后核对两端状态，切勿盲目重试或覆盖。',
      true,
    )
  }
  const { code, message } = (err || {}) as { code?: unknown; message?: unknown }
  const msg = typeof message === 'string' ? message : ''
  if (code === 'EXDEV' || /EXDEV|cross[- ]device|invalid cross[- ]device/i.test(msg)) {
    return new TrashError(
      'cross-device',
      '目标与远程回收站不在同一文件系统（跨分区），无法安全移入回收站。已保留原文件，绝不回退为永久删除。',
      false,
    )
  }
  if (code === 3 || code === 'EACCES' || code === 'EPERM' || /permission denied|access denied/i.test(msg)) {
    return new TrashError(
      'permission',
      '权限不足，无法将目标移入远程回收站。已保留原文件，未执行删除。',
      false,
    )
  }
  if (code === 'ENOSPC' || /no space|disk full|quota/i.test(msg)) {
    return new TrashError(
      'no-space',
      '远端磁盘空间不足，无法移入远程回收站。已保留原文件，未执行删除。',
      false,
    )
  }
  return new TrashError(
    'move-failed',
    '无法将目标移入远程回收站（可能是跨文件系统、权限不足或服务器限制）。已保留原文件，绝不降级为永久删除。',
    false,
  )
}

async function lstatOrNull(fs: RemoteFiles, path: string): Promise<Stats | null> {
  try {
    return await sftpCall<Stats>(done => fs.sftp.lstat(path, done))
  } catch (err) {
    if ((err as { code?: unknown })?.code === 2) return null
    throw err
  }
}

async function assertCanonicalRealDir(fs: RemoteFiles, dir: string, label: string): Promise<Stats> {
  assertPath(dir)
  if (dir.includes('\\')) throw new TrashError('unsafe-path', `${label}包含非法字符，已拒绝操作`)
  const info = await sftpCall<Stats>(done => fs.sftp.lstat(dir, done))
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new TrashError('unsafe-path', `${label}不是真实目录（或已被替换为符号链接），已中止操作`)
  }
  const canonical = await sftpCall<string>(done => fs.sftp.realpath(dir, done))
  if (canonical !== dir) {
    throw new TrashError('unsafe-path', `${label}路径包含符号链接或已发生变更，已中止操作`)
  }
  return info
}

export async function assertCanonicalParent(fs: RemoteFiles, targetPath: string) {
  const parent = paths.parent(targetPath)
  await assertCanonicalRealDir(fs, parent, '父目录')
}

export async function resolveTrashRoot(fs: RemoteFiles): Promise<TrashRootInfo> {
  const realHome = await sftpCall<string>(done => fs.sftp.realpath('.', done))
  assertPath(realHome)
  if (realHome.includes('\\') || /^\/[a-z]:$/i.test(realHome)) {
    throw new TrashError('unsafe-path', '无法解析安全的远端用户主目录')
  }
  const homeStat = await assertCanonicalRealDir(fs, realHome, '远端主目录')
  const trashRoot = paths.join(realHome, REMOTE_TRASH_DIR)
  return { realHome, trashRoot, homeUid: homeStat.uid, homeMode: homeStat.mode }
}

export async function ensureTrashRoot(fs: RemoteFiles): Promise<TrashRootInfo> {
  const info = await resolveTrashRoot(fs)
  const { trashRoot, homeUid, homeMode } = info
  let stat = await lstatOrNull(fs, trashRoot)
  let created = false
  if (!stat) {
    try {
      await sftpCall(done => fs.sftp.mkdir(trashRoot, { mode: 0o700 }, done))
      created = true
    } catch (err) {
      // Handle race where another op created it, otherwise fail closed.
      const again = await lstatOrNull(fs, trashRoot).catch(() => null)
      if (!again) {
        if (isUncertainTransportError(err)) throw classifyRenameError(err)
        throw new TrashError('permission', '无法创建远程回收站隔离目录，已保留原文件，未执行删除')
      }
      stat = again
    }
    if (created) {
      await sftpCall(done => fs.sftp.chmod(trashRoot, 0o700, done)).catch(() => {})
      stat = await lstatOrNull(fs, trashRoot)
    }
  }
  if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) {
    throw new TrashError('unsafe-path', '远程回收站路径不是真实目录（可能已被替换为符号链接或文件），已拒绝操作')
  }
  const canonical = await sftpCall<string>(done => fs.sftp.realpath(trashRoot, done))
  if (canonical !== trashRoot) {
    throw new TrashError('unsafe-path', '远程回收站目录路径包含符号链接，已拒绝操作')
  }
  if (typeof stat.uid === 'number' && typeof homeUid === 'number' && stat.uid !== homeUid) {
    throw new TrashError('permission', '远程回收站目录所有者与当前账号不符，已拒绝操作')
  }
  // Enforce private POSIX permissions on POSIX servers while accommodating Windows SFTP fixtures (0777, uid 0).
  const posixModesEnforced = !((homeMode & 0o777) === 0o777 && homeUid === 0)
  if (posixModesEnforced && (stat.mode & 0o022) !== 0) {
    if (created) {
      await sftpCall(done => fs.sftp.chmod(trashRoot, 0o700, done)).catch(() => {})
      const rechecked = await lstatOrNull(fs, trashRoot)
      if (!rechecked || (rechecked.mode & 0o022) !== 0) {
        throw new TrashError('permission', '无法确保远程回收站目录为私有权限，已拒绝操作')
      }
    } else {
      throw new TrashError('permission', '远程回收站目录权限过于宽松（允许组或其他用户写入），已拒绝操作')
    }
  }
  return info
}

export function assertSafeRemoveTarget(path: string, realHome: string, trashRoot: string) {
  assertPath(path, true)
  if (path.includes('\\') || /^\/[a-z]:$/i.test(path)) {
    throw new TrashError('unsafe-path', '禁止移除根目录或不确定的路径')
  }
  if (path === realHome || trashRoot === path || trashRoot.startsWith(path + '/')) {
    throw new TrashError('unsafe-path', '禁止移除远程回收站目录或其祖先目录')
  }
  if (isRemoteTrashPath(path, trashRoot)) {
    throw new TrashError('unsafe-path', '禁止通过常规文件操作修改或删除远程回收站内部条目')
  }
}

async function inspectTreeForTrash(fs: RemoteFiles, root: string): Promise<number> {
  let count = 0
  const walk = async (current: string, depth: number) => {
    if (depth > 64 || count >= 20000) {
      throw new TrashError('unsafe-path', '目录过深或超过两万项，请分批操作')
    }
    const attrs = await sftpCall<Stats>(done => fs.sftp.lstat(current, done))
    count++
    if (attrs.isSymbolicLink()) return // NEVER follow symlinks!
    if (!attrs.isDirectory()) return
    const canonical = await sftpCall<string>(done => fs.sftp.realpath(current, done))
    if (canonical !== current) {
      throw new TrashError('unsafe-path', '目录路径含链接或已变更，已中止操作')
    }
    const children = await sftpCall<FileEntryWithStats[]>(done => fs.sftp.readdir(current, done))
    for (const { filename } of children) {
      if (filename === '.' || filename === '..') continue
      if (!validName(filename) || filename.includes('\\')) {
        throw new TrashError('unsafe-path', '检测到不安全的目录项名称，已中止操作')
      }
      await walk(paths.join(current, filename), depth + 1)
    }
  }
  await walk(root, 0)
  return count
}

/** Inspect target (via lstat only, never following symlinks) and plan a collision-free trash destination. */
export async function planMoveToTrash(
  fs: RemoteFiles,
  path: string,
  opts: { directory: boolean; recursive: boolean; now?: number },
): Promise<TrashMovePlan> {
  const { realHome, trashRoot } = await ensureTrashRoot(fs)
  assertSafeRemoveTarget(path, realHome, trashRoot)
  await assertCanonicalParent(fs, path)

  const info = await fs.stat(path)
  let entryType: 'file' | 'dir' | 'link'
  let linkTarget: string | undefined
  let itemCount = 1

  if (info.isSymbolicLink()) {
    // Only move the symlink itself (including dangling links and links to directories).
    entryType = 'link'
    linkTarget = await sftpCall<string>(done => fs.sftp.readlink(path, done))
  } else if (info.isDirectory()) {
    if (!opts.directory) {
      throw new TrashError('unsafe-path', '目标是目录，请明确指定目录删除选项')
    }
    const children = await sftpCall<FileEntryWithStats[]>(done => fs.sftp.readdir(path, done))
    const hasChildren = children.some(item => item.filename !== '.' && item.filename !== '..')
    if (hasChildren && opts.recursive !== true) {
      throw new TrashError('unsafe-path', uiText('sftp.nonEmptyRequiresRecursive'))
    }
    if (hasChildren) {
      itemCount = await inspectTreeForTrash(fs, path)
    }
    entryType = 'dir'
  } else if (info.isFile()) {
    if (opts.directory) {
      throw new TrashError('unsafe-path', '目标不是目录')
    }
    entryType = 'file'
  } else {
    throw new TrashError('unsafe-path', '不支持移除特殊设备文件')
  }

  const stamp = new Date(opts.now ?? Date.now()).toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  const rand = randomBytes(6).toString('hex')
  const trashDir = paths.join(trashRoot, `${stamp}-${rand}`)
  const trashPath = paths.join(trashDir, paths.basename(path))
  return {
    realHome,
    trashRoot,
    trashDir,
    trashPath,
    entryType,
    linkTarget,
    size: info.size,
    mode: info.mode & 0o7777,
    itemCount,
  }
}

/** Execute a controlled SFTP rename into the remote trash directory.
 * ABSOLUTE RED LINE: Never falls back to unlink, rmdir, removeTree, copy-then-delete, or shell removal. */
export async function executeMoveToTrash(fs: RemoteFiles, path: string, plan: TrashMovePlan): Promise<void> {
  await ensureTrashRoot(fs)
  assertSafeRemoveTarget(path, plan.realHome, plan.trashRoot)
  await assertCanonicalParent(fs, path)

  // Verify the destination folder does not exist (no overwrite).
  if (await lstatOrNull(fs, plan.trashDir)) {
    throw new TrashError('conflict', '远程回收站目标条目已存在，请重试')
  }
  try {
    await sftpCall(done => fs.sftp.mkdir(plan.trashDir, { mode: 0o700 }, done))
    await sftpCall(done => fs.sftp.chmod(plan.trashDir, 0o700, done)).catch(() => {})
  } catch (err) {
    throw classifyRenameError(err)
  }

  if (await lstatOrNull(fs, plan.trashPath)) {
    throw new TrashError('conflict', '远程回收站目标路径冲突，已中止操作')
  }

  try {
    await sftpCall(done => fs.sftp.rename(path, plan.trashPath, done))
  } catch (err) {
    const classified = classifyRenameError(err)
    if (!classified.uncertain) {
      // Only remove the empty isolation directory we just created; NEVER touch `path`.
      await sftpCall(done => fs.sftp.rmdir(plan.trashDir, done)).catch(() => {})
    }
    throw classified
  }

  try {
    const moved = await lstatOrNull(fs, plan.trashPath)
    if (!moved) {
      throw new TrashError('uncertain', '移入回收站后未能核实目标条目，请检查远端状态', true)
    }
  } catch (err) {
    if (err instanceof TrashError) throw err
    throw classifyRenameError(err)
  }
}

/** Reconcile an unverified trash move after reconnect by inspecting both ends via lstat. */
export async function reconcileTrashMove(
  fs: RemoteFiles,
  originalPath: string,
  trashPath: string,
): Promise<TrashReconcileResult> {
  assertPath(originalPath, true)
  assertPath(trashPath, true)
  const [orig, trashed] = await Promise.all([lstatOrNull(fs, originalPath), lstatOrNull(fs, trashPath)])
  const originalExists = Boolean(orig)
  const trashExists = Boolean(trashed)
  if (!originalExists && trashExists) return { state: 'moved', originalExists, trashExists }
  if (originalExists && !trashExists) return { state: 'not-moved', originalExists, trashExists }
  if (originalExists && trashExists) return { state: 'conflict', originalExists, trashExists }
  return { state: 'missing', originalExists, trashExists }
}

async function assertValidatedTrashItem(fs: RemoteFiles, trashDir: string, trashPath: string) {
  const { trashRoot } = await ensureTrashRoot(fs)
  assertPath(trashDir, true)
  assertPath(trashPath, true)
  if (paths.parent(trashDir) !== trashRoot || paths.parent(trashPath) !== trashDir) {
    throw new TrashError('unsafe-path', '回收站条目路径不在受控隔离目录内，已拒绝操作')
  }
  await assertCanonicalRealDir(fs, trashDir, '回收站条目目录')
  const itemStat = await lstatOrNull(fs, trashPath)
  if (!itemStat) {
    throw new TrashError('missing', '远程回收站中的条目已丢失或被手动清理')
  }
  return { trashRoot, itemStat }
}

/** Restore an isolated trash item back to its original path without overwriting existing files. */
export async function restoreFromTrash(
  fs: RemoteFiles,
  originalPath: string,
  trashDir: string,
  trashPath: string,
  expectedLinkTarget?: string,
): Promise<void> {
  const { trashRoot, itemStat } = await assertValidatedTrashItem(fs, trashDir, trashPath)
  assertPath(originalPath, true)
  if (isRemoteTrashPath(originalPath, trashRoot)) {
    throw new TrashError('unsafe-path', '禁止恢复到回收站目录内部')
  }
  if (expectedLinkTarget !== undefined) {
    if (!itemStat.isSymbolicLink()) {
      throw new TrashError('conflict', '回收站条目类型已变化，不再是原符号链接')
    }
    const actualTarget = await sftpCall<string>(done => fs.sftp.readlink(trashPath, done))
    if (actualTarget !== expectedLinkTarget) {
      throw new TrashError('conflict', '回收站符号链接目标已变化，已停止恢复')
    }
  }
  await assertCanonicalParent(fs, originalPath)
  const existing = await lstatOrNull(fs, originalPath)
  if (existing) {
    throw new TrashError('conflict', '原路径已存在同名文件或目录，已停止恢复以防覆盖')
  }
  try {
    await sftpCall(done => fs.sftp.rename(trashPath, originalPath, done))
  } catch (err) {
    throw classifyRenameError(err)
  }
  const restored = await lstatOrNull(fs, originalPath)
  if (!restored) {
    throw new TrashError('uncertain', '恢复请求已发送，但无法验证原路径是否存在', true)
  }
  // Best-effort cleanup of the now-empty isolation wrapper directory.
  await sftpCall(done => fs.sftp.rmdir(trashDir, done)).catch(() => {})
}

/** Permanently delete a validated remote trash item. Only called after explicit user-initiated danger approval.
 * Never follows symlinks. */
export async function purgeFromTrash(
  fs: RemoteFiles,
  trashDir: string,
  trashPath: string,
): Promise<void> {
  const { itemStat } = await assertValidatedTrashItem(fs, trashDir, trashPath)
  if (itemStat.isSymbolicLink() || itemStat.isFile()) {
    await fs.unlink(trashPath)
  } else if (itemStat.isDirectory()) {
    const plan: Array<{ path: string; dir: boolean }> = []
    const walk = async (current: string, depth: number) => {
      if (depth > 64 || plan.length >= 20000) {
        throw new TrashError('unsafe-path', '回收站目录过深或超过两万项，已停止清理')
      }
      const attrs = await sftpCall<Stats>(done => fs.sftp.lstat(current, done))
      const isDir = attrs.isDirectory() && !attrs.isSymbolicLink()
      if (isDir) {
        const canonical = await sftpCall<string>(done => fs.sftp.realpath(current, done))
        if (canonical !== current || (current !== trashPath && !current.startsWith(trashPath + '/'))) {
          throw new TrashError('unsafe-path', '回收站子目录路径含符号链接或越界，已停止清理')
        }
        const children = await sftpCall<FileEntryWithStats[]>(done => fs.sftp.readdir(current, done))
        for (const { filename } of children) {
          if (filename === '.' || filename === '..') continue
          if (!validName(filename) || filename.includes('\\')) {
            throw new TrashError('unsafe-path', '回收站中存在不安全的文件名，已停止清理')
          }
          await walk(paths.join(current, filename), depth + 1)
        }
      }
      plan.push({ path: current, dir: isDir })
    }
    await walk(trashPath, 0)
    for (const item of plan) {
      // Re-verify parent stays strictly inside trashDir and never follow symlinks.
      const now = await sftpCall<Stats>(done => fs.sftp.lstat(item.path, done))
      if (item.dir && now.isDirectory() && !now.isSymbolicLink()) {
        await sftpCall(done => fs.sftp.rmdir(item.path, done))
      } else if (!now.isDirectory() || now.isSymbolicLink()) {
        await fs.unlink(item.path)
      }
    }
  } else {
    throw new TrashError('unsafe-path', '不支持清理该类型的回收站条目')
  }
  await sftpCall(done => fs.sftp.rmdir(trashDir, done)).catch(() => {})
}
