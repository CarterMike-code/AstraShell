import { uiText } from './ui-text'
// End-to-end encrypted configuration sync using PBKDF2-SHA256 + AES-256-GCM (Web Crypto API).
// Never includes passwords, private keys, or API tokens.

export interface EncryptedSyncEnvelope {
  format: 'AstraShell-Sync'
  version: 1
  kdf: 'PBKDF2-SHA256'
  iterations: number
  salt: string
  iv: string
  ciphertext: string
  updatedAt: number
}

const ITERATIONS = 200_000

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error(uiText('demo.webCryptoIsUnavailableInThisEnvironment'))
  const base = await subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptSyncBundle(payload: unknown, passphrase: string): Promise<EncryptedSyncEnvelope> {
  if (!passphrase || passphrase.length < 6) throw new Error(uiText('demo.theSyncPassphraseMustHaveAtLeast'))
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(passphrase, salt, ITERATIONS)
  const plain = new TextEncoder().encode(JSON.stringify(payload))
  const cipher = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain))
  return {
    format: 'AstraShell-Sync',
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ciphertext: toBase64(cipher),
    updatedAt: Date.now(),
  }
}

export async function decryptSyncBundle<T = unknown>(raw: string, passphrase: string): Promise<T> {
  if (!passphrase) throw new Error(uiText('demo.enterASyncPassphrase'))
  let env: Partial<EncryptedSyncEnvelope>
  try { env = JSON.parse(raw) as Partial<EncryptedSyncEnvelope> }
  catch { throw new Error(uiText('demo.syncFileIsInvalidJson')) }
  if (env.format !== 'AstraShell-Sync' || env.version !== 1 || !env.salt || !env.iv || !env.ciphertext) {
    throw new Error(uiText('demo.invalidAstrashellEncryptedSyncBundle'))
  }
  const salt = fromBase64(env.salt)
  const iv = fromBase64(env.iv)
  const cipher = fromBase64(env.ciphertext)
  const iters = typeof env.iterations === 'number' && env.iterations >= 100_000 ? env.iterations : ITERATIONS
  const key = await deriveKey(passphrase, salt, iters)
  try {
    const plain = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, cipher as BufferSource)
    return JSON.parse(new TextDecoder().decode(plain)) as T
  } catch {
    throw new Error(uiText('demo.decryptionFailedIncorrectPassphraseOrDamagedData'))
  }
}

export interface SyncRecord {
  id: string
  updatedAt?: number
  [key: string]: unknown
}

export interface SyncDataset<T extends SyncRecord = SyncRecord> {
  items: T[]
  /** Deleted item ids mapped to deletion epoch ms (tombstones). */
  tombstones?: Record<string, number>
  etag?: string
  updatedAt: number
}

export interface SyncConflict<T extends SyncRecord = SyncRecord> {
  id: string
  local?: T
  remote?: T
  reason: 'both-modified' | 'delete-vs-update'
}

export interface ThreeWayMergeResult<T extends SyncRecord = SyncRecord> {
  items: T[]
  tombstones: Record<string, number>
  conflicts: SyncConflict<T>[]
  changed: boolean
}

const SECRET_KEYS = /password|passphrase|privatekey|apikey|token|secret|credential/i
function stripSecrets<T extends SyncRecord>(item: T): T {
  const clean: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(item)) {
    if (SECRET_KEYS.test(k)) continue
    clean[k] = v
  }
  return clean as T
}
function canonical(item?: SyncRecord): string {
  if (!item) return ''
  const sorted: Record<string, unknown> = {}
  for (const k of Object.keys(item).sort()) {
    if (k === 'updatedAt' || SECRET_KEYS.test(k)) continue
    sorted[k] = item[k]
  }
  return JSON.stringify(sorted)
}

/**
 * Deterministic 3-way merge with tombstones and conflict reporting.
 * Never exports credentials; never silently discards conflicting edits when strategy='manual'.
 */
export function mergeSyncDatasets<T extends SyncRecord>(
  local: SyncDataset<T>,
  remote: SyncDataset<T>,
  base?: SyncDataset<T>,
  strategy: 'manual' | 'prefer-local' | 'prefer-remote' = 'manual',
): ThreeWayMergeResult<T> {
  const lMap = new Map(local.items.map(i => [i.id, stripSecrets(i)]))
  const rMap = new Map(remote.items.map(i => [i.id, stripSecrets(i)]))
  const bMap = new Map((base?.items ?? []).map(i => [i.id, stripSecrets(i)]))
  const lTomb = local.tombstones ?? {}
  const rTomb = remote.tombstones ?? {}
  const tombstones: Record<string, number> = {}
  const items: T[] = []
  const conflicts: SyncConflict<T>[] = []
  let changed = false

  const allIds = new Set<string>([
    ...lMap.keys(), ...rMap.keys(), ...bMap.keys(),
    ...Object.keys(lTomb), ...Object.keys(rTomb),
  ])

  for (const key of [...allIds].sort()) {
    const l = lMap.get(key)
    const r = rMap.get(key)
    const b = bMap.get(key)
    const lt = lTomb[key] ?? 0
    const rt = rTomb[key] ?? 0
    const lMod = l?.updatedAt ?? local.updatedAt
    const rMod = r?.updatedAt ?? remote.updatedAt

    if (l && r) {
      if (canonical(l) === canonical(r)) {
        items.push(lMod >= rMod ? l : r)
        continue
      }
      const lChanged = !b || canonical(l) !== canonical(b)
      const rChanged = !b || canonical(r) !== canonical(b)
      if (lChanged && !rChanged) { items.push(l); continue }
      if (!lChanged && rChanged) { items.push(r); changed = true; continue }
      if (strategy === 'prefer-remote') { items.push(r); changed = true }
      else if (strategy === 'prefer-local') { items.push(l) }
      else {
        conflicts.push({ id: key, local: l, remote: r, reason: 'both-modified' })
        items.push(l)
      }
    } else if (l && !r) {
      if (rt > 0) {
        if (rt >= lMod && (!b || canonical(l) === canonical(b))) {
          tombstones[key] = rt
          changed = true
        } else if (strategy === 'prefer-remote') {
          tombstones[key] = rt
          changed = true
        } else if (strategy === 'prefer-local') {
          items.push(l)
        } else {
          conflicts.push({ id: key, local: l, reason: 'delete-vs-update' })
          items.push(l)
        }
      } else {
        items.push(l)
      }
    } else if (!l && r) {
      if (lt > 0) {
        if (lt >= rMod && (!b || canonical(r) === canonical(b))) {
          tombstones[key] = lt
        } else if (strategy === 'prefer-local') {
          tombstones[key] = lt
        } else if (strategy === 'prefer-remote') {
          items.push(r)
          changed = true
        } else {
          conflicts.push({ id: key, remote: r, reason: 'delete-vs-update' })
          tombstones[key] = lt
        }
      } else {
        items.push(r)
        changed = true
      }
    } else {
      const dead = Math.max(lt, rt)
      if (dead > 0) tombstones[key] = dead
    }
  }
  return { items, tombstones, conflicts, changed }
}
