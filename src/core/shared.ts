import { uiLabel, uiNotice, uiText } from './ui-text'
import type { Host, SystemKind, Preferences, Snippet, SshProxy, TunnelRule } from './types'

export const paths = {
  join(base: string, name: string) {
    if (name.startsWith('/')) return paths.normalize(name)
    return paths.normalize(base + '/' + name)
  },
  normalize(path: string) {
    const parts: string[] = []
    for (const part of path.split('/')) {
      if (!part || part === '.') continue
      if (part === '..') parts.pop()
      else parts.push(part)
    }
    return '/' + parts.join('/')
  },
  parent(path: string) { return paths.join(path, '..') },
  basename(path: string) { return path.slice(path.lastIndexOf('/') + 1) },
}

// oxlint-disable-next-line no-control-regex -- Forbid control bytes in filenames.
export const validName = (name: string) => Boolean(name && name !== '.' && name !== '..' && !/[/\x00-\x1f\x7f]/.test(name) && name.length <= 255)
export const validAddress = (s: string) => {
  // oxlint-disable-next-line no-control-regex -- Reject control bytes in host addresses.
  if (!s || s.length > 253 || /[\s/@\\?#\x00-\x1f\x7f]/.test(s)) return false
  if (s.includes(':')) {
    try { return new URL('http://[' + s + ']/').hostname.startsWith('[') } catch { return false }
  }
  if (/^[0-9.]+$/.test(s)) return /^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/.test(s) && s.split('.').every(v => +v <= 255)
  return s.replace(/\.$/, '').split('.').every(label => /^[\p{L}\d_]([\p{L}\d_-]{0,61}[\p{L}\d_])?$/u.test(label))
}

export const systemNames: Record<SystemKind, string> = {
  ubuntu: 'Ubuntu', debian: 'Debian', rocky: 'Rocky Linux', centos: 'CentOS',
  linux: 'Linux', mac: 'macOS', windows: 'Windows', docker: 'Docker',
}
const validPort = (n: unknown) => Number.isInteger(n) && (n as number) > 0 && (n as number) <= 65535
export const validTunnelRule = (rule: TunnelRule): boolean => {
  if (!rule || typeof rule.id !== 'string' || !rule.id || rule.id.length > 100) return false
  if (!['local', 'remote', 'dynamic'].includes(rule.type)) return false
  if (typeof rule.bindAddress !== 'string' || !validAddress(rule.bindAddress)) return false
  if (rule.bindPort !== 0 && !validPort(rule.bindPort)) return false
  if ([rule.autoStart,rule.autoReconnect].some(flag => flag !== undefined && typeof flag !== 'boolean')) return false
  if (rule.type === 'dynamic' && !['127.0.0.1','::1','localhost'].includes(rule.bindAddress)) return false
  if (rule.type === 'dynamic') return rule.targetAddress === undefined && rule.targetPort === undefined
  return typeof rule.targetAddress === 'string' && validAddress(rule.targetAddress) && validPort(rule.targetPort)
}
const validTunnels = (rules: TunnelRule[] | undefined) => rules === undefined ||
  (Array.isArray(rules) && rules.length <= 32 && rules.every(validTunnelRule))

export function validSshProxy(proxy: SshProxy): boolean {
  return !!proxy && (proxy.type === 'direct' || (
    (proxy.type === 'socks5' || proxy.type === 'http') &&
    typeof proxy.address === 'string' && validAddress(proxy.address) &&
    validPort(proxy.port) &&
    // oxlint-disable-next-line no-control-regex -- Reject control bytes in proxy usernames.
    (proxy.username === undefined || (typeof proxy.username === 'string' && proxy.username.length <= 255 && !/[\x00-\x1f\x7f:]/.test(proxy.username)))
  ))
}
export function validHost(h: Host): boolean {
  return !!h && typeof h.address === 'string' && validAddress(h.address) && validPort(h.port)
    // oxlint-disable-next-line no-control-regex -- Reject control bytes in host identity fields.
    && [h.name, h.user, h.group, h.id].every(x => typeof x === 'string' && x.trim() && x.length <= 100 && !/[\x00-\x1f\x7f]/.test(x))
    && !h.user.includes(':') && typeof h.os === 'string' && typeof h.auth === 'string'
    && ['password', 'key','agent'].includes(h.auth) && Object.hasOwn(systemNames, h.os)
    && (h.proxy === undefined || validSshProxy(h.proxy))
    // oxlint-disable-next-line no-control-regex -- A jump host reference must not contain control characters.
    && (h.jumpHostId === undefined || (typeof h.jumpHostId === 'string' && h.jumpHostId.length > 0 && h.jumpHostId.length <= 100 && !/[\x00-\x1f\x7f]/.test(h.jumpHostId)))
    // oxlint-disable-next-line no-control-regex -- Reject control characters in SSH aliases.
    && (h.sshAlias === undefined || (typeof h.sshAlias === 'string' && h.sshAlias.trim() === h.sshAlias && h.sshAlias.length > 0 && h.sshAlias.length <= 100 && !/[\x00-\x1f\x7f]/.test(h.sshAlias)))
    // oxlint-disable-next-line no-control-regex -- Host tags must be printable.
    && (h.tags===undefined||Array.isArray(h.tags)&&h.tags.length<=16&&h.tags.every(t=>typeof t==='string'&&/^[^\x00-\x1f,]{1,24}$/.test(t)))
    && (h.terminalPalette===undefined||typeof h.terminalPalette==='string'&&/^[a-zA-Z0-9_-]{0,80}$/.test(h.terminalPalette))
    && (h.encoding===undefined||['utf-8','gb18030','gbk','shift-jis','windows-1252'].includes(h.encoding))
    // oxlint-disable-next-line no-control-regex -- Reject control sequences in saved startup commands.
    && (h.startupCommand===undefined||(typeof h.startupCommand==='string'&&h.startupCommand.length<=512&&!/[\x00-\x1f\x7f]/.test(h.startupCommand)))
    && (h.keepalive===undefined||Number.isInteger(h.keepalive)&&h.keepalive>=0&&h.keepalive<=600)
    && (h.keepaliveCount===undefined||Number.isInteger(h.keepaliveCount)&&h.keepaliveCount>=1&&h.keepaliveCount<=20)
    && (h.timeout===undefined||Number.isInteger(h.timeout)&&h.timeout>=5&&h.timeout<=300)
    && validTunnels(h.tunnels)
}
export function safeHost(h: Host): Host {
  const {name, address, port, user, group, id, os, auth, favorite, jumpHostId} = h
  const proxy = !h.proxy ? undefined : h.proxy.type === 'direct' ? { type: 'direct' as const }
    : { type: h.proxy.type, address: h.proxy.address, port: h.proxy.port, ...(h.proxy.username ? { username: h.proxy.username } : {}) }
  const tunnels = h.tunnels?.length ? h.tunnels.map(rule => ({
    id: rule.id, type: rule.type, bindAddress: rule.bindAddress, bindPort: rule.bindPort,
    ...(rule.targetAddress !== undefined ? { targetAddress: rule.targetAddress } : {}),
    ...(rule.targetPort !== undefined ? { targetPort: rule.targetPort } : {}),
    autoStart: Boolean(rule.autoStart), autoReconnect: Boolean(rule.autoReconnect ?? rule.autoStart),
  })) : undefined
  return {name, address, port, user, group, id, os, auth, favorite: !!favorite, ...(proxy ? { proxy } : {}),
    ...(h.terminalPalette?{terminalPalette:h.terminalPalette}:{}),
    ...(h.encoding&&h.encoding!=='utf-8'?{encoding:h.encoding}:{}),
    ...(h.startupCommand?.trim()?{startupCommand:h.startupCommand.trim()}:{}),
    ...(h.forwardAgent===true?{forwardAgent:true}:{}),
    ...(h.production===true?{production:true}:{}), ...(h.compression===true?{compression:true}:{}),
    ...(h.tags?.length?{tags:[...h.tags]}:{}), ...(h.timeout?{timeout:h.timeout}:{}),
    ...(h.keepalive!==undefined?{keepalive:h.keepalive}:{}), ...(h.keepaliveCount?{keepaliveCount:h.keepaliveCount}:{}),
    ...(jumpHostId ? { jumpHostId } : {}), ...(tunnels ? { tunnels } : {}),
    ...(h.sshAlias ? { sshAlias: h.sshAlias } : {})}
}
/** Returns the jump hosts in connection order (outermost first). The target itself is not included. */
export function resolveJumpChain(host: Host, hosts: Host[], maxJumps = 3): Host[] {
  const chain: Host[] = []
  const seen = new Set<string>([host.id])
  let current: Host | undefined = host
  while (current?.jumpHostId) {
    const next = hosts.find(h => h.id === current!.jumpHostId)
    if (!next || next.demo) throw new Error(uiText('shared.jumpHost') + current.jumpHostId + uiText('shared.wasNotFoundCheckTheConnectionSettings'))
    if (seen.has(next.id)) throw new Error(uiText('shared.jumpHostsFormACycleCheckThe'))
    if (chain.length >= maxJumps) throw new Error(uiText('shared.jumpHostsAreLimitedTo') + maxJumps + uiText('shared.hops'))
    seen.add(next.id)
    chain.unshift(next)
    current = next
  }
  return chain
}
export function target(h: Pick<Host, 'address' | 'port'>) {
  return (h.address.includes(':') ? '[' + h.address + ']' : h.address).toLowerCase() + ':' + h.port
}
// Render directional controls literally so a label or account cannot reorder the address.
export function visibleIdentity(text: string) {
  return text.replace(/\p{Bidi_Control}/gu, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
}
export function errorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  return uiNotice(msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '').replace(/^Error: /, ''))
}

export const defaultPreferences: Preferences = {
  theme: 'system', fontSize: 14, cursor: 'block', cursorBlink: true, wallpaper: 0, copySelection:false, rightPaste:false, followTerminal:true,
  reducedMotion: false, showOrb: true, monitorSeconds: 2, showDemo: true, showHidden: false,
  terminalTheme: 'midnight', fontFamily: '', fontCjk: '', bgImage: '', bgOpacity: 0.35, bgBlur: 0,
  highlightKeywords: true, autoRecordLog: false,
  webgl: true, ligatures: false, scrollback: 10000, cursorCompletion: true, showCommandBar: true, inlineAi: true,
  confirmMultilinePaste: true, restoreLayout: true,
}
// A saved snippet may have been edited. Only translate unmodified bundled entries.
export function snippetCaption(snippet: Snippet) {
  return starterSnippets.some(item => item.id === snippet.id && item.command === snippet.command && item.name === snippet.name)
    ? uiLabel(snippet.name)
    : snippet.name
}

export const starterSnippets: Snippet[] = [
  {id: 'sys', name: '系统信息', command: 'uname -a'},
  {id: 'space', name: '磁盘空间', command: 'df -h'},
  {id: 'mem', name: '内存使用', command: 'free -h'},
  {id: 'ls', name: '显示所有文件', command: 'ls -lah'},
  {id: 'up', name: '运行时间与负载', command: 'uptime'},
  {id: 'process', name: '进程概览', command: 'ps aux | head'},
]
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export function formatBytes(value: number, digits = 1, speed = false): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  const index = clamp(Math.floor(Math.log(Math.max(1, value)) / Math.log(1024)), 0, units.length - 1)
  return Number((value / 1024 ** index).toFixed(index === 0 ? 0 : digits)) + ' ' + units[index] + (speed ? '/s' : '')
}
export const two = (n: number) => String(n).padStart(2, '0')
export const duration = (seconds: number) => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60].map(two).join(':')
export const uptime = (seconds: number) => {
  const d = Math.floor(seconds / 86400)
  const h = Math.floor(seconds / 3600) % 24
  const m = Math.floor(seconds / 60) % 60
  return (d ? d + uiText('shared.d') : '') + (h || d ? h + uiText('shared.h') : '') + m + uiText('shared.m')
}
export const fileTime = (time: number) => {
  const d = new Date(time)
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes())
}
export function permissions(mode: number, type: string) {
  const bits = 'rwxrwxrwx'.split('').map((bit, i) => (mode & (1 << (8 - i))) ? bit : '-')
  if (mode & 0o4000) bits[2] = bits[2] === 'x' ? 's' : 'S'
  if (mode & 0o2000) bits[5] = bits[5] === 'x' ? 's' : 'S'
  if (mode & 0o1000) bits[8] = bits[8] === 'x' ? 't' : 'T'
  return (type === 'dir' ? 'd' : type === 'link' ? 'l' : '-') + bits.join('')
}
export const TEXT_LIMIT = 1024 * 1024
/** POSIX single-quote escaping for remote shell arguments. */
export const shQuote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'"
export const id = (): string => {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2,'0')).join('')
}
