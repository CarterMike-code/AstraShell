import { uiText } from './ui-text'
// Sandboxed, purely declarative extension & AI Skill package loader.
// Zero arbitrary code execution, zero remote URLs, zero secret ingestion.

import { compileRule, type OutputRule } from './output-rules'
import { validateRunbook, type OpsRunbook } from './ai-runbook'
import { redactForChat } from './privacy'

export type ExtensionKind = 'theme' | 'highlight-pack' | 'runbook-skill'

export interface ExtensionManifest {
  id: string
  name: string
  version: string
  kind: ExtensionKind
  description?: string
  enabled?: boolean
  theme?: {
    background: string
    foreground: string
    cursor: string
    selectionBackground: string
  }
  rules?: OutputRule[]
  runbook?: OpsRunbook
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'script', 'code', 'eval', 'main', 'entry', 'url', 'endpoint'])
const HEX_COLOR = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i

function assertSafeTree(value: unknown, depth = 0): void {
  if (depth > 8) throw new Error(uiText('扩展包嵌套层级过深'))
  if (typeof value === 'string') {
    if (/(?:https?:\/\/|javascript:|data:text\/html|<script\b)/i.test(value)) {
      throw new Error(uiText('声明式扩展包禁止包含外链地址或脚本片段'))
    }
    return
  }
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    if (value.length > 64) throw new Error(uiText('扩展包列表项超过上限'))
    for (const item of value) assertSafeTree(item, depth + 1)
    return
  }
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(k.toLowerCase())) throw new Error(uiText('扩展包包含受禁止字段：') + k)
    assertSafeTree(v, depth + 1)
  }
}

export function validateExtensionPackage(raw: string | ExtensionManifest, token = ''): ExtensionManifest {
  const obj = typeof raw === 'string'
    ? (() => {
        if (raw.length > 128 * 1024) throw new Error(uiText('扩展包超过 128 KB 限制'))
        try { return JSON.parse(raw) as unknown } catch { throw new Error(uiText('扩展包不是有效的 JSON')) }
      })()
    : raw
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error(uiText('扩展包格式无效'))
  assertSafeTree(obj)

  const m = obj as Partial<ExtensionManifest>
  if (!m.id || !/^[a-z0-9][a-z0-9._-]{1,62}$/.test(m.id)) throw new Error(uiText('扩展 ID 格式无效'))
  if (!m.name || typeof m.name !== 'string' || m.name.trim().length > 80) throw new Error(uiText('扩展名称无效'))
  if (!m.version || !/^\d+\.\d+\.\d+$/.test(m.version)) throw new Error(uiText('扩展版本号须为 semver（如 1.0.0）'))
  if (!['theme', 'highlight-pack', 'runbook-skill'].includes(String(m.kind))) throw new Error(uiText('不支持的扩展类型'))
  if (m.description && redactForChat(m.description, token) !== m.description) throw new Error(uiText('扩展描述包含敏感信息'))

  const base: ExtensionManifest = {
    id: m.id,
    name: m.name.trim(),
    version: m.version,
    kind: m.kind as ExtensionKind,
    description: m.description?.trim().slice(0, 240),
    enabled: m.enabled !== false,
  }

  if (base.kind === 'theme') {
    const t = m.theme
    if (!t || !HEX_COLOR.test(t.background) || !HEX_COLOR.test(t.foreground) || !HEX_COLOR.test(t.cursor) || !HEX_COLOR.test(t.selectionBackground)) {
      throw new Error(uiText('主题扩展配色必须为合法十六进制颜色'))
    }
    base.theme = { background: t.background, foreground: t.foreground, cursor: t.cursor, selectionBackground: t.selectionBackground }
  } else if (base.kind === 'highlight-pack') {
    if (!Array.isArray(m.rules) || !m.rules.length || m.rules.length > 16) throw new Error(uiText('高亮规则包须含 1 到 16 条规则'))
    for (const rule of m.rules) compileRule(rule, token)
    base.rules = m.rules.map(r => ({ ...r }))
  } else if (base.kind === 'runbook-skill') {
    if (!m.runbook) throw new Error(uiText('Skill 扩展包缺少 runbook 定义'))
    base.runbook = validateRunbook(m.runbook, token)
  }
  return base
}

export class ExtensionRegistry {
  private map = new Map<string, ExtensionManifest>()

  install(raw: string | ExtensionManifest, token = ''): ExtensionManifest {
    if (this.map.size >= 32) throw new Error(uiText('最多安装 32 个本地扩展包'))
    const pkg = validateExtensionPackage(raw, token)
    this.map.set(pkg.id, pkg)
    return pkg
  }

  setEnabled(id: string, enabled: boolean): boolean {
    const item = this.map.get(id)
    if (!item) return false
    item.enabled = enabled
    return true
  }

  remove(id: string): boolean { return this.map.delete(id) }

  list(): ExtensionManifest[] { return [...this.map.values()] }

  activeRules(): OutputRule[] {
    const out: OutputRule[] = []
    for (const ext of this.map.values()) {
      if (ext.enabled && ext.kind === 'highlight-pack' && ext.rules) out.push(...ext.rules)
    }
    return out.slice(0, 16)
  }

  activeRunbooks(): OpsRunbook[] {
    const out: OpsRunbook[] = []
    for (const ext of this.map.values()) {
      if (ext.enabled && ext.kind === 'runbook-skill' && ext.runbook) out.push(ext.runbook)
    }
    return out
  }
}
