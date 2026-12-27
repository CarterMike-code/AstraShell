import { uiText } from './ui-text'
import { paths, shQuote, validName } from './shared'

export type BatchRenameMode = 'replace' | 'affix' | 'sequence'

export interface BatchRenameOptions {
  mode: BatchRenameMode
  find?: string
  replace?: string
  prefix?: string
  suffix?: string
  base?: string
  start?: number
  pad?: number
  preserveExt?: boolean
}

export interface BatchRenameItem {
  from: string
  to: string
  changed: boolean
  error?: string
}

function splitExt(name: string, isDir = false): [string, string] {
  if (isDir) return [name, '']
  const idx = name.lastIndexOf('.')
  if (idx <= 0) return [name, '']
  return [name.slice(0, idx), name.slice(idx)]
}

/** Plan and validate a batch rename before issuing any remote SFTP rename calls. */
export function planBatchRename(
  entries: Array<{ name: string; isDir?: boolean }>,
  opts: BatchRenameOptions,
  existingNames: Iterable<string> = [],
): BatchRenameItem[] {
  const start = Number.isInteger(opts.start) ? (opts.start as number) : 1
  const pad = Math.min(6, Math.max(1, Number.isInteger(opts.pad) ? (opts.pad as number) : 2))
  const preserveExt = opts.preserveExt !== false
  const selectedSet = new Set(entries.map(e => e.name))
  const occupiedOutside = new Set<string>()
  for (const name of existingNames) if (!selectedSet.has(name)) occupiedOutside.add(name)

  const rawTargets = entries.map((entry, idx) => {
    const [stem, ext] = preserveExt ? splitExt(entry.name, entry.isDir) : [entry.name, '']
    let to = entry.name
    if (opts.mode === 'replace') {
      const find = opts.find ?? ''
      to = find ? entry.name.split(find).join(opts.replace ?? '') : entry.name
    } else if (opts.mode === 'affix') {
      to = `${opts.prefix ?? ''}${stem}${opts.suffix ?? ''}${ext}`
    } else {
      const num = String(start + idx).padStart(pad, '0')
      const base = (opts.base ?? '').trim() || 'item-'
      to = `${base}${num}${ext}`
    }
    return { from: entry.name, to, changed: to !== entry.name }
  })

  const targetCounts = new Map<string, number>()
  for (const item of rawTargets) targetCounts.set(item.to, (targetCounts.get(item.to) ?? 0) + 1)

  return rawTargets.map(item => {
    if (!item.changed) return item
    if (!validName(item.to)) return { ...item, error: uiText('sftp.invalidDestinationName') }
    if ((targetCounts.get(item.to) ?? 0) > 1) return { ...item, error: uiText('sftp.duplicateDestinationName') }
    if (occupiedOutside.has(item.to)) return { ...item, error: uiText('sftp.nameAlreadyExistsInTheDirectory') }
    return item
  })
}

export interface RemoteSearchHit {
  path: string
  dir: string
  name: string
  line?: number
  snippet?: string
}

export function buildRemoteSearchCommand(dir: string, query: string, mode: 'name' | 'content'): string {
  const cleanDir = dir.trim() || '.'
  const cleanQuery = query.trim()
  if (!cleanQuery) throw new Error(uiText('sftp.enterSearchTerms'))
  if (mode === 'name') {
    const pattern = cleanQuery.includes('*') ? cleanQuery : `*${cleanQuery}*`
    return `find ${shQuote(cleanDir)} -maxdepth 6 -iname ${shQuote(pattern)} 2>/dev/null | head -n 150`
  }
  return `grep -rnI --binary-files=without-match -m 3 -- ${shQuote(cleanQuery)} ${shQuote(cleanDir)} 2>/dev/null | head -n 150`
}

export function parseRemoteSearchOutput(mode: 'name' | 'content', output: string): RemoteSearchHit[] {
  const hits: RemoteSearchHit[] = []
  const seen = new Set<string>()
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (mode === 'name') {
      const normalized = line.replace(/\/+$/, '') || '/'
      if (seen.has(normalized)) continue
      seen.add(normalized)
      hits.push({ path: normalized, dir: paths.parent(normalized), name: paths.basename(normalized) || normalized })
    } else {
      const m = /^([^:]+):(\d+):(.*)$/.exec(line)
      if (!m) continue
      const p = m[1]
      const ln = Number(m[2])
      const key = `${p}:${ln}`
      if (seen.has(key)) continue
      seen.add(key)
      hits.push({
        path: p,
        dir: paths.parent(p),
        name: paths.basename(p) || p,
        line: ln,
        snippet: m[3].trim().slice(0, 140),
      })
    }
  }
  return hits
}
