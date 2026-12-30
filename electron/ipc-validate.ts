import { IpcError } from '../src/core/ipc-errors'
import { validHost } from '../src/core/shared'

export type IpcValidation =
  | { ok: true }
  | { ok: false; error: IpcError }

const SESSION_ID = /^[A-Za-z0-9._:-]{1,80}$/
const MAX_TEXT = 2 ** 21

function fail(message: string): IpcValidation {
  return { ok: false, error: new IpcError('IPC_INVALID', message) }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isSessionId(value: unknown): value is string {
  return typeof value === 'string' && SESSION_ID.test(value)
}

function isSafeText(value: unknown, max = MAX_TEXT): value is string {
  return typeof value === 'string' && value.length <= max && !value.includes('\0')
}

function isDimensions(value: unknown): boolean {
  if (!isRecord(value)) return false
  const cols = value.cols, rows = value.rows
  return Number.isInteger(cols) && Number.isInteger(rows) && (cols as number) > 0 && (rows as number) > 0 && (cols as number) <= 1000 && (rows as number) <= 1000
}

function isHost(value: unknown): boolean {
  return isRecord(value) && validHost(value as never)
}

type Spec = (args: unknown[]) => IpcValidation

const OPAQUE_ID = /^[A-Za-z0-9_-]{8,96}$/
function isOpaqueId(value: unknown): value is string {
  return typeof value === 'string' && OPAQUE_ID.test(value)
}

function isRetentionPatch(value: unknown): boolean {
  if (!isRecord(value)) return false
  for (const [k, v] of Object.entries(value)) {
    if (k === 'maxSnapshots') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 500) return false
    } else if (k === 'maxAgeDays') {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 365) return false
    } else {
      return false
    }
  }
  return Object.keys(value).length > 0
}

function isAiFileAction(value: unknown): boolean {
  if (!isRecord(value)) return false
  const op = value.op
  if (!isSafeText(value.path, 8192)) return false
  if (op === 'mkdir') return true
  if (op === 'rename') return isSafeText(value.target, 8192)
  if (op === 'chmod') return typeof value.mode === 'number' && Number.isInteger(value.mode) && value.mode >= 0 && value.mode <= 0o7777
  if (op === 'remove') {
    if (typeof value.directory !== 'boolean') return false
    if (value.recursive !== undefined && typeof value.recursive !== 'boolean') return false
    if (value.recursive === true && value.directory !== true) return false
    return true
  }
  return false
}

function isAuditInput(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (!isSafeText(value.tool, 80) || !isSafeText(value.summary, 400)) return false
  if (value.status !== 'ok' && value.status !== 'denied' && value.status !== 'error') return false
  if (value.durationMs !== undefined && (typeof value.durationMs !== 'number' || !Number.isFinite(value.durationMs) || value.durationMs < 0)) return false
  if (value.sessionId !== undefined && !isSessionId(value.sessionId)) return false
  if (value.undoReason !== undefined && !isSafeText(value.undoReason, 400)) return false
  return true
}

const isSemverString = (value: unknown): value is string =>
  typeof value === 'string' && /^\d+\.\d+\.\d+$/.test(value)

const none: Spec = args => args.every(item => item === undefined) ? { ok: true } : fail('该请求不接受参数')
const session: Spec = args => isSessionId(args[0]) ? { ok: true } : fail('会话标识无效')
const sessionText: Spec = args => isSessionId(args[0]) && isSafeText(args[1]) ? { ok: true } : fail('会话输入无效')
const sessionSize: Spec = args => isSessionId(args[0]) && isDimensions(args[1]) ? { ok: true } : fail('终端尺寸无效')
const sessionAck: Spec = args => isSessionId(args[0]) && typeof args[1] === 'number' && Number.isFinite(args[1]) && args[1] >= 0 ? { ok: true } : fail('确认字节数无效')

const SPECS: Record<string, Spec> = {
  'window:locale': args => args[0] === 'en-US' || args[0] === 'zh-CN' ? { ok: true } : fail('界面语言无效'),
  'challenge:answer': args => isSafeText(args[0], 80) ? { ok: true } : fail('确认请求无效'),
  'link:open': args => isSafeText(args[0], 2048) ? { ok: true } : fail('链接无效'),
  'update:check': none,
  'update:check-now': none,
  'update:download': args => isSemverString(args[0]) ? { ok: true } : fail('更新版本号无效'),
  'update:cancel': none,
  'update:install': args => args.length === 1 && isSemverString(args[0]) ? { ok: true } : fail('更新版本号无效'),
  'update:reveal': args => isSemverString(args[0]) ? { ok: true } : fail('更新版本号无效'),
  'ssh:agent': none,
  'key:list': none,
  'key:generate': args => isRecord(args[0]) && isSafeText(args[0].name, 80) ? { ok: true } : fail('密钥参数无效'),
  'key:read-public': args => isSafeText(args[0], 120) ? { ok: true } : fail('公钥名称无效'),
  'local:shells': none,
  'local:open': args => isSessionId(args[0]) && isSafeText(args[1], 80) && (args[2] === undefined || isDimensions(args[2])) ? { ok: true } : fail('本地终端参数无效'),
  'local:resize': sessionSize,
  'local:ack': sessionAck,
  'local:input': sessionText,
  'local:close': session,
  'ssh:import': none,
  'clipboard:read-text': none,
  'clipboard:write-text': args => isSafeText(args[0]) ? { ok: true } : fail('剪贴板文本无效或过长'),
  'known:list': none,
  'known:forget': args => isSafeText(args[0], 300) && (args[1] === undefined || isSafeText(args[1], 80)) ? { ok: true } : fail('主机指纹参数无效'),
  'ssh:import-known-hosts': none,
  'key:has': args => isHost(args[0]) ? { ok: true } : fail('主机配置无效'),
  'key:forget': args => isSafeText(args[0], 80) ? { ok: true } : fail('主机标识无效'),
  'key:remember': args => isHost(args[0]) && isSafeText(args[1], 80) ? { ok: true } : fail('密钥绑定参数无效'),
  'credentials:has': args => Array.isArray(args[0]) && Array.isArray(args[1]) ? { ok: true } : fail('凭据查询参数无效'),
  'credentials:forget': args => isSafeText(String(args[0] ?? ''), 80) ? { ok: true } : fail('主机标识无效'),
  'key:pick': none,
  'key:release': args => isSafeText(args[0], 80) ? { ok: true } : fail('密钥标识无效'),
  'ssh:route': args => isHost(args[0]) ? { ok: true } : fail('主机配置无效'),
  'ssh:probe': args => isHost(args[0]) ? { ok: true } : fail('主机配置无效'),
  'ssh:stage': args => isSafeText(args[0], 80) && isHost(args[1]) && isRecord(args[2]) ? { ok: true } : fail('登录暂存参数无效'),
  'ssh:discard': args => isSafeText(args[0], 80) ? { ok: true } : fail('登录票据无效'),
  'ssh:connect': args => args.length <= 6 && isSessionId(args[0]) && isHost(args[1]) && isRecord(args[2]) && isDimensions(args[3])
    && (args[4] === undefined || (Array.isArray(args[4]) && args[4].every(isHost)))
    && (args[5] === undefined || args[5] === 'reconnect') ? { ok: true } : fail('连接参数无效'),
  'ssh:disconnect': session,
  'ssh:retry-now': session,
  'ssh:input': sessionText,
  'ssh:exec': args => isSessionId(args[0]) && isSafeText(args[1], 8000) && (args[2] === undefined || (typeof args[2] === 'number' && args[2] > 0 && args[2] <= 600000)) ? { ok: true } : fail('命令执行参数无效'),
  'ssh:ack': sessionAck,
  'ssh:resize': sessionSize,
  'ssh:metrics': session,
  'tunnel:start': args => isSessionId(args[0]) && isRecord(args[1]) ? { ok: true } : fail('隧道参数无效'),
  'tunnel:stop': args => isSessionId(args[0]) && isSafeText(args[1], 80) ? { ok: true } : fail('隧道标识无效'),
  'tunnel:list': session,
  'fs:list': args => isSessionId(args[0]) && isSafeText(args[1], 4096) ? { ok: true } : fail('文件列表参数无效'),
  'fs:resolve-link': args => isSessionId(args[0]) && isSafeText(args[1], 4096) ? { ok: true } : fail('链接路径无效'),
  'fs:window': args => isSessionId(args[0]) && isSafeText(args[1], 4096) && (args[2] === 'end' || (typeof args[2] === 'number' && args[2] >= 0)) && typeof args[3] === 'number' && args[3] > 0 ? { ok: true } : fail('文件窗口参数无效'),
  'fs:read': args => isSessionId(args[0]) && isSafeText(args[1], 4096) ? { ok: true } : fail('读取路径无效'),
  'fs:change': args => isSessionId(args[0]) && isRecord(args[1]) && isSafeText(args[1].op, 40) ? { ok: true } : fail('文件操作无效'),
  'fs:upload': args => isSessionId(args[0]) && isSafeText(args[1], 4096) ? { ok: true } : fail('上传目录无效'),
  'fs:upload-dir': args => isSessionId(args[0]) && isSafeText(args[1], 4096) ? { ok: true } : fail('上传目录无效'),
  'archive:preview': args => isSessionId(args[0]) && isSafeText(args[1], 4096) ? { ok: true } : fail('压缩包路径无效'),
  'archive:extract': args => isSessionId(args[0]) && isSafeText(args[1], 80) ? { ok: true } : fail('解压票据无效'),
  'session:start-log': args => isSessionId(args[0]) && isSafeText(args[1], 40) && isDimensions(args[2]) ? { ok: true } : fail('日志参数无效'),
  'session:stop-log': session,
  'session:save-log': args => isSafeText(args[0], 200) && isSafeText(args[1], 8_000_000) ? { ok: true } : fail('日志导出参数无效'),
  'sync:webdav': args => isRecord(args[0]) && (args[0].method === 'GET' || args[0].method === 'PUT') && isSafeText(args[0].url, 2048) ? { ok: true } : fail('同步请求无效'),
  'fs:upload-paths': args => isSessionId(args[0]) && isSafeText(args[1], 4096) && Array.isArray(args[2]) && args[2].every(item => isSafeText(item, 4096)) ? { ok: true } : fail('上传路径无效'),
  'fs:download': args => isSessionId(args[0]) && isSafeText(args[1], 4096) ? { ok: true } : fail('下载路径无效'),
  'fs:download-many': args => isSessionId(args[0]) && Array.isArray(args[1]) && args[1].every(item => isSafeText(item, 4096)) ? { ok: true } : fail('批量下载参数无效'),
  'fs:relay': args => isSessionId(args[0]) && isSafeText(args[1], 4096) && isSessionId(args[2]) && isSafeText(args[3], 4096) ? { ok: true } : fail('跨主机复制参数无效'),
  'fs:speed-limit': args => typeof args[0] === 'number' && Number.isFinite(args[0]) && args[0] >= 0 ? { ok: true } : fail('限速参数无效'),
  'fs:sync-pick': args => isSessionId(args[0]) && isSafeText(args[1], 4096) && isSafeText(args[2], 40) && Array.isArray(args[3]) ? { ok: true } : fail('目录同步参数无效'),
  'fs:sync-run': args => isSessionId(args[0]) && isSafeText(args[1], 80) ? { ok: true } : fail('同步票据无效'),
  'fs:watch-stop': session,
  'fs:drag-prepare': args => isSessionId(args[0]) && isSafeText(args[1], 4096) ? { ok: true } : fail('拖出路径无效'),
  'fs:drag-begin': args => isSessionId(args[0]) && isSafeText(args[1], 80) ? { ok: true } : fail('拖出票据无效'),
  'fs:watch-text': args => isSessionId(args[0]) && isSafeText(args[1], 4096) ? { ok: true } : fail('监视路径无效'),
  'fs:pause': args => isSafeText(args[0], 80) && typeof args[1] === 'boolean' ? { ok: true } : fail('传输暂停参数无效'),
  'fs:cancel': args => isSafeText(args[0], 80) ? { ok: true } : fail('传输标识无效'),
  'fs:pause-all': args => typeof args[0] === 'boolean' ? { ok: true } : fail('全部暂停参数无效'),
  'fs:cancel-all': none,
  'fs:retry': args => isSafeText(args[0], 80) ? { ok: true } : fail('传输标识无效'),
  'fonts:list': none,
  'lock:status': none,
  'lock:configure': args => isSafeText(args[0], 200) && isSafeText(args[1], 200) && typeof args[2] === 'number' ? { ok: true } : fail('锁屏参数无效'),
  'lock:now': none,
  'lock:unlock': args => isSafeText(args[0], 200) ? { ok: true } : fail('锁屏密码无效'),
  'ai:status': none,
  'ai:probe': none,
  'ai:clients': none,
  'ai:write-clients': args => Array.isArray(args[0]) ? { ok: true } : fail('MCP 客户端列表无效'),
  'ai:enable': ([enabled, port]) => {
    // Match AgentApiServer.setEnabled: 0 requests an OS-assigned loopback port.
    const validPort = port === undefined || port === 0 ||
      (typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535)
    return typeof enabled === 'boolean' && validPort ? { ok: true } : fail('AI 接口参数无效')
  },
  'ai:policy': args => isRecord(args[0]) ? { ok: true } : fail('AI 策略无效'),
  'ai:rotate': none,
  'ai:audit': none,
  'ai:clear-audit': none,
  'ai:record-audit': args => isAuditInput(args[0]) ? { ok: true } : fail('审计记录参数无效'),
  'ai:file-action': args => isSessionId(args[0]) && isAiFileAction(args[1]) ? { ok: true } : fail('AI 文件操作参数无效'),
  'ai:backups': none,
  'ai:restore-backup': args => isOpaqueId(args[0]) && (args[1] === undefined || isSessionId(args[1])) ? { ok: true } : fail('备份标识无效'),
  'ai:verify-undo': args => isOpaqueId(args[0]) && (args[1] === undefined || isSessionId(args[1])) ? { ok: true } : fail('核对标识无效'),
  'ai:purge-trash': args => isOpaqueId(args[0]) && (args[1] === undefined || isSessionId(args[1])) ? { ok: true } : fail('回收站清理标识无效'),
  'ai:undo-summary': none,
  'ai:undo-retention-preview': args => isRetentionPatch(args[0]) ? { ok: true } : fail('快照保留策略参数无效'),
  'ai:undo-retention': args => isRetentionPatch(args[0]) ? { ok: true } : fail('快照保留策略参数无效'),
  'ai:undo-cleanup': none,
  'ai:approve': args => isSafeText(args[0], 80) && typeof args[1] === 'boolean' ? { ok: true } : fail('审批参数无效'),
  'ai:bridge-reply': args => isSafeText(args[0], 80) && isRecord(args[1]) && typeof args[1].ok === 'boolean' ? { ok: true } : fail('桥接回复无效'),
  'llm:discover': none,
  'llm:has-keys': args => Array.isArray(args[0]) ? { ok: true } : fail('模型密钥查询无效'),
  'llm:set-key': args => isSafeText(args[0], 80) && isSafeText(args[1], 400) && isSafeText(args[2], 2048) ? { ok: true } : fail('模型密钥参数无效'),
  'llm:remove-key': args => isSafeText(args[0], 80) ? { ok: true } : fail('模型标识无效'),
  'llm:models': args => isRecord(args[0]) && isSafeText(args[0].id, 80) && isSafeText(args[0].baseUrl, 2048) ? { ok: true } : fail('模型列表参数无效'),
  'llm:read-text': args => isSessionId(args[0]) && isSafeText(args[1], 4096) ? { ok: true } : fail('助手读文件参数无效'),
  'llm:edit-preview': args => isSessionId(args[0]) && isRecord(args[1]) ? { ok: true } : fail('编辑预览参数无效'),
  'llm:edit-action': args => isSessionId(args[0]) && isSafeText(args[1], 80) && isSafeText(args[2], 40) ? { ok: true } : fail('编辑操作参数无效'),
  'llm:complete': args => isRecord(args[0]) && isSafeText(args[1], 80) ? { ok: true } : fail('模型请求无效'),
  'llm:cancel': args => isSafeText(args[0], 80) ? { ok: true } : fail('请求标识无效'),
  'window:new': none,
  'window:tray': args => typeof args[0] === 'boolean' ? { ok: true } : fail('托盘参数无效'),
  'window:quake': args => typeof args[0] === 'boolean' ? { ok: true } : fail('热键参数无效'),
  'window:control': args => args[0] === 'minimize' || args[0] === 'maximize' || args[0] === 'close' || args[0] === 'confirm-close' ? { ok: true } : fail('窗口操作无效'),
}

export function validateIpcArgs(channel: string, args: unknown[]): IpcValidation {
  const spec = SPECS[channel]
  if (!spec) return fail('未知 IPC 通道')
  return spec(args)
}

export function ipcChannels() {
  return Object.keys(SPECS)
}
