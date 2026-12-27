import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Host, ImportedHost } from '../src/core/types'
import { validHost } from '../src/core/shared'
import { proxyFromOpenSsh } from './ssh-proxy'
import { IpcError } from '../src/core/ipc-errors'

const MAX_INCLUDE_DEPTH = 16
const MAX_INCLUDE_FILES = 64
const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_HOSTS = 500
const APPLIED = new Set(['hostname', 'user', 'port', 'identityfile', 'proxycommand', 'proxyjump', 'forwardagent', 'compression', 'serveraliveinterval', 'connecttimeout'])

const unquote = (v: string) => v.replace(/^(?:"(.*)"|'(.*)')$/, (_, a, b) => a ?? b)

export interface SshConfigBlock {
  kind: 'host' | 'match' | 'global'
  patterns: string[]
  match?: { key: string; value: string }[]
  options: Map<string, string>
  extras: string[]
}

export interface ParsedSshHost extends ImportedHost {
  identityFile?: string
  jumpChain?: string[]
  unrecognized?: string[]
  sourceAlias?: string
}

function globToRegExp(pattern: string) {
  let out = '^'
  for (const ch of pattern) {
    if (ch === '*') out += '.*'
    else if (ch === '?') out += '.'
    else out += ch.replace(/[|\\{}()[\]^$+.]/g, '\\$&')
  }
  return new RegExp(out + '$')
}

export function hostPatternMatch(pattern: string, alias: string) {
  return globToRegExp(pattern).test(alias)
}

export function hostListMatches(patterns: string[], alias: string) {
  let matched = false
  for (const raw of patterns) {
    const negated = raw.startsWith('!')
    const pattern = negated ? raw.slice(1) : raw
    if (!pattern) continue
    if (hostPatternMatch(pattern, alias)) {
      if (negated) return false
      matched = true
    }
  }
  return matched
}

function tokenize(line: string) {
  const match = line.trim().match(/^(\S+)(?:\s*=\s*|\s+)(.*)$/)
  if (!match) {
    const flag = line.trim().match(/^(\S+)$/)
    return flag ? { key: flag[1].toLowerCase(), value: '' } : undefined
  }
  return { key: match[1].toLowerCase(), value: match[2].replace(/\s+#.*$/, '').trim() }
}

function splitPatterns(value: string) {
  return value.split(/\s+/).map(unquote).filter(Boolean)
}

/** Parse one OpenSSH config text into ordered blocks. Include lines are returned separately. */
export function parseSshConfigBlocks(text: string): { blocks: SshConfigBlock[]; includes: string[] } {
  const blocks: SshConfigBlock[] = []
  const includes: string[] = []
  let current: SshConfigBlock = { kind: 'global', patterns: ['*'], options: new Map(), extras: [] }
  blocks.push(current)
  for (const line of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const token = tokenize(trimmed)
    if (!token) continue
    if (token.key === 'include') {
      includes.push(...splitPatterns(token.value))
      continue
    }
    if (token.key === 'host') {
      current = { kind: 'host', patterns: splitPatterns(token.value), options: new Map(), extras: [] }
      blocks.push(current)
      continue
    }
    if (token.key === 'match') {
      const parts = splitPatterns(token.value)
      const match: { key: string; value: string }[] = []
      for (let i = 0; i < parts.length; i++) {
        const key = parts[i].toLowerCase()
        if (key === 'all') match.push({ key: 'all', value: '' })
        else if (parts[i + 1]) match.push({ key, value: parts[++i] })
        else match.push({ key, value: '' })
      }
      current = { kind: 'match', patterns: [], match, options: new Map(), extras: [] }
      blocks.push(current)
      continue
    }
    if (!current.options.has(token.key) && token.value) current.options.set(token.key, unquote(token.value))
    if (!APPLIED.has(token.key) && token.key !== 'include') current.extras.push(token.key)
  }
  return { blocks, includes }
}

function matchApplies(block: SshConfigBlock, alias: string) {
  if (block.kind === 'global') return true
  if (block.kind === 'host') return hostListMatches(block.patterns, alias)
  const rules = block.match ?? []
  if (!rules.length) return false
  return rules.every(rule => {
    if (rule.key === 'all') return true
    if (rule.key === 'host') return hostListMatches(splitPatterns(rule.value), alias)
    if (rule.key === 'originalhost') return hostListMatches(splitPatterns(rule.value), alias)
    return false
  })
}

export function collectConcreteAliases(blocks: SshConfigBlock[]) {
  const names: string[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    if (block.kind !== 'host') continue
    for (const name of block.patterns) {
      if (!name || name.startsWith('!') || /[*?]/.test(name) || name.includes('%')) continue
      const key = name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      names.push(name)
    }
  }
  return names
}

export function resolveAliasOptions(blocks: SshConfigBlock[], alias: string) {
  const options = new Map<string, string>()
  const unrecognized = new Set<string>()
  for (const block of blocks) {
    if (!matchApplies(block, alias)) {
      if (block.kind === 'match' && (block.match ?? []).some(rule => !['all', 'host', 'originalhost'].includes(rule.key))) {
        unrecognized.add('Match ' + (block.match ?? []).map(rule => rule.key + (rule.value ? ' ' + rule.value : '')).join(' '))
      }
      continue
    }
    if (block.kind === 'match' && (block.match ?? []).some(rule => !['all', 'host', 'originalhost'].includes(rule.key))) {
      unrecognized.add('Match ' + (block.match ?? []).map(rule => rule.key + (rule.value ? ' ' + rule.value : '')).join(' '))
      continue
    }
    for (const [key, value] of block.options) {
      if (!options.has(key)) options.set(key, value)
    }
    for (const extra of block.extras) unrecognized.add(extra)
  }
  return { options, unrecognized: [...unrecognized] }
}

export interface ProxyJumpHop {
  alias: string
  user?: string
  address: string
  port: number
}

export function parseProxyJump(value: string): ProxyJumpHop[] | 'none' | undefined {
  const raw = value.trim()
  if (!raw) return undefined
  if (/^none$/i.test(raw)) return 'none'
  const hops: ProxyJumpHop[] = []
  for (const part of raw.split(',')) {
    const item = part.trim()
    if (!item) continue
    const parsed = parseJumpHop(item)
    if (!parsed) return undefined
    hops.push(parsed)
  }
  return hops.length ? hops : undefined
}

function parseJumpHop(item: string): ProxyJumpHop | undefined {
  let rest = item
  let user: string | undefined
  const at = rest.lastIndexOf('@')
  if (at > 0) {
    user = rest.slice(0, at)
    rest = rest.slice(at + 1)
  }
  let address = rest
  let port = 22
  if (rest.startsWith('[')) {
    const end = rest.indexOf(']')
    if (end < 0) return undefined
    address = rest.slice(1, end)
    if (rest[end + 1] === ':') port = Number(rest.slice(end + 2))
  } else {
    const colon = rest.lastIndexOf(':')
    if (colon > 0 && /^\d+$/.test(rest.slice(colon + 1))) {
      address = rest.slice(0, colon)
      port = Number(rest.slice(colon + 1))
    }
  }
  if (!address || !Number.isInteger(port) || port < 1 || port > 65535) return undefined
  return { alias: item, user, address, port }
}

function insideRoot(root: string, candidate: string) {
  const rel = relative(root, candidate)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

async function safeReal(path: string) {
  try { return await realpath(path) } catch { return resolve(path) }
}

export async function expandSshIncludes(home: string, rootFile: string): Promise<{ files: string[]; notes: string[] }> {
  const sshDir = resolve(home, '.ssh')
  const allowed = [await safeReal(sshDir), '/etc/ssh']
  const files: string[] = []
  const notes: string[] = []
  const seen = new Set<string>()

  const allowedPath = async (path: string) => {
    const real = await safeReal(path)
    return allowed.some(root => insideRoot(root, real) || real === root)
  }

  const visit = async (file: string, depth: number) => {
    if (files.length >= MAX_INCLUDE_FILES) {
      notes.push('Include 文件数量超过上限')
      return
    }
    if (depth > MAX_INCLUDE_DEPTH) {
      notes.push('Include 嵌套超过上限')
      return
    }
    const resolved = resolve(file)
    if (!await allowedPath(resolved)) {
      notes.push('已拒绝越界 Include：' + basename(resolved))
      return
    }
    const real = await safeReal(resolved)
    if (seen.has(real)) {
      notes.push('已跳过循环 Include：' + basename(real))
      return
    }
    const info = await lstat(resolved).catch(() => null)
    if (!info?.isFile() || info.size > MAX_FILE_BYTES) {
      if (depth > 0) notes.push('无法读取 Include：' + basename(resolved))
      return
    }
    seen.add(real)
    files.push(resolved)
    const text = await readFile(resolved, 'utf8')
    const { includes } = parseSshConfigBlocks(text)
    for (const spec of includes) {
      for (const next of await expandIncludeSpec(spec, home, sshDir)) await visit(next, depth + 1)
    }
  }

  await visit(rootFile, 0)
  return { files, notes }
}

async function expandIncludeSpec(spec: string, home: string, sshDir: string) {
  let raw = unquote(spec.trim())
  if (!raw) return []
  raw = raw.replace(/^~(?=[\\/]|$)/, home)
  const absolute = isAbsolute(raw) ? raw : join(sshDir, raw)
  if (!/[*?]/.test(absolute)) return [absolute]
  const dir = dirname(absolute)
  const pattern = basename(absolute)
  const entries = await readdir(dir).catch(() => [])
  const regex = globToRegExp(pattern)
  return entries.filter(name => regex.test(name)).map(name => join(dir, name)).sort()
}

function truthy(value: string | undefined) {
  return !!value && /^(yes|true|on|1)$/i.test(value)
}

function buildHost(alias: string, options: Map<string, string>, defaultUser: string): { host: Host; identityFile?: string; warning?: string; unrecognized: string[] } | undefined {
  const identityFile = options.get('identityfile')?.replace(/^none$/i, '') || undefined
  const host: Host = {
    id: randomUUID(),
    name: alias,
    address: options.get('hostname') ?? alias,
    user: options.get('user') ?? defaultUser,
    port: Number(options.get('port') ?? 22),
    group: 'OpenSSH',
    os: 'linux',
    auth: identityFile ? 'key' : 'password',
    sshAlias: alias,
  }
  if (truthy(options.get('forwardagent'))) host.forwardAgent = true
  if (truthy(options.get('compression'))) host.compression = true
  const keepalive = Number(options.get('serveraliveinterval'))
  if (Number.isInteger(keepalive) && keepalive >= 0 && keepalive <= 600) host.keepalive = keepalive
  const timeout = Number(options.get('connecttimeout'))
  if (Number.isInteger(timeout) && timeout >= 5 && timeout <= 300) host.timeout = timeout
  if (!validHost(host) || host.address.includes('%')) return undefined
  let warning: string | undefined
  const proxy = options.get('proxycommand')
  if (proxy && !/^none$/i.test(proxy)) {
    try {
      host.proxy = proxyFromOpenSsh('Host ' + host.address + '\nPort ' + host.port + '\nProxyCommand ' + proxy, host)
    } catch {
      warning = '无法识别代理，请手动设置'
    }
  }
  return { host, identityFile, warning, unrecognized: [] }
}

function findHost(rows: ParsedSshHost[], hop: ProxyJumpHop) {
  const alias = hop.address.toLowerCase()
  const named = rows.find(row => row.host.name.toLowerCase() === alias || row.sourceAlias?.toLowerCase() === alias)
  if (named) return named
  return rows.find(row =>
    row.host.address.toLowerCase() === hop.address.toLowerCase()
    && row.host.port === hop.port
    && (!hop.user || row.host.user === hop.user))
}

export function materializeSshHosts(blocks: SshConfigBlock[], defaultUser = 'root'): ParsedSshHost[] {
  const aliases = collectConcreteAliases(blocks)
  const rows: ParsedSshHost[] = []
  for (const alias of aliases) {
    if (rows.length >= MAX_HOSTS) break
    const { options, unrecognized } = resolveAliasOptions(blocks, alias)
    const built = buildHost(alias, options, defaultUser)
    if (!built) continue
    const jump = options.get('proxyjump')
    const parsedJump = jump ? parseProxyJump(jump) : undefined
    const row: ParsedSshHost = {
      host: built.host,
      identityFile: built.identityFile,
      warning: built.warning,
      unrecognized: [...unrecognized, ...(parsedJump === undefined && jump && !/^none$/i.test(jump) ? ['ProxyJump'] : [])],
      sourceAlias: alias,
    }
    if (parsedJump && parsedJump !== 'none') row.jumpChain = parsedJump.map(hop => hop.alias)
    rows.push(row)
  }

  for (const row of rows) {
    if (!row.jumpChain?.length) continue
    if (row.jumpChain.length > 3) {
      row.warning = row.warning || '跳板机最多支持 3 级'
      row.host.jumpHostId = undefined
      continue
    }
    const hops: ParsedSshHost[] = []
    let failed = ''
    for (const spec of row.jumpChain) {
      const hop = parseJumpHop(spec)
      if (!hop) { failed = '无法解析跳板机 ' + spec; break }
      let found = findHost(rows, hop)
      if (!found) {
        const created = buildHost(hop.address, new Map([
          ['hostname', hop.address],
          ['user', hop.user || defaultUser],
          ['port', String(hop.port)],
        ]), defaultUser)
        if (!created) { failed = '无法解析跳板机 ' + spec; break }
        found = { host: created.host, sourceAlias: hop.address, unrecognized: [] }
        rows.push(found)
      }
      hops.push(found)
    }
    if (failed) {
      row.warning = row.warning || failed
      continue
    }
    if (hops.some(hop => hop.host.id === row.host.id) || new Set(hops.map(hop => hop.host.id)).size !== hops.length) {
      row.warning = row.warning || '跳板机配置出现循环引用，请检查连接配置'
      continue
    }
    for (let i = hops.length - 1; i >= 0; i--) {
      const next = i === hops.length - 1 ? row.host : hops[i + 1].host
      next.jumpHostId = hops[i].host.id
    }
  }
  return rows.slice(0, MAX_HOSTS)
}

export function parseSshConfig(text: string, defaultUser = 'root'): ParsedSshHost[] {
  const { blocks } = parseSshConfigBlocks(text)
  return materializeSshHosts(blocks, defaultUser)
}

export async function loadSshConfig(home: string, defaultUser = 'root'): Promise<{ rows: ParsedSshHost[]; notes: string[] }> {
  const file = join(home, '.ssh', 'config')
  const info = await lstat(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null
    throw err
  })
  if (!info) return { rows: [], notes: [] }
  if (!info.isFile() || info.size > MAX_FILE_BYTES) throw new IpcError('SSH_CONFIG_UNREADABLE', 'SSH 配置文件过大或不可读')
  const { files, notes } = await expandSshIncludes(home, file)
  const blocks: SshConfigBlock[] = []
  for (const path of files) {
    const parsed = parseSshConfigBlocks(await readFile(path, 'utf8'))
    blocks.push(...parsed.blocks)
  }
  return { rows: materializeSshHosts(blocks, defaultUser), notes }
}

export function sshDirOf(home: string) {
  return join(home, '.ssh')
}
