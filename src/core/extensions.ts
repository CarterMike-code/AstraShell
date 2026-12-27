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
  if (depth > 8) throw new Error(uiText('ext.extensionNestingIsTooDeep'))
  if (typeof value === 'string') {
    if (/(?:https?:\/\/|javascript:|data:text\/html|<script\b)/i.test(value)) {
      throw new Error(uiText('ext.declarativeExtensionsCannotContainExternalLinksO'))
    }
    return
  }
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    if (value.length > 64) throw new Error(uiText('ext.tooManyExtensionEntries'))
    for (const item of value) assertSafeTree(item, depth + 1)
    return
  }
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(k.toLowerCase())) throw new Error(uiText('ext.prohibitedExtensionField') + k)
    assertSafeTree(v, depth + 1)
  }
}

export function validateExtensionPackage(raw: string | ExtensionManifest, token = ''): ExtensionManifest {
  const obj = typeof raw === 'string'
    ? (() => {
        if (raw.length > 128 * 1024) throw new Error(uiText('ext.extensionExceeds128Kb'))
        try { return JSON.parse(raw) as unknown } catch { throw new Error(uiText('ext.extensionIsInvalidJson')) }
      })()
    : raw
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error(uiText('ext.invalidExtensionFormat'))
  assertSafeTree(obj)

  const m = obj as Partial<ExtensionManifest>
  if (!m.id || !/^[a-z0-9][a-z0-9._-]{1,62}$/.test(m.id)) throw new Error(uiText('ext.invalidExtensionId'))
  if (!m.name || typeof m.name !== 'string' || m.name.trim().length > 80) throw new Error(uiText('ext.invalidExtensionName'))
  if (!m.version || !/^\d+\.\d+\.\d+$/.test(m.version)) throw new Error(uiText('ext.useASemanticVersionEG1'))
  if (!['theme', 'highlight-pack', 'runbook-skill'].includes(String(m.kind))) throw new Error(uiText('ext.unsupportedExtensionType'))
  if (m.description && redactForChat(m.description, token) !== m.description) throw new Error(uiText('ext.extensionDescriptionContainsSensitiveData'))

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
      throw new Error(uiText('ext.useValidHexColorsInThemes'))
    }
    base.theme = { background: t.background, foreground: t.foreground, cursor: t.cursor, selectionBackground: t.selectionBackground }
  } else if (base.kind === 'highlight-pack') {
    if (!Array.isArray(m.rules) || !m.rules.length || m.rules.length > 16) throw new Error(uiText('ext.highlightPacksRequire116Rules'))
    for (const rule of m.rules) compileRule(rule, token)
    base.rules = m.rules.map(r => ({ ...r }))
  } else if (base.kind === 'runbook-skill') {
    if (!m.runbook) throw new Error(uiText('ext.skillPackIsMissingARunbook'))
    base.runbook = validateRunbook(m.runbook, token)
  }
  return base
}

export class ExtensionRegistry {
  private map = new Map<string, ExtensionManifest>()

  install(raw: string | ExtensionManifest, token = ''): ExtensionManifest {
    if (this.map.size >= 32) throw new Error(uiText('ext.installUpTo32LocalExtensions'))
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
