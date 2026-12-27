import { createHmac } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describeKey } from './known-hosts'
import type { KnownHost } from '../src/core/types'
import { IpcError } from '../src/core/ipc-errors'
import { target } from '../src/core/shared'

export interface KnownHostsImportResult {
  records: KnownHost[]
  skipped: number
  hashed: number
  conflicts: number
}

function decodeKey(blob: string) {
  try { return Buffer.from(blob, 'base64') } catch { return undefined }
}

function hostTarget(name: string) {
  const trimmed = name.trim()
  if (!trimmed || trimmed.startsWith('|') || trimmed.startsWith('@')) return undefined
  const bracket = /^\[([^\]]+)\]:(\d+)$/.exec(trimmed)
  if (bracket) return target({ address: bracket[1], port: Number(bracket[2]) })
  const hashed = trimmed.includes(':') && !trimmed.includes('::') ? undefined : trimmed
  if (hashed && !trimmed.startsWith('[')) {
    const colon = trimmed.lastIndexOf(':')
    if (colon > 0 && /^\d+$/.test(trimmed.slice(colon + 1)) && !trimmed.includes('::')) {
      return target({ address: trimmed.slice(0, colon), port: Number(trimmed.slice(colon + 1)) })
    }
  }
  return target({ address: trimmed.replace(/^\[|\]$/g, ''), port: 22 })
}

function hashMatches(entry: string, candidate: string) {
  const parts = entry.split('|')
  if (parts.length !== 4 || parts[1] !== '1') return false
  try {
    const salt = Buffer.from(parts[2], 'base64')
    const digest = Buffer.from(parts[3], 'base64')
    const hmac = createHmac('sha1', salt).update(candidate).digest()
    return hmac.equals(digest)
  } catch { return false }
}

export function parseKnownHosts(text: string, candidates: { address: string; port: number }[] = []): KnownHostsImportResult {
  const records: KnownHost[] = []
  let skipped = 0, hashed = 0
  const names = candidates.flatMap(item => {
    const plain = item.address
    const withPort = item.port === 22 ? [plain, '[' + plain + ']:' + item.port] : [plain + ':' + item.port, '[' + plain + ']:' + item.port, plain]
    return withPort
  })
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const parts = trimmed.split(/\s+/)
    if (parts[0].startsWith('@')) { skipped++; continue }
    if (parts.length < 3) { skipped++; continue }
    const hostField = parts[0]
    const key = decodeKey(parts[2])
    if (!key) { skipped++; continue }
    let hosts = hostField.split(',')
    if (hostField.startsWith('|1|')) {
      hashed++
      const matched = names.filter(name => hashMatches(hostField, name))
      if (!matched.length) { skipped++; continue }
      hosts = matched
    }
    for (const host of hosts) {
      const mapped = hostTarget(host)
      if (!mapped) { skipped++; continue }
      try { records.push(describeKey(mapped, key)) }
      catch { skipped++ }
    }
  }
  return { records, skipped, hashed, conflicts: 0 }
}

export async function readKnownHostsFile(home: string) {
  const file = join(home, '.ssh', 'known_hosts')
  const info = await lstat(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null
    throw new IpcError('KNOWN_HOSTS_UNREADABLE', '无法读取 known_hosts')
  })
  if (!info) return ''
  if (!info.isFile() || info.size > 2 * 1024 * 1024) throw new IpcError('KNOWN_HOSTS_UNREADABLE', '无法读取 known_hosts')
  return readFile(file, 'utf8')
}

export function mergeKnownHosts(existing: KnownHost[], incoming: KnownHost[]) {
  const next = [...existing]
  let imported = 0, conflicts = 0, unchanged = 0
  for (const record of incoming) {
    const found = next.find(item => item.target === record.target && item.algorithm === record.algorithm)
    if (!found) {
      next.push(record)
      imported++
      continue
    }
    if (found.fingerprint !== record.fingerprint) conflicts++
    else unchanged++
  }
  return { records: next, imported, conflicts, unchanged }
}
