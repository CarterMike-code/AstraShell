import type { AiAuditEntry, AiAuditSource } from './ai-types'
import { redactForChat } from './privacy'

export function inferAuditSource(entry: Pick<AiAuditEntry, 'source' | 'method'>): AiAuditSource {
  if (entry.source === 'user' || entry.source === 'ai' || entry.source === 'mcp') return entry.source
  if (entry.method === 'AGENT') return 'ai'
  if (entry.method === 'LOCAL') return 'user'
  return 'mcp'
}

export function filterAudit(
  entries: AiAuditEntry[],
  filters: { host?: string; source?: AiAuditSource | 'all' } = {},
) {
  const host = filters.host?.trim().toLowerCase()
  const source = filters.source && filters.source !== 'all' ? filters.source : undefined
  return entries.filter(entry => {
    if (source && inferAuditSource(entry) !== source) return false
    if (!host) return true
    const haystack = [entry.hostName, entry.hostId, entry.sessionId, entry.summary].filter(Boolean).join(' ').toLowerCase()
    return haystack.includes(host)
  })
}

export function exportAuditLog(entries: AiAuditEntry[], token = '') {
  const items = entries.map(entry => ({
    id: entry.id,
    time: entry.time,
    isoTime: new Date(entry.time).toISOString(),
    source: inferAuditSource(entry),
    hostName: entry.hostName,
    hostId: entry.hostId,
    sessionId: entry.sessionId,
    method: entry.method,
    path: entry.path,
    tool: entry.tool,
    summary: redactForChat(entry.summary, token).slice(0, 240),
    status: entry.status,
    durationMs: entry.durationMs,
    detail: entry.detail ? redactForChat(entry.detail, token).slice(0, 240) : undefined,
    backupId: entry.backupId,
    undoKind: entry.undoKind,
    undoReason: entry.undoReason ? redactForChat(entry.undoReason, token).slice(0, 240) : undefined,
    relatedAuditId: entry.relatedAuditId,
    targetPath: entry.targetPath ? redactForChat(entry.targetPath, token).slice(0, 240) : undefined,
  }))
  return JSON.stringify({ exportedAt: new Date().toISOString(), count: items.length, items }, null, 2)
}

export function auditHosts(entries: AiAuditEntry[]) {
  return [...new Set(entries.map(entry => entry.hostName).filter((name): name is string => Boolean(name)))]
}
