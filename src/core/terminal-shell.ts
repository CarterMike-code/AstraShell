import type { IBuffer, IMarker, Terminal } from '@xterm/xterm'
import { paths } from './shared'
import { redactForChat, sensitiveFile } from './privacy'
import type { RemoteEntry } from './types'

type Point = { marker: IMarker; x: number }
type Block = { command: Point; output: Point; end: Point; code?: number; elapsed: number }
type Cursor = { line: number; x: number }

function point(p: Point): Cursor { return {line:p.marker.line, x:p.x} }

// Read only text already echoed by the terminal. Never assemble an input log.
// Markers follow scrollback, and dropping them releases their rows for normal trimming.
export function spanText(buffer: IBuffer, from: Cursor, to: Cursor, limit: number): string | undefined {
  if (from.line < 0 || from.line > to.line || to.line >= buffer.length) return
  let text = ''
  for (let i = from.line; i <= to.line; i++) {
    const line = buffer.getLine(i)
    if (!line) return
    if (i > from.line && !line.isWrapped) text += '\n'
    const start = i === from.line ? from.x : 0
    const end = i === to.line ? to.x : line.length
    if (start > end || end > line.length) return
    text += line.translateToString(i !== to.line, start, end)
    if (text.length > limit) return
  }
  return text.replace(/\n$/, '')
}

const secret = /pass(?:word|wd|phrase)|\bsecret\b|token|api[_-]?key|\bauthorization\b|\bcookie\b|(?:^|\s)-p(?:\s|$)|(?:^|\s)(?:sshpass|env|printenv|export|set|history|read)(?:\s|$)|\b[A-Za-z0-9_/-]{32,}\b|密码|密钥|令牌/i
export function publicCommand(text: string, token='') {
  if (!text || secret.test(text) || redactForChat(text, token) !== text || text.split(/\s+/).some(arg => sensitiveFile(arg.replace(/['"]/g,'')))) return ''
  return text
}
export function blockOutput(text: string, token='') {
  return redactForChat(text, token).split('\n').map(line=>secret.test(line) ? '[敏感行已隐藏]' : line).join('\n')
}

function releaseBlock(block: Block) {
  block.command.marker.dispose()
  block.output.marker.dispose()
  block.end.marker.dispose()
}

/** OSC 133 state machine. Only accept B → C → D from the normal buffer.
 * Additional OSC parameters and shell-provided command strings are never trusted.
 * No side effects beyond rendering block metadata. */
export class ShellBlocks {
  readonly entries: Block[] = []
  private start?: Point
  private output?: Point
  private started = 0
  private integrated = false
  private focusLine?: number
  constructor(private term: Terminal, private changed: ()=>void) {}
  private mark() {
    const marker = this.term.registerMarker()
    if (marker) return {marker, x:this.term.buffer.active.cursorX}
  }
  private cancel() {
    this.start?.marker.dispose()
    this.output?.marker.dispose()
    this.start = this.output = undefined
  }
  clear() {
    this.cancel()
    this.integrated=false
    this.focusLine=undefined
    this.entries.splice(0).forEach(releaseBlock)
  }
  handle(value: string) {
    if (this.term.buffer.active.type !== 'normal') return true
    const kind = value.split(';',1)[0]
    if (kind === 'A' || kind === 'B') {
      this.cancel()
      this.integrated=true
      if (kind === 'B') this.start = this.mark()
    } else if (kind === 'C' && this.start && !this.output) {
      this.output = this.mark()
      this.started = performance.now()
    } else if (kind === 'D') {
      if (!this.start || !this.output || this.start.marker.isDisposed || this.output.marker.isDisposed) {
        this.cancel()
        return true
      }
      const end = this.mark()
      if (!end) { this.cancel(); return true }
      const status = value.split(';',2)[1] || ''
      const code = /^\d{1,5}$/.test(status) ? Number(status) : undefined
      const block = {command:this.start, output:this.output, end, code, elapsed:Math.round(performance.now()-this.started)}
      this.start = this.output = undefined
      this.entries.unshift(block)
      if (this.entries.length > 40) releaseBlock(this.entries.pop()!)
      this.changed()
    }
    return true
  }
  live() {
    return this.entries.filter(item => !item.command.marker.isDisposed && !item.end.marker.isDisposed)
  }
  nearest(line = this.term.buffer.active.viewportY) {
    const items = this.live()
    if (!items.length) return
    let best = items[0], distance = Math.abs(items[0].command.marker.line - line)
    for (const item of items) {
      const next = Math.abs(item.command.marker.line - line)
      if (next < distance) { best = item; distance = next }
    }
    return best
  }
  jump(direction: -1 | 1) {
    const items = this.live().slice().sort((a, b) => a.command.marker.line - b.command.marker.line)
    if (!items.length) return
    const buffer = this.term.buffer.active
    const line = this.focusLine ?? (buffer.viewportY < buffer.baseY ? buffer.viewportY : buffer.baseY + buffer.cursorY)
    let index = direction < 0 ? 0 : items.length - 1
    if (direction < 0) {
      for (let i = items.length - 1; i >= 0; i--) if (items[i].command.marker.line < line) { index = i; break }
    } else {
      const next = items.findIndex(item => item.command.marker.line > line)
      if (next >= 0) index = next
    }
    const block = items[index]
    if (!block || block.command.marker.line < 0) return
    this.focusLine = block.command.marker.line
    this.term.scrollToLine(block.command.marker.line)
    this.term.selectLines(block.command.marker.line, Math.max(block.command.marker.line, block.end.marker.line - 1))
    return block
  }
  command(block: Block, token='') {
    const text = spanText(this.term.buffer.normal, point(block.command), point(block.output), 2048)
    return text ? publicCommand(text.trim(), token) : ''
  }
  outputText(block: Block, token='') {
    if (!this.command(block, token)) return
    const text=spanText(this.term.buffer.normal, point(block.output), point(block.end), 65536)
    return text === undefined ? undefined : blockOutput(text, token)
  }
  // For shells without semantic markers, only use conventional prompt suffixes.
  // Ignore partial edits, alternate screens, password prompts and scrolled views.
  prompt(token='') {
    const b = this.term.buffer.active
    if (b.type !== 'normal' || b.viewportY !== b.baseY) return ''
    const line = b.baseY + b.cursorY
    const row = b.getLine(line)
    if (!row || row.translateToString(true,b.cursorX)) return ''
    if (this.integrated) {
      if (!this.start || this.output) return ''
      const text=spanText(b, point(this.start), {line,x:b.cursorX}, 256)
      return text ? publicCommand(text, token) : ''
    }
    const raw=row.translateToString(false,0,b.cursorX)
    const text=raw.match(/^[^#$%>]{0,180}[#$%>] ([\p{L}\p{N}_. /+-]{1,256})$/u)?.[1]
    return text ? publicCommand(text, token) : ''
  }
}

const commands = [
  'cat ', 'cd ', 'clear', 'date', 'df -h', 'docker ', 'du -sh ', 'echo ', 'fastfetch', 'find ', 'free -h',
  'git ', 'grep ', 'head ', 'hostname', 'journalctl ', 'kubectl ', 'less ', 'ls -lah', 'ps aux', 'pwd',
  'systemctl ', 'tail -f ', 'top', 'uname -a', 'uptime', 'whoami',
]
const subcommands = new Map([
  ['docker', ['compose ps', 'container ls', 'images', 'inspect ', 'logs ', 'ps -a', 'stats']],
  ['git', ['branch', 'diff', 'log --oneline', 'remote -v', 'show ', 'status']],
  ['systemctl', ['is-active ', 'list-units', 'show ', 'status ']],
  ['kubectl', ['describe ', 'get pods', 'get services', 'logs ']],
  ['journalctl', ['-f', '-n 100', '-u ']],
])
const safeChars = /^[\p{L}\p{N}_. /+-]+$/u
type Candidate = { value:string; kind:'命令'|'子命令'|'历史'|'目录'|'文件' }
export function cursorCandidates(input:string, history:string[], files:RemoteEntry[], current:string, token=''):Candidate[] {
  if (input.length < 2 || input.length > 256 || !safeChars.test(input) || !publicCommand(input, token)) return []
  const out:Candidate[] = []
  const add=(value:string, kind:Candidate['kind'])=>{
    if (out.length>=5 || value===input || !value.startsWith(input) || !safeChars.test(value) ||
        !publicCommand(value, token) || out.some(c=>c.value===value)) return
    out.push({value,kind})
  }
  for (const h of history) {
    if (/^(cat|cd|date|df|du|free|git|head|ls|ps|pwd|tail|uname|uptime|whoami) /.test(h)) add(h,'历史')
    if (out.length===2) break
  }
  const parts=input.split(' ')
  const cmd=parts[0]
  for (const sub of subcommands.get(cmd) ?? []) add(cmd+' '+sub, '子命令')
  for (const value of commands) add(value,'命令')
  if (!/^(?:cat|cd|head|ls|less|tail|du|find)$/.test(cmd) || parts.length < 2) return out
  const last=parts.at(-1)!
  const prefix=last.slice(0,last.lastIndexOf('/')+1)
  if (prefix && paths.join(current,prefix)!==current) return out
  const base=last.slice(prefix.length)
  const before=input.slice(0,input.length-base.length)
  for (const entry of files) {
    if (out.length>=5) break
    if (!entry.name.startsWith(base) || (!base.startsWith('.') && entry.name.startsWith('.')) ||
        !/^[\p{L}\p{N}_.+][\p{L}\p{N}_.+-]*$/u.test(entry.name) || sensitiveFile(paths.join(current,entry.name))) continue
    if (entry.type==='dir') add(before+entry.name+'/', '目录')
    else if (entry.type==='file' && cmd!=='cd') add(before+entry.name+' ', '文件')
  }
  return out
}

// Link only explicit POSIX paths and file locations. Do not reinterpret URLs.
export function fileLinks(text:string) {
  const matches = text.matchAll(/(?:^|[\s("'[])(\/(?!\/)[\p{L}\p{N}./_+-]+|(?:\.\.?\/)?[\p{L}\p{N}._+-]+(?:\/[\p{L}\p{N}._+-]+)*)(?::([1-9]\d{0,6})(?::([1-9]\d{0,5}))?)?(?=$|[\s:)"'\],])/gu)
  return Array.from(matches).flatMap(match=>{
    const [,path,line,column] = match
    if ((!line && !path.startsWith('/')) || path.endsWith('/') || sensitiveFile(path)) return []
    const raw=match[0].slice(match[0].indexOf(path))
    return [{path,raw,start:match.index!+match[0].length-raw.length,line:line?Number(line):1,column:column?Number(column):1}]
  })
}
