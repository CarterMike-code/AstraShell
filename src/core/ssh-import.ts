import { hostIdentity, resolveImportedJumpChains } from './host-import'
import { safeHost, validHost } from './shared'
import type { Host, ImportedHost } from './types'

export type ImportDiffStatus = 'new' | 'changed' | 'unchanged'

export interface SshImportPreview extends ImportedHost {
  jumpChain?: string[]
  unrecognized?: string[]
  sourceAlias?: string
  status?: ImportDiffStatus
}

const comparable = (host: Host) => JSON.stringify([
  host.address.toLowerCase(), host.port, host.user, host.auth,
  host.jumpHostId ?? '', host.proxy ?? null, host.sshAlias ?? '',
])

/** Mark scan rows against hosts already saved in the workspace. */
export function diffImportedHosts(rows: SshImportPreview[], existing: Host[]): SshImportPreview[] {
  const byAlias = new Map(existing.filter(h => h.sshAlias).map(h => [h.sshAlias!.toLowerCase(), h]))
  const byIdentity = new Map(existing.map(h => [hostIdentity(h), h]))
  return rows.map(row => {
    const alias = (row.sourceAlias || row.host.sshAlias || row.host.name).toLowerCase()
    const found = byAlias.get(alias) ?? byIdentity.get(hostIdentity(row.host))
    if (!found) return { ...row, status: 'new' as const }
    const next = { ...row.host, id: found.id, jumpHostId: row.host.jumpHostId }
    const status: ImportDiffStatus = comparable({ ...found, sshAlias: found.sshAlias ?? alias }) === comparable({ ...next, sshAlias: alias })
      && found.address === row.host.address && found.port === row.host.port && found.user === row.host.user
      && (found.jumpHostId ?? '') === (row.host.jumpHostId ?? '')
      ? 'unchanged' : 'changed'
    return { ...row, host: { ...row.host, id: found.id }, status }
  })
}

/** Point imported jumpHostId values at existing saved hosts when the hop was imported earlier. */
export function linkImportedJumps(imported: Host[], existing: Host[]): Host[] {
  const pool = [...existing, ...imported]
  const refs = new Map<string, string>()
  for (const host of imported) {
    if (!host.jumpHostId) continue
    const hop = pool.find(item => item.id === host.jumpHostId)
    if (hop) refs.set(host.id, hop.sshAlias || hop.name)
    else refs.set(host.id, host.jumpHostId)
  }
  const linked = imported.map(host => ({ ...host }))
  resolveImportedJumpChains([...existing, ...linked], refs)
  return linked.map(host => {
    if (host.jumpHostId && existing.some(item => item.id === host.jumpHostId)) return host
    const hop = linked.find(item => item.id === host.jumpHostId) ?? existing.find(item => item.id === host.jumpHostId)
    return hop ? { ...host, jumpHostId: hop.id } : host
  })
}

/** Choose only newly discovered hosts without warnings by default; never auto-select existing hosts for overwrite. */
export function defaultSelectedImportIds(rows: SshImportPreview[]): string[] {
  return rows
    .filter(row => (row.status === undefined || row.status === 'new') && !row.warning)
    .map(row => row.host.id)
}

/** Build a strictly redacted feedback snippet listing only unsupported OpenSSH directive names (never hosts, IPs, users, or key paths). */
export function buildRedactedSshImportFeedback(rows: SshImportPreview[]): string {
  const counts = new Map<string, number>()
  for (const row of rows) {
    for (const raw of row.unrecognized ?? []) {
      const clean = String(raw || '').trim().replace(/[^\w.-]/g, '')
      if (!clean) continue
      const key = clean.toLowerCase()
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  if (counts.size === 0) return ''
  const directives = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  const lines = [
    '# AstraShell ~/.ssh/config unsupported directives (redacted)',
    '# Hostnames, IP addresses, usernames, and IdentityFile paths have been removed.',
    `# Scanned entries: ${rows.length}`,
    'Host <redacted-host>',
    ...directives.map(([name, count]) => `  ${name} <redacted> # seen ${count}x`),
  ]
  return lines.join('\n')
}

export function applyImportedHosts(existing: Host[], selected: Host[]): Host[] {
  const next = existing.map(host => ({ ...host }))
  const indexById = new Map(next.map((host, i) => [host.id, i]))
  const additions: Host[] = []
  for (const raw of selected) {
    if (!validHost(raw)) throw new Error('主机配置无效')
    const host = safeHost(raw)
    const at = indexById.get(host.id)
    if (at !== undefined) next[at] = { ...next[at], ...host, id: next[at].id }
    else additions.push(host)
  }
  return next.concat(additions)
}
