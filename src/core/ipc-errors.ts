/** Typed IPC / SSH failure codes. Survive Electron IPC as a `[CODE]` prefix. */
export const IPC_ERROR_CODES = [
  'UNTRUSTED_SENDER',
  'UI_LOCKED',
  'SESSION_GONE',
  'HOST_INVALID',
  'SSH_AUTH',
  'SSH_FINGERPRINT',
  'SSH_TIMEOUT',
  'SSH_REFUSED',
  'SSH_DNS',
  'SSH_PROXY',
  'SSH_JUMP_UNREACHABLE',
  'SSH_JUMP_AUTH',
  'SSH_JUMP_FINGERPRINT',
  'SSH_JUMP_FORWARD',
  'SSH_CANCELLED',
  'SSH_CONFIG_UNREADABLE',
  'SSH_CONFIG_UNSAFE_INCLUDE',
  'KNOWN_HOSTS_UNREADABLE',
  'RETRY_UNAVAILABLE',
  'IPC_INVALID',
] as const

export type IpcErrorCode = typeof IPC_ERROR_CODES[number]

const CODE_SET = new Set<string>(IPC_ERROR_CODES)

export class IpcError extends Error {
  readonly code: IpcErrorCode
  readonly hop?: string
  constructor(code: IpcErrorCode, message: string, hop?: string) {
    super(formatIpcError(code, message))
    this.name = 'IpcError'
    this.code = code
    this.hop = hop
  }
}

export function formatIpcError(code: IpcErrorCode, message: string) {
  const text = message.replace(/^\[[A-Z0-9_]+\]\s*/, '')
  return '[' + code + '] ' + text
}

export function parseIpcError(reason: string): { code?: IpcErrorCode; message: string } {
  const raw = String(reason ?? '').trim()
  const match = /^\[([A-Z0-9_]+)\]\s*([\s\S]*)$/.exec(raw)
  if (!match || !CODE_SET.has(match[1])) return { message: raw }
  return { code: match[1] as IpcErrorCode, message: match[2] || raw }
}

export function ipcErrorMessage(err: unknown) {
  if (err instanceof IpcError) return err.message
  if (err instanceof Error) return err.message
  return String(err ?? '')
}

export function isIpcErrorCode(value: unknown): value is IpcErrorCode {
  return typeof value === 'string' && CODE_SET.has(value)
}
