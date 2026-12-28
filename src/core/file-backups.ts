import { id } from './shared'

export type UndoKind = 'file-edit' | 'trash' | 'mkdir' | 'rename' | 'chmod'

export type UndoStatus =
  | 'preparing'
  | 'available'
  | 'restored'
  | 'purged'
  | 'missing'
  | 'conflict'
  | 'failed'
  | 'unverified'
  | 'expired'

export type UndoSource = 'ai' | 'mcp' | 'user'

export interface UndoHostIdentity {
  hostId: string
  hostName: string
  /** Normalized address:port from target(host). */
  target: string
  user: string
  /** Verified SSH host key SHA-256 fingerprint (empty only in demo sandbox). */
  fingerprint: string
  algorithm: string
  production?: boolean
}

export interface UndoRetentionPolicy {
  maxSnapshots: number
  maxAgeDays: number
}

export const DEFAULT_UNDO_RETENTION: UndoRetentionPolicy = {
  maxSnapshots: 100,
  maxAgeDays: 30,
}

export const MIN_UNDO_SNAPSHOTS = 1
export const MAX_UNDO_SNAPSHOTS = 500
export const MIN_UNDO_AGE_DAYS = 1
export const MAX_UNDO_AGE_DAYS = 365

export interface UndoCleanupResult {
  prunedCount: number
  prunedByAge: number
  prunedByLimit: number
  lastCleanupAt: number
}

export interface UndoRetentionPreview {
  wouldPrune: number
  byAge: number
  byLimit: number
}

export interface UndoStoreSummary {
  retention: UndoRetentionPolicy
  lastCleanup?: UndoCleanupResult
  activeSnapshots: number
  trashItems: number
  encryptionAvailable: boolean
  storageError?: string
}

/** Public metadata for an undoable record (snapshot, remote trash item, or fs op).
 * Plaintext file contents (beforeText) MUST NEVER be serialized onto IPC, events, lists, or audit exports. */
export interface FileBackup {
  id: string
  auditId?: string
  kind?: UndoKind
  status?: UndoStatus
  sessionId: string
  hostName: string
  host?: UndoHostIdentity
  path: string
  created: boolean
  /** Internal in-memory demo-only field. Stripped by sanitizeBackupSummary before any public exposure. */
  beforeText?: string
  revision?: string
  beforeRevision?: string
  afterRevision?: string
  beforeSize?: number
  trashDir?: string
  trashPath?: string
  entryType?: 'file' | 'dir' | 'link'
  recursive?: boolean
  itemCount?: number
  linkTarget?: string
  targetPath?: string
  beforeMode?: number
  afterMode?: number
  time: number
  updatedAt?: number
  source: UndoSource
  reason?: string
  expiredReason?: 'age' | 'limit'
  restoreAuditId?: string
  purgeAuditId?: string
}

export type UndoRecordSummary = Omit<FileBackup, 'beforeText'>

export function normalizeRetentionPolicy(
  patch?: Partial<UndoRetentionPolicy>,
  base: UndoRetentionPolicy = DEFAULT_UNDO_RETENTION,
): UndoRetentionPolicy {
  const maxSnapshots =
    typeof patch?.maxSnapshots === 'number' && Number.isInteger(patch.maxSnapshots)
      ? Math.min(MAX_UNDO_SNAPSHOTS, Math.max(MIN_UNDO_SNAPSHOTS, patch.maxSnapshots))
      : base.maxSnapshots
  const maxAgeDays =
    typeof patch?.maxAgeDays === 'number' && Number.isInteger(patch.maxAgeDays)
      ? Math.min(MAX_UNDO_AGE_DAYS, Math.max(MIN_UNDO_AGE_DAYS, patch.maxAgeDays))
      : base.maxAgeDays
  return { maxSnapshots, maxAgeDays }
}

/** Strip any plaintext snapshot content before crossing IPC, SSE, audit, or UI list boundaries. */
export function sanitizeBackupSummary(item: FileBackup): UndoRecordSummary {
  const { beforeText: _stripped, ...safe } = item
  return {
    ...safe,
    kind: safe.kind ?? 'file-edit',
    status: safe.status ?? 'available',
    ...(safe.host ? { host: { ...safe.host } } : {}),
  }
}

export function isRestorableStatus(status?: UndoStatus): boolean {
  return status === undefined || status === 'available' || status === 'unverified'
}

export function isPurgeableTrash(item: Pick<UndoRecordSummary, 'kind' | 'status'>): boolean {
  return item.kind === 'trash' && (item.status === 'available' || item.status === 'unverified' || item.status === 'conflict')
}

const MAX_BACKUPS = 16

/** In-memory snapshots used in browser demo mode and lightweight unit tests.
 * Public list() NEVER exposes plaintext beforeText. */
export class FileBackupStore {
  private items: FileBackup[] = []

  list(): UndoRecordSummary[] {
    return this.items.map(item => sanitizeBackupSummary(item))
  }

  /** Internal lookup for in-memory demo/unit-test rollback only. Never send over IPC. */
  get(backupId: string): FileBackup | undefined {
    const item = this.items.find(entry => entry.id === backupId)
    return item ? { ...item } : undefined
  }

  capture(input: Omit<FileBackup, 'id' | 'time'> & { id?: string; time?: number }): UndoRecordSummary {
    const backup: FileBackup = {
      ...input,
      kind: input.kind ?? 'file-edit',
      status: input.status ?? 'available',
      id: input.id || id(),
      time: input.time ?? Date.now(),
    }
    this.items = [backup, ...this.items.filter(item => item.id !== backup.id)].slice(0, MAX_BACKUPS)
    return sanitizeBackupSummary(backup)
  }

  update(backupId: string, patch: Partial<Omit<FileBackup, 'id' | 'beforeText'>>): UndoRecordSummary | undefined {
    const idx = this.items.findIndex(item => item.id === backupId)
    if (idx < 0) return undefined
    const next: FileBackup = { ...this.items[idx], ...patch, updatedAt: Date.now() }
    this.items[idx] = next
    return sanitizeBackupSummary(next)
  }

  remove(backupId: string) {
    this.items = this.items.filter(item => item.id !== backupId)
  }

  clear() {
    this.items = []
  }
}

export function backupLabel(backup: Pick<UndoRecordSummary, 'hostName' | 'path'>) {
  return backup.hostName + ' · ' + backup.path
}
