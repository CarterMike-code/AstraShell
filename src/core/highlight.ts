// ANSI-aware terminal keyword highlighter and clean ANSI stripper for session logs.

// oxlint-disable-next-line no-control-regex -- ANSI tokens start with ESC and can end with BEL or ST.
const ANSI_TOKEN_RE = /(\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_])/g
// oxlint-disable-next-line no-control-regex -- Detect the escape sequence for entering the alternate screen.
const ALT_ENTER_RE = /\x1b\[\?(?:1049|1047|47)h/
// oxlint-disable-next-line no-control-regex -- Detect the escape sequence for leaving the alternate screen.
const ALT_EXIT_RE = /\x1b\[\?(?:1049|1047|47)l/

const KEYWORD_RE = new RegExp(
  [
    '(?<err>\\b(?:ERROR|FATAL|CRITICAL|EXCEPTION|FAILED|FAILURE|PANIC|Traceback)\\b)',
    '(?<warn>\\b(?:WARN|WARNING|DEPRECATED)\\b)',
    '(?<ok>\\b(?:SUCCESS|PASSED|ACTIVE|RUNNING|LISTEN|CONNECTED)\\b)',
    '(?<ip>\\b(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\b)',
  ].join('|'),
  'g',
)

const COLOR_ERR = '\x1b[38;5;203m'
const COLOR_WARN = '\x1b[38;5;214m'
const COLOR_OK = '\x1b[38;5;78m'
const COLOR_IP = '\x1b[38;5;81m'
const FG_RESET = '\x1b[39m'

/** Track whether the remote terminal entered/exited the alternate screen buffer (vim, htop, less). */
export function updateAltScreenState(chunk: string, current: boolean): boolean {
  let state = current
  // oxlint-disable-next-line no-control-regex -- Track alternate-screen escape sequences in wire order.
  const matches = chunk.matchAll(/\x1b\[\?(?:1049|1047|47)([hl])/g)
  for (const m of matches) {
    state = m[1] === 'h'
  }
  return state
}

/** Detect Zmodem rz (upload) or sz (download) initiation frame so the terminal never hangs on raw binary. */
export function detectZmodemTrigger(chunk: string): 'rz' | 'sz' | null {
  if (!chunk.includes('\x18B')) return null
  // oxlint-disable-next-line no-control-regex -- The ZMODEM receive signature includes CAN (0x18).
  if (/\*\*\x18B00000000000000/.test(chunk)) return 'rz'
  // oxlint-disable-next-line no-control-regex -- The ZMODEM send signature includes CAN (0x18).
  if (/\*\*\x18B01/.test(chunk)) return 'sz'
  return null
}

/** Remove ANSI CSI/OSC escape sequences for clean plain-text session logs. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_TOKEN_RE, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

/**
 * Colorize high-signal operational keywords and IPv4 addresses in plain text segments ONLY.
 * Never mutates ANSI escape sequences or alternate-screen output.
 */
export function highlightTerminalText(text: string): string {
  if (!text || ALT_ENTER_RE.test(text) || ALT_EXIT_RE.test(text)) return text
  const parts = text.split(ANSI_TOKEN_RE)
  let changed = false
  for (let i = 0; i < parts.length; i += 2) {
    const seg = parts[i]
    if (!seg) continue
    const next = seg.replace(KEYWORD_RE, (match, ...args) => {
      const groups = args.at(-1) as Record<string, string | undefined> | undefined
      if (!groups) return match
      if (groups.err) return `${COLOR_ERR}${match}${FG_RESET}`
      if (groups.warn) return `${COLOR_WARN}${match}${FG_RESET}`
      if (groups.ok) return `${COLOR_OK}${match}${FG_RESET}`
      if (groups.ip) return `${COLOR_IP}${match}${FG_RESET}`
      return match
    })
    if (next !== seg) {
      parts[i] = next
      changed = true
    }
  }
  return changed ? parts.join('') : text
}
