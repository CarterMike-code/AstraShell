import { setUiLocale, uiLocale } from '../ui-text'
import { clamp, defaultPreferences, id, safeHost, validHost } from '../shared'
import { AGENT_TURN_OPTIONS, DEFAULT_MAX_AGENT_TURNS, normalizeCommandTimeout } from '../ai-agent'
import { validBaseUrl, validProviderId, type AgentStepRecord, type ChatTurnItem, type LlmProviderConfig } from '../llm-types'
import { sampleHosts } from '../demo'
import type { Host, Preferences } from '../types'
import type { AiChatThread } from './types'

export const prefix = 'astrashell.v1.'
export function read<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(prefix + key) || 'null') ?? fallback } catch { return fallback }
}
export function store(key: string, data: unknown) {
  try { localStorage.setItem(prefix + key, JSON.stringify(data)); return true } catch { return false }
}
export function restoreLockLocale() {
  // A locked cold start must not initialize sessions or load credentials.
  setUiLocale(read<Partial<Preferences>>('prefs', {}).locale)
}
export function applyLocale(locale: Preferences['locale']) {
  setUiLocale(locale)
  void window.astra?.setLocale?.(uiLocale()).catch(() => {})
}
export function savedMaxTurns() {
  const stored = read<unknown>('agentMaxTurns', DEFAULT_MAX_AGENT_TURNS)
  return AGENT_TURN_OPTIONS.find(value => value === stored) ?? DEFAULT_MAX_AGENT_TURNS
}
export function savedCommandTimeout() {
  return normalizeCommandTimeout(read<unknown>('agentCommandTimeout', 45))
}
export function savedPermission(): 'ask' | 'guarded' | 'auto' {
  const value = read<unknown>('agentPermission', 'ask')
  return value === 'auto' || value === 'guarded' ? value : 'ask'
}
export type MonitorPreference = 'open' | 'closed' | null
export function savedMonitorPreference(): MonitorPreference {
  const value = read<unknown>('monitorPreference', null)
  return value === 'open' || value === 'closed' ? value : null
}
export function resolveMonitorVisibility(opts: {
  wide: boolean
  hasConnected: boolean
  preference: MonitorPreference
}): boolean {
  if (!opts.wide) return false
  if (opts.preference === 'open') return true
  if (opts.preference === 'closed') return false
  return opts.hasConnected
}
export function normalizeChatTurns(stored: unknown): ChatTurnItem[] {
  if (!Array.isArray(stored)) return []
  const turns: ChatTurnItem[] = []
  for (const raw of stored.slice(-40)) {
    if (!raw || typeof raw !== 'object') continue
    const t = raw as Partial<ChatTurnItem>
    if (t.role !== 'user' && t.role !== 'assistant') continue
    if (typeof t.content !== 'string' || typeof t.time !== 'number') continue
    if (t.role === 'assistant' && !t.content.trim() && !t.error && !(t.steps && t.steps.length)) continue
    const steps = Array.isArray(t.steps) ? t.steps.slice(-40).map((step): AgentStepRecord => ({
      ...step,
      state: step.state === 'running' || step.state === 'awaiting' ? 'stopped' : step.state,
      output: typeof step.output === 'string' ? step.output.slice(0, 6000) : step.output,
    })) : undefined
    turns.push({
      id: typeof t.id === 'string' && t.id ? t.id : id(), role: t.role, content: t.content.slice(0, 20000), time: t.time,
      scope: t.scope, model: t.model, effort: t.effort, error: t.error, rounds: t.rounds, maxTurns: t.maxTurns,
      pausedAtLimit: t.pausedAtLimit, context: t.context, steps, usage:t.usage,
    })
  }
  return turns
}
export function threadTitleFromTurns(turns: ChatTurnItem[]): string {
  const firstUser = turns.find(t => t.role === 'user' && t.content.trim())
  if (!firstUser) return '新对话'
  const clean = firstUser.content.replace(/\s+/g, ' ').trim()
  return clean.length > 22 ? clean.slice(0, 22) + '…' : clean
}
export function createEmptyThread(hostName?: string): AiChatThread {
  const now = Date.now()
  return { id: id(), title: '新对话', hostName, createdAt: now, updatedAt: now, turns: [] }
}
export function savedChatThreads(): AiChatThread[] {
  const stored = read<unknown>('aiThreads', null)
  if (Array.isArray(stored) && stored.length > 0) {
    const threads: AiChatThread[] = []
    for (const raw of stored.slice(0, 30)) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as Partial<AiChatThread>
      const turns = normalizeChatTurns(item.turns)
      const now = Date.now()
      threads.push({
        id: typeof item.id === 'string' && item.id ? item.id : id(),
        title: typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 48) : threadTitleFromTurns(turns),
        hostName: typeof item.hostName === 'string' && item.hostName.trim() ? item.hostName.trim() : undefined,
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : now,
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : now,
        turns,
      })
    }
    if (threads.length > 0) return threads
  }
  const legacyTurns = normalizeChatTurns(read<unknown>('aiChatTurns', []))
  if (legacyTurns.length > 0) {
    const first = legacyTurns[0].time
    const last = legacyTurns.at(-1)?.time ?? first
    return [{ id: id(), title: threadTitleFromTurns(legacyTurns), createdAt: first, updatedAt: last, turns: legacyTurns }]
  }
  return [createEmptyThread()]
}
export function savedHosts(): Host[] {
  const list = read<Host[]>('hosts', [])
  if (!Array.isArray(list)) return []
  const sampleIds = new Set(sampleHosts.map(h => h.id))
  const legacy = read<unknown>('favorites',[])
  const favorites = new Set(Array.isArray(legacy)?legacy:[])
  const result = list.filter(h => h && validHost(h) && !sampleIds.has(h.id))
    .map(h => safeHost({...h,favorite:!!h.favorite || favorites.has(h.id)}))
  if (favorites.size && result.length===list.length && store('hosts',result)) {
    store('favorites',[...favorites].filter(id=>sampleIds.has(id)))
  }
  return result
}
export function savedProviders(): LlmProviderConfig[] {
  const list = read<LlmProviderConfig[]>('llmProviders', [])
  if (!Array.isArray(list)) return []
  return list
    .filter(p => p && validProviderId(p.id) && typeof p.name === 'string' && validBaseUrl(p.baseUrl) && Array.isArray(p.models))
    .map(p => ({
      id: p.id,
      name: p.name.trim().slice(0, 60) || p.id,
      protocol: ['openai-chat', 'openai-responses', 'anthropic-messages', 'google-gemini'].includes(p.protocol) ? p.protocol : 'openai-chat',
      baseUrl: p.baseUrl.trim(),
      models: p.models.filter((m): m is string => typeof m === 'string' && Boolean(m.trim())).map(m => m.trim()),
      builtin: p.builtin,
      hasKey: Boolean(p.hasKey),
    }))
}
export const initialPrefs = () => {
  const prefs = {...defaultPreferences, ...read<Partial<Preferences>>('prefs', {})}
  prefs.fontSize = clamp(Number(prefs.fontSize) || 14, 11, 24)
  prefs.wallpaper = clamp(Number(prefs.wallpaper) || 0, 0, 100)
  prefs.bgOpacity = clamp(Number(prefs.bgOpacity) || 0.35, 0.05, 1)
  prefs.bgBlur = clamp(Number(prefs.bgBlur) || 0, 0, 30)
  if (![0, 2, 5, 10].includes(prefs.monitorSeconds)) prefs.monitorSeconds = 2
  return prefs
}
