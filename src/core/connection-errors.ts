import { uiNotice } from './ui-text'
import { parseIpcError, type IpcErrorCode } from './ipc-errors'

export type ConnectionFailureKind = 'clean' | 'auth' | 'refused' | 'timeout' | 'dns' | 'fingerprint' | 'proxy' | 'jump' | 'other'

const CODE_KIND: Partial<Record<IpcErrorCode, ConnectionFailureKind>> = {
  SSH_AUTH: 'auth',
  SSH_JUMP_AUTH: 'jump',
  SSH_FINGERPRINT: 'fingerprint',
  SSH_JUMP_FINGERPRINT: 'fingerprint',
  SSH_TIMEOUT: 'timeout',
  SSH_JUMP_UNREACHABLE: 'jump',
  SSH_JUMP_FORWARD: 'jump',
  SSH_REFUSED: 'refused',
  SSH_DNS: 'dns',
  SSH_PROXY: 'proxy',
}

const CLEAN = new Set([
  '连接已断开', 'Disconnected',
  '远程会话已结束', 'Remote session ended',
  '连接已结束', 'Connection ended',
  '连接已取消', 'Connection canceled',
  '会话已结束', 'Session ended',
])

function haystack(reason: string) {
  const raw = reason.trim()
  return raw + '\n' + raw.toLowerCase() + '\n' + uiNotice(raw) + '\n' + uiNotice(raw).toLowerCase()
}

function has(hay: string, needles: string[]) {
  return needles.some(needle => hay.includes(needle) || hay.includes(needle.toLowerCase()))
}

// Classify both the original main-process Chinese reason and the English uiNotice form.
// Session state keeps the original string so retry logic never depends on the UI locale.
export function connectionFailureKind(reason: string): ConnectionFailureKind {
  const parsed = parseIpcError(reason)
  if (parsed.code && CODE_KIND[parsed.code]) return CODE_KIND[parsed.code]!
  const raw = parsed.message.trim()
  if (!raw) return 'other'
  if (CLEAN.has(raw) || CLEAN.has(uiNotice(raw))) return 'clean'
  if (/^跳板机\s/.test(raw) || /^Jump host\s/i.test(raw)) return 'jump'
  const hay = haystack(raw)
  if (has(hay, ['代理', 'proxy'])) return 'proxy'
  if (has(hay, ['指纹', 'fingerprint', '主机公钥', 'host key'])) return 'fingerprint'
  if (has(hay, ['身份验证失败', 'authentication failed', '二次验证', 'private key', '私钥'])) return 'auth'
  if (has(hay, ['拒绝', 'refused'])) return 'refused'
  if (has(hay, ['超时', '无法访问', 'timeout', 'timed out', 'unreachable', 'reset'])) return 'timeout'
  if (has(hay, ['无法解析', 'cannot resolve', 'enotfound'])) return 'dns'
  return 'other'
}

export function isCleanDisconnect(reason: string) {
  return connectionFailureKind(reason) === 'clean'
}

export function shouldPromptCredentials(reason: string) {
  const kind = connectionFailureKind(reason)
  return kind === 'auth' || kind === 'fingerprint' || kind === 'jump' && /身份验证|authentication|私钥|private key/i.test(reason)
}
