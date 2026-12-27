import { zhCN, type MessageKey } from './i18n/zh-CN'
import { en } from './i18n/en'

export type Locale = 'zh-CN' | 'en-US'
export type { MessageKey }
export { zhCN } from './i18n/zh-CN'
export { en } from './i18n/en'

export const LOCALES: { value: Locale; label: string }[] = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'en-US', label: 'English' },
]

const DICTS: Record<Locale, Record<MessageKey, string>> = {
  'zh-CN': zhCN,
  'en-US': en,
}

export function normalizeLocale(input: unknown): Locale {
  return input === 'en-US' ? 'en-US' : 'zh-CN'
}

export function interpolate(text: string, params?: Record<string, string | number>): string {
  if (!params) return text
  let out = text
  for (const [k, v] of Object.entries(params)) {
    out = out.replaceAll('{' + k + '}', String(v))
  }
  return out
}

export function t(locale: Locale | undefined, key: MessageKey, params?: Record<string, string | number>): string {
  const dict = DICTS[normalizeLocale(locale)]
  const text = dict[key] ?? zhCN[key] ?? key
  return interpolate(text, params)
}
