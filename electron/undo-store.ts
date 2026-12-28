import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { chmod, lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { SecretCipher } from './credential-store'
import {
  DEFAULT_UNDO_RETENTION,
  normalizeRetentionPolicy,
  sanitizeBackupSummary,
  type UndoCleanupResult,
  type UndoRecordSummary,
  type UndoRetentionPolicy,
  type UndoRetentionPreview,
  type UndoStoreSummary,
} from '../src/core/file-backups'

const execFileAsync = promisify(execFile)

const MAGIC = Buffer.from('ASUN', 'ascii')
const FORMAT_VERSION = 1
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32
const DAY_MS = 86_400_000
const MAX_HISTORY_RECORDS = 500
const OPAQUE_ID = /^[A-Za-z0-9_-]{8,96}$/

export interface AclGuard {
  enforceDirectory(dir: string): Promise<void>
  enforceFile(file: string): Promise<void>
  verifyPrivate(path: string): Promise<void>
}

interface WindowsIdentity {
  user: string
  sid: string
}

let cachedWinIdentity: Promise<WindowsIdentity> | undefined

async function getWindowsIdentity(): Promise<WindowsIdentity> {
  if (!cachedWinIdentity) {
    cachedWinIdentity = (async () => {
      const { stdout } = await execFileAsync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], {
        windowsHide: true,
        timeout: 8000,
      })
      const line = stdout.trim().split(/\r?\n/).find(Boolean) ?? ''
      const match = /^"([^"]+)","([^"]+)"$/.exec(line.trim())
      if (!match || !match[1] || !/^S-1-\d+(?:-\d+)+$/.test(match[2])) {
        throw new Error('无法解析当前 Windows 用户身份，已中止操作')
      }
      return { user: match[1].trim(), sid: match[2].trim() }
    })().catch(err => {
      cachedWinIdentity = undefined
      throw err
    })
  }
  return cachedWinIdentity
}

interface IcaclsEntry {
  principal: string
  perms: string
  deny: boolean
}

function parseIcaclsEntries(output: string, targetPath: string): IcaclsEntry[] {
  const lines = output.split(/\r?\n/)
  const entries: IcaclsEntry[] = []
  const normalizedTarget = targetPath.toLowerCase()
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (!raw.trim()) {
      if (entries.length > 0) break
      continue
    }
    if (entries.length > 0 && !/^\s/.test(raw)) break
    let entry = raw
    if (entries.length === 0) {
      if (entry.toLowerCase().startsWith(normalizedTarget + ' ')) {
        entry = entry.slice(targetPath.length + 1)
      } else {
        const quotedPrefix = `"${targetPath}" `
        if (entry.toLowerCase().startsWith(quotedPrefix.toLowerCase())) {
          entry = entry.slice(quotedPrefix.length)
        }
      }
    }
    entry = entry.trim()
    const colon = entry.indexOf(':')
    if (colon <= 0) continue
    const principal = entry.slice(0, colon).trim()
    const perms = entry.slice(colon + 1).trim()
    if (!principal || !perms) continue
    entries.push({ principal, perms, deny: /\(N\)|DENY/i.test(perms) })
  }
  return entries
}

export function parseIcaclsPrincipals(output: string, targetPath: string): string[] {
  const entries = parseIcaclsEntries(output, targetPath)
  if (entries.some(e => e.deny)) return ['__DENY_OR_INVALID__']
  return entries.map(e => e.principal)
}

function isWindowsIdentityPrincipal(principal: string, identity: WindowsIdentity): boolean {
  const lower = principal.toLowerCase()
  const expectedUser = identity.user.toLowerCase()
  const expectedSid = identity.sid.toLowerCase()
  const shortUser = expectedUser.includes('\\') ? expectedUser.split('\\').pop()! : expectedUser
  return lower === expectedUser || lower === expectedSid || lower === shortUser
}

async function assertNoReparseOrSymlink(targetPath: string) {
  const abs = resolve(targetPath)
  const info = await lstat(abs)
  if (info.isSymbolicLink()) {
    throw new Error('拒绝使用符号链接或重解析点作为本地快照路径')
  }
  const real = realpathSync.native(abs)
  const parentDir = dirname(abs)
  const expected = parentDir === abs ? real : join(realpathSync.native(parentDir), basename(abs))
  const same = process.platform === 'win32'
    ? real.toLowerCase() === expected.toLowerCase()
    : real === expected
  if (!same) {
    throw new Error('检测到不安全的目录重解析点或路径重定向，已中止操作')
  }
  return info
}

export function createDefaultAclGuard(): AclGuard {
  if (process.platform === 'win32') {
    const verifyPrivate = async (targetPath: string) => {
      await assertNoReparseOrSymlink(targetPath)
      const identity = await getWindowsIdentity()
      const canonical = realpathSync.native(resolve(targetPath))
      const { stdout } = await execFileAsync('icacls.exe', [canonical], {
        windowsHide: true,
        timeout: 8000,
      })
      const principals = parseIcaclsPrincipals(stdout, canonical)
      if (!principals.length) {
        throw new Error('无法验证本地快照目录的 Windows 访问控制权限')
      }
      for (const principal of principals) {
        if (!isWindowsIdentityPrincipal(principal, identity)) {
          throw new Error('本地快照目录权限包含其他账户，已拒绝写入或读取')
        }
      }
    }
    const enforceWindowsPrivate = async (targetPath: string, grantPerm: string) => {
      await assertNoReparseOrSymlink(targetPath)
      const canonical = realpathSync.native(resolve(targetPath))
      const identity = await getWindowsIdentity()
      await execFileAsync(
        'icacls.exe',
        [canonical, '/inheritance:r', '/grant:r', `*${identity.sid}:${grantPerm}`],
        { windowsHide: true, timeout: 8000 },
      )
      // Elevated accounts (e.g. Windows CI runners) may inherit materialized explicit ACEs
      // such as BUILTIN\Administrators or NT AUTHORITY\SYSTEM via CREATOR OWNER; strip any
      // explicit principal other than the current user before fail-closed verification.
      const { stdout } = await execFileAsync('icacls.exe', [canonical], {
        windowsHide: true,
        timeout: 8000,
      })
      const otherPrincipals = [...new Set(
        parseIcaclsEntries(stdout, canonical)
          .map(e => e.principal)
          .filter(p => !isWindowsIdentityPrincipal(p, identity)),
      )]
      if (otherPrincipals.length > 0) {
        const removeArgs = [canonical]
        for (const principal of otherPrincipals) {
          removeArgs.push('/remove', /^S-1-\d+/i.test(principal) ? `*${principal}` : principal)
        }
        await execFileAsync('icacls.exe', removeArgs, {
          windowsHide: true,
          timeout: 8000,
        })
      }
      await verifyPrivate(canonical)
    }
    return {
      enforceDirectory: (dir: string) => enforceWindowsPrivate(dir, '(OI)(CI)F'),
      enforceFile: (file: string) => enforceWindowsPrivate(file, 'F'),
      verifyPrivate,
    }
  }

  const verifyPrivate = async (targetPath: string) => {
    const info = await assertNoReparseOrSymlink(targetPath)
    if ((info.mode & 0o077) !== 0) {
      throw new Error('本地快照路径权限过于宽松，已拒绝操作')
    }
    if (typeof process.getuid === 'function' && info.uid !== process.getuid()) {
      throw new Error('本地快照路径所有者不匹配，已拒绝操作')
    }
  }
  return {
    async enforceDirectory(dir: string) {
      const abs = resolve(dir)
      await assertNoReparseOrSymlink(abs)
      await chmod(abs, 0o700)
      await verifyPrivate(abs)
    },
    async enforceFile(file: string) {
      const abs = resolve(file)
      await assertNoReparseOrSymlink(abs)
      await chmod(abs, 0o600)
      await verifyPrivate(abs)
    },
    verifyPrivate,
  }
}

export function encryptEnvelope(key: Buffer, plaintext: Buffer, aad: string): Buffer {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(aad, 'utf8'))
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  return Buffer.concat([MAGIC, Buffer.from([FORMAT_VERSION]), iv, tag, encrypted])
}

export function decryptEnvelope(key: Buffer, data: Buffer, aad: string): Buffer {
  const headerSize = MAGIC.length + 1 + IV_BYTES + TAG_BYTES
  if (data.length < headerSize) throw new Error('加密快照数据已损坏或不完整')
  if (!data.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('加密快照格式无效')
  if (data[MAGIC.length] !== FORMAT_VERSION) throw new Error('不支持的快照格式版本')
  const ivStart = MAGIC.length + 1
  const tagStart = ivStart + IV_BYTES
  const bodyStart = tagStart + TAG_BYTES
  const iv = data.subarray(ivStart, tagStart)
  const tag = data.subarray(tagStart, bodyStart)
  const body = data.subarray(bodyStart)
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAAD(Buffer.from(aad, 'utf8'))
  decipher.setAuthTag(tag)
  try {
    return Buffer.concat([decipher.update(body), decipher.final()])
  } catch {
    throw new Error('无法解密快照：加密材料不可用或文件已损坏')
  }
}

interface PersistedIndex {
  version: 1
  retention: UndoRetentionPolicy
  lastCleanup?: UndoCleanupResult
  records: UndoRecordSummary[]
}

export interface UndoStoreOptions {
  dir: string
  cipher: SecretCipher
  now?: () => number
  acl?: AclGuard
  retention?: Partial<UndoRetentionPolicy>
}

/** Main-process encrypted persistent storage for pre-edit file snapshots and remote trash metadata.
 * - Never writes plaintext to main files or temporary files.
 * - Uses opaque UUID filenames inside a private subdirectory with verified OS ACLs.
 * - Fails closed when OS encryption or ACL verification is unavailable. */
export class UndoStore {
  readonly dir: string
  readonly blobsDir: string
  private readonly keyPath: string
  private readonly indexPath: string
  private readonly cipher: SecretCipher
  private readonly now: () => number
  private readonly acl: AclGuard
  private masterKey: Buffer | null = null
  private records: UndoRecordSummary[] = []
  private retention: UndoRetentionPolicy
  private lastCleanup?: UndoCleanupResult
  private loaded = false
  private storageError = ''
  private inFlight = new Set<string>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(opts: UndoStoreOptions) {
    if (!opts.dir || opts.dir.includes('\0')) throw new Error('无效的快照存储目录')
    this.dir = resolve(opts.dir)
    this.blobsDir = join(this.dir, 'blobs')
    this.keyPath = join(this.dir, 'master.key')
    this.indexPath = join(this.dir, 'index.enc')
    this.cipher = opts.cipher
    this.now = opts.now ?? (() => Date.now())
    this.acl = opts.acl ?? createDefaultAclGuard()
    this.retention = normalizeRetentionPolicy(opts.retention, DEFAULT_UNDO_RETENTION)
  }

  private ordered<T>(fn: () => Promise<T>): Promise<T> {
    const work = this.queue.then(fn, fn)
    this.queue = work.catch(() => {})
    return work
  }

  private assertOpaqueId(id: string) {
    if (typeof id !== 'string' || !OPAQUE_ID.test(id)) {
      throw new Error('无效的快照标识')
    }
  }

  private blobPath(id: string): string {
    this.assertOpaqueId(id)
    const candidate = resolve(this.blobsDir, id + '.enc')
    const rel = relative(this.blobsDir, candidate)
    if (!rel || rel.startsWith('..') || rel.includes(sep) || rel.includes('/') || rel.includes('\\')) {
      throw new Error('快照路径越界，已拒绝访问')
    }
    return candidate
  }

  private async ensureDirectories(enforce = false) {
    // Reject if the parent directory itself was swapped to a symlink/junction.
    const parent = dirname(this.dir)
    await mkdir(parent, { recursive: true })
    await assertNoReparseOrSymlink(parent)
    const existsDir = await lstat(this.dir).catch(e => {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    })
    if (existsDir) {
      if (!existsDir.isDirectory() || existsDir.isSymbolicLink()) {
        throw new Error('快照存储目录被替换为符号链接或非目录，已拒绝访问')
      }
    } else {
      await mkdir(this.dir, { mode: 0o700 })
      enforce = true
    }
    if (enforce) await this.acl.enforceDirectory(this.dir)
    else await this.acl.verifyPrivate(this.dir)

    const existsBlobs = await lstat(this.blobsDir).catch(e => {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    })
    if (existsBlobs) {
      if (!existsBlobs.isDirectory() || existsBlobs.isSymbolicLink()) {
        throw new Error('快照数据目录被替换为符号链接或非目录，已拒绝访问')
      }
    } else {
      await mkdir(this.blobsDir, { mode: 0o700 })
      enforce = true
    }
    if (enforce) await this.acl.enforceDirectory(this.blobsDir)
    else await this.acl.verifyPrivate(this.blobsDir)
  }

  private async writeAtomic(targetPath: string, content: Buffer | string) {
    const dir = dirname(targetPath)
    const tmp = join(dir, '.' + randomUUID() + '.tmp')
    try {
      await writeFile(tmp, content, { flag: 'wx', mode: 0o600 })
      await this.acl.enforceFile(tmp)
      await rename(tmp, targetPath)
      await this.acl.verifyPrivate(targetPath)
    } finally {
      await rm(tmp, { force: true }).catch(() => {})
    }
  }

  private async ensureMasterKey(createIfMissing: boolean): Promise<Buffer> {
    if (!this.cipher.available()) {
      throw new Error('系统安全存储不可用，无法加密保存或读取恢复快照')
    }
    if (this.masterKey) return this.masterKey
    try {
      await this.acl.verifyPrivate(this.keyPath)
      const raw = JSON.parse(await readFile(this.keyPath, 'utf8')) as { v?: number; wrapped?: string }
      if (raw?.v !== 1 || typeof raw.wrapped !== 'string' || !raw.wrapped) {
        throw new Error('快照主密钥文件已损坏')
      }
      const keyBuf = Buffer.from(this.cipher.decrypt(raw.wrapped), 'base64')
      if (keyBuf.length !== KEY_BYTES) throw new Error('快照主密钥长度无效')
      this.masterKey = keyBuf
      return keyBuf
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new Error('无法读取或解密快照主密钥，请检查系统安全存储状态')
      }
      if (!createIfMissing) {
        throw new Error('缺少快照主密钥，无法读取历史加密快照')
      }
      const fresh = randomBytes(KEY_BYTES)
      const wrapped = this.cipher.encrypt(fresh.toString('base64'))
      await this.writeAtomic(this.keyPath, JSON.stringify({ v: 1, wrapped }))
      this.masterKey = fresh
      return fresh
    }
  }

  private async cleanupOrphanTemps() {
    for (const dir of [this.dir, this.blobsDir]) {
      const entries = await readdir(dir).catch(() => [])
      for (const name of entries) {
        if (/^\.[0-9a-f-]{36}\.tmp$/i.test(name)) {
          await rm(join(dir, name), { force: true }).catch(() => {})
        }
      }
    }
  }

  private async persistIndex() {
    const key = await this.ensureMasterKey(true)
    const payload: PersistedIndex = {
      version: 1,
      retention: this.retention,
      lastCleanup: this.lastCleanup,
      records: this.records.slice(0, MAX_HISTORY_RECORDS).map(sanitizeBackupSummary),
    }
    const encrypted = encryptEnvelope(key, Buffer.from(JSON.stringify(payload), 'utf8'), 'astrashell:undo:index:v1')
    await this.writeAtomic(this.indexPath, encrypted)
  }

  private async loadInternal() {
    if (this.loaded) return
    this.storageError = ''
    try {
      const dirExists = await lstat(this.dir).catch(e => {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw e
      })
      if (!dirExists) {
        this.loaded = true
        return
      }
      await this.ensureDirectories(false)
      await this.cleanupOrphanTemps()
      const indexStat = await lstat(this.indexPath).catch(e => {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw e
      })
      if (!indexStat) {
        this.loaded = true
        return
      }
      await this.acl.verifyPrivate(this.indexPath)
      const key = await this.ensureMasterKey(false)
      const raw = await readFile(this.indexPath)
      const decrypted = decryptEnvelope(key, raw, 'astrashell:undo:index:v1')
      const parsed = JSON.parse(decrypted.toString('utf8')) as Partial<PersistedIndex>
      if (parsed?.version !== 1 || !Array.isArray(parsed.records)) {
        throw new Error('快照索引格式无效或已损坏')
      }
      this.retention = normalizeRetentionPolicy(parsed.retention, this.retention)
      this.lastCleanup = parsed.lastCleanup
      this.records = parsed.records
        .filter(item => item && typeof item.id === 'string' && OPAQUE_ID.test(item.id) && typeof item.path === 'string')
        .map(sanitizeBackupSummary)
      // Any record left in "preparing" after an abrupt crash has an unverified remote outcome.
      let changed = false
      for (const rec of this.records) {
        if (rec.status === 'preparing') {
          rec.status = 'unverified'
          rec.reason = '上次操作未完成确认（可能因异常退出），重连后需核对远端状态'
          rec.updatedAt = this.now()
          changed = true
        }
      }
      const cleanup = await this.pruneInternal()
      if (changed || cleanup.prunedCount > 0) {
        await this.persistIndex()
      }
      this.loaded = true
    } catch (err) {
      this.storageError = err instanceof Error ? err.message : String(err)
      this.loaded = true
    }
  }

  /** Load persisted records from disk on startup. Never throws on unreadable history so app startup stays safe. */
  async load(): Promise<UndoStoreSummary> {
    return this.ordered(async () => {
      await this.loadInternal()
      return this.summary()
    })
  }

  summary(): UndoStoreSummary {
    const activeSnapshots = this.records.filter(
      r => r.kind === 'file-edit' && (r.status === 'available' || r.status === 'conflict' || r.status === 'unverified'),
    ).length
    const trashItems = this.records.filter(
      r => r.kind === 'trash' && (r.status === 'available' || r.status === 'unverified' || r.status === 'conflict'),
    ).length
    return {
      retention: { ...this.retention },
      lastCleanup: this.lastCleanup ? { ...this.lastCleanup } : undefined,
      activeSnapshots,
      trashItems,
      encryptionAvailable: this.cipher.available(),
      storageError: this.storageError || undefined,
    }
  }

  list(): UndoRecordSummary[] {
    return this.records.map(sanitizeBackupSummary)
  }

  get(id: string): UndoRecordSummary | undefined {
    if (!OPAQUE_ID.test(id)) return undefined
    const found = this.records.find(r => r.id === id)
    return found ? sanitizeBackupSummary(found) : undefined
  }

  markInFlight(id: string) {
    this.inFlight.add(id)
  }

  clearInFlight(id: string) {
    this.inFlight.delete(id)
  }

  isInFlight(id: string): boolean {
    return this.inFlight.has(id)
  }

  previewRetention(nextPatch: Partial<UndoRetentionPolicy>): UndoRetentionPreview {
    const next = normalizeRetentionPolicy(nextPatch, this.retention)
    const now = this.now()
    const cutoff = now - next.maxAgeDays * DAY_MS
    let byAge = 0
    let byLimit = 0
    const remaining: UndoRecordSummary[] = []
    for (const rec of this.records) {
      if (rec.kind !== 'file-edit') continue
      if (rec.status !== 'available' && rec.status !== 'conflict' && rec.status !== 'unverified') continue
      if (this.inFlight.has(rec.id)) continue
      if (rec.time < cutoff) {
        byAge++
      } else {
        remaining.push(rec)
      }
    }
    remaining.sort((a, b) => b.time - a.time)
    if (remaining.length > next.maxSnapshots) {
      byLimit = remaining.length - next.maxSnapshots
    }
    return { wouldPrune: byAge + byLimit, byAge, byLimit }
  }

  private async pruneInternal(): Promise<UndoCleanupResult> {
    const now = this.now()
    const cutoff = now - this.retention.maxAgeDays * DAY_MS
    let prunedByAge = 0
    let prunedByLimit = 0
    const candidates: UndoRecordSummary[] = []

    for (const rec of this.records) {
      if (rec.kind !== 'file-edit') continue
      if (rec.status === 'preparing' || this.inFlight.has(rec.id)) continue
      if (rec.status !== 'available' && rec.status !== 'conflict' && rec.status !== 'unverified') continue
      if (rec.time < cutoff) {
        await this.deleteBlobQuietly(rec.id)
        rec.status = 'expired'
        rec.expiredReason = 'age'
        rec.reason = '本地快照已过期（超过保留天数上限并自动清理），不可恢复'
        rec.updatedAt = now
        prunedByAge++
      } else {
        candidates.push(rec)
      }
    }

    candidates.sort((a, b) => b.time - a.time)
    if (candidates.length > this.retention.maxSnapshots) {
      for (const rec of candidates.slice(this.retention.maxSnapshots)) {
        await this.deleteBlobQuietly(rec.id)
        rec.status = 'expired'
        rec.expiredReason = 'limit'
        rec.reason = '本地快照已过期（超过数量上限并自动清理），不可恢复'
        rec.updatedAt = now
        prunedByLimit++
      }
    }

    const prunedCount = prunedByAge + prunedByLimit
    const result: UndoCleanupResult = {
      prunedCount,
      prunedByAge,
      prunedByLimit,
      lastCleanupAt: now,
    }
    if (prunedCount > 0 || !this.lastCleanup) {
      this.lastCleanup = result
    }
    return result
  }

  private async deleteBlobQuietly(id: string) {
    try {
      await rm(this.blobPath(id), { force: true })
    } catch { /* ignore cleanup errors */ }
  }

  async setRetention(patch: Partial<UndoRetentionPolicy>): Promise<{ summary: UndoStoreSummary; cleanup: UndoCleanupResult }> {
    return this.ordered(async () => {
      await this.loadInternal()
      if (this.storageError) throw new Error(this.storageError)
      await this.ensureDirectories(false)
      this.retention = normalizeRetentionPolicy(patch, this.retention)
      const cleanup = await this.pruneInternal()
      await this.persistIndex()
      return { summary: this.summary(), cleanup }
    })
  }

  async runCleanup(): Promise<{ summary: UndoStoreSummary; cleanup: UndoCleanupResult }> {
    return this.ordered(async () => {
      await this.loadInternal()
      if (this.storageError) throw new Error(this.storageError)
      await this.ensureDirectories(false)
      const cleanup = await this.pruneInternal()
      if (cleanup.prunedCount > 0) await this.persistIndex()
      return { summary: this.summary(), cleanup }
    })
  }

  /** Durably persist an encrypted undo record BEFORE remote mutation occurs.
   * For file-edit with existing content, encrypts and writes the original bytes blob first. */
  async prepare(
    input: Omit<UndoRecordSummary, 'id' | 'time' | 'status'> & { id?: string; time?: number },
    originalBytes?: Buffer,
  ): Promise<UndoRecordSummary> {
    return this.ordered(async () => {
      await this.loadInternal()
      if (this.storageError) throw new Error(this.storageError)
      if (!this.cipher.available()) {
        throw new Error('系统安全存储不可用，无法加密保存恢复快照，已中止修改')
      }
      await this.ensureDirectories(false)
      const key = await this.ensureMasterKey(true)
      const recordId = input.id && OPAQUE_ID.test(input.id) ? input.id : randomUUID()
      const now = input.time ?? this.now()
      const record: UndoRecordSummary = sanitizeBackupSummary({
        ...input,
        id: recordId,
        time: now,
        updatedAt: now,
        status: 'preparing',
      })

      if (record.kind === 'file-edit' && !record.created) {
        if (!Buffer.isBuffer(originalBytes)) {
          throw new Error('缺少修改前的原始文件内容，已中止写入')
        }
        const blobFile = this.blobPath(recordId)
        const encrypted = encryptEnvelope(key, originalBytes, `astrashell:undo:blob:v1:${recordId}`)
        await this.writeAtomic(blobFile, encrypted)
      }

      this.records = [record, ...this.records.filter(r => r.id !== recordId)].slice(0, MAX_HISTORY_RECORDS)
      try {
        await this.persistIndex()
      } catch (err) {
        this.records = this.records.filter(r => r.id !== recordId)
        if (record.kind === 'file-edit' && !record.created) {
          await this.deleteBlobQuietly(recordId)
        }
        throw err
      }
      return sanitizeBackupSummary(record)
    })
  }

  async update(
    id: string,
    patch: Partial<Omit<UndoRecordSummary, 'id'>>,
    opts?: { deleteBlob?: boolean; runPrune?: boolean },
  ): Promise<UndoRecordSummary> {
    return this.ordered(async () => {
      await this.loadInternal()
      if (this.storageError) throw new Error(this.storageError)
      const idx = this.records.findIndex(r => r.id === id)
      if (idx < 0) throw new Error('找不到对应的恢复记录')
      const next = sanitizeBackupSummary({
        ...this.records[idx],
        ...patch,
        id,
        updatedAt: this.now(),
      })
      this.records[idx] = next
      if (opts?.deleteBlob) {
        await this.deleteBlobQuietly(id)
      }
      if (opts?.runPrune) {
        await this.pruneInternal()
      }
      await this.persistIndex()
      return sanitizeBackupSummary(this.records.find(r => r.id === id) ?? next)
    })
  }

  /** Decrypt the exact original bytes for a stored file-edit snapshot. Never logged or sent over IPC. */
  async readPayload(id: string): Promise<Buffer> {
    return this.ordered(async () => {
      await this.loadInternal()
      if (this.storageError) throw new Error(this.storageError)
      this.assertOpaqueId(id)
      const record = this.records.find(r => r.id === id)
      if (!record) throw new Error('快照不存在或已失效')
      if (record.status === 'expired') throw new Error(record.reason || '本地快照已过期，无法恢复')
      if (record.kind !== 'file-edit' || record.created) {
        throw new Error('该记录不包含可读取的原始文件快照')
      }
      await this.ensureDirectories(false)
      const key = await this.ensureMasterKey(false)
      const file = this.blobPath(id)
      let raw: Buffer
      try {
        await this.acl.verifyPrivate(file)
        raw = await readFile(file)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          throw new Error('本地加密快照文件已丢失，无法恢复')
        }
        throw err
      }
      return decryptEnvelope(key, raw, `astrashell:undo:blob:v1:${id}`)
    })
  }
}
