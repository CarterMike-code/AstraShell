import { createHash } from 'node:crypto'
import type { FileEntryWithStats, Stats } from 'ssh2'
import type { AiApprovalRequest, AiAuditEntry } from '../src/core/ai-types'
import { productionApprovalReason } from '../src/core/beginner'
import {
  isPurgeableTrash,
  type UndoHostIdentity,
  type UndoRecordSummary,
  type UndoRetentionPolicy,
} from '../src/core/file-backups'
import { isRemoteTrashPath } from '../src/core/file-removal'
import { redactForChat } from '../src/core/privacy'
import { errorMessage, TEXT_LIMIT } from '../src/core/shared'
import { assertPath, sftpCall, tempPath, type RemoteFiles } from './files'
import {
  assertCanonicalParent,
  executeMoveToTrash,
  isUncertainTransportError,
  planMoveToTrash,
  purgeFromTrash,
  reconcileTrashMove,
  restoreFromTrash,
  TrashError,
} from './remote-trash'
import type { UndoStore } from './undo-store'

export interface ConnectedUndoSession {
  sessionId: string
  host: UndoHostIdentity
  isConnected: () => boolean
  files: () => Promise<RemoteFiles>
}

export interface UndoManagerDeps {
  store: UndoStore
  listSessions: () => ConnectedUndoSession[]
  getSession: (sessionId: string) => ConnectedUndoSession | undefined
  isLocked?: () => boolean
  requestApproval: (req: AiApprovalRequest) => Promise<boolean>
  recordAudit: (entry: Omit<AiAuditEntry, 'id' | 'time'>) => AiAuditEntry
  updateAudit: (id: string, patch: Partial<AiAuditEntry>) => void
  onRecordUpdated?: (record: UndoRecordSummary) => void
  redactToken?: () => string
  now?: () => number
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

async function lstatOrNull(fs: RemoteFiles, path: string): Promise<Stats | null> {
  try {
    return await sftpCall<Stats>(done => fs.sftp.lstat(path, done))
  } catch (err) {
    if ((err as { code?: unknown })?.code === 2) return null
    throw err
  }
}

async function readExactRegularFile(fs: RemoteFiles, path: string): Promise<{ bytes: Buffer; revision: string; stat: Stats }> {
  const info = await fs.stat(path)
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new Error('仅支持对普通文件生成或恢复快照，禁止跟随符号链接')
  }
  if (info.size > TEXT_LIMIT) {
    throw new Error('文件超过 1 MB 恢复快照上限')
  }
  const chunks: Buffer[] = []
  let total = 0
  if (typeof fs.sftp.createReadStream === 'function') {
    for await (const chunk of fs.sftp.createReadStream(path)) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buf.length
      if (total > TEXT_LIMIT) throw new Error('文件超过 1 MB 恢复快照上限')
      chunks.push(buf)
    }
    const bytes = Buffer.concat(chunks)
    return { bytes, revision: sha256(bytes), stat: info }
  }
  const read = await fs.read(path)
  const bytes = Buffer.from(read.text, 'utf8')
  return { bytes, revision: read.revision || sha256(bytes), stat: info }
}

async function writeExactRegularFile(fs: RemoteFiles, path: string, bytes: Buffer, expectedRevision?: string) {
  assertPath(path, true)
  const original = await fs.stat(path)
  if (original.isSymbolicLink() || !original.isFile()) {
    throw new Error('无法替换非普通文件')
  }
  const tmp = tempPath(path)
  try {
    await sftpCall(done => fs.sftp.writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 }, done))
    const staged = await fs.stat(tmp)
    if (staged.size !== bytes.length) throw new Error('写入不完整')
    await fs.replace(tmp, path, original, staged, { revision: expectedRevision })
  } catch (err) {
    await fs.unlink(tmp).catch(() => {})
    throw err
  }
}

function parseTargetHost(hostTarget: string): string {
  const lastColon = hostTarget.lastIndexOf(':')
  return lastColon > 0 ? hostTarget.slice(0, lastColon) : hostTarget
}

export class UndoManager {
  private readonly now: () => number

  constructor(private readonly deps: UndoManagerDeps) {
    this.now = deps.now ?? (() => Date.now())
  }

  get store() {
    return this.deps.store
  }

  load() {
    return this.deps.store.load()
  }

  list() {
    return this.deps.store.list()
  }

  get(id: string) {
    return this.deps.store.get(id)
  }

  summary() {
    return this.deps.store.summary()
  }

  previewRetention(patch: Partial<UndoRetentionPolicy>) {
    return this.deps.store.previewRetention(patch)
  }

  setRetention(patch: Partial<UndoRetentionPolicy>) {
    return this.deps.store.setRetention(patch)
  }

  runCleanup() {
    return this.deps.store.runCleanup()
  }

  private safeError(err: unknown): string {
    return redactForChat(errorMessage(err), this.deps.redactToken?.() ?? '').slice(0, 240)
  }

  private requireConnectedSession(sessionId: string): ConnectedUndoSession {
    const session = this.deps.getSession(sessionId)
    if (!session || !session.isConnected()) throw new Error('会话已断开，无法执行远端操作')
    return session
  }

  /** Match a currently connected session strictly by stable host identity, account, and verified SSH host key. */
  resolveVerifiedSession(host: UndoHostIdentity, preferredSessionId?: string): ConnectedUndoSession {
    const connected = this.deps.listSessions().filter(s => s.isConnected())
    const matches = connected.filter(
      s =>
        s.host.hostId === host.hostId &&
        s.host.target === host.target &&
        s.host.user === host.user &&
        Boolean(host.fingerprint) &&
        s.host.fingerprint === host.fingerprint &&
        s.host.algorithm === host.algorithm,
    )
    if (matches.length === 0) {
      const sameTarget = connected.find(s => s.host.target === host.target)
      if (sameTarget) {
        if (sameTarget.host.fingerprint !== host.fingerprint || sameTarget.host.algorithm !== host.algorithm) {
          throw new Error('已连接主机的 SSH 主机指纹与原记录不符，已阻止恢复')
        }
        if (sameTarget.host.user !== host.user) {
          throw new Error(`当前连接账号（${sameTarget.host.user}）与原记录账号（${host.user}）不符，请使用原账号重新连接`)
        }
        if (sameTarget.host.hostId !== host.hostId) {
          throw new Error('当前会话的主机配置与原记录不匹配，请重新连接原主机后再恢复')
        }
      }
      throw new Error(`未连接到目标主机，请先主动重新连接 ${host.user}@${host.target} 后再发起恢复`)
    }
    if (matches.length === 1) return matches[0]
    if (preferredSessionId) {
      const chosen = matches.find(s => s.sessionId === preferredSessionId)
      if (chosen) return chosen
    }
    throw new Error('检测到多个匹配目标主机的会话，请先选中目标会话后重试')
  }

  /** Persist an encrypted pre-edit snapshot BEFORE writing a remote file, then verify the written version. */
  async writeFileWithSnapshot(opts: {
    sessionId: string
    path: string
    source: 'ai' | 'mcp'
    auditId?: string
    expectedRevision?: string
    performWrite: (fs: RemoteFiles) => Promise<void>
  }): Promise<UndoRecordSummary> {
    assertPath(opts.path, true)
    if (isRemoteTrashPath(opts.path)) {
      throw new Error('禁止通过常规文件操作修改远程回收站内部文件')
    }
    const session = this.requireConnectedSession(opts.sessionId)
    const fs = await session.files()
    await assertCanonicalParent(fs, opts.path)

    // Strictly distinguish ENOENT (code 2) from permission/network/other errors.
    const existing = await lstatOrNull(fs, opts.path)
    let created = false
    let originalBytes: Buffer | undefined
    let beforeRevision: string | undefined
    let beforeSize = 0
    if (!existing) {
      created = true
    } else {
      const loaded = await readExactRegularFile(fs, opts.path)
      originalBytes = loaded.bytes
      beforeRevision = loaded.revision
      beforeSize = loaded.bytes.length
      if (opts.expectedRevision && opts.expectedRevision !== beforeRevision) {
        throw new Error('远端文件在批准后已发生变更，已停止写入')
      }
    }

    // Write-ahead: durably encrypt and save snapshot BEFORE mutating remote.
    const prepared = await this.deps.store.prepare(
      {
        auditId: opts.auditId,
        kind: 'file-edit',
        source: opts.source,
        sessionId: session.sessionId,
        host: session.host,
        hostName: session.host.hostName,
        path: opts.path,
        created,
        beforeRevision,
        beforeSize,
      },
      originalBytes,
    )
    this.deps.onRecordUpdated?.(prepared)

    try {
      await opts.performWrite(fs)
    } catch (err) {
      if (isUncertainTransportError(err)) {
        const unverified = await this.deps.store.update(prepared.id, {
          status: 'unverified',
          reason: '写入期间连接中断，无法确认远端是否已写入，重连后需核对版本',
        })
        this.deps.onRecordUpdated?.(unverified)
      } else {
        const failed = await this.deps.store.update(
          prepared.id,
          { status: 'failed', reason: this.safeError(err) },
          { deleteBlob: true },
        )
        this.deps.onRecordUpdated?.(failed)
      }
      throw err
    }

    try {
      const after = await readExactRegularFile(fs, opts.path)
      const ready = await this.deps.store.update(
        prepared.id,
        { status: 'available', afterRevision: after.revision },
        { runPrune: true },
      )
      this.deps.onRecordUpdated?.(ready)
      return ready
    } catch (err) {
      const unverified = await this.deps.store.update(prepared.id, {
        status: 'unverified',
        reason: '写入后未能核实远端版本，已保留修改前快照，重连后可核对',
      })
      this.deps.onRecordUpdated?.(unverified)
      throw err
    }
  }

  /** Move an approved AI/MCP removal target into remote trash with write-ahead encrypted index tracking. */
  async removeToTrash(opts: {
    sessionId: string
    path: string
    directory: boolean
    recursive: boolean
    source: 'ai' | 'mcp'
    auditId?: string
  }): Promise<UndoRecordSummary> {
    const session = this.requireConnectedSession(opts.sessionId)
    const fs = await session.files()
    const plan = await planMoveToTrash(fs, opts.path, {
      directory: opts.directory,
      recursive: opts.recursive,
      now: this.now(),
    })

    const prepared = await this.deps.store.prepare({
      auditId: opts.auditId,
      kind: 'trash',
      source: opts.source,
      sessionId: session.sessionId,
      host: session.host,
      hostName: session.host.hostName,
      path: opts.path,
      created: false,
      trashDir: plan.trashDir,
      trashPath: plan.trashPath,
      entryType: plan.entryType,
      recursive: opts.recursive,
      itemCount: plan.itemCount,
      linkTarget: plan.linkTarget,
      beforeSize: plan.size,
      beforeMode: plan.mode,
    })
    this.deps.onRecordUpdated?.(prepared)

    try {
      await executeMoveToTrash(fs, opts.path, plan)
    } catch (err) {
      if (err instanceof TrashError && err.uncertain) {
        const unverified = await this.deps.store.update(prepared.id, {
          status: 'unverified',
          reason: err.message,
        })
        this.deps.onRecordUpdated?.(unverified)
      } else {
        const failed = await this.deps.store.update(prepared.id, {
          status: 'failed',
          reason: this.safeError(err),
        })
        this.deps.onRecordUpdated?.(failed)
      }
      throw err
    }

    const ready = await this.deps.store.update(prepared.id, { status: 'available' })
    this.deps.onRecordUpdated?.(ready)
    return ready
  }

  /** Record and execute a reversible mkdir / rename / chmod operation with write-ahead metadata. */
  async runFsMutation(opts: {
    sessionId: string
    action:
      | { op: 'mkdir'; path: string }
      | { op: 'rename'; path: string; target: string }
      | { op: 'chmod'; path: string; mode: number }
    source: 'ai' | 'mcp'
    auditId?: string
  }): Promise<UndoRecordSummary> {
    const { action } = opts
    assertPath(action.path, true)
    if (isRemoteTrashPath(action.path)) {
      throw new Error('禁止通过常规文件操作修改远程回收站')
    }
    const session = this.requireConnectedSession(opts.sessionId)
    const fs = await session.files()
    await assertCanonicalParent(fs, action.path)

    let meta: Omit<UndoRecordSummary, 'id' | 'time' | 'status'>
    if (action.op === 'mkdir') {
      if (await lstatOrNull(fs, action.path)) {
        throw new Error('同名文件或目录已存在')
      }
      meta = {
        auditId: opts.auditId,
        kind: 'mkdir',
        source: opts.source,
        sessionId: session.sessionId,
        host: session.host,
        hostName: session.host.hostName,
        path: action.path,
        created: true,
        entryType: 'dir',
      }
    } else if (action.op === 'rename') {
      assertPath(action.target, true)
      if (isRemoteTrashPath(action.target)) {
        throw new Error('禁止通过常规重命名操作移入或覆盖远程回收站')
      }
      await assertCanonicalParent(fs, action.target)
      const info = await fs.stat(action.path)
      const entryType = info.isSymbolicLink() ? 'link' : info.isDirectory() ? 'dir' : 'file'
      let linkTarget: string | undefined
      let beforeRevision: string | undefined
      if (entryType === 'link') {
        linkTarget = await sftpCall<string>(done => fs.sftp.readlink(action.path, done))
      } else if (entryType === 'file' && info.size <= TEXT_LIMIT) {
        try {
          beforeRevision = (await readExactRegularFile(fs, action.path)).revision
        } catch { /* non-fatal if large or unreadable */ }
      }
      meta = {
        auditId: opts.auditId,
        kind: 'rename',
        source: opts.source,
        sessionId: session.sessionId,
        host: session.host,
        hostName: session.host.hostName,
        path: action.path,
        targetPath: action.target,
        created: false,
        entryType,
        linkTarget,
        beforeRevision,
      }
    } else {
      const info = await fs.stat(action.path)
      if (info.isSymbolicLink()) {
        throw new Error('不支持对符号链接修改权限')
      }
      meta = {
        auditId: opts.auditId,
        kind: 'chmod',
        source: opts.source,
        sessionId: session.sessionId,
        host: session.host,
        hostName: session.host.hostName,
        path: action.path,
        created: false,
        entryType: info.isDirectory() ? 'dir' : 'file',
        beforeMode: info.mode & 0o7777,
        afterMode: action.mode & 0o7777,
      }
    }

    const prepared = await this.deps.store.prepare(meta)
    this.deps.onRecordUpdated?.(prepared)

    try {
      await fs.change(action)
    } catch (err) {
      const status = isUncertainTransportError(err) ? 'unverified' : 'failed'
      const updated = await this.deps.store.update(prepared.id, {
        status,
        reason: this.safeError(err),
      })
      this.deps.onRecordUpdated?.(updated)
      throw err
    }

    const ready = await this.deps.store.update(prepared.id, { status: 'available' })
    this.deps.onRecordUpdated?.(ready)
    return ready
  }

  /** Reconcile an unverified record against the verified remote host. */
  async verifyRecord(recordId: string, preferredSessionId?: string): Promise<UndoRecordSummary> {
    if (this.deps.isLocked?.()) throw new Error('界面已锁定')
    const record = this.deps.store.get(recordId)
    if (!record) throw new Error('找不到对应的恢复记录')
    if (!record.host) throw new Error('恢复记录缺少主机身份信息，无法核对')
    const session = this.resolveVerifiedSession(record.host, preferredSessionId)
    const fs = await session.files()

    if (record.kind === 'trash' && record.trashPath) {
      const res = await reconcileTrashMove(fs, record.path, record.trashPath)
      let patch: Partial<UndoRecordSummary>
      if (res.state === 'moved') {
        patch = { status: 'available', reason: '已核对远端状态：目标位于远程回收站，可安全恢复' }
      } else if (res.state === 'not-moved') {
        patch = { status: 'failed', reason: '已核对远端状态：原路径仍在且回收站无此条目，上次移入未生效' }
      } else if (res.state === 'conflict') {
        patch = { status: 'conflict', reason: '已核对远端状态：原路径与回收站均存在同名项，请人工核查' }
      } else {
        patch = { status: 'missing', reason: '已核对远端状态：原路径与回收站均未找到该条目' }
      }
      const updated = await this.deps.store.update(record.id, patch)
      this.deps.onRecordUpdated?.(updated)
      return updated
    }

    if (record.kind === 'file-edit') {
      const cur = await lstatOrNull(fs, record.path)
      let patch: Partial<UndoRecordSummary>
      if (!cur) {
        patch = record.created
          ? { status: 'failed', reason: '已核对远端状态：文件未创建' }
          : { status: 'missing', reason: '已核对远端状态：远端文件已不存在' }
      } else {
        const loaded = await readExactRegularFile(fs, record.path)
        if (record.beforeRevision && loaded.revision === record.beforeRevision) {
          patch = { status: 'failed', reason: '已核对远端状态：文件内容与修改前一致，上次写入未生效' }
        } else if (record.afterRevision && loaded.revision === record.afterRevision) {
          patch = { status: 'available', reason: '已核对远端状态：版本一致，可安全恢复' }
        } else if (!record.afterRevision) {
          // Write occurred during disconnect before afterRevision was recorded; bind current revision after check or mark conflict.
          patch = { status: 'conflict', reason: '已核对远端状态：文件内容与修改前不同且缺少写后校验摘要，请人工核查后再决定' }
        } else {
          patch = { status: 'conflict', reason: '已核对远端状态：远端文件已被外部修改，已停止自动恢复' }
        }
      }
      const updated = await this.deps.store.update(record.id, patch)
      this.deps.onRecordUpdated?.(updated)
      return updated
    }

    return record
  }

  private async verifyPreRestoreState(fs: RemoteFiles, record: UndoRecordSummary): Promise<void> {
    if (record.kind === 'file-edit') {
      await assertCanonicalParent(fs, record.path)
      const stat = await lstatOrNull(fs, record.path)
      if (!stat) {
        throw new Error('远端目标文件已不存在，已停止恢复以防误操作')
      }
      const loaded = await readExactRegularFile(fs, record.path)
      if (!record.afterRevision || loaded.revision !== record.afterRevision) {
        throw new Error('远端文件在操作后已被修改，已停止恢复以防覆盖后续变更')
      }
      return
    }
    if (record.kind === 'trash') {
      if (!record.trashDir || !record.trashPath) throw new Error('回收站条目元数据不完整')
      const trashed = await lstatOrNull(fs, record.trashPath)
      if (!trashed) {
        await this.deps.store.update(record.id, { status: 'missing', reason: '远程回收站中的条目已丢失或被手动清理' })
        throw new Error('远程回收站中的条目已丢失或被手动清理')
      }
      await assertCanonicalParent(fs, record.path)
      if (await lstatOrNull(fs, record.path)) {
        throw new Error('原路径已存在同名文件或目录，已停止恢复以防覆盖')
      }
      return
    }
    if (record.kind === 'mkdir') {
      await assertCanonicalParent(fs, record.path)
      const stat = await lstatOrNull(fs, record.path)
      if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) {
        throw new Error('目录已不存在或类型已变更，已停止回滚')
      }
      const canonical = await sftpCall<string>(done => fs.sftp.realpath(record.path, done))
      if (canonical !== record.path) throw new Error('目录路径含符号链接，已停止回滚')
      const children = await sftpCall<FileEntryWithStats[]>(done => fs.sftp.readdir(record.path, done))
      if (children.some(item => item.filename !== '.' && item.filename !== '..')) {
        throw new Error('目录中已有后来新增的内容，已停止回滚以防误删')
      }
      return
    }
    if (record.kind === 'rename') {
      if (!record.targetPath) throw new Error('缺少重命名目标路径')
      await assertCanonicalParent(fs, record.path)
      await assertCanonicalParent(fs, record.targetPath)
      const cur = await lstatOrNull(fs, record.targetPath)
      if (!cur) throw new Error('重命名后的目标已不存在，无法回滚')
      if (record.entryType === 'file' && record.beforeRevision) {
        const loaded = await readExactRegularFile(fs, record.targetPath)
        if (loaded.revision !== record.beforeRevision) {
          throw new Error('文件在重命名后已被修改，已停止回滚')
        }
      }
      if (await lstatOrNull(fs, record.path)) {
        throw new Error('原路径已存在同名文件或目录，已停止回滚以防覆盖')
      }
      return
    }
    if (record.kind === 'chmod') {
      if (record.beforeMode === undefined) throw new Error('缺少原始权限记录')
      await assertCanonicalParent(fs, record.path)
      const cur = await lstatOrNull(fs, record.path)
      if (!cur || cur.isSymbolicLink()) throw new Error('目标不存在或已变为符号链接，已停止恢复权限')
      if (record.afterMode !== undefined && (cur.mode & 0o7777) !== record.afterMode) {
        throw new Error('文件权限在操作后已被外部修改，已停止恢复以防覆盖')
      }
    }
  }

  private describeRestoreApproval(record: UndoRecordSummary): { command: string; reason: string; risk: 'caution' | 'danger' } {
    const baseRisk: 'caution' | 'danger' = record.host?.production ? 'danger' : 'caution'
    if (record.kind === 'file-edit' && record.created) {
      return {
        command: `restore [id=${record.id.slice(0, 8)}] move-to-trash ${record.path}`,
        reason: `撤销新建文件：将 ${record.path} 移入远程回收站（不会直接永久删除），并核验版本未变更。`,
        risk: baseRisk,
      }
    }
    if (record.kind === 'file-edit') {
      return {
        command: `restore [id=${record.id.slice(0, 8)}] ${record.path}`,
        reason: `从加密快照恢复 ${record.path} 为修改前的原件（写前将再次核对远端版本）。`,
        risk: baseRisk,
      }
    }
    if (record.kind === 'trash') {
      return {
        command: `restore-trash [id=${record.id.slice(0, 8)}] ${record.path}`,
        reason: `从远程回收站恢复 ${record.path}（若原路径已存在同名项将停止，不覆盖）。`,
        risk: baseRisk,
      }
    }
    if (record.kind === 'mkdir') {
      return {
        command: `undo-mkdir [id=${record.id.slice(0, 8)}] ${record.path}`,
        reason: `回滚新建空目录 ${record.path}（仅在目录仍为空时移除，防止带走新增文件）。`,
        risk: baseRisk,
      }
    }
    if (record.kind === 'rename') {
      return {
        command: `undo-rename [id=${record.id.slice(0, 8)}] ${record.targetPath} → ${record.path}`,
        reason: `将 ${record.targetPath} 重命名回原路径 ${record.path}（不覆盖已有文件）。`,
        risk: baseRisk,
      }
    }
    const modeOctal = (record.beforeMode ?? 0).toString(8).padStart(3, '0')
    return {
      command: `undo-chmod [id=${record.id.slice(0, 8)}] ${record.path} ${modeOctal}`,
      reason: `将 ${record.path} 的权限恢复为 ${modeOctal}。`,
      risk: baseRisk,
    }
  }

  /** Restore an undoable record in the main process with strict host verification, version checks, and human approval. */
  async restore(recordId: string, opts?: { sessionId?: string }): Promise<UndoRecordSummary> {
    if (this.deps.isLocked?.()) throw new Error('界面已锁定，无法发起恢复')
    if (this.deps.store.isInFlight(recordId)) {
      throw new Error('该恢复任务正在进行中，请勿重复点击')
    }
    this.deps.store.markInFlight(recordId)
    try {
      let record = this.deps.store.get(recordId)
      if (!record) throw new Error('快照或恢复记录已失效，请刷新列表')

      if (record.status === 'expired') {
        throw new Error(record.reason || '本地快照已超过保留策略并自动清理，不可恢复')
      }
      if (record.status === 'restored') {
        throw new Error('该操作已经恢复过，不能重复恢复')
      }
      if (record.status === 'purged') {
        throw new Error('该回收站条目已彻底删除，不可恢复')
      }
      if (record.status === 'failed') {
        throw new Error('原操作未成功完成，无法恢复')
      }
      if (record.status === 'preparing') {
        throw new Error('原操作尚未完成，请稍后或核对远端状态')
      }
      if (record.status === 'missing') {
        throw new Error(record.reason || '恢复所需的远端或本地条目已丢失')
      }
      if (record.status === 'conflict') {
        throw new Error(record.reason || '远端状态存在冲突，已停止自动恢复')
      }
      const hostIdentity = record.host
      if (!hostIdentity) throw new Error('恢复记录缺少可核验的主机身份')

      if (record.status === 'unverified') {
        record = await this.verifyRecord(record.id, opts?.sessionId)
        if (record.status !== 'available') {
          throw new Error(record.reason || '核对远端状态后确认当前无法自动恢复')
        }
      }

      const session = this.resolveVerifiedSession(record.host ?? hostIdentity, opts?.sessionId)
      const fs = await session.files()

      // Pre-approval verification: check remote version / presence / non-overwrite BEFORE showing approval card.
      const startedAt = this.now()
      const restoreAudit = this.deps.recordAudit({
        method: 'LOCAL',
        path: '/undo/restore',
        tool: 'undo_restore',
        summary: `恢复 ${record.path}`,
        sessionId: session.sessionId,
        hostId: session.host.hostId,
        hostName: session.host.hostName,
        source: 'user',
        status: 'pending',
        backupId: record.id,
        undoKind: record.kind,
        relatedAuditId: record.auditId,
        targetPath: record.path,
      })

      try {
        await this.verifyPreRestoreState(fs, record)
      } catch (err) {
        const msg = this.safeError(err)
        this.deps.updateAudit(restoreAudit.id, { status: 'error', detail: msg, durationMs: this.now() - startedAt })
        throw err
      }

      const preview = this.describeRestoreApproval(record)
      const approved = await this.deps.requestApproval({
        id: restoreAudit.id,
        sessionId: session.sessionId,
        hostName: session.host.hostName,
        hostUser: session.host.user,
        hostAddress: parseTargetHost(session.host.target),
        production: session.host.production === true,
        tool: 'undo_restore',
        command: preview.command,
        reason: productionApprovalReason(session.host.production, preview.reason) || preview.reason,
        risk: preview.risk,
        source: 'user',
        recoverability: record.kind === 'file-edit' && record.created ? 'trash' : 'irreversible',
        createdAt: this.now(),
      })

      if (!approved || this.deps.isLocked?.()) {
        const status = this.deps.isLocked?.() ? 'cancelled' : 'denied'
        this.deps.updateAudit(restoreAudit.id, {
          status,
          detail: status === 'cancelled' ? '界面已锁定，恢复已取消' : '用户拒绝或取消了恢复审批',
          durationMs: this.now() - startedAt,
        })
        throw new Error(status === 'cancelled' ? '界面已锁定，恢复已取消' : '恢复操作未获用户批准')
      }

      // Post-approval re-verification: exact same connected session + remote state unchanged during approval.
      const currentSession = this.deps.getSession(session.sessionId)
      if (!currentSession || currentSession !== session || !currentSession.isConnected()) {
        this.deps.updateAudit(restoreAudit.id, {
          status: 'error',
          detail: '审批期间会话已断开或切换，恢复已中止',
          durationMs: this.now() - startedAt,
        })
        throw new Error('审批期间会话已断开或切换，恢复已中止')
      }

      try {
        const activeFs = await currentSession.files()
        await this.verifyPreRestoreState(activeFs, record)

        if (record.kind === 'file-edit') {
          if (record.created) {
            // Undoing a newly created file MUST NOT permanently delete it — move to remote trash instead!
            const trashPlan = await planMoveToTrash(activeFs, record.path, {
              directory: false,
              recursive: false,
              now: this.now(),
            })
            await executeMoveToTrash(activeFs, record.path, trashPlan)
            const trashRecord = await this.deps.store.prepare({
              auditId: restoreAudit.id,
              kind: 'trash',
              source: 'user',
              sessionId: currentSession.sessionId,
              host: currentSession.host,
              hostName: currentSession.host.hostName,
              path: record.path,
              created: false,
              trashDir: trashPlan.trashDir,
              trashPath: trashPlan.trashPath,
              entryType: trashPlan.entryType,
              recursive: false,
              itemCount: 1,
              beforeSize: trashPlan.size,
              beforeMode: trashPlan.mode,
            })
            const readyTrash = await this.deps.store.update(trashRecord.id, { status: 'available' })
            this.deps.onRecordUpdated?.(readyTrash)
          } else {
            const originalBytes = await this.deps.store.readPayload(record.id)
            await writeExactRegularFile(activeFs, record.path, originalBytes, record.afterRevision)
            const verified = await readExactRegularFile(activeFs, record.path)
            if (record.beforeRevision && verified.revision !== record.beforeRevision) {
              throw new Error('恢复后校验失败，请手动核对远端文件')
            }
          }
          const updated = await this.deps.store.update(
            record.id,
            { status: 'restored', restoreAuditId: restoreAudit.id, reason: '已恢复至操作前状态' },
            { deleteBlob: true },
          )
          this.deps.updateAudit(restoreAudit.id, { status: 'ok', durationMs: this.now() - startedAt })
          this.deps.onRecordUpdated?.(updated)
          return updated
        }

        if (record.kind === 'trash') {
          await restoreFromTrash(activeFs, record.path, record.trashDir!, record.trashPath!, record.linkTarget)
          const updated = await this.deps.store.update(record.id, {
            status: 'restored',
            restoreAuditId: restoreAudit.id,
            reason: '已从远程回收站恢复',
          })
          this.deps.updateAudit(restoreAudit.id, { status: 'ok', durationMs: this.now() - startedAt })
          this.deps.onRecordUpdated?.(updated)
          return updated
        }

        if (record.kind === 'mkdir') {
          await sftpCall(done => activeFs.sftp.rmdir(record.path, done))
          const updated = await this.deps.store.update(record.id, {
            status: 'restored',
            restoreAuditId: restoreAudit.id,
            reason: '已回滚空目录创建',
          })
          this.deps.updateAudit(restoreAudit.id, { status: 'ok', durationMs: this.now() - startedAt })
          this.deps.onRecordUpdated?.(updated)
          return updated
        }

        if (record.kind === 'rename') {
          await activeFs.renameNew(record.targetPath!, record.path)
          const updated = await this.deps.store.update(record.id, {
            status: 'restored',
            restoreAuditId: restoreAudit.id,
            reason: '已恢复原路径名称',
          })
          this.deps.updateAudit(restoreAudit.id, { status: 'ok', durationMs: this.now() - startedAt })
          this.deps.onRecordUpdated?.(updated)
          return updated
        }

        if (record.kind === 'chmod') {
          await activeFs.change({ op: 'chmod', path: record.path, mode: record.beforeMode! })
          const updated = await this.deps.store.update(record.id, {
            status: 'restored',
            restoreAuditId: restoreAudit.id,
            reason: '已恢复原始文件权限',
          })
          this.deps.updateAudit(restoreAudit.id, { status: 'ok', durationMs: this.now() - startedAt })
          this.deps.onRecordUpdated?.(updated)
          return updated
        }

        throw new Error('不支持恢复此操作类型')
      } catch (err) {
        const msg = this.safeError(err)
        this.deps.updateAudit(restoreAudit.id, { status: 'error', detail: msg, durationMs: this.now() - startedAt })
        throw err
      }
    } finally {
      this.deps.store.clearInFlight(recordId)
    }
  }

  /** Permanently purge a validated remote trash record by opaque ID only, after dedicated danger approval. */
  async purgeTrash(recordId: string, opts?: { sessionId?: string }): Promise<UndoRecordSummary> {
    if (this.deps.isLocked?.()) throw new Error('界面已锁定，无法清理回收站')
    if (this.deps.store.isInFlight(recordId)) {
      throw new Error('该条目正在处理中，请勿重复点击')
    }
    this.deps.store.markInFlight(recordId)
    try {
      const record = this.deps.store.get(recordId)
      if (!record || record.kind !== 'trash') {
        throw new Error('找不到对应的远程回收站条目')
      }
      if (!isPurgeableTrash(record) || !record.trashDir || !record.trashPath) {
        throw new Error('该回收站条目当前状态不允许彻底删除')
      }
      if (!record.host) throw new Error('回收站条目缺少主机身份信息')

      const session = this.resolveVerifiedSession(record.host, opts?.sessionId)
      const fs = await session.files()
      const existingTrash = await lstatOrNull(fs, record.trashPath)
      if (!existingTrash) {
        const missing = await this.deps.store.update(record.id, {
          status: 'missing',
          reason: '远程回收站中的条目已丢失或被手动清理',
        })
        this.deps.onRecordUpdated?.(missing)
        throw new Error('远程回收站中的条目已丢失或被手动清理')
      }
      const startedAt = this.now()

      const purgeAudit = this.deps.recordAudit({
        method: 'LOCAL',
        path: '/trash/purge',
        tool: 'trash_purge',
        summary: `彻底删除回收站条目 ${record.path}`,
        sessionId: session.sessionId,
        hostId: session.host.hostId,
        hostName: session.host.hostName,
        source: 'user',
        status: 'pending',
        backupId: record.id,
        undoKind: 'trash',
        relatedAuditId: record.auditId,
        targetPath: record.path,
      })

      const approved = await this.deps.requestApproval({
        id: purgeAudit.id,
        sessionId: session.sessionId,
        hostName: session.host.hostName,
        hostUser: session.host.user,
        hostAddress: parseTargetHost(session.host.target),
        production: session.host.production === true,
        tool: 'trash_purge',
        command: `purge-trash [id=${record.id.slice(0, 8)}] ${record.trashPath}`,
        reason: productionApprovalReason(
          session.host.production,
          `彻底删除远程回收站中的 ${record.path}（隔离路径：${record.trashPath}）。此操作不可恢复。`,
        ) || `彻底删除远程回收站中的 ${record.path}。此操作不可恢复。`,
        risk: 'danger',
        source: 'user',
        recoverability: 'irreversible',
        createdAt: this.now(),
      })

      if (!approved || this.deps.isLocked?.()) {
        const status = this.deps.isLocked?.() ? 'cancelled' : 'denied'
        this.deps.updateAudit(purgeAudit.id, {
          status,
          detail: status === 'cancelled' ? '界面已锁定，清理已取消' : '用户拒绝或取消了彻底删除审批',
          durationMs: this.now() - startedAt,
        })
        throw new Error(status === 'cancelled' ? '界面已锁定，清理已取消' : '彻底删除未获用户批准')
      }

      const currentSession = this.deps.getSession(session.sessionId)
      if (!currentSession || currentSession !== session || !currentSession.isConnected()) {
        this.deps.updateAudit(purgeAudit.id, {
          status: 'error',
          detail: '审批期间会话已断开或切换，清理已中止',
          durationMs: this.now() - startedAt,
        })
        throw new Error('审批期间会话已断开或切换，清理已中止')
      }

      try {
        await purgeFromTrash(await currentSession.files(), record.trashDir, record.trashPath)
        const updated = await this.deps.store.update(record.id, {
          status: 'purged',
          purgeAuditId: purgeAudit.id,
          reason: '已由用户单独审批彻底删除，不可恢复',
        })
        this.deps.updateAudit(purgeAudit.id, { status: 'ok', durationMs: this.now() - startedAt })
        this.deps.onRecordUpdated?.(updated)
        return updated
      } catch (err) {
        if (err instanceof TrashError && err.code === 'missing') {
          const updated = await this.deps.store.update(record.id, {
            status: 'missing',
            reason: err.message,
          })
          this.deps.onRecordUpdated?.(updated)
        }
        const msg = this.safeError(err)
        this.deps.updateAudit(purgeAudit.id, { status: 'error', detail: msg, durationMs: this.now() - startedAt })
        throw err
      }
    } finally {
      this.deps.store.clearInFlight(recordId)
    }
  }
}
