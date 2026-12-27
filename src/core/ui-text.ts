import { normalizeLocale, type Locale, type MessageKey } from './i18n'
import { zhCN } from './i18n/zh-CN'
import { en } from './i18n/en'

export type { MessageKey }

const catalogs: Record<Locale, Record<MessageKey, string>> = {
  'zh-CN': zhCN,
  'en-US': en,
}

const zhToKey = new Map<string, MessageKey>()
for (const [key, value] of Object.entries(zhCN) as [MessageKey, string][]) {
  // Later catalog entries win so migrated ui-text copy stays authoritative for uiLabel/uiNotice.
  zhToKey.set(value, key)
}

let locale: Locale = 'zh-CN'

export function setUiLocale(value: Locale | undefined) {
  locale = normalizeLocale(value)
  if (typeof document !== 'undefined') document.documentElement.lang = locale
}

export function uiLocale() {
  return locale
}

function lookup(key: MessageKey): string {
  return catalogs[locale][key] ?? zhCN[key] ?? key
}

function lookupLegacy(label: string): string {
  const key = zhToKey.get(label)
  if (!key) return label
  return lookup(key)
}

// For labels from built-in option lists. Always retain the original option value.
export function uiLabel(label: string): string {
  return locale === 'en-US' ? lookupLegacy(label) : label
}

// Translate messages at the display boundary so SSH retry logic and protocol data stay unchanged.
export function uiNotice(message: string): string {
  if (locale !== 'en-US') return message
  const exact = uiLabel(message)
  if (exact !== message) return exact
  const timeout = /^命令执行超时（(\d+) 秒）$/.exec(message)
  if (timeout) return 'Command timed out after ' + timeout[1] + ' seconds.'
  const ipc = /^\[([A-Z0-9_]+)\]\s*([\s\S]*)$/.exec(message)
  if (ipc) return uiNotice(ipc[2] || message)
  const jump = /^跳板机 (.+?)：([\s\S]+)$/.exec(message)
  if (jump) return 'Jump host ' + jump[1] + ': ' + uiNotice(jump[2])
  if (message.startsWith('已恢复 ') && message.endsWith(' 个文件的自动回传')) {
    const count = message.slice('已恢复 '.length, -' 个文件的自动回传'.length)
    return 'Restored auto-upload for ' + count + ' files'
  }
  for (const prefix of ['主机指纹发生变化，连接已阻止。请联系管理员核对后，在设置中移除旧记录。新指纹 ', '端口已被占用：', '没有权限监听该端口：', '无法监听 ', '连接中断或回滚失败，原文件备份位于 ', '未确认写入结果，请核对备份 ', '未能自动恢复，请核对原文件备份 ', '新文件已写入，请手动清理原文件备份 ', '解压中断，未覆盖目标。请核查远程临时目录 ', '已拒绝越界 Include：', '已跳过循环 Include：', '无法读取 Include：', '无法解析跳板机 ']) {
    if (message.startsWith(prefix)) return uiLabel(prefix) + message.slice(prefix.length)
  }
  const proxy = /^(SOCKS5|HTTP CONNECT) 代理 (\S+) (.+)$/.exec(message)
  if (proxy) return proxy[1] + ' proxy ' + proxy[2] + ' ' + uiLabel(proxy[3])
  for (const suffix of [' 已是最新', ' 已更新并备份', ' 已创建配置']) {
    if (message.endsWith(suffix)) return message.slice(0, -suffix.length) + uiLabel(suffix)
  }
  return message
}

export function uiText(key: MessageKey, ...values: unknown[]): string {
  const label = lookup(key)
  // One pass prevents user data such as "$&" or "{1}" being interpreted as a template.
  return values.length ? label.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)] ?? '')) : label
}

export function uiFormat(key: MessageKey, params?: Record<string, string | number>): string {
  const label = lookup(key)
  if (!params) return label
  let text = label
  for (const [k, v] of Object.entries(params)) text = text.replaceAll('{' + k + '}', String(v))
  return text
}
