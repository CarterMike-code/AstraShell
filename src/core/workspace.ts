import { setUiLocale, uiLocale, uiNotice, uiText } from './ui-text'
import { grid, layout, leaves, neighbor, pair, substitute, type Axis, type Pane, type PaneDir } from './panes'
import { parseLayout, remapTree, serializeLayout, type LayoutTab } from './workspace-layout'
import { pasteLines, pasteNeedsGuard } from './paste'
import type { LucideIcon } from 'lucide-react'
import { templateParams } from './templates'
import { parseSshInput } from './beginner'
import { shouldPromptCredentials } from './connection-errors'
import { applyImportedHosts, diffImportedHosts, linkImportedJumps } from './ssh-import'
import { DemoFiles, MiB, sampleHosts } from './demo'
import { clamp, defaultPreferences, errorMessage, formatBytes, id, paths, safeHost, shQuote, starterSnippets, target, validAddress, validHost } from './shared'
import { defaultAiPolicy, type AiApprovalRequest, type AiAuditEntry, type AiContextSnapshot, type AiPolicy, type AiSessionSummary, type AiStatus, type AiUiAction } from './ai-types'
import { FileBackupStore, type FileBackup } from './file-backups'
import { exportAuditLog, filterAudit } from './audit-log'
import { redactMessages } from './privacy'
import { AGENT_TURN_OPTIONS, DEFAULT_MAX_AGENT_TURNS, normalizeCommandTimeout, normalizeContextTokens, runAgentLoop } from './ai-agent'
import { type AppControlController } from './ai-app-control'
import {
  MEMORY_KINDS, MAX_MEMORIES, buildConsolidationPrompt, containsSecretLike, distillTurnMemory,
  exportMemoriesJson, findSimilarMemory, importMemoriesJson, MEMORY_TOOL_NAMES, normalizeMemoryText,
  parseConsolidatedMemories, pruneNoisyMemories, readMemories, type AiMemoryEntry, type AiMemoryKind, type MemoryController,
} from './ai-memory'
import { AiUsageTracker } from './ai-usage'
import { stripAttachmentPayloads } from './ai-attachments'
import { sessionEdits, sessionFsUndos, type FsUndoEntry } from './ai-edits'
import { executeFleetRunbook, type FleetRunReport, type OpsRunbook } from './ai-runbook'
import { ExtensionRegistry, type ExtensionManifest } from './extensions'
import { effortOptions } from './reasoning'
import { streamPreview } from './ai-stream'
import { completeLlm, fetchAvailableModels } from './llm-protocol'
import { validBaseUrl, validProviderId, type AgentStepRecord, type ChatTurnItem, type LlmAttachment, type LlmCompletionRequest, type LlmMessage, type LlmProviderConfig, type LlmProviderInput, type ReasoningEffort } from './llm-types'
import { Session } from './session'
import { parseCustomTheme, registerCustomThemes, TERMINAL_THEMES } from './themes'
import type { AiBridgeRequest, ChallengeRequest, Credentials, Host, Preferences, Snippet, SystemKind, Transfer, FileText, TunnelRule } from './types'

function sameLogin(a:Host,b:Host) {
  return a.id===b.id && a.user===b.user && target(a)===target(b)
}
export type DrawerPage = 'files' | 'transfers' | 'snippets' | 'tunnels' | 'services' | 'processes' | 'network'
export type InspectorTab = 'monitor' | 'ai'
export interface AiChatThread {
  id: string
  title: string
  hostName?: string
  createdAt: number
  updatedAt: number
  turns: ChatTurnItem[]
}
import { redactForChat, sensitiveFile } from './privacy'
export { redactForChat }
export type Sheet =
  | {type:'fleet'}
  | {type:'runbook'; initial?: OpsRunbook}
  | { type:'archive';session:Session;path:string }
  | { type: 'directory-sync'; session: Session; path: string }
  | { type: 'file-preview'; session: Session; path: string; mode:'text'|'hex'|'tail'|'image' }
  | {type:'import-hosts'}
  | { type: 'host'; host?: Host; group?: string; duplicate?: boolean }
  | { type: 'login'; host: Host; replace?: Session; splitFrom?:{id:string;axis:Axis}; initial?:{ticket?:string;remember:boolean;key:import('./types').KeyChoice|null} }
  | { type: 'settings'; page?: 'appearance' | 'terminal' | 'privacy' | 'extensions' | 'keys' }
  | { type: 'palette' }
  | { type:'template'; command:string; names:string[]; insert:(value:string)=>void }
  | { type: 'snippet'; snippet?: Snippet }
  | { type: 'editor'; session: Session; path: string; original: FileText; draft?:string; location?: {line:number; column:number} }
  | { type: 'confirm'; title: string; message: string; confirm: string; action: () => unknown; danger?: boolean }
  | { type: 'prompt'; title: string; initial: string; placeholder: string; confirm: string; action: (value: string) => unknown }
  | { type: 'relay'; session: Session; path: string; size: number; compare?: boolean; same?:boolean }
  | { type: 'compare'; session: Session; path: string; size: number; other: Session; otherPath: string; local?:string }
  | { type: 'paste'; text: string; session: Session }
  | { type: 'shell-integration' }
  | { type: 'demo' }
  | { type: 'guide' }
  | { type: 'provider'; provider?: LlmProviderConfig; initialMode?: 'preset' | 'custom'; presetId?: string }
  | { type: 'ai-bridge' }
  | { type: 'ai-approval'; request: AiApprovalRequest }
  | { type: 'ai-context' }
export interface Option {
  label: string
  icon?: LucideIcon
  shortcut?: string
  active?: boolean
  disabled?: boolean
  danger?: boolean
  separate?: boolean
  run: () => unknown
}
export type Anchor = {x: number; y: number; right?: boolean}
export function below(element: Element, right = false): Anchor {
  const b = element.getBoundingClientRect()
  return { x: right ? b.right : b.left, y: b.bottom + 6, right }
}
const prefix = 'astrashell.v1.'
function read<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(prefix + key) || 'null') ?? fallback } catch { return fallback }
}
function store(key: string, data: unknown) {
  try { localStorage.setItem(prefix + key, JSON.stringify(data)); return true } catch { return false }
}
export function restoreLockLocale() {
  // A locked cold start must not initialize sessions or load credentials.
  setUiLocale(read<Partial<Preferences>>('prefs', {}).locale)
}
function applyLocale(locale: Preferences['locale']) {
  setUiLocale(locale)
  void window.astra?.setLocale?.(uiLocale()).catch(() => {})
}
function savedMaxTurns() {
  const stored = read<unknown>('agentMaxTurns', DEFAULT_MAX_AGENT_TURNS)
  return AGENT_TURN_OPTIONS.find(value => value === stored) ?? DEFAULT_MAX_AGENT_TURNS
}
function savedCommandTimeout() {
  return normalizeCommandTimeout(read<unknown>('agentCommandTimeout', 45))
}
function savedPermission(): 'ask' | 'guarded' | 'auto' {
  const value = read<unknown>('agentPermission', 'ask')
  return value === 'auto' || value === 'guarded' ? value : 'ask'
}
function normalizeChatTurns(stored: unknown): ChatTurnItem[] {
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
function threadTitleFromTurns(turns: ChatTurnItem[]): string {
  const firstUser = turns.find(t => t.role === 'user' && t.content.trim())
  if (!firstUser) return '新对话'
  const clean = firstUser.content.replace(/\s+/g, ' ').trim()
  return clean.length > 22 ? clean.slice(0, 22) + '…' : clean
}
function createEmptyThread(hostName?: string): AiChatThread {
  const now = Date.now()
  return { id: id(), title: '新对话', hostName, createdAt: now, updatedAt: now, turns: [] }
}
function savedChatThreads(): AiChatThread[] {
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
function savedHosts(): Host[] {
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
function savedProviders(): LlmProviderConfig[] {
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
const initialPrefs = () => {
  const prefs = {...defaultPreferences, ...read<Partial<Preferences>>('prefs', {})}
  prefs.fontSize = clamp(Number(prefs.fontSize) || 14, 11, 24)
  prefs.wallpaper = clamp(Number(prefs.wallpaper) || 0, 0, 100)
  prefs.bgOpacity = clamp(Number(prefs.bgOpacity) || 0.35, 0.05, 1)
  prefs.bgBlur = clamp(Number(prefs.bgBlur) || 0, 0, 30)
  if (![0, 2, 5, 10].includes(prefs.monitorSeconds)) prefs.monitorSeconds = 2
  return prefs
}
export const isMac = window.astra?.platform === 'darwin' || (!window.astra && /Mac|iPhone|iPad/.test(navigator.platform))
export const mod = isMac ? '⌘' : 'Ctrl '
export const appMod = isMac ? '⌘' : 'Ctrl Shift '
export const web = !window.astra
export class Workspace {
  private watchers = new Set<() => void>()
  private version = 0
  private systems = new Map<string, DemoFiles>()
  private timeout?: number
  private demoRemoved = new Set(read<string[]>('hiddenExamples', []))
  private demoFavorites = new Set(sampleHosts.filter(h=>{
    const ids=read<unknown>('favorites',[])
    return Array.isArray(ids)&&ids.includes(h.id)
  }).map(h=>h.id))
  private unsubscribe?: () => void
  prefs = initialPrefs()
  customThemes = read<ReturnType<typeof parseCustomTheme>[]>('customThemes', [])
  hosts = savedHosts()
  snippets = read<Snippet[]>('snippets', starterSnippets)
  sessions: Session[] = []
  activeId = ''
  tree:Pane|null = null
  get panes(){return this.tree?leaves(this.tree):[]}
  get paneLayout(){return layout(this.tree)}
  private replacePane(id:string,next:Pane|null){
    if(!this.tree)return
    this.tree=substitute(this.tree,id,next)
    if(typeof this.tree==='string'||!this.tree)this.endSplit()
    else this.splitLayout=this.tree.axis
  }
  splitPane(id:string,axis:Axis,otherId?:string){
    const s=this.sessions.find(item=>item.id===id)
    if(this.mobile||!s||!(this.split?this.panes.includes(id):id===this.activeId))return
    const other=this.sessions.find(item=>item.id!==id&&!this.panes.includes(item.id)&&
      (otherId?item.id===otherId:item.state==='connected'))
    if(!other&&!otherId&&s.demo){
      const newSession=this.create(s.host)
      this.sessions=[...this.sessions,newSession]
      this.splitPane(id,axis,newSession.id)
      return
    }
    if(!other){
      if(!otherId&&!s.isLocal)this.show({type:'login',host:s.host,splitFrom:{id,axis}})
      else this.notify(uiText('请将未分屏的标签拖到目标终端'),'info')
      return
    }
    const node=pair(axis,id,other.id)
    this.tree=this.tree?substitute(this.tree,id,node):node
    this.splitLayout=typeof this.tree==='object'&&this.tree?this.tree.axis:axis
    this.fitSplit()
    this.activate(other)
  }
  broadcastPanes(){
    const ids=this.panes.filter(id=>this.connected.some(s=>s.id===id))
    if(ids.length<2){this.notify(uiText('至少需要两个在线分屏'),'info');return}
    this.show({type:'confirm',title:uiText('向全部可见分屏广播键盘输入？'),message:uiText('所有字符（包括口令）都会同步发送到 ')+ids.length+uiText(' 个终端。请确认全部目标。'),danger:true,confirm:uiText('开启广播'),action:()=>{
      if(ids.some(id=>!this.panes.includes(id)||!this.connected.some(s=>s.id===id)))return
      this.batchSelected=new Set(ids);this.broadcastInput=true;this.update()
    }})
  }
  transfers: Transfer[] = []
  sheet: Sheet | null = null
  challenges: ChallengeRequest[]=[]
  menu: {anchor: Anchor; options: Option[]} | null = null
  toast: {message: string; kind: 'error' | 'success' | 'info'} | null = null
  drawer: DrawerPage = 'files'
  inspectorTab: InspectorTab = 'monitor'
  searchSession = ''
  maximized = false
  focused = false
  providers: LlmProviderConfig[] = savedProviders()
  activeProviderId = read<string>('activeProviderId', '')
  activeModel = read<string>('activeModel', '')
  aiThreads: AiChatThread[] = savedChatThreads()
  activeThreadId: string = (() => {
    const saved = read<string>('activeThreadId', '')
    return this.aiThreads.some(t => t.id === saved) ? saved : this.aiThreads[0].id
  })()
  chatRunning = false
  memoryConsolidating = false
  get activeThread(): AiChatThread {
    return this.aiThreads.find(t => t.id === this.activeThreadId) ?? this.aiThreads[0]
  }
  get chatTurns(): ChatTurnItem[] {
    return this.activeThread.turns
  }
  set chatTurns(next: ChatTurnItem[]) {
    const thread = this.activeThread
    const now = Date.now()
    const title = thread.title === '新对话' && next.length > 0 ? threadTitleFromTurns(next) : thread.title
    const hostName = thread.hostName ?? this.active?.host.name
    this.aiThreads = this.aiThreads.map(t =>
      t.id === thread.id ? { ...t, turns: next, title, hostName, updatedAt: now } : t,
    )
  }
  agentMaxTurns = savedMaxTurns()
  agentCommandTimeout = savedCommandTimeout()
  agentMultiAgent = read<boolean>('agentMultiAgent', false)
  agentPermission: 'ask' | 'guarded' | 'auto' = savedPermission()
  agentContextTokens = normalizeContextTokens(read<unknown>('agentContextTokens', 0))
  private memoryBank = readMemories(read<unknown>('aiMemories', []))
  readonly aiUsage = new AiUsageTracker()
  readonly extensionRegistry = new ExtensionRegistry()
  hostTombstones: Record<string, number> = read<Record<string, number>>('hostTombstones', {})
  syncBaseHosts: Host[] = read<Host[]>('syncBaseHosts', [])
  get aiUsageSummary() { return this.aiUsage.summarize() }
  clearAiUsage() { this.aiUsage.clear(); this.update() }
  get extensionList(): ExtensionManifest[] { return this.extensionRegistry.list() }
  get activeExtensionRunbooks(): OpsRunbook[] { return this.extensionRegistry.activeRunbooks() }
  private syncExtensionsToRuntime() {
    const saved = this.extensionRegistry.list()
    this.persist('extensions', saved)
    const extThemes = saved.filter(e => e.enabled && e.kind === 'theme' && e.theme).map(e => ({
      id: 'ext-' + e.id,
      name: e.name,
      theme: {
        background: e.theme!.background,
        foreground: e.theme!.foreground,
        cursor: e.theme!.cursor,
        selectionBackground: e.theme!.selectionBackground,
      },
    }))
    registerCustomThemes([...this.customThemes, ...extThemes])
    this.update()
  }
  installExtension(raw: string | ExtensionManifest): ExtensionManifest {
    const pkg = this.extensionRegistry.install(raw, this.aiStatus.token)
    this.syncExtensionsToRuntime()
    return pkg
  }
  toggleExtension(extId: string, enabled: boolean) {
    if (this.extensionRegistry.setEnabled(extId, enabled)) this.syncExtensionsToRuntime()
  }
  removeExtension(extId: string) {
    if (this.extensionRegistry.remove(extId)) this.syncExtensionsToRuntime()
  }
  exportMemoriesText(): string {
    return exportMemoriesJson(this.memoryBank, this.memoryScope)
  }
  importMemoriesText(raw: string): number {
    const res = importMemoriesJson(raw, this.memoryScope, this.memoryBank)
    this.memoryBank = res.merged
    this.persist('aiMemories', this.memoryBank)
    this.update()
    return res.added
  }
  async runFleetRunbook(
    runbook: OpsRunbook,
    sessionIds: string[],
    approve: (req: { target: { sessionId: string; hostId: string; hostName: string; production?: boolean }; step: { id: string; title: string; command: string }; risk: string; reason: string }) => Promise<boolean>,
  ): Promise<FleetRunReport> {
    const targets = sessionIds
      .map(sid => this.connected.find(s => s.id === sid && !s.isLocal))
      .filter((s): s is Session => Boolean(s))
      .map(s => ({ sessionId: s.id, hostId: s.host.id, hostName: s.host.name, production: s.host.production }))
    return executeFleetRunbook(runbook, targets, {
      token: this.aiStatus.token,
      exec: async (sid, command, timeoutMs) => {
        const s = this.connected.find(item => item.id === sid)
        if (!s) throw new Error(uiText('目标会话已断开'))
        return s.execCommand(command, timeoutMs)
      },
      approve,
    })
  }
  saveSyncBase(hosts: Host[], tombstones: Record<string, number>) {
    this.syncBaseHosts = hosts.map(safeHost)
    this.hostTombstones = { ...tombstones }
    this.persist('syncBaseHosts', this.syncBaseHosts)
    this.persist('hostTombstones', this.hostTombstones)
    this.update()
  }
  replaceHostsFromSync(hosts: Host[], tombstones: Record<string, number>) {
    const clean = hosts.filter(h => validHost(h) && !h.demo).map(safeHost)
    this.hosts = clean
    this.persist('hosts', this.hosts)
    this.saveSyncBase(clean, tombstones)
  }
  private get memoryScope() {
    const host=this.active?.host
    return JSON.stringify([this.effortKey,this.currentProvider?.baseUrl,host?.id,host?.address,host?.port,host?.user,host?.jumpHostId])
  }
  get memoryArchive() {return [...this.memoryBank]}
  get unboundMemories() {return this.memoryBank.filter(m=>!m.scope)}
  get aiMemories() {
    const scope=this.memoryScope
    return this.memoryBank.filter(m=>m.scope===scope)
  }
  private set aiMemories(items:AiMemoryEntry[]) {
    const scope=this.memoryScope
    const rest=this.memoryBank.filter(m=>m.scope!==scope)
    this.memoryBank=[...rest,...items.map(item=>({...item,scope}))].sort((a,b)=>a.updatedAt-b.updatedAt).slice(-MAX_MEMORIES)
    this.persist('aiMemories',this.memoryBank)
  }
  assignMemory(memoryId:string) {
    const item=this.unboundMemories.find(m=>m.id===memoryId)
    if (!item)return
    this.saveMemory({text:item.text,kind:item.kind})
    this.memoryBank=this.memoryBank.filter(m=>m!==item)
    this.persist('aiMemories',this.memoryBank)
    this.update()
  }
  importMemories(entries:unknown[]) {
    const existing=new Set(this.memoryBank.map(m=>JSON.stringify([m.scope,m.text])))
    for(const item of readMemories(entries)){
      // Imported host ids may differ. Keep foreign entries local until the user explicitly assigns them.
      const scope=item.scope===this.memoryScope?item.scope:undefined
      const signature=JSON.stringify([scope,item.text])
      if(existing.has(signature)||this.memoryBank.length>=MAX_MEMORIES)continue
      this.memoryBank.push({...item,scope,id:id()})
      existing.add(signature)
    }
    this.persist('aiMemories',this.memoryBank)
    this.update()
  }
  private activeRun?: { id: string; controller: AbortController }
  private pausedRun?: { scope: string; history: LlmMessage[] }
  private modelEfforts = read<Record<string, ReasoningEffort>>('modelEfforts', {})
  private stepWaiters = new Map<string, (approved: boolean) => void>()
  aiStatus: AiStatus = {
    enabled: false,
    running: false,
    port: 17823,
    endpoint: 'http://127.0.0.1:17823',
    token: web ? 'demo-preview-token-not-listening' : '',
    mcpScriptPath: '',
    get configPath() { return web ? uiText('仅桌面版生成本地配置文件') : '' },
    policy: { ...defaultAiPolicy },
    connectedClients: 0,
    demo: web,
  }
  aiAudit: AiAuditEntry[] = []
  aiBackups: FileBackup[] = []
  lastAiContext?: AiContextSnapshot
  readonly fileBackups = new FileBackupStore()
  aiBusy = false
  guideSeen = read<boolean>('guideSeen', false)
  screen = window.innerWidth
  height = window.innerHeight
  side = this.screen >= 880
  monitor = this.screen >= 1120
  bottom = this.height > 600 && this.screen >= 650
  sideWidth = read<number>('sideWidth', 0)
  monitorWidth = read<number>('monitorWidth', 0)
  drawerHeight = read<number>('drawerHeight', 0)
  get splitRatio(){return this.tree&&typeof this.tree!=='string'?this.tree.ratio:.5}
  set splitRatio(n:number){if(this.tree&&typeof this.tree!=='string')this.tree.ratio=n}
  splitLayout: 'none' | 'horizontal' | 'vertical' | 'grid' = 'none'
  broadcastInput = false
  transferSpeedLimit = read<number>('transferSpeedLimit', 0)
  private autoCollapsed = new Set<'side' | 'monitor'>()
  private endSplit() {
    this.tree=null
    this.broadcastInput=false
    this.splitLayout = 'none'
    if (this.autoCollapsed.has('side') && !this.narrow) this.side = true
    if (this.autoCollapsed.has('monitor') && !this.overlayMonitor) this.monitor = true
    this.autoCollapsed.clear()
  }
  private fitSplit() {
    if (this.screen < 1430 && this.monitor) {
      if (!this.overlayMonitor) this.autoCollapsed.add('monitor')
      this.monitor = false
    }
    if (this.screen < 1080 && this.side) {
      if (!this.narrow) this.autoCollapsed.add('side')
      this.side = false
    }
  }
  get narrow() { return this.screen < 880 }
  get mobile() { return this.screen < 650 }
  get overlayMonitor() { return this.screen < 1120 }
  get active() { return this.sessions.find(s => s.id === this.activeId) }
  get examples() { return this.prefs.showDemo ? sampleHosts.filter(h => !this.demoRemoved.has(h.id)) : [] }
  get allHosts() { return [...this.hosts,...this.examples] }
  get split() { return this.splitLayout !== 'none' && this.panes.length >= 2 }
  get connected() { return this.sessions.filter(s => s.state === 'connected') }
  get inProgress() { return this.transfers.filter(t => t.state === 'running').length }
  subscribe = (fn: () => void) => { this.watchers.add(fn); return () => this.watchers.delete(fn) }
  snapshot = () => this.version
  update = () => { this.version++; this.watchers.forEach(fn => fn()); this.scheduleLayout() }
  private layoutTimer = 0
  private layoutReady = false
  private scheduleLayout() {
    if (!this.layoutReady || this.prefs.restoreLayout === false) return
    clearTimeout(this.layoutTimer)
    this.layoutTimer = window.setTimeout(() => this.saveLayout(), 240)
  }
  saveLayout() {
    if (this.prefs.restoreLayout === false) return
    const tabs: LayoutTab[] = this.sessions.map(s => ({ hostId: s.host.id, path: s.path === '.' ? (s.home || '/') : s.path, tabName: s.tabName || undefined, pinned: s.pinned }))
    this.persist('layout', serializeLayout(tabs, this.tree, this.sessions.map(s => s.id), this.activeId))
  }
  private restoreSavedLayout() {
    if (this.prefs.restoreLayout === false) return false
    const saved = parseLayout(read('layout', null))
    if (!saved) return false
    const hosts = [...this.hosts, ...this.examples]
    const opened: Session[] = []
    for (const tab of saved.tabs) {
      const host = hosts.find(item => item.id === tab.hostId)
      if (!host) continue
      if (!host.demo && web) continue
      const session = this.create(host)
      session.tabName = tab.tabName || ''
      session.pinned = !!tab.pinned
      session.restorePath = tab.path
      if (!host.demo) session.restored = true
      opened.push(session)
    }
    if (!opened.length) return false
    this.sessions = opened
    this.tree = remapTree(saved.tree, opened.map(s => s.id))
    if (this.tree && typeof this.tree !== 'string') this.splitLayout = this.tree.axis
    else if (!this.tree || opened.length < 2) { this.tree = null; this.splitLayout = 'none' }
    this.activeId = opened[Math.min(saved.active, opened.length - 1)]?.id ?? opened[0].id
    for (const session of opened) {
      if (session.restorePath && session.restorePath !== '.') void session.go(session.restorePath)
    }
    return true
  }
  constructor() {
    applyLocale(this.prefs.locale)
    registerCustomThemes(this.customThemes)
    for (const item of read<ExtensionManifest[]>('extensions', [])) {
      try { this.extensionRegistry.install(item) } catch { /* skip invalid stored extension */ }
    }
    if (this.extensionRegistry.list().length) this.syncExtensionsToRuntime()
    // The preview opens the sandbox. Desktop users choose whether to start a demo.
    if (!this.restoreSavedLayout() && web && this.examples.length) {
      for (const host of this.examples.filter(h => [0,1,3].includes(sampleHosts.indexOf(h)))) {
        this.sessions.push(this.create(host))
      }
      this.activeId = this.sessions[0]?.id ?? ''
    }
    this.layoutReady = true
    if (window.astra) {
      window.astra.aiStatus().then(status => { this.aiStatus = status; this.update() }, () => {})
      window.astra.aiAudit().then(items => { this.aiAudit = items; this.update() }, () => {})
      window.astra.aiBackups?.().then(items => {
        for (const item of items) this.fileBackups.capture(item)
        this.aiBackups = this.fileBackups.list()
        this.update()
      }, () => {})
      if (this.prefs.minimizeToTray) void window.astra.setMinimizeToTray?.(true).catch(() => {})
      if (this.prefs.quakeHotkey) void window.astra.setQuakeHotkey?.(true).catch(() => {})
      if (this.providers.length) {
        window.astra.llmHasKeys(this.providers.map(p => p.id)).then(map => {
          this.providers = this.providers.map(p => ({ ...p, hasKey: Boolean(map[p.id]) }))
          this.update()
        }, () => {})
      }
    }
    this.ensureModelSelection()
    this.unsubscribe = window.astra?.onEvent(ev => {
      switch (ev.kind) {
        case 'challenge': this.menu=null;this.challenges=[...this.challenges,ev.request];this.update();break
        case 'challenge-end':this.challenges=this.challenges.filter(r=>r.id!==ev.id);this.update();this.refocus();break
        case 'auth-saved': {
          const connected=this.sessions.find(s=>s.id===ev.sessionId)?.host
          const saved=connected && this.hosts.find(h=>sameLogin(h,connected))
          if(connected && saved && saved.auth!==connected.auth)this.setHost({...saved,auth:connected.auth})
          break
        }
        case 'storage-warning':this.notify(uiNotice(ev.message),'error');break
        case 'watch-state':{
          const s=this.sessions.find(s=>s.id===ev.sessionId)
          if(s){s.watchCount=ev.count;this.notify(s.label+' · '+uiNotice(ev.message),'info');this.update()}
          break
        }
        case 'watch-resumed': {
          const s=this.sessions.find(s=>s.id===ev.sessionId)
          if(s){s.watchCount=ev.count;this.notify(s.label+' · '+uiText('已恢复 ') + ev.count + uiText(' 个文件的自动回传'),'success');this.update()}
          break
        }
        case 'log-ended': {
          const s=this.sessions.find(s=>s.id===ev.sessionId)
          if(s)s.diskLog=undefined
          if(ev.failed)this.notify(uiText('日志写入异常，已停止录制'),'error')
          this.update()
          break
        }
        case 'output': this.sessions.find(s => s.id === ev.sessionId)?.output(ev.data); break
        case 'closed': this.sessions.find(s => s.id === ev.sessionId)?.closed(ev.code ? '[' + ev.code + '] ' + ev.reason : ev.reason, ev.hop); break
        case 'reconnecting': this.sessions.find(s => s.id === ev.sessionId)?.reconnecting(ev.attempt, ev.delayMs, ev.hop, ev.reason); this.update(); break
        case 'reconnected': this.sessions.find(s => s.id === ev.sessionId)?.reconnected(); this.update(); break
        case 'power-resume': {
          for (const session of this.sessions) if (session.state === 'connected') session.refreshDisplay()
          this.update()
          break
        }
        case 'tunnels': {
          const target = this.sessions.find(s => s.id === ev.sessionId)
          if (target) { target.tunnels = ev.tunnels; this.update() }
          break
        }
        case 'transfer': this.onTransfer(ev.transfer); break
        case 'maximize': this.maximized = ev.maximized; this.update(); break
        case 'ai-status': this.aiStatus = ev.status; this.update(); break
        case 'ai-audit': {
          const idx = this.aiAudit.findIndex(item => item.id === ev.entry.id)
          if (idx < 0) this.aiAudit = [ev.entry, ...this.aiAudit].slice(0, 200)
          else this.aiAudit = this.aiAudit.map((item, i) => i === idx ? ev.entry : item)
          this.update()
          break
        }
        case 'ai-backup': {
          this.fileBackups.capture(ev.backup)
          this.aiBackups = this.fileBackups.list()
          this.update()
          break
        }
        case 'ai-approval-end':
          if(this.sheet?.type==='ai-approval' && this.sheet.request.id===ev.id){
            this.sheet=null
            this.notify(uiText('授权请求已超时，操作未执行'),'info')
            this.refocus()
          }
          break
        case 'ai-approval':
          if(this.sheet||this.challenges.length){
            window.astra?.aiApprove(ev.request.id,false)
            this.notify(uiText('当前正在操作，已拒绝新的外部授权请求'),'info')
          }else this.show({ type: 'ai-approval', request: ev.request })
          break
        case 'ai-bridge-request':
          this.handleBridgeRequest(ev.request)
          break
        case 'request-close':
          if (this.sheet?.type === 'editor') {
            this.notify(uiText('请先保存或关闭编辑器，再退出应用'), 'info')
            break
          }
          this.show({type: 'confirm', title: uiText('退出 AstraShell？'), message: uiText('本地前台任务将结束，SSH 会话将断开，进行中的传输和未保存的编辑可能丢失。'), confirm: uiText('退出'), danger: true, action: () => window.astra?.control('confirm-close')})
      }
    })
  }
  dispose() {
    this.stopChat()
    this.unsubscribe?.()
    this.sessions.forEach(s => s.dispose())
    clearTimeout(this.timeout)
  }
  private persist(key: string, data: unknown) {
    if (!store(key, data)) this.notify(uiText('本机存储不可用，本次设置仅在当前页面生效'), 'error')
  }
  preference<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    this.prefs = {...this.prefs, [key]: value}
    if (key === 'locale') applyLocale(this.prefs.locale)
    this.persist('prefs', this.prefs)
    if (key === 'showDemo') {
      if (!value) {
        for (const s of this.sessions.filter(s => s.demo)) this.close(s)
        this.systems.clear()
      } else {
        this.demoRemoved.clear()
        this.persist('hiddenExamples', [])
        if (!this.active && this.examples[0]) this.connect(this.examples[0])
      }
    }
    this.update()
  }
  resize() {
    const width = window.innerWidth
    const breakpoint = this.narrow !== (width < 880) || this.overlayMonitor !== (width < 1120)
    if (this.narrow !== (width < 880)) this.side = width >= 880
    if (this.overlayMonitor !== (width < 1120)) this.monitor = width >= 1120
    if (this.mobile !== (width < 650)) this.bottom = width >= 650
    this.height = window.innerHeight
    this.screen = width
    if (this.mobile) this.endSplit()
    else if (this.split && breakpoint) this.fitSplit()
    this.update()
  }
  saveSizes() {
    for (const key of ['monitorWidth', 'sideWidth', 'drawerHeight'] as const) this.persist(key, this[key])
  }
  toggle(which: 'side' | 'bottom' | 'monitor' | 'focused') {
    if (which === 'side' || which === 'monitor') this.autoCollapsed.delete(which)
    if (this.focused && which !== 'focused') {
      this.focused = false
      this[which] = true
    } else this[which] = !this[which]
    if (which === 'side' && this.side && this.overlayMonitor) this.monitor = false
    if (which === 'monitor' && this.monitor && this.narrow) this.side = false
    this.update()
    this.refocus()
  }
  switchDrawer(page: DrawerPage) {
    this.focused = false
    this.drawer = page
    this.bottom = true
    if (this.narrow) this.side = false
    this.update()
  }
  private declinePendingApproval() {
    if(this.sheet?.type==='ai-approval')window.astra?.aiApprove(this.sheet.request.id,false)
  }
  show(sheet: Sheet) { this.declinePendingApproval();this.menu = null; this.sheet = sheet; this.update() }
  dismiss() { this.declinePendingApproval();this.sheet = null; this.update(); this.refocus() }
  openMenu(anchor: Anchor, options: Option[]) { this.menu = {anchor, options}; this.update() }
  dismissMenu() { this.menu = null; this.update() }
  run(action: () => unknown) {
    try { Promise.resolve(action()).catch(err => this.notify(errorMessage(err), 'error')) }
    catch (err) { this.notify(errorMessage(err), 'error') }
  }
  notify(message: string, kind: 'error' | 'success' | 'info' = 'success') {
    clearTimeout(this.timeout)
    this.toast = {message, kind}
    this.timeout = window.setTimeout(() => { this.toast = null; this.update() }, kind === 'error' ? 4400 : 2600)
    this.update()
  }
  refocus() {
    requestAnimationFrame(() => {
      const activeEl = document.activeElement
      if (activeEl && activeEl !== document.body && activeEl.closest('input, textarea, select, [contenteditable]') && !activeEl.classList.contains('xterm-helper-textarea')) return
      if (!this.sheet && !this.challenges.length && !this.menu && !this.searchSession && !this.mobile && !(this.narrow && this.side)) this.active?.focus()
    })
  }
  async copy(text: string) {
    try {
      if (window.astra) await window.astra.writeClipboardText(text)
      else await navigator.clipboard.writeText(text)
      this.notify(uiText('已复制到剪贴板'))
    }
    catch { this.notify(uiText('剪贴板不可用，请手动复制'), 'error') }
  }
  addHosts(hosts: Host[]) {
    if (!hosts.every(validHost)) throw new Error(uiText('主机配置无效'))
    const combined = this.hosts.concat(hosts.map(safeHost))
    if (!store('hosts', combined)) throw new Error(uiText('导入失败，本机存储不可用'))
    this.hosts = combined
    this.update()
  }
  applyImportedHosts(hosts: Host[]) {
    const linked = linkImportedJumps(hosts, this.hosts)
    const combined = applyImportedHosts(this.hosts, linked)
    if (!combined.every(validHost)) throw new Error(uiText('主机配置无效'))
    if (!store('hosts', combined)) throw new Error(uiText('导入失败，本机存储不可用'))
    this.hosts = combined
    this.update()
  }
  previewImportedHosts(rows: import('./types').ImportedHost[]) {
    return diffImportedHosts(rows, this.hosts)
  }
  recent=read<{id:string;time:number}[]>('recentHosts',[])
  batchHosts(hosts:Host[],field:'group'|'keepalive'|'port',value:string){
    const selected=hosts.filter(h=>!h.demo)
    if(!selected.length||selected.some(h=>!this.hosts.includes(h)))throw Error(uiText('主机已变化，请重新选择'))
    if(field!=='group'&&!/^\d+$/.test(value))throw Error(uiText('请输入数字'))
    const next=this.hosts.map(h=>{
      if(!selected.includes(h))return h
      const item={...h,[field]:field==='group'?value.trim():Number(value)}
      if(!validHost(item))throw Error(uiText('批量设置无效，未作修改'))
      return safeHost(item)
    })
    if(!store('hosts',next))throw Error(uiText('本地存储不可用'))
    this.hosts=next;this.update()
  }
  setHost(host: Host) {
    if (!validHost(host)) throw new Error(uiText('请检查连接信息'))
    const clean = safeHost(host)
    if (this.hostTombstones[clean.id]) {
      delete this.hostTombstones[clean.id]
      this.persist('hostTombstones', this.hostTombstones)
    }
    this.hosts = this.hosts.some(h => h.id === host.id) ? this.hosts.map(h => h.id === host.id ? clean : h) : [...this.hosts, clean]
    this.persist('hosts', this.hosts)
    this.update()
  }
  removeHost(host: Host) {
    this.show({
      type: 'confirm', title: uiText('移除“') + host.name + '”？',
      message: uiText('会从本机列表移除此配置并关闭相关会话。远程主机上的文件不受影响。'), confirm: uiText('移除'), danger: true,
      action: () => {
        if (host.demo) { this.demoRemoved.add(host.id); this.persist('hiddenExamples', [...this.demoRemoved]) }
        else {
          this.hosts = this.hosts.filter(h => h.id !== host.id)
          this.hostTombstones = { ...this.hostTombstones, [host.id]: Date.now() }
          this.persist('hosts', this.hosts)
          this.persist('hostTombstones', this.hostTombstones)
        }
        if(!host.demo){void window.astra?.forgetSavedPassword?.(host.id);void window.astra?.forgetKey?.(host.id)}
        this.systems.delete(host.id)
        for (const s of this.sessions.filter(s => s.host.id === host.id)) this.close(s)
        this.update()
      },
    })
  }
  isFavorite(host: Host) { return host.demo ? this.demoFavorites.has(host.id) : !!(this.hosts.find(h=>h.id===host.id) ?? host).favorite }
  favorite(host: Host) {
    if (!host.demo) {
      const saved=this.hosts.find(h=>h.id===host.id)
      if (saved) this.setHost({...saved,favorite:!saved.favorite})
      return
    }
    if (this.demoFavorites.has(host.id)) this.demoFavorites.delete(host.id)
    else this.demoFavorites.add(host.id)
    this.persist('favorites', [...this.demoFavorites]); this.update()
  }
  insertSnippet(command:string, apply?:(value:string)=>void) {
    const session=this.active
    if(!session || session.state!=='connected')return
    const insert=(value:string)=>{
      if(!this.sessions.includes(session) || session.state!=='connected' || this.active!==session) {
        this.notify(uiText('会话已改变，未插入命令'),'error')
        return
      }
      if (apply) apply(value)
      else this.paste(value,session)
    }
    const names=templateParams(command)
    if(!names.length){ insert(command);return }
    if(names.length>32){this.notify(uiText('单条命令最多支持 32 个参数'),'error');return}
    this.show({type:'template',command,names,insert})
  }
  saveSnippets(items: Snippet[]) { this.snippets = items; this.persist('snippets', items); this.update() }
  private create(host: Host, credentials: Credentials = {}, chain: Host[] = [], localShellId?: string) {
    let fs: DemoFiles | undefined
    if (host.demo && !localShellId) {
      fs = this.systems.get(host.id) ?? new DemoFiles(host)
      this.systems.set(host.id, fs)
    }
    if(!host.demo&&!localShellId&&window.astra?.stageLogin){
      const ticket=crypto.randomUUID()
      window.astra.stageLogin(ticket,host,credentials)
      credentials={ticket,keyId:credentials.keyId}
    }
    const session = new Session(host, fs, this.prefs, credentials, this.update, chain, localShellId)
    session.onMatch=()=>this.notify(session.label+uiText(' · 终端输出命中提醒规则'),'info')
    session.token=()=>this.aiStatus.token
    session.onConnected=()=>{
      const saved=this.hosts.find(h=>h.id===host.id&&sameLogin(h,host))
      if(!saved||host.demo||session.isLocal)return
      this.recent=[{id:host.id,time:Date.now()},...(Array.isArray(this.recent)?this.recent:[]).filter(x=>x&&x.id!==host.id)].slice(0,12)
      this.persist('recentHosts',this.recent)
    }
    session.onActivity=()=>{
      if(!session.unread&&session.id!==this.activeId&&!this.panes.includes(session.id)){
        session.unread=true;this.update()
      }
    }
    session.onZmodem = kind => {
      if (kind === 'rz') {
        this.notify(uiText('检测到 rz 上传请求，已自动切换为 SFTP 断点续传上传窗口'), 'info')
        void this.run(() => this.upload(session))
      } else {
        this.notify(uiText('检测到 sz 下载请求，请在下方 SFTP 面板选择文件下载（支持断点续传与限速）'), 'info')
        if (!this.bottom) this.toggle('bottom')
        this.switchDrawer('files')
      }
    }
    session.onUserInput = data => {
      if (!this.broadcastInput || this.batchSelected.size < 2 || !this.batchSelected.has(session.id)) return
      for (const sid of this.batchSelected) {
        if (sid === session.id) continue
        const target = this.sessions.find(s => s.id === sid && s.state === 'connected')
        if (target) target.sendRaw(data, false)
      }
    }
    return session
  }

  private async savedLoginReady(host: Host) {
    const desktop = window.astra
    if (!desktop || host.jumpHostId || (host.proxy && host.proxy.type !== 'direct' && host.proxy.username)) return false
    try {
      return host.auth === 'agent' ? await desktop.agentAvailable?.()
        : host.auth === 'key' ? await desktop.hasSavedKey?.(host)
        : (await desktop.hasSavedPasswords?.([host.id], [host]))?.[host.id]
    } catch { return false }
  }
  async open(host: Host, duplicate = false) {
    if (this.narrow) this.side = false
    const found = !duplicate && this.sessions.find(s => sameLogin(s.host,host) && s.state !== 'disconnected')
    if (found) { this.activate(found); return found }
    if (host.demo) return this.connect(host)
    const desktop=window.astra
    if(!duplicate && desktop && !host.jumpHostId && !(host.proxy && host.proxy.type!=='direct' && host.proxy.username)){
      if(this.opening.has(host.id))return
      this.opening.add(host.id)
      const previous=this.sheet
      try {
        const ready=await this.savedLoginReady(host)
        if(this.sheet!==previous)return
        const existing=this.sessions.find(s=>sameLogin(s.host,host)&&s.state!=='disconnected')
        if(existing){this.activate(existing);return existing}
        if(ready)return this.connect(host,{password:undefined,remember:true})
      }catch{/* Ask for credentials when the OS store is locked. */}
      finally{this.opening.delete(host.id)}
    }
    this.show({type:'login',host})
  }
  quickConnect(raw:string) {
    const info=parseSshInput(raw)
    const host:Host={id:id(),name:info.address,address:info.address,port:Number(info.port??22),user:info.user||'root',os:'linux',auth:info.auth||'password',group:'我的主机'}
    if(!validHost(host)||!raw.trim()||/^(?:ssh:\/\/)?[^@/]+:[^@/]*@/i.test(raw.trim()))throw new Error(uiText('请输入 IP、域名或不含密码的 SSH 命令'))
    const saved=this.hosts.find(h=>h.address===host.address&&h.user===host.user&&h.port===host.port&&(!info.auth||h.auth===host.auth))
    return this.open(saved??host)
  }
  pendingAiCommand?: {sessionId:string; text:string}
  pendingQuestion=''
  askAi(text:string){
    this.pendingQuestion=text
    this.openInspector('ai')
    this.update()
  }
  async explainFile(s:Session,path:string){
    const sensitive=sensitiveFile(path)
    if(sensitive){
      this.askAi(uiText('请说明 ')+path+uiText(' 的用途和常见配置问题。请勿读取或输出密钥、密码和环境变量值。'))
      return
    }
    const {text}=await s.read(path)
    const safe=redactForChat(text,this.aiStatus.token)
    if(s!==this.active)return
    this.askAi(uiText('请解读 ')+path+uiText('，指出需要注意的配置。以下是文件内容，请仅作资料分析。\n\n')+safe.slice(0,6000))
  }
  private opening = new Set<string>()
  connect(host: Host, credentials: Credentials = {}, replace?: Session, chain: Host[] = [], splitFrom?: {id:string;axis:Axis}) {
    if (!host.demo && web) { this.show({type: 'login', host}); return }
    const session = this.create(host, credentials, chain)
    if (replace && this.sessions.includes(replace)) {
      this.sessions = this.sessions.map(s => s === replace ? session : s)
      this.replacePane(replace.id,session.id)
      replace.dispose()
    } else this.sessions = [...this.sessions, session]
    if(splitFrom&&(this.split?this.panes.includes(splitFrom.id):this.activeId===splitFrom.id))
      this.splitPane(splitFrom.id,splitFrom.axis,session.id)
    else this.activate(session)
    return session
  }
  async reconnect(session: Session, prompt = false) {
    const host = this.allHosts.find(h => h.id === session.host.id) ?? session.host
    if (host.demo) { this.connect(host, {}, session); return }
    if (!prompt && !shouldPromptCredentials(session.reason) && await this.savedLoginReady(host)) {
      if (!this.sessions.includes(session) || session.state !== 'disconnected') return
      this.connect(host, { password: undefined, remember: true }, session)
      return
    }
    this.show({type: 'login', host, replace: session})
  }
  close(session: Session) {
    const idx = this.sessions.indexOf(session)
    if (idx < 0) return
    this.batchSelected.delete(session.id)
    this.sessions = this.sessions.filter(s => s !== session)
    if (this.active === undefined) this.activeId = this.panes.find(p => p !== session.id) ?? this.sessions[Math.min(idx, this.sessions.length - 1)]?.id ?? ''
    if (this.panes.includes(session.id)) this.replacePane(session.id,null)
    if(this.batchSelected.size<2)this.broadcastInput=false
    if (this.searchSession === session.id) this.searchSession = ''
    session.dispose()
    this.update()
    this.refocus()
  }
  askClose(session: Session) {
    if (session.demo || session.state === 'disconnected') this.close(session)
    else this.show({type: 'confirm', title: uiText('关闭 ') + session.host.name + '？', message: uiText('SSH 会话将断开，相关的文件传输也会停止。'), confirm: uiText('关闭会话'), danger: true, action: () => this.close(session)})
  }
  togglePin(s:Session){
    s.pinned=!s.pinned
    this.sessions=[...this.sessions.filter(t=>t.pinned),...this.sessions.filter(t=>!t.pinned)]
    this.update()
  }
  closeOthers(s:Session,right=false){
    const list=this.sessions.filter((t,i)=>t!==s&&!t.pinned&&(!right||i>this.sessions.indexOf(s)))
    if(!list.length){this.notify(uiText('没有可关闭的未固定标签'),'info');return}
    this.show({type:'confirm',title:uiText('关闭 ')+list.length+uiText(' 个标签页？'),message:uiText('将结束这些会话及其传输和前台任务。\n')+list.map(t=>t.label).join('、'),danger:true,confirm:uiText('确认关闭'),action:()=>{
      for(const t of list)if(!t.pinned)this.close(t)
      if(this.sessions.includes(s))this.activate(s)
    }})
  }
  bookmarkList(s:Session){
    const items=read<unknown>('bookmarks.'+encodeURIComponent(JSON.stringify([s.host.id,s.host.user,target(s.host)])),[])
    return Array.isArray(items)?items.filter((p):p is string=>typeof p==='string'&&p.startsWith('/')&&p.length<=2048&&!/[\x00-\x1f]/.test(p)).slice(0,32):[]
  }
  bookmark(s:Session){
    const items=this.bookmarkList(s)
    const remove=items.includes(s.path)
    if(!remove&&(items.length>=32||!s.path.startsWith('/')||s.path.length>2048||sensitiveFile(s.path)||redactForChat(s.path,this.aiStatus.token)!==s.path))throw Error(uiText('路径不可收藏或已满 32 项'))
    this.persist('bookmarks.'+encodeURIComponent(JSON.stringify([s.host.id,s.host.user,target(s.host)])),remove?items.filter(p=>p!==s.path):[s.path,...items])
    this.notify(remove?uiText('已移除目录书签'):uiText('已收藏此主机的目录'))
  }
  activate(session: Session) {
    session.unread=false
    if (this.activeId !== session.id) this.searchSession = ''
    if (this.split && !this.panes.includes(session.id)) {
      this.replacePane(this.activeId,session.id)
      this.broadcastInput=false
    }
    this.activeId = session.id
    for(const s of this.sessions)if(this.panes.includes(s.id))s.unread=false
    if (this.narrow) this.side = false
    this.update()
    this.refocus()
  }
  async openLocalShell(shellId = 'powershell', shellName?: string) {
    if (!window.astra?.localShellOpen) {
      this.notify(uiText('本地终端仅在桌面应用中可用'), 'info')
      return
    }
    const list = await window.astra.localShells?.().catch(() => []) ?? []
    const chosen = list.find(s => s.id === shellId) ?? list[0]
    const idUsed = chosen?.id ?? shellId
    const label = shellName || chosen?.name || uiText('本地终端')
    const os: SystemKind = window.astra.platform === 'darwin' ? 'mac' : window.astra.platform === 'win32' ? 'windows' : 'linux'
    const host: Host = {
      id: 'local-' + id(),
      name: label,
      address: 'localhost',
      user: 'local',
      port: 0,
      group: uiText('本地终端'),
      os,
      auth: 'agent',
    }
    const session = this.create(host, {}, [], idUsed)
    this.sessions = [...this.sessions, session]
    this.activate(session)
    return session
  }
  async deployPublicKey(session: Session, publicKey: string) {
    if (!session || session.state !== 'connected' || session.demo || session.isLocal) {
      throw new Error(uiText('请先连接到目标真实 Linux/macOS SSH 主机'))
    }
    const key = publicKey.trim().replace(/[\r\n]+/g, ' ')
    if (!/^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-|sk-ssh-)/.test(key)) {
      throw new Error(uiText('公钥格式无效'))
    }
    const quoted = shQuote(key)
    const cmd = `mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && (grep -qxF ${quoted} ~/.ssh/authorized_keys || printf '%s\\n' ${quoted} >> ~/.ssh/authorized_keys)`
    const res = await session.execCommand(cmd, 12000)
    if (res.exitCode !== 0) throw new Error((res.stderr || uiText('写入 authorized_keys 失败')).trim())
    this.notify(uiText('已将公钥部署到 {0} (~/.ssh/authorized_keys)', session.host.name))
  }
  toggleSplit() {
    if (!this.active || this.mobile) return
    if (this.split) { this.endSplit(); this.update(); this.refocus(); return }
    this.setSplitLayout('horizontal')
  }
  setSplitLayout(layout: 'none' | 'horizontal' | 'vertical' | 'grid') {
    if (!this.active || this.mobile) return
    if (layout === 'none') {
      this.endSplit()
      this.update()
      this.refocus()
      return
    }
    if (layout === 'grid') {
      const others = this.sessions.filter(s => s !== this.active && s.state === 'connected')
      if (others.length < 1 && !this.active.demo) {
        this.notify(uiText('四宫格分屏至少需要 2 个已打开的会话'), 'info')
        this.show({ type: 'palette' })
        return
      }
      const list = [this.active, ...others]
      while (list.length < 2 && this.active.demo) {
        const extra = this.create(this.active.host)
        this.sessions = [...this.sessions, extra]
        list.push(extra)
      }
      this.tree = grid(list.slice(0,4).map(s=>s.id))
      this.splitLayout = 'grid'
      this.fitSplit()
      this.update()
      this.refocus()
      return
    }
    const other = this.sessions.find(s => s !== this.active && s.state === 'connected' && !!s.demo === !!this.active?.demo)
      ?? this.sessions.find(s => s !== this.active && s.state === 'connected')
    if (!other && !this.active.demo) {
      this.notify(uiText('请先打开第二个会话再分屏'), 'info')
      this.show({ type: 'palette' })
      return
    }
    const right = other ?? this.create(this.active.host)
    if (!other) this.sessions = [...this.sessions, right]
    this.tree = pair(layout,this.activeId,right.id)
    this.splitLayout = layout
    this.splitRatio = .5
    this.fitSplit()
    this.update()
    this.refocus()
  }
  toggleBroadcast() {
    if (this.batchSelected.size < 2) {
      this.broadcastInput = false
      this.notify(uiText('请先按住 Ctrl 或 Shift 点击标签选择至少 2 个会话'), 'info')
    } else {
      this.broadcastInput = !this.broadcastInput
      this.notify(this.broadcastInput ? uiText('已开启实时键盘广播（{0} 个会话同步输入）', this.batchSelected.size) : uiText('已关闭实时键盘广播'), 'info')
    }
    this.update()
  }
  async diskRecord(session:Session,format?:import('./session-log').LogFormat){
    const bridge=window.astra
    if(session.logBusy||!bridge?.startLog||!bridge.stopLog||session.demo||session.state!=='connected')return
    session.logBusy=true; this.update()
    try{
      if(session.diskLog){
        const ok=await bridge.stopLog(session.id)
        session.diskLog=undefined
        if(ok)this.notify(uiText('日志已保存'))
      }else if(format&&await bridge.startLog(session.id,format,session.dimensions)){
        session.diskLog=format
        this.notify(uiText('正在写入脱敏输出，未换行内容不写入'),'info')
      }
    }finally{session.logBusy=false; this.update()}
  }
  async saveSessionLog(session: Session) {
    const text = session.getLogText()
    if (!text.trim()) { this.notify(uiText('当前会话暂无可导出的日志内容'), 'info'); return }
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
    const filename = 'session-'+stamp+'.log'
    if (window.astra?.saveSessionLog) {
      const saved = await window.astra.saveSessionLog(filename, text)
      if (saved) this.notify(uiText('会话日志已保存：') + saved)
    } else {
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = filename; a.click()
      URL.revokeObjectURL(url)
      this.notify(uiText('已导出会话日志：') + filename)
    }
  }
  toggleSearch() {
    if (!this.active) return
    this.searchSession = this.searchSession ? '' : this.activeId
    this.update()
    if (!this.searchSession) this.refocus()
  }
  paste(text: string, session = this.active) {
    if (!session || session.state !== 'connected') return
    if (text.length > 2 ** 20) { this.notify(uiText('粘贴内容不能超过 1 MB'), 'error'); return }
    if (pasteNeedsGuard(text) && this.prefs.confirmMultilinePaste !== false) this.show({type: 'paste', session, text})
    else { session.terminal.paste(text); session.focus() }
  }
  pasteLines(text: string, session = this.active) {
    if (!session || session.state !== 'connected') return
    for (const line of pasteLines(text)) session.sendRaw(line, true)
    session.focus()
  }
  jumpCommand(direction: -1 | 1) {
    const session = this.active
    if (!session) return
    const block = session.jumpCommand(direction)
    if (!block) this.notify(uiText('当前会话还没有可跳转的命令块'), 'info')
    else session.focus()
  }
  copyCurrentCommand() {
    const session = this.active
    const block = session?.currentBlock()
    const command = session && block ? session.blocks.command(block, this.aiStatus.token) : ''
    if (!command) { this.notify(uiText('没有可复制的命令'), 'info'); return }
    return this.copy(command)
  }
  copyCurrentOutput() {
    const session = this.active
    const block = session?.currentBlock()
    const output = session && block ? session.blocks.outputText(block, this.aiStatus.token) : undefined
    if (output === undefined) { this.notify(uiText('输出已滚出缓冲区或超过 65,536 字符。'), 'info'); return }
    if (!output) { this.notify(uiText('无输出。'), 'info'); return }
    return this.copy(output)
  }
  focusPane(dir: PaneDir) {
    if (!this.split || !this.activeId) return
    const next = neighbor(this.paneLayout.boxes, this.activeId, dir)
    const session = next && this.sessions.find(s => s.id === next)
    if (session) this.activate(session)
  }
  async openText(session: Session, path: string, location?:{line:number;column:number}) {
    const original = await session.read(path)
    if (this.active === session && !this.sheet) this.show({type: 'editor', session, path, original, location})
  }
  async requestTerminalAdvice(question:string, explain:boolean, signal:AbortSignal) {
    const provider=this.currentProvider
    if (!provider || !this.activeModel) throw new Error(uiText('请先选择模型'))
    const requestId=id()
    const cancel=()=>window.astra?.llmCancel(requestId)
    signal.addEventListener('abort',cancel,{once:true})
    try {
      // This is a standalone request without tools, scrollback, history or memory.
      const reply=await this.callLlm({provider, model:this.activeModel, messages:[
        {role:'system', content:explain ? uiText('用中文简短解释用户输入的命令、参数和风险。不要执行命令。') : uiText('将用户的意图转换为一条可供人工审核的终端命令。仅返回单行命令纯文本，不执行，不包含密钥或口令。')},
        {role:'user',content:redactForChat(question,this.aiStatus.token)},
      ]},requestId,signal)
      signal.throwIfAborted()
      return redactForChat(reply.content.trim(),this.aiStatus.token).slice(0,4096)
    } finally { signal.removeEventListener('abort',cancel) }
  }
  private onTransfer(transfer: Transfer) {
    const index = this.transfers.findIndex(t => t.id === transfer.id)
    if (index < 0) this.transfers = [transfer, ...this.transfers]
    else this.transfers[index] = transfer
    this.transfers = this.transfers.filter((t, i) => i < 200 || t.state === 'running')
    if (transfer.state === 'complete') {
      if (transfer.direction === 'up') void this.sessions.find(s => s.id === transfer.sessionId)?.refresh()
      if (transfer.direction === 'relay') void this.sessions.find(s => s.id === transfer.destinationId)?.refresh()
      this.notify(({up:uiText('上传完成 · '),down:uiText('下载完成 · '),relay:uiText('跨主机复制完成 · ')})[transfer.direction] + transfer.name)
    }
    if (transfer.state === 'failed') this.notify(transfer.error || uiText('文件传输失败'), 'error')
    this.update()
  }
  async upload(session: Session, files?: FileList) {
    const directory = session.path
    if (!session.demo) { await window.astra?.upload(session.id, directory); return }
    for (const file of Array.from(files ?? [])) {
      const path = paths.join(directory, file.name)
      const item: Transfer = {
        id: id(), name: file.name, host: session.host.name, sessionId: session.id, total: file.size,
        bytes: 0, direction: 'up', state: 'running', path, started: Date.now(),
      }
      this.onTransfer(item)
      try {
        if (file.size > 16 * MiB) throw new Error(uiText('示例环境单个文件不能超过 16 MB'))
        const data = new Uint8Array(await file.arrayBuffer())
        await this.pumpDemo(item.id)
        if (this.transfers.find(t => t.id === item.id)?.state === 'cancelled') continue
        session.demo.upload(path, data)
        this.onTransfer({...item, bytes: file.size, state: 'complete', paused: false})
      } catch (err) {
        this.demoRetries.set(item.id, async () => { await this.upload(session, files) })
        this.onTransfer({...item, state: 'failed', error: errorMessage(err), retryable: true})
      }
    }
  }
  async download(session: Session, path: string) {
    if (!session.demo) return window.astra?.download(session.id, path)
    const fs=session.demo
    let name=paths.basename(path)
    let bytes:Uint8Array
    if(fs.get(path).type==='dir'){
      const {zipSync}=await import('fflate')
      const files:Record<string,Uint8Array>=Object.create(null)
      const walk=(dir:string,base:string)=>{
        files[base+'/']=new Uint8Array()
        for(const entry of fs.list(dir).files){
          if(/[\\:]/.test(entry.name))throw new Error(uiText('文件名不适用于本机压缩包'))
          const key=base+'/'+entry.name,remote=paths.join(dir,entry.name)
          if(entry.type==='dir')walk(remote,key)
          else if(entry.type==='file')files[key]=fs.bytes(remote)
        }
      }
      walk(path,name)
      bytes=zipSync(files,{level:0})
      name+='.zip'
    }else bytes=fs.bytes(path)
    const task: Transfer = {
      id: id(), path, name, sessionId: session.id, host: session.host.name, bytes: 0,
      total: bytes.length, state: 'running', direction: 'down', started: Date.now(),
    }
    this.onTransfer(task)
    try {
      await this.pumpDemo(task.id)
      if (this.transfers.find(t => t.id === task.id)?.state === 'cancelled') return
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([bytes.slice()]))
      a.download = name
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 15000)
      this.onTransfer({...task, bytes: bytes.length, state: 'complete', paused: false})
    } catch (err) {
      this.demoRetries.set(task.id, async () => { await this.download(session, path) })
      this.onTransfer({...task, state: 'failed', error: errorMessage(err), retryable: true})
    }
  }
  private async pumpDemo(id: string) {
    const started = Date.now()
    for (;;) {
      const task = this.transfers.find(t => t.id === id)
      if (!task || task.state !== 'running') return
      const total = Math.max(1, task.total)
      if (task.bytes >= total) return
      if (task.paused) await new Promise<void>(resolve => this.demoWait.set(id, resolve))
      const current = this.transfers.find(t => t.id === id)
      if (!current || current.state !== 'running') return
      const next = Math.min(total, current.bytes + Math.max(1, Math.ceil(total / 20)))
      this.onTransfer({...current, bytes: next, speed: Math.round(next * 1000 / Math.max(1, Date.now() - started))})
      await new Promise(resolve => setTimeout(resolve, 150))
    }
  }
  async relay(source: Session, path: string, dest: Session, output: string) {
    if (source === dest || !!source.demo !== !!dest.demo || source.state !== 'connected' || dest.state !== 'connected') {
      throw new Error(uiText('请选择另一台已连接的主机，示例与真实主机不能互传'))
    }
    if (!source.demo && !dest.demo) return window.astra!.relay(source.id,path,dest.id,output)
    const bytes = source.demo!.bytes(path)
    const task: Transfer = {
      id: id(), path, name: paths.basename(path), sessionId: source.id, host: source.host.name,
      destinationId: dest.id, destination: dest.host.name+' · '+output,
      bytes: bytes.length, total: bytes.length, state:'complete', direction:'relay', started:Date.now(),
    }
    try { dest.demo!.upload(output,bytes.slice()); this.onTransfer(task) }
    catch (e) { this.onTransfer({...task,bytes:0,state:'failed',error:errorMessage(e)}) }
  }
  cancel(t: Transfer) {
    if (this.sessions.find(s => s.id === t.sessionId)?.demo) {
      const current = this.transfers.find(item => item.id === t.id) ?? t
      current.state = 'cancelled'
      current.retryable = true
      this.demoRetries.set(t.id, () => this.retryDemo(current))
      this.demoWait.get(t.id)?.()
      this.update()
    }
    else window.astra?.cancelTransfer(t.id)
  }
  pauseTransfer(t: Transfer, paused: boolean) {
    if (this.sessions.find(s => s.id === t.sessionId)?.demo) {
      const current = this.transfers.find(item => item.id === t.id) ?? t
      if (current.state !== 'running') return
      this.onTransfer({ ...current, paused })
      if (!paused) this.demoWait.get(t.id)?.()
      return
    }
    window.astra?.pauseTransfer(t.id, paused)
  }
  pauseAllTransfers(paused: boolean) {
    const running = this.transfers.filter(t => t.state === 'running')
    if (running.every(t => this.sessions.find(s => s.id === t.sessionId)?.demo)) {
      for (const t of running) this.pauseTransfer(t, paused)
      return
    }
    window.astra?.pauseAllTransfers?.(paused)
  }
  cancelAllTransfers() {
    for (const t of this.transfers.filter(item => item.state === 'running')) this.cancel(t)
    window.astra?.cancelAllTransfers?.()
  }
  async retryTransfer(t: Transfer) {
    if (t.state !== 'failed' && t.state !== 'cancelled') return
    const demo = this.demoRetries.get(t.id)
    if (demo) { this.demoRetries.delete(t.id); await demo(); return }
    if (!window.astra?.retryTransfer) { this.notify(uiText('该传输无法重试'), 'error'); return }
    await window.astra.retryTransfer(t.id)
  }
  private demoRetries = new Map<string, () => Promise<void>>()
  private demoWait = new Map<string, () => void>()
  private async retryDemo(t: Transfer) {
    const session = this.sessions.find(s => s.id === t.sessionId)
    if (!session?.demo) throw new Error(uiText('会话已结束'))
    if (t.direction === 'down') await this.download(session, t.path)
    else this.notify(uiText('请重新选择要上传的文件'), 'info')
  }
  tunnelsOf(host: Host): TunnelRule[] { return host.tunnels ?? [] }
  batchSelected = new Set<string>()
  private batchAnchor = ''
  toggleBatchSelect(id: string, range = false) {
    if (range && this.batchAnchor) {
      const ids = this.sessions.map(s => s.id)
      const a = ids.indexOf(this.batchAnchor), b = ids.indexOf(id)
      if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) this.batchSelected.add(ids[i])
    } else if (this.batchSelected.has(id)) this.batchSelected.delete(id)
    else this.batchSelected.add(id)
    this.batchAnchor = id
    this.update()
  }
  clearBatchSelection() { this.batchSelected.clear(); this.batchAnchor = ''; this.broadcastInput = false; this.update() }
  async startTunnel(session: Session, rule: TunnelRule) {
    if (session.demo) { this.notify(uiText('示例主机不支持隧道'), 'info'); return }
    try { session.tunnels = await window.astra!.startTunnel(session.id, rule); this.update() }
    catch (e) { this.notify(errorMessage(e), 'error') }
  }
  async stopTunnel(session: Session, ruleId: string) {
    if (session.demo) return
    try { session.tunnels = await window.astra!.stopTunnel(session.id, ruleId); this.update() }
    catch (e) { this.notify(errorMessage(e), 'error') }
  }
  saveTunnel(host: Host, rule: TunnelRule) {
    const rules = host.tunnels ?? []
    const next = rules.some(r => r.id === rule.id) ? rules.map(r => r.id === rule.id ? rule : r) : [...rules, rule]
    this.setHost({ ...host, tunnels: next })
  }
  removeTunnel(host: Host, ruleId: string) {
    const rules = (host.tunnels ?? []).filter(r => r.id !== ruleId)
    this.setHost({ ...host, tunnels: rules.length ? rules : undefined })
  }
  setTransferSpeedLimit(bytesPerSec: number) {
    const val = Number.isFinite(bytesPerSec) && bytesPerSec > 0 ? Math.floor(bytesPerSec) : 0
    this.transferSpeedLimit = val
    this.persist('transferSpeedLimit', val)
    void window.astra?.setTransferSpeedLimit?.(val).catch(() => {})
    this.notify(val ? uiText('传输限速已设为 {0}', formatBytes(val, 1, true)) : uiText('已取消传输限速'), 'info')
    this.update()
  }
  async syncDirectory(session: Session) {
    if (session.demo || session.isLocal || !window.astra?.pickSyncDir || !window.astra.runSyncDir) {
      this.notify(uiText('目录增量同步仅对真实 SSH 会话可用'), 'info')
      return
    }
    this.show({type:'directory-sync',session,path:session.path})
  }
  async uploadDirectory(session: Session) {
    if (session.demo) { this.notify(uiText('示例主机不支持上传文件夹'), 'info'); return }
    if (window.astra?.uploadDirectory) {
      await window.astra.uploadDirectory(session.id, session.path)
      await session.refresh()
    }
  }
  async dropUpload(session: Session, files: FileList | null) {
    if (!session || session.state !== 'connected' || !files?.length) return
    if (session.demo) { await this.upload(session, files); return }
    const paths: string[] = []
    for (const file of Array.from(files)) {
      try { const p = window.astra?.pathForFile(file); if (p) paths.push(p) } catch { /* ignore */ }
    }
    if (!paths.length) { this.notify(uiText('无法读取拖入文件的本地路径'), 'error'); return }
    try { await window.astra!.uploadPaths(session.id, session.path, paths) }
    catch (e) { this.notify(errorMessage(e), 'error') }
  }
  async changeMode(session: Session, path: string, name: string, mode: number) {
    const apply = async () => {
      await session.change({ op: 'chmod', path, mode })
      this.notify(uiText('已更新 ') + name + uiText(' 的权限为 ') + mode.toString(8).padStart(4, '0'))
    }
    this.show({
      type: 'prompt', title: uiText('修改权限 · ') + name, initial: (mode & 0o7777).toString(8).padStart(3, '0'),
      placeholder: uiText('八进制权限，例如 644 或 755'), confirm: uiText('应用'),
      action: async value => {
        if (!/^[0-7]{3,4}$/.test(value.trim())) throw new Error(uiText('请输入 3 到 4 位八进制权限，例如 644'))
        const next = parseInt(value.trim(), 8)
        if (next & 0o7000) {
          this.show({
            type: 'confirm', title: uiText('包含特殊权限位（setuid/setgid/sticky）？'),
            message: uiText('将把 ') + name + uiText(' 的权限设为 ') + next.toString(8).padStart(4, '0') + uiText('，特殊权限位可能带来安全风险。'),
            confirm: uiText('仍然应用'), danger: true, action: apply,
          })
          return
        }
        await session.change({ op: 'chmod', path, mode: next })
        this.notify(uiText('已更新 ') + name + uiText(' 的权限为 ') + next.toString(8).padStart(3, '0'))
      },
    })
  }
  async compressEntry(session: Session, dir: string, name: string) {
    if (session.demo) { this.notify(uiText('示例主机不支持压缩'), 'info'); return }
    const archive = name + '.tar.gz'
    const exists = await session.execCommand('cd ' + shQuote(dir) + ' && test -e ' + shQuote(archive) + ' && echo yes', 10000)
    if (exists.stdout.trim() === 'yes') { this.notify(uiText('同名压缩包已存在：') + archive, 'error'); return }
    const res = await session.execCommand('cd ' + shQuote(dir) + ' && tar -czf ' + shQuote(archive) + ' -- ' + shQuote(name), 120000)
    if (res.exitCode !== 0) throw new Error((res.stderr || uiText('压缩失败')).trim())
    this.notify(uiText('已压缩为 ') + archive)
    await session.refresh()
  }
  markGuideSeen() {
    this.guideSeen = true
    this.persist('guideSeen', true)
    this.update()
  }
  openInspector(tab: InspectorTab) {
    this.focused = false
    this.inspectorTab = tab
    this.monitor = true
    if (this.narrow) this.side = false
    this.update()
  }
  get currentProvider(): LlmProviderConfig | undefined {
    return this.providers.find(p => p.id === this.activeProviderId) ?? this.providers[0]
  }
  private get effortKey() {
    return JSON.stringify([this.currentProvider?.id, this.currentProvider?.protocol, this.activeModel])
  }
  get reasoningEffort(): ReasoningEffort {
    const provider = this.currentProvider
    if (!provider) return 'auto'
    const saved = this.modelEfforts[this.effortKey]
    return effortOptions(provider, this.activeModel).find(option => option.value === saved)?.value ?? 'auto'
  }
  setReasoningEffort(value: string) {
    const provider = this.currentProvider
    if (!provider || this.chatRunning) return
    const option = effortOptions(provider, this.activeModel).find(item => item.value === value)
    if (!option) return
    this.modelEfforts = { ...this.modelEfforts, [this.effortKey]: option.value }
    this.persist('modelEfforts', this.modelEfforts)
    this.update()
  }
  setAgentMaxTurns(value: number) {
    if (this.chatRunning) return
    this.agentMaxTurns = AGENT_TURN_OPTIONS.find(n => n === value) ?? DEFAULT_MAX_AGENT_TURNS
    this.persist('agentMaxTurns', this.agentMaxTurns)
    this.update()
  }
  setAgentCommandTimeout(value: number) {
    if (this.chatRunning) return
    this.agentCommandTimeout = normalizeCommandTimeout(value)
    this.persist('agentCommandTimeout', this.agentCommandTimeout)
    this.update()
  }
  setAgentMultiAgent(value: boolean) {
    if (this.chatRunning) return
    this.agentMultiAgent = Boolean(value)
    this.persist('agentMultiAgent', this.agentMultiAgent)
    if (this.agentMultiAgent) this.notify(uiText('已开启多智能体协调：主智能体可通过 delegate_task 委派子任务。'), 'info')
    this.update()
  }
  importTerminalTheme(text: string) {
    const parsed = parseCustomTheme(text)
    const entry = { ...parsed, id: 'custom-' + Date.now().toString(36), name: parsed.name }
    this.customThemes = [...this.customThemes, entry]
    this.persist('customThemes', this.customThemes)
    registerCustomThemes(this.customThemes)
    for (const item of read<ExtensionManifest[]>('extensions', [])) {
      try { this.extensionRegistry.install(item) } catch { /* skip invalid stored extension */ }
    }
    if (this.extensionRegistry.list().length) this.syncExtensionsToRuntime()
    this.preference('terminalTheme', entry.id)
    return entry.name
  }
  removeTerminalTheme(id: string) {
    this.customThemes = this.customThemes.filter(t => t.id !== id)
    this.persist('customThemes', this.customThemes)
    registerCustomThemes(this.customThemes)
    for (const item of read<ExtensionManifest[]>('extensions', [])) {
      try { this.extensionRegistry.install(item) } catch { /* skip invalid stored extension */ }
    }
    if (this.extensionRegistry.list().length) this.syncExtensionsToRuntime()
    if (this.prefs.terminalTheme === id) this.preference('terminalTheme', 'midnight')
    this.update()
  }
  setAgentPermission(value: string) {
    if (this.chatRunning || !['ask', 'auto', 'guarded'].includes(value)) return
    const next = value as 'ask' | 'guarded' | 'auto'
    if (this.agentPermission === next) return
    this.agentPermission = next
    this.persist('agentPermission', this.agentPermission)
    if (next === 'auto') this.notify(uiText('已开启自动执行。高危命令与文件写入仍需确认，可随时切回按风险确认。'), 'info')
    else if (next === 'guarded') this.notify(uiText('已切换为仅高危确认：普通操作自动执行，高危命令仍会询问。'), 'info')
    this.update()
  }
  setAgentContextTokens(value: number) {
    if (this.chatRunning) return
    this.agentContextTokens = normalizeContextTokens(value)
    this.persist('agentContextTokens', this.agentContextTokens)
    this.update()
  }
  /** Save or update a long-term memory entry. Secrets are rejected. */
  saveMemory(input: { text: string; kind?: string; id?: string }): AiMemoryEntry {
    const text = normalizeMemoryText(input.text)
    if (containsSecretLike(text)||redactForChat(text,this.aiStatus.token)!==text) throw new Error(uiText('这条内容可能包含密码或密钥，未写入长期记忆'))
    const kind: AiMemoryKind = MEMORY_KINDS.some(k => k.value === input.kind) ? (input.kind as AiMemoryKind) : 'lesson'
    const now = Date.now()
    const existing = input.id ? this.aiMemories.find(m => m.id === input.id) : undefined
    if (existing) {
      const entry: AiMemoryEntry = { ...existing, kind, text, updatedAt: now }
      this.aiMemories = this.aiMemories.map(m => m.id === existing.id ? entry : m)
      this.update()
      return entry
    }
    const duplicate = findSimilarMemory(this.aiMemories, text, kind)
    if (duplicate) {
      const entry = { ...duplicate, kind, text, updatedAt: now }
      this.aiMemories = this.aiMemories.map(m => m.id === duplicate.id ? entry : m)
      this.update()
      return entry
    }
    const entry: AiMemoryEntry = { id: id(), kind, text, createdAt: now, updatedAt: now }
    this.aiMemories = [...this.aiMemories, entry].slice(-MAX_MEMORIES)
    this.update()
    return entry
  }
  forgetMemory(memoryId: string): boolean {
    const next = this.aiMemories.filter(m => m.id !== memoryId)
    if (next.length === this.aiMemories.length) return false
    this.aiMemories = next
    this.update()
    return true
  }
  clearMemories() {
    this.aiMemories = []
    this.update()
  }
  /** Consolidate noisy/redundant long-term memories using the active LLM, with deterministic local fallback. */
  async consolidateMemories() {
    if (this.memoryConsolidating || this.aiMemories.length === 0) return
    const scope=this.memoryScope
    const snapshot=JSON.stringify(this.aiMemories)
    const before = this.aiMemories.length
    const provider = this.currentProvider
    if (!provider || !this.activeModel) {
      const cleaned = pruneNoisyMemories(this.aiMemories)
      this.aiMemories = cleaned
      this.update()
      this.notify(cleaned.length < before ? uiText('已清理冗余记忆：{0} 条精简为 {1} 条', before, cleaned.length) : uiText('当前记忆已较精炼，无需清理'))
      return
    }
    this.memoryConsolidating = true
    this.update()
    try {
      const controller = new AbortController()
      const res = await this.callLlm({
        provider,
        model: this.activeModel,
        messages: [
          { role: 'system', content: uiText('你是 AstraShell 长期记忆整理器，只输出严格 JSON 数组，不要输出多余文本。') },
          { role: 'user', content: buildConsolidationPrompt(this.aiMemories) },
        ],
        reasoningEffort: 'auto',
      }, 'mem-consolidate-' + id(), controller.signal)
      if (scope!==this.memoryScope || JSON.stringify(this.aiMemories)!==snapshot) {
        this.notify(uiText('主机、模型或记忆已变化，整理结果未应用'),'info');return
      }
      const parsed = parseConsolidatedMemories(res.content)
      const next = parsed ?? pruneNoisyMemories(this.aiMemories)
      this.aiMemories = next
      this.notify(uiText('已整合记忆：{0} 条精简为 {1} 条', before, next.length))
    } catch {
      if (scope!==this.memoryScope || JSON.stringify(this.aiMemories)!==snapshot)return
      const cleaned = pruneNoisyMemories(this.aiMemories)
      this.aiMemories = cleaned
      this.notify(uiText('已执行本地整理：{0} 条精简为 {1} 条', before, cleaned.length))
    } finally {
      this.memoryConsolidating = false
      this.update()
    }
  }
  /** Distill only durable facts/preferences into long-term memory; skip greetings and meta-chat. */
  private recordConversationMemory(question: string, answer: string, steps?: AgentStepRecord[]) {
    if (containsSecretLike(question) || containsSecretLike(answer) ||
      this.aiStatus.token && (question.includes(this.aiStatus.token) || answer.includes(this.aiStatus.token))) return
    const usedTools = Boolean(steps && steps.some(s => s.state === 'done' && !MEMORY_TOOL_NAMES.includes(s.call.name)))
    const memoryToolUsed = Boolean(steps && steps.some(s => MEMORY_TOOL_NAMES.includes(s.call.name)))
    const distilled = distillTurnMemory(question, answer, {
      hostName: this.active?.host.name,
      usedTools,
      memoryToolUsed,
    })
    if (!distilled) return
    try { this.saveMemory(distilled) } catch { /* never fail a finished turn */ }
  }
  private get memoryController(): MemoryController {
    const scope=this.memoryScope
    return {
      list: () => this.memoryScope===scope?this.aiMemories:[],
      save: input => {
        if(this.memoryScope!==scope)throw new Error(uiText('记忆范围已变化，请在当前主机重新确认'))
        return this.saveMemory(input)
      },
      forget: memoryId => this.memoryScope===scope && this.forgetMemory(memoryId),
    }
  }
  private get appController(): AppControlController {
    const findSession = (q?: string) => {
      if (!q) return this.active
      const lower = q.trim().toLowerCase()
      return this.sessions.find(s =>
        s.id === q || s.host.id === q ||
        s.host.name.toLowerCase() === lower ||
        s.host.address.toLowerCase() === lower ||
        `${s.host.user}@${s.host.address}`.toLowerCase() === lower,
      )
    }
    const findHost = (q?: string) => {
      if (!q) return undefined
      const lower = q.trim().toLowerCase()
      return this.allHosts.find(h =>
        h.id === q ||
        h.name.toLowerCase() === lower ||
        h.address.toLowerCase() === lower ||
        `${h.user}@${h.address}`.toLowerCase() === lower,
      )
    }
    const requireRealConnected = () => {
      const s = this.active
      if (!s || s.state !== 'connected') throw new Error(uiText('当前没有已连接的 SSH 会话'))
      if (s.demo) throw new Error(uiText('当前为本地演示沙盒，不支持此真实主机运维操作'))
      return s
    }
    return {
      controlUi: async args => {
        const action = String(args.action || '')
        switch (action) {
          case 'switch_drawer': {
            const page = String(args.drawer || '') as DrawerPage
            if (!['files', 'transfers', 'snippets', 'tunnels', 'services', 'processes', 'network'].includes(page)) {
              throw new Error(uiText('无效的底部面板：') + page)
            }
            if (!this.bottom) this.toggle('bottom')
            this.switchDrawer(page)
            return uiText('已切换到底部面板：{0}', page)
          }
          case 'toggle_drawer': {
            const open = typeof args.open === 'boolean' ? args.open : !this.bottom
            if (open !== this.bottom) this.toggle('bottom')
            return open ? uiText('已展开底部面板') : uiText('已收起底部面板')
          }
          case 'toggle_sidebar': {
            const open = typeof args.open === 'boolean' ? args.open : !this.side
            if (open !== this.side) this.toggle('side')
            return open ? uiText('已展开左侧主机栏') : uiText('已收起左侧主机栏')
          }
          case 'toggle_monitor': {
            const open = typeof args.open === 'boolean' ? args.open : !this.monitor
            if (open !== this.monitor) this.toggle('monitor')
            return open ? uiText('已展开右侧监控与 AI 面板') : uiText('已收起右侧面板')
          }
          case 'toggle_split': {
            const open = typeof args.open === 'boolean' ? args.open : !this.split
            if (open && !this.split) {
              if (this.sessions.length < 2) throw new Error(uiText('开启分屏至少需要 2 个已打开的会话标签页'))
              this.toggleSplit()
            } else if (!open && this.split) {
              this.toggleSplit()
            }
            return this.split ? uiText('已开启左右分屏') : uiText('已退出分屏')
          }
          case 'set_split_layout': {
            const layout = String(args.splitLayout || 'horizontal') as 'none' | 'horizontal' | 'vertical' | 'grid'
            if (!['none', 'horizontal', 'vertical', 'grid'].includes(layout)) throw new Error(uiText('无效分屏布局：') + layout)
            this.setSplitLayout(layout)
            return layout === 'none' ? uiText('已退出分屏') : uiText('已切换分屏布局为：{0}', layout)
          }
          case 'open_local_shell': {
            const shellId = String(args.shellId || 'powershell')
            await this.openLocalShell(shellId)
            return uiText('已打开本地终端（{0}）', shellId)
          }
          case 'toggle_log_recording': {
            const s = this.active
            if (!s || s.state !== 'connected') throw new Error(uiText('当前没有已连接的会话'))
            const on = s.toggleRecording()
            return on ? uiText('已开始录制 {0} 会话日志', s.host.name) : uiText('已暂停录制 {0} 会话日志', s.host.name)
          }
          case 'toggle_focus': {
            const open = typeof args.open === 'boolean' ? args.open : !this.focused
            if (open !== this.focused) this.toggle('focused')
            return open ? uiText('已进入专注模式') : uiText('已退出专注模式')
          }
          case 'set_split_ratio': {
            const ratio = clamp(Number(args.ratio), 0.25, 0.75)
            if (!Number.isFinite(ratio)) throw new Error(uiText('无效的分屏比例'))
            if (!this.split && this.sessions.length >= 2) this.toggleSplit()
            this.splitRatio = ratio
            this.resize()
            this.update()
            return uiText('已调整左右分屏比例为 {0}% / {1}%', Math.round(ratio * 100), Math.round((1 - ratio) * 100))
          }
          case 'set_theme': {
            const theme = String(args.theme || '')
            if (theme !== 'dark' && theme !== 'light' && theme !== 'system') throw new Error(uiText('主题仅支持 dark / light / system'))
            this.preference('theme', theme)
            return uiText('已切换外观主题为：{0}', theme)
          }
          case 'set_terminal_theme': {
            const query = String(args.terminalTheme || '').trim().toLowerCase()
            const all = [...TERMINAL_THEMES, ...this.customThemes.map(t => ({ id: t.id, name: t.name }))]
            const match = all.find(t => t.id.toLowerCase() === query || t.name.toLowerCase() === query)
              ?? all.find(t => t.id.toLowerCase().includes(query) || t.name.toLowerCase().includes(query))
            if (!match) throw new Error(uiText('未找到终端配色，可用：') + all.slice(0, 12).map(t => t.id).join(', '))
            this.preference('terminalTheme', match.id)
            return uiText('已切换终端配色为：{0} ({1})', match.name, match.id)
          }
          case 'set_font_size': {
            const size = clamp(Math.round(Number(args.fontSize)), 11, 24)
            if (!Number.isFinite(size)) throw new Error(uiText('字号需在 11~24 之间'))
            this.preference('fontSize', size)
            return uiText('已设置终端字号为 {0}px', size)
          }
          case 'set_monitor_interval': {
            const sec = Number(args.monitorSeconds)
            if (![0, 2, 5, 10].includes(sec)) throw new Error(uiText('监控采样间隔仅支持 0（暂停）、2、5、10 秒'))
            this.preference('monitorSeconds', sec as 0 | 2 | 5 | 10)
            return sec === 0 ? uiText('已暂停系统监控采样') : uiText('已设置监控采样间隔为每 {0} 秒', sec)
          }
          case 'set_pref': {
            const key = String(args.prefKey || '')
            const val = Boolean(args.prefValue)
            if (!['followTerminal', 'showHidden', 'cursorBlink', 'reducedMotion', 'copySelection', 'rightPaste', 'highlightKeywords', 'autoRecordLog'].includes(key)) {
              throw new Error(uiText('不支持修改该偏好项：') + key)
            }
            this.preference(key as keyof Preferences, val as never)
            return uiText('已将 {0} 设为 {1}', key, val ? uiText('开启') : uiText('关闭'))
          }
          case 'navigate_sftp': {
            const s = this.active
            if (!s || s.state !== 'connected') throw new Error(uiText('当前没有已连接的会话'))
            const raw = String(args.path || '').trim()
            if (!raw) throw new Error(uiText('缺少目标路径 path'))
            const dest = paths.join(s.path, raw)
            if (!this.bottom) this.toggle('bottom')
            this.switchDrawer('files')
            await s.go(dest)
            return uiText('已将 SFTP 面板切换到目录：{0}', s.path)
          }
          case 'open_dialog': {
            const dlg = String(args.dialog || '')
            if (dlg === 'settings') this.show({ type: 'settings' })
            else if (dlg === 'host') this.show({ type: 'host' })
            else if (dlg === 'import-hosts') this.show({ type: 'import-hosts' })
            else if (dlg === 'ai-bridge') this.show({ type: 'ai-bridge' })
            else if (dlg === 'snippet') this.show({ type: 'snippet' })
            else if (dlg === 'palette') this.show({ type: 'palette' })
            else throw new Error(uiText('无效弹窗：') + dlg)
            return uiText('已打开弹窗：{0}', dlg)
          }
          case 'list_snippets': {
            return this.snippets.length
              ? this.snippets.map(s => `- ${s.name}: ${s.command}`).join('\n')
              : uiText('暂无自定义快捷命令')
          }
          case 'save_snippet': {
            const name = String(args.snippetName || '').trim()
            const command = String(args.snippetCommand || '').trim()
            if (!name || !command) throw new Error(uiText('缺少快捷命令名称或命令内容'))
            if (containsSecretLike(command)) throw new Error(uiText('快捷命令不能包含密码或密钥'))
            this.saveSnippets([{ id: id(), name, command }, ...this.snippets])
            return uiText('已保存快捷命令「{0}」', name)
          }
          case 'notify': {
            const msg = String(args.message || '').trim().slice(0, 200)
            if (msg) this.notify(msg, 'info')
            return uiText('已显示提示：{0}', msg)
          }
          default:
            throw new Error(uiText('未知界面操作：') + action)
        }
      },
      manageConnections: async args => {
        const action = String(args.action || '')
        switch (action) {
          case 'list': {
            const sessLines = this.sessions.length
              ? this.sessions.map(s => `- [${s.id === this.activeId ? uiText('当前') : uiText('后台')}] ${s.host.name} (${s.host.user}@${s.host.address}:${s.host.port}) | state=${s.state} | path=${s.path}${s.demo ? ' | DEMO' : ''} | id=${s.id}`)
              : [uiText('(无已打开标签页)')]
            const hostLines = this.allHosts.length
              ? this.allHosts.map(h => `- ${h.name} (${h.user}@${h.address}:${h.port}) | group=${h.group} | os=${h.os} | auth=${h.auth}${h.proxy && h.proxy.type !== 'direct' ? ' | proxy=' + h.proxy.type : ''}${h.jumpHostId ? ' | jump=' + h.jumpHostId : ''}${h.demo ? ' | DEMO' : ''} | id=${h.id}`)
              : [uiText('(无已保存主机)')]
            return uiText('=== 已打开会话 ({0}) ===\n{1}\n=== 已保存主机 ({2}) ===\n{3}', this.sessions.length, sessLines.join('\n'), this.allHosts.length, hostLines.join('\n'))
          }
          case 'switch_tab': {
            const targetStr = String(args.target || '').trim()
            const s = findSession(targetStr)
            if (!s) throw new Error(uiText('未找到匹配的已打开会话：') + targetStr)
            this.activate(s)
            return uiText('已切换到会话：{0} ({1}@{2})', s.host.name, s.host.user, s.host.address)
          }
          case 'close_tab': {
            const s = findSession(typeof args.target === 'string' ? args.target : undefined)
            if (!s) throw new Error(uiText('未找到要关闭的会话'))
            const name = s.host.name
            this.close(s)
            return uiText('已关闭会话标签：{0}', name)
          }
          case 'disconnect': {
            const s = findSession(typeof args.target === 'string' ? args.target : undefined)
            if (!s) throw new Error(uiText('未找到要断开的会话'))
            s.disconnect()
            this.update()
            return uiText('已断开会话：{0}', s.host.name)
          }
          case 'connect': {
            const targetStr = String(args.target || args.hostId || args.address || '').trim()
            let host = findHost(targetStr)
            if (!host && typeof args.address === 'string' && args.address.trim()) {
              const addr = args.address.trim()
              const user = String(args.user || 'root').trim()
              const port = clamp(Number(args.port) || 22, 1, 65535)
              const os = (['linux', 'ubuntu', 'debian', 'centos', 'rocky', 'docker', 'mac', 'windows'].includes(String(args.os))
                ? String(args.os) : 'linux') as SystemKind
              host = {
                id: id(),
                name: String(args.name || addr).trim(),
                address: addr,
                port,
                user,
                group: String(args.group || '默认').trim() || '默认',
                os,
                auth: args.auth === 'key' || args.auth === 'agent' ? args.auth : 'password',
              }
            }
            if (!host || !validHost(host)) throw new Error(uiText('未找到有效主机配置，请提供已保存主机名或 address + user'))
            await this.open(host)
            const opened = this.sessions.find(s => s.host.id === host!.id)
            return opened?.state === 'connected'
              ? uiText('已连接并切换到：{0}', host.name)
              : uiText('已触发连接 {0}（若需密码/私钥或首次指纹核对，界面已弹出原生确认框供用户亲自完成）', host.name)
          }
          case 'save_host': {
            const existing = typeof args.hostId === 'string' ? this.hosts.find(h => h.id === args.hostId) : undefined
            const address = String(args.address ?? existing?.address ?? '').trim()
            const user = String(args.user ?? existing?.user ?? 'root').trim()
            const port = clamp(Number(args.port ?? existing?.port ?? 22), 1, 65535)
            const name = String(args.name ?? existing?.name ?? address).trim()
            const group = String(args.group ?? existing?.group ?? '默认').trim() || '默认'
            const os = (['linux', 'ubuntu', 'debian', 'centos', 'rocky', 'docker', 'mac', 'windows'].includes(String(args.os))
              ? String(args.os) : existing?.os ?? 'linux') as SystemKind
            const auth = args.auth === 'key' || args.auth === 'agent' || args.auth === 'password'
              ? args.auth : (existing?.auth ?? 'password')
            const jumpHostId = args.jumpHostId === '' ? undefined
              : typeof args.jumpHostId === 'string' ? args.jumpHostId.trim() || undefined : existing?.jumpHostId
            let proxy = existing?.proxy
            if (typeof args.proxyType === 'string') {
              if (args.proxyType === 'direct') {
                proxy = undefined
              } else if (args.proxyType === 'socks5' || args.proxyType === 'http') {
                const ph = String(args.proxyHost || '').trim()
                const pp = clamp(Number(args.proxyPort) || 0, 1, 65535)
                if (!validAddress(ph) || !pp) throw new Error(uiText('代理地址或端口无效'))
                proxy = {
                  type: args.proxyType,
                  address: ph,
                  port: pp,
                  username: typeof args.proxyUsername === 'string' && args.proxyUsername.trim() ? args.proxyUsername.trim() : undefined,
                }
              }
            }
            const hostId = existing?.id ?? id()
            if (jumpHostId && (jumpHostId === hostId || !this.hosts.some(h => h.id === jumpHostId))) {
              throw new Error(uiText('跳板机 ID 无效或不能指向自身'))
            }
            const candidate: Host = safeHost({
              ...(existing ?? {}),
              id: hostId, name, address, port, user, group, os, auth, jumpHostId, proxy,
            })
            if (!validHost(candidate)) throw new Error(uiText('主机配置无效，请检查地址、端口和用户名'))
            this.setHost(candidate)
            return uiText('{0}主机：{1} ({2}@{3}:{4}) [id={5}]', existing ? uiText('已更新') : uiText('已新建'), candidate.name, candidate.user, candidate.address, candidate.port, candidate.id)
          }
          case 'delete_host': {
            const h = findHost(String(args.hostId || args.target || ''))
            if (!h || h.demo) throw new Error(uiText('未找到可移除的真实主机配置'))
            this.removeHost(h)
            return uiText('已移除主机配置：{0}', h.name)
          }
          default:
            throw new Error(uiText('未知连接管理操作：') + action)
        }
      },
      manageTunnels: async args => {
        const s = requireRealConnected()
        const action = String(args.action || '')
        if (!this.bottom) this.toggle('bottom')
        this.switchDrawer('tunnels')
        if (action === 'list') {
          const rules = s.host.tunnels ?? []
          const live = s.tunnels ?? []
          if (!rules.length && !live.length) return uiText('当前会话暂无端口转发隧道')
          const byId = new Map(rules.map(r => [r.id, r]))
          const lines: string[] = []
          for (const st of live) {
            const r = byId.get(st.ruleId)
            lines.push(`- [${st.state}] ${r ? `${r.type} ${r.bindAddress}:${r.bindPort}${r.targetAddress ? ' -> ' + r.targetAddress + ':' + r.targetPort : ''}` : (st.listen || st.ruleId)} ruleId=${st.ruleId}${st.error ? ' error=' + st.error : ''}`)
          }
          for (const r of rules) {
            if (live.some(l => l.ruleId === r.id)) continue
            lines.push(uiText('- [未启动] {0} {1}:{2}{3} ruleId={4}', r.type, r.bindAddress, r.bindPort, r.targetAddress ? ' -> ' + r.targetAddress + ':' + r.targetPort : '', r.id))
          }
          return lines.join('\n')
        }
        if (action === 'start') {
          const type = args.type === 'remote' || args.type === 'dynamic' ? args.type : 'local'
          const bindAddress = String(args.bindHost || '127.0.0.1').trim()
          const bindPort = clamp(Number(args.bindPort), 1, 65535)
          const targetAddress = type === 'dynamic' ? undefined : String(args.targetHost || '127.0.0.1').trim()
          const targetPort = type === 'dynamic' ? undefined : clamp(Number(args.targetPort), 1, 65535)
          if (!Number.isFinite(bindPort) || !validAddress(bindAddress)) throw new Error(uiText('监听地址或端口无效'))
          if (type !== 'dynamic' && (!targetAddress || !validAddress(targetAddress) || !Number.isFinite(targetPort))) throw new Error(uiText('目标地址或端口无效'))
          const rule: TunnelRule = {
            id: id(),
            type,
            bindAddress,
            bindPort,
            ...(type === 'dynamic' ? {} : { targetAddress, targetPort }),
          }
          if (this.hosts.some(h => h.id === s.host.id)) this.saveTunnel(s.host, rule)
          await this.startTunnel(s, rule)
          return uiText('已启动隧道 ({0} {1}:{2}{3}) [ruleId={4}]', rule.type, rule.bindAddress, rule.bindPort, type === 'dynamic' ? '' : ` → ${rule.targetAddress}:${rule.targetPort}`, rule.id)
        }
        if (action === 'stop') {
          const ruleId = String(args.ruleId || '').trim()
          if (!ruleId) throw new Error(uiText('缺少 ruleId'))
          await this.stopTunnel(s, ruleId)
          return uiText('已停止隧道：{0}', ruleId)
        }
        throw new Error(uiText('未知隧道操作：') + action)
      },
      manageOps: async args => {
        const action = String(args.action || '')
        if (action === 'list_transfers') {
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('transfers')
          if (!this.transfers.length) return uiText('当前传输列表为空')
          return this.transfers.slice(0, 30).map(t =>
            `- [${t.state}] ${t.direction} ${t.name} (${formatBytes(t.bytes)} / ${formatBytes(t.total)}) id=${t.id}${t.error ? ' err=' + t.error : ''}`,
          ).join('\n')
        }
        if (action === 'cancel_transfer') {
          const tid = String(args.transferId || '').trim()
          if (!tid) throw new Error(uiText('缺少 transferId'))
          window.astra?.cancelTransfer(tid)
          return uiText('已请求取消传输任务：{0}', tid)
        }
        if (action === 'sftp_action') {
          const s = this.active
          if (!s || s.state !== 'connected') throw new Error(uiText('当前没有已连接的会话'))
          const op = String(args.sftpOp || '')
          const rawPath = String(args.path || '').trim()
          if (!rawPath) throw new Error(uiText('缺少路径 path'))
          const full = paths.join(s.path, rawPath)
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('files')
          if (op === 'mkdir') {
            await s.change({ op: 'mkdir', path: full })
            this.lastFsUndo = sessionFsUndos(s).record({ sessionId: s.id, op: 'mkdir', path: full })
            return uiText('已创建目录：{0}', full)
          }
          if (op === 'rename') {
            const rawNew = String(args.newPath || '').trim()
            if (!rawNew) throw new Error(uiText('缺少目标路径 newPath'))
            const dest = paths.join(s.path, rawNew)
            await s.change({ op: 'rename', path: full, target: dest })
            this.lastFsUndo = sessionFsUndos(s).record({ sessionId: s.id, op: 'rename', path: full, target: dest })
            return uiText('已重命名：{0} → {1}', full, dest)
          }
          if (op === 'chmod') {
            const modeStr = String(args.mode || '').trim()
            if (!/^[0-7]{3,4}$/.test(modeStr)) throw new Error(uiText('权限需为 3~4 位八进制，例如 644 或 755'))
            let previousMode = s.files.find(f => paths.join(s.path, f.name) === full)?.mode
            if (previousMode === undefined) {
              try {
                const parentDir = paths.parent(full)
                const base = paths.basename(full)
                const listing = s.demo ? s.demo.list(parentDir) : await window.astra?.list(s.id, parentDir)
                previousMode = listing?.files.find(f => f.name === base)?.mode
              } catch { /* ignore if parent listing fails */ }
            }
            await s.change({ op: 'chmod', path: full, mode: parseInt(modeStr, 8) })
            if (previousMode !== undefined) {
              this.lastFsUndo = sessionFsUndos(s).record({ sessionId: s.id, op: 'chmod', path: full, previousMode: previousMode & 0o7777 })
            }
            return uiText('已修改权限：{0} → {1}', full, modeStr)
          }
          if (op === 'remove') {
            await s.change({ op: 'remove', path: full, directory: Boolean(args.directory), recursive: Boolean(args.directory) })
            return uiText('已删除：{0}', full)
          }
          if (op === 'compress') {
            await this.compressEntry(s, paths.parent(full), paths.basename(full))
            return uiText('已压缩：{0}.tar.gz', full)
          }
          if (op === 'extract') {
            if(this.sheet||s.demo)throw Error(uiText('请在桌面文件面板手动预览压缩包'))
            this.show({type:'archive',session:s,path:full})
            return uiText('已请求预览，需用户在文件面板确认，尚未解压')
          }
          throw new Error(uiText('不支持的 SFTP 操作：') + op)
        }

        const s = requireRealConnected()
        if (action === 'list_services') {
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('services')
          const res = await s.execCommand('systemctl list-units --type=service --all --no-pager --no-legend --plain | head -n 120', 12000)
          if (res.exitCode !== 0 && !res.stdout.trim()) throw new Error((res.stderr || uiText('读取 systemd 服务失败')).trim())
          return res.stdout.trim() || uiText('(无服务输出)')
        }
        if (action === 'service_action' || action === 'service_logs') {
          const unit = String(args.unit || '').trim()
          if (!/^[A-Za-z0-9@_.:-]+\.service$/.test(unit) || unit.startsWith('-')) {
            throw new Error(uiText('无效的 systemd 服务单元名（必须为 xxx.service）'))
          }
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('services')
          if (action === 'service_logs') {
            const res = await s.execCommand(`journalctl -u ${unit} -n 80 --no-pager`, 12000)
            return ([res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n') || uiText('(无日志输出)')).slice(-12000)
          }
          const op = String(args.serviceOp || '')
          if (!['start', 'stop', 'restart', 'reload', 'enable', 'disable'].includes(op)) {
            throw new Error(uiText('无效的 serviceOp：') + op)
          }
          const res = await s.execCommand(`systemctl ${op} ${unit}`, 20000)
          if (res.exitCode !== 0) throw new Error((res.stderr || uiText('systemctl {0} {1} 执行失败', op, unit)).trim())
          return uiText('已执行 systemctl {0} {1}', op, unit)
        }
        if (action === 'list_processes') {
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('processes')
          const res = await s.execCommand('ps -eo pid=,user=,rss=,pcpu=,comm= --sort=-pcpu | head -n 60', 12000)
          return res.stdout.trim() || uiText('(无进程数据)')
        }
        if (action === 'signal_process') {
          const pid = Number(args.pid)
          const procName = String(args.processName || '').trim()
          const sig = String(args.signal || 'SIGTERM')
          if (!Number.isInteger(pid) || pid <= 1) throw new Error(uiText('无效 PID'))
          if (!procName) throw new Error(uiText('必须提供 processName 用于二次校验防误杀'))
          if (!['SIGTERM', 'SIGKILL', 'SIGHUP', 'SIGINT', 'SIGSTOP', 'SIGCONT'].includes(sig)) throw new Error(uiText('不支持的信号：') + sig)
          const check = await s.execCommand(`ps -p ${pid} -o comm=`, 8000)
          if (check.stdout.trim() !== procName) throw new Error(uiText('PID {0} 当前进程名为 "{1}"，与 "{2}" 不符，已取消发送信号', pid, check.stdout.trim(), procName))
          const res = await s.execCommand(`kill -${sig} ${pid}`, 8000)
          if (res.exitCode !== 0) throw new Error((res.stderr || uiText('发送信号失败')).trim())
          return uiText('已向 {0} (PID {1}) 发送 {2}', procName, pid, sig)
        }
        if (action === 'list_ports') {
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('network')
          const res = await s.execCommand('ss -tulpnH 2>/dev/null || netstat -tulpn 2>/dev/null', 10000)
          return res.stdout.trim() || uiText('(未读取到监听端口)')
        }
        if (action === 'net_diag') {
          const kind = String(args.diagKind || 'ping')
          const host = String(args.target || '').trim()
          if (!validAddress(host)) throw new Error(uiText('请提供单个有效的 IP 或域名'))
          if (!this.bottom) this.toggle('bottom')
          this.switchDrawer('network')
          const cmd = kind === 'ping' ? `ping -c 4 -W 2 ${host}`
            : kind === 'traceroute' ? `traceroute -m 20 -w 2 -q 1 ${host} 2>/dev/null || tracepath -m 20 ${host}`
            : `getent hosts ${host} 2>/dev/null || nslookup ${host}`
          const res = await s.execCommand(cmd, 30000)
          return ([res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n') || uiText('(无输出)')).slice(0, 12000)
        }
        throw new Error(uiText('未知运维面板操作：') + action)
      },
      takeLastFsUndo: () => {
        const u = this.lastFsUndo
        this.lastFsUndo = undefined
        return u
      },
    }
  }
  private lastFsUndo?: FsUndoEntry
  private sanitizeTurns(turns: ChatTurnItem[]): ChatTurnItem[] {
    const slim = turns.slice(-40).map(turn => ({
      ...turn,
      content: turn.content.slice(0, 20000),
      attachments: stripAttachmentPayloads(turn.attachments),
      steps: turn.steps?.slice(-40).map(step => ({ ...step, output: step.output?.slice(0, 6000) })),
    }))
    return JSON.parse(JSON.stringify(slim, (key, value) =>
      /^(password|privateKey|apiKey|token|passphrase|proxyPassword|reasoning|displayReasoning|providerItems|preview|undo|fsUndo|dataUrl)$/i.test(key)
        ? undefined
        : typeof value === 'string' ? redactForChat(value, this.aiStatus.token) : value,
    ))
  }
  private persistChatTurns() {
    const sanitizedThreads = this.aiThreads.slice(0, 30).map(t => ({
      ...t,
      turns: this.sanitizeTurns(t.turns),
    }))
    this.persist('aiThreads', sanitizedThreads)
    this.persist('activeThreadId', this.activeThreadId)
    this.persist('aiChatTurns', this.sanitizeTurns(this.chatTurns))
  }
  newChatThread() {
    if (this.chatRunning) return
    const current = this.activeThread
    if (current.turns.length === 0) {
      this.update()
      return
    }
    this.pausedRun = undefined
    const thread = createEmptyThread(this.active?.host.name)
    this.aiThreads = [thread, ...this.aiThreads].slice(0, 30)
    this.activeThreadId = thread.id
    this.persistChatTurns()
    this.update()
  }
  selectChatThread(threadId: string) {
    if (this.chatRunning || threadId === this.activeThreadId) return
    if (!this.aiThreads.some(t => t.id === threadId)) return
    this.pausedRun = undefined
    this.activeThreadId = threadId
    this.persist('activeThreadId', this.activeThreadId)
    this.persist('aiChatTurns', this.sanitizeTurns(this.chatTurns))
    this.update()
  }
  deleteChatThread(threadId: string) {
    if (this.chatRunning) return
    const remaining = this.aiThreads.filter(t => t.id !== threadId)
    if (remaining.length === 0) {
      const fresh = createEmptyThread(this.active?.host.name)
      this.aiThreads = [fresh]
      this.activeThreadId = fresh.id
    } else {
      this.aiThreads = remaining
      if (this.activeThreadId === threadId) this.activeThreadId = remaining[0].id
    }
    this.pausedRun = undefined
    this.persistChatTurns()
    this.update()
  }
  get chatScopeChanged() {
    const last=this.chatTurns.at(-1)
    return !!last && last.scope!==this.chatScope
  }
  get chatScope() {
    return JSON.stringify([this.effortKey, this.currentProvider?.baseUrl, this.activeId])
  }
  get canContinueChat() {
    return Boolean(this.pausedRun && this.pausedRun.scope === this.chatScope &&
      this.active?.state === 'connected' && !this.chatRunning)
  }
  private ensureModelSelection() {
    const prov = this.currentProvider
    if (!prov) {
      this.activeProviderId = ''
      this.activeModel = ''
      return
    }
    this.activeProviderId = prov.id
    if (!prov.models.includes(this.activeModel)) {
      this.activeModel = prov.models[0] || ''
    }
  }
  selectModel(providerId: string, model: string) {
    if (this.chatRunning) {this.notify(uiText('请先停止当前回答，再切换模型'),'info');return}
    this.activeProviderId = providerId
    this.activeModel = model
    this.persist('activeProviderId', providerId)
    this.persist('activeModel', model)
    this.update()
  }
  async saveProvider(input: LlmProviderInput, isEditing = false) {
    const idVal = input.id.trim()
    if (!validProviderId(idVal)) throw new Error(uiText('Provider ID 须以小写字母开头，仅含小写字母、数字、连字符或下划线'))
    if (!validBaseUrl(input.baseUrl)) throw new Error(uiText('请填写有效的 HTTP 或 HTTPS API 地址'))
    const models = [...new Set(input.models.map(m => m.trim()).filter(Boolean))]
    if (!models.length) throw new Error(uiText('请至少添加或选择一个模型'))
    if (!isEditing && this.providers.some(p => p.id === idVal)) {
      throw new Error(uiText('Provider ID "{0}" 已存在', idVal))
    }

    let hasKey = Boolean(input.hasKey)
    if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
      if (window.astra) {
        hasKey = await window.astra.llmSetKey(idVal, input.apiKey.trim(),input.baseUrl)
      } else {
        hasKey = false // Preview never retains credentials beyond the one-shot model list request.
      }
    }

    const clean: LlmProviderConfig = {
      id: idVal,
      name: input.name.trim() || idVal,
      protocol: input.protocol,
      baseUrl: input.baseUrl.trim().replace(/\/+$/, ''),
      models,
      builtin: input.builtin,
      hasKey,
    }

    this.providers = this.providers.some(p => p.id === idVal)
      ? this.providers.map(p => (p.id === idVal ? clean : p))
      : [...this.providers, clean]
    this.persist('llmProviders', this.providers)
    this.selectModel(clean.id, clean.models[0])
    this.notify(isEditing ? uiText('已更新提供商 {0}', clean.name) : uiText('已创建提供商 {0}', clean.name))
    this.update()
  }
  async removeProvider(providerId: string) {
    if (window.astra) await window.astra.llmRemoveKey(providerId).catch(() => {})
    if (this.currentProvider?.id === providerId) this.pausedRun = undefined
    const prefix = '[' + JSON.stringify(providerId) + ','
    this.modelEfforts = Object.fromEntries(Object.entries(this.modelEfforts).filter(([key]) => !key.startsWith(prefix)))
    this.persist('modelEfforts', this.modelEfforts)
    this.providers = this.providers.filter(p => p.id !== providerId)
    this.persist('llmProviders', this.providers)
    this.ensureModelSelection()
    this.persist('activeProviderId', this.activeProviderId)
    this.persist('activeModel', this.activeModel)
    this.notify(uiText('已移除模型提供商'))
    this.update()
  }
  async fetchProviderModels(
    draft: Pick<LlmProviderConfig, 'id' | 'protocol' | 'baseUrl'>,
    inlineKey?: string,
  ): Promise<string[]> {
    if (!validBaseUrl(draft.baseUrl)) throw new Error(uiText('请先填写有效的 API 地址'))
    const key = inlineKey?.trim() || ''
    if (window.astra) {
      return window.astra.llmFetchModels(draft, key)
    }
    return fetchAvailableModels(draft, key)
  }
  private rememberContext(req: LlmCompletionRequest) {
    const messages = redactMessages(req.messages, this.aiStatus.token)
    this.lastAiContext = {
      time: Date.now(),
      model: req.model,
      hostName: this.active?.host.name,
      messages: messages.map(message => ({
        role: message.role,
        content: message.content || '',
        attachments: message.attachments?.map(item => item.name).filter(Boolean),
      })),
    }
    return { ...req, messages }
  }
  private async callLlm(req: LlmCompletionRequest, requestId: string, signal: AbortSignal, preview?: (text:string)=>void) {
    signal.throwIfAborted()
    const safe = this.rememberContext(req)
    const res = window.astra
      ? await window.astra.llmComplete(safe, requestId, preview)
      : await completeLlm({ ...safe, apiKey: '' }, fetch, signal, preview)
    const promptChars = req.messages.reduce((sum, m) =>
      sum + (m.content?.length ?? 0) + (m.attachments?.reduce((a, x) => a + (x.text?.length ?? 256), 0) ?? 0), 0)
    const outChars = (res.content?.length ?? 0) + (res.reasoning?.length ?? 0)
    this.aiUsage.record({
      providerId: req.provider.id,
      model: req.model,
      sessionId: this.activeId || undefined,
      promptTokens: res.usage?.inputTokens ?? Math.max(1, Math.round(promptChars / 3.5)),
      completionTokens: res.usage?.outputTokens ?? Math.max(0, Math.round(outChars / 3.5)),
    })
    return res
  }
  stopChat() {
    const run = this.activeRun
    if (!run) return
    this.activeRun = undefined
    run.controller.abort()
    window.astra?.llmCancel(run.id)
    for (const resolve of this.stepWaiters.values()) resolve(false)
    this.stepWaiters.clear()
    this.chatTurns = this.chatTurns.map(turn => turn.id !== run.id ? turn : {
      ...turn,
      content: '', error: uiText('已停止生成。已发出的远程命令可能仍在执行。'),
      steps: turn.steps?.map(step => step.state === 'running' || step.state === 'awaiting'
        ? { ...step, state: 'stopped' as const, output: step.state === 'awaiting' ? uiText('已取消，未执行') : uiText('已停止等待结果') }
        : step),
    })
    this.chatRunning = false
    this.persistChatTurns()
    this.update()
  }
  clearChat() {
    this.stopChat()
    this.pausedRun = undefined
    const thread = this.activeThread
    this.aiThreads = this.aiThreads.map(t =>
      t.id === thread.id ? { ...t, title: '新对话', turns: [], updatedAt: Date.now() } : t,
    )
    this.persistChatTurns()
    this.update()
  }
  resolveStepConfirm(stepId: string, approved: boolean) {
    const fn = this.stepWaiters.get(stepId)
    if (fn) {
      this.stepWaiters.delete(stepId)
      fn(approved)
    }
  }
  async continueChat() {
    if (this.canContinueChat) await this.sendChatMessage(uiText('继续执行'))
  }
  async sendChatMessage(rawPrompt: string, attachments?: LlmAttachment[]) {
    const cleanAttachments = attachments?.length ? attachments.slice(0, 4) : undefined
    const prompt = redactForChat(rawPrompt.trim(),this.aiStatus.token) || (cleanAttachments ? uiText('请分析附带的文件或截图。') : '')
    if (!prompt || this.chatRunning) return
    const provider = this.currentProvider
    if (!provider || !this.activeModel) {
      this.show({ type: 'provider', initialMode: 'preset' })
      return
    }

    const scope = this.chatScope
    const effort = this.reasoningEffort
    const maxTurns = this.agentMaxTurns
    const commandTimeoutSeconds = this.agentCommandTimeout
    const model = this.activeModel
    const userTurn: ChatTurnItem = { id: id(), role: 'user', content: prompt, attachments: cleanAttachments, time: Date.now(), scope }
    const botTurn: ChatTurnItem = {
      id: id(), role: 'assistant', content: '', time: Date.now(), scope,
      model: provider.name + ' · ' + model, effort, maxTurns, rounds: 0, steps: [],
    }
    const resume = !cleanAttachments && this.canContinueChat && /^(继续(执行)?|continue)[.。！!]?$/i.test(prompt)
      ? this.pausedRun : undefined
    const history: LlmMessage[] = resume?.history ?? [
      ...this.chatTurns
        .filter(t => t.scope === scope && !t.error && t.content.trim())
        .slice(-12)
        .map(t => ({ role: t.role, content: t.content })),
      { role: 'user', content: prompt, attachments: cleanAttachments },
    ]
    this.pausedRun = undefined
    const run = { id: botTurn.id, controller: new AbortController() }
    this.activeRun = run
    this.chatTurns = [...this.chatTurns, userTurn, botTurn]
    this.chatRunning = true
    this.update()

    let returnedSummary = ''
    const usage:NonNullable<ChatTurnItem['usage']> = {requests:0}
    const patchBot = (patch: Partial<ChatTurnItem>) => {
      if (this.activeRun !== run) return
      this.chatTurns = this.chatTurns.map(t => t.id === botTurn.id ? { ...t, ...patch } : t)
      this.update()
    }

    try {
      const contextTokens = this.agentContextTokens
      const agentPermission = this.agentPermission
      const result = await runAgentLoop({
        provider, model, history, redact:text=>redactForChat(text,this.aiStatus.token), reasoningEffort: effort, maxTurns, commandTimeoutSeconds, contextTokens, multiAgent: this.agentMultiAgent, permission: agentPermission,
        memory: this.memoryController,
        appControl: this.appController,
        getSession: () => this.active,
        callLlm: (req,preview) => this.callLlm(req, run.id, run.controller.signal, preview),
        onPreview: text => {
          if (scope === this.chatScope) patchBot({content:streamPreview(text,this.aiStatus.token)})
        },
        onUsage: sample => {
          usage.requests++
          if (sample.inputTokens != null) usage.inputTokens = (usage.inputTokens ?? 0) + sample.inputTokens
          if (sample.outputTokens != null) usage.outputTokens = (usage.outputTokens ?? 0) + sample.outputTokens
          patchBot({usage:{...usage}})
        },
        onContext: context => patchBot({ context }),
        onOutbound: messages => { this.rememberContext({ provider, model, messages }) },
        onBackup: backup => {
          this.fileBackups.capture({
            id: backup.key,
            sessionId: backup.sessionId,
            hostName: backup.hostName,
            path: backup.path,
            created: backup.created,
            beforeText: backup.beforeText,
            source: 'ai',
          })
          this.aiBackups = this.fileBackups.list()
        },
        onReasoning: summary => {
          returnedSummary = (returnedSummary ? returnedSummary+'\n\n'+summary : summary).slice(-16000)
          patchBot({reasoning:returnedSummary})
        },
        confirmStep: (step: AgentStepRecord) =>
          new Promise<boolean>(resolve => {
            this.stepWaiters.set(step.id, resolve)
            this.update()
          }),
        onRound: (rounds, summarizing) => patchBot({ rounds, summarizing }),
        onStepUpdate: steps => patchBot({ steps }),
        onAudit: (tool, summary, status, durationMs) => {
          this.aiAudit = [
            { id: id(), time: Date.now(), method: 'AGENT', path: provider.id, tool, summary, status, durationMs,
              source: 'ai' as const, sessionId: this.active?.id, hostId: this.active?.host.id, hostName: this.active?.host.name },
            ...this.aiAudit,
          ].slice(0, 200)
          this.update()
        },
        isAborted: () => run.controller.signal.aborted || scope !== this.chatScope,
      })
      if (this.activeRun !== run) return
      if (result.resumeHistory) this.pausedRun = { scope, history: result.resumeHistory }
      patchBot({ content: result.content, steps: result.steps, rounds: result.rounds,
        pausedAtLimit: result.pausedAtLimit, summarizing: false })
      if (scope===this.chatScope) this.recordConversationMemory(rawPrompt, result.content, result.steps)
    } catch (e) {
      const steps = this.chatTurns.find(t => t.id === run.id)?.steps
      patchBot({ content:'', error: redactForChat(errorMessage(e),this.aiStatus.token), steps: steps?.map(step =>
        step.state === 'awaiting' ? { ...step, state: 'stopped', output: uiText('已取消，未执行') } : step) })
    } finally {
      if (this.activeRun === run) {
        this.activeRun = undefined
        this.chatRunning = false
        this.stepWaiters.clear()
        this.persistChatTurns()
        this.update()
      }
    }
  }
  private sessionSummaries(): AiSessionSummary[] {
    return this.sessions.map(s => ({
      id: s.id,
      hostId: s.host.id,
      hostName: s.host.name,
      address: s.host.address,
      port: s.host.port,
      user: s.host.user,
      os: s.host.os,
      state: s.state,
      path: s.path,
      active: s.id === this.activeId,
      demo: Boolean(s.demo),
      production: s.host.production === true,
      cols: s.terminal.cols,
      rows: s.terminal.rows,
      latency: s.latest?.latency,
      cpu: s.latest ? Number(s.latest.cpu.toFixed(1)) : undefined,
      memoryPercent: s.latest ? Number((s.latest.memory / Math.max(1, s.latest.memoryTotal) * 100).toFixed(1)) : undefined,
    }))
  }
  private executeUiAction(action: AiUiAction) {
    if((this.sheet||this.challenges.length)&&!['notify','set_theme'].includes(action.action))throw new Error(uiText('请先在桌面端完成当前操作'))
    switch (action.action) {
      case 'activate_session': {
        const s = this.sessions.find(item => item.id === action.sessionId)
        if (!s) throw new Error(uiText('未找到指定会话'))
        this.activate(s)
        return { activeSessionId: s.id }
      }
      case 'switch_drawer': {
        if (action.drawer === 'ai') {
          this.openInspector('ai')
          return { inspector: 'ai' }
        }
        const page = (action.drawer || 'files') as DrawerPage
        if (!['files', 'transfers', 'snippets','tunnels','services','processes','network'].includes(page)) throw new Error(uiText('无效的底部面板页面'))
        this.switchDrawer(page)
        return { drawer: page }
      }
      case 'toggle_split':
        this.toggleSplit()
        return { split: this.split }
      case 'toggle_monitor':
        this.toggle('monitor')
        return { monitor: this.monitor }
      case 'set_theme': {
        if (!action.theme || !['dark', 'light', 'system'].includes(action.theme)) throw new Error(uiText('无效的主题名称'))
        this.preference('theme', action.theme)
        return { theme: action.theme }
      }
      case 'navigate_dir': {
        const s = action.sessionId?this.sessions.find(item => item.id===action.sessionId && item.state==='connected'):this.active
        if (!s || !action.path) throw new Error(uiText('缺少会话或目标路径'))
        void s.openDir(action.path)
        return { path: action.path }
      }
      case 'notify':
        if (action.message) this.notify('AI：' + action.message.slice(0, 140), 'info')
        return { notified: true }
      default:
        throw new Error(uiText('不支持的界面操作'))
    }
  }
  private handleBridgeRequest(req: AiBridgeRequest) {
    const reply = (ok: boolean, data?: unknown, error?: string) => {
      window.astra?.aiReplyBridge(req.requestId, { ok, data, error })
    }
    try {
      if (req.kind === 'hosts') reply(true, this.hosts.map(safeHost))
      else if (req.kind === 'sessions') reply(true, this.sessionSummaries())
      else if(req.kind==='connect_host'){
        const host=this.hosts.find(h=>h.id===req.hostId)
        if(!host)throw new Error(uiText('找不到此主机'))
        if(this.sheet || this.challenges.length){reply(true,{waiting:true,message:uiText('请先完成桌面端当前操作，再重试')});return}
        void this.open(host).then(async session=>{
          if(!session){reply(true,{waiting:true,message:uiText('请在桌面端完成登录，再查看会话')});return}
          const until=Date.now()+4500
          while(session.state==='connecting'&&!this.challenges.length&&Date.now()<until)await new Promise(r=>setTimeout(r,80))
          if(session.state==='disconnected'){reply(false,undefined,uiText('连接失败，请在桌面端检查原因'));return}
          reply(true,{sessionId:session.id,state:session.state,waiting:session.state!=='connected',message:session.state==='connected'?uiText('已连接'):uiText('请等待连接完成，如有验证提示请在桌面端确认')})
        }).catch(e=>reply(false,undefined,errorMessage(e)))
      }
      else if (req.kind === 'screen') {
        const s = this.sessions.find(item => item.id === req.sessionId)
        if (!s) throw new Error(uiText('会话不存在'))
        reply(true, s.readScreen(req.lines))
      } else if (req.kind === 'ui_action') {
        reply(true, this.executeUiAction(req.action))
      } else reply(false, undefined, uiText('未知的桥接请求'))
    } catch (e) {
      reply(false, undefined, errorMessage(e))
    }
  }
  async setAiEnabled(enabled: boolean, port?: number) {
    if (this.aiBusy) return
    this.aiBusy = true
    this.update()
    try {
      if (window.astra) {
        this.aiStatus = await window.astra.aiSetEnabled(enabled, port)
        this.notify(enabled ? uiText('AI 本地接口已开启 · ') + this.aiStatus.endpoint : uiText('AI 本地接口已停用'), enabled ? 'success' : 'info')
      } else {
        this.aiStatus = { ...this.aiStatus, enabled, running: enabled }
        this.notify(enabled ? uiText('已在演示模式启用 AI 控制台') : uiText('已停用演示 AI 控制台'), 'info')
      }
    } catch (e) {
      this.notify(errorMessage(e), 'error')
    } finally {
      this.aiBusy = false
      this.update()
    }
  }
  async setAiPolicy(patch: Partial<AiPolicy>) {
    if (window.astra) {
      this.aiStatus = await window.astra.aiUpdatePolicy(patch)
    } else {
      this.aiStatus = { ...this.aiStatus, policy: { ...this.aiStatus.policy, ...patch } }
    }
    this.update()
  }
  async rotateAiToken() {
    if (window.astra) {
      this.aiStatus = await window.astra.aiRotateToken()
      this.notify(uiText('访问令牌已刷新，旧令牌已失效'))
    } else {
      this.aiStatus = { ...this.aiStatus, token: 'demo-' + id().slice(0, 16) }
      this.notify(uiText('演示令牌已刷新'), 'info')
    }
    this.update()
  }
  async clearAiAudit() {
    if (window.astra) await window.astra.aiClearAudit()
    this.aiAudit = []
    this.update()
  }
  respondAiApproval(requestId: string, approved: boolean, fill = false) {
    if(this.sheet?.type!=='ai-approval'||this.sheet.request.id!==requestId)return
    const request = this.sheet.request
    if (fill) {
      const session = this.sessions.find(item => item.id === request.sessionId) ?? this.active
      if (session?.state === 'connected') session.sendRaw(request.command, false)
      window.astra?.aiApprove(requestId, false)
      this.sheet=null
      this.dismiss()
      this.notify(uiText('已填入终端，未自动执行'), 'info')
      return
    }
    window.astra?.aiApprove(requestId, approved)
    this.sheet=null
    this.dismiss()
    this.notify(approved ? uiText('已允许 AI 执行该命令') : uiText('已拒绝该高危命令'), approved ? 'info' : 'success')
  }
  fillStepCommand(step: AgentStepRecord) {
    const session = this.active
    const text = String(step.call.arguments?.command || step.call.arguments?.text || step.detail || '')
    if (!session || session.state !== 'connected' || !text) return
    session.sendRaw(text, false)
    this.resolveStepConfirm(step.id, false)
    this.notify(uiText('已填入终端，未自动执行'), 'info')
  }
  openAiContext() {
    this.show({ type: 'ai-context' })
  }
  filteredAudit(host = '', source: 'all' | 'user' | 'ai' | 'mcp' = 'all') {
    return filterAudit(this.aiAudit, { host, source })
  }
  exportAiAudit(host = '', source: 'all' | 'user' | 'ai' | 'mcp' = 'all') {
    const payload = exportAuditLog(this.filteredAudit(host, source), this.aiStatus.token)
    const blob = new Blob([payload], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'astrashell-audit.json'
    link.click()
    URL.revokeObjectURL(url)
    this.notify(uiText('已导出审计日志'))
    return payload
  }
  async restoreAiBackup(backupId: string) {
    const backup = this.fileBackups.get(backupId)
    const session = this.sessions.find(item => item.id === (backup?.sessionId ?? this.activeId))
    if (!session || session.state !== 'connected') throw new Error(uiText('会话未连接'))
    if (!backup) {
      await sessionEdits(session).undo(backupId)
    } else if (backup.source === 'ai') {
      await sessionEdits(session).undo(backup.id)
    } else if (window.astra?.aiRestoreBackup) {
      await window.astra.aiRestoreBackup(backup.id)
    } else if (backup.created) {
      await session.change({ op: 'remove', path: backup.path, directory: false })
    } else {
      await session.change({ op: 'write', path: backup.path, text: backup.beforeText ?? '' })
    }
    this.fileBackups.remove(backupId)
    this.aiBackups = this.fileBackups.list()
    this.notify(uiText('已还原修改前的文件'))
    this.update()
  }
  runAiDemoCheck() {
    const target = this.active
    if (!target?.demo || target.state !== 'connected') {
      this.notify(uiText('请先连接一个本地沙盒会话'), 'info')
      return
    }
    const pushAudit = (entry: Omit<AiAuditEntry, 'id' | 'time'>) => {
      this.aiAudit = [{ id: id(), time: Date.now(), ...entry }, ...this.aiAudit].slice(0, 200)
      this.update()
    }
    const screen = target.readScreen(20)
    pushAudit({
      method: 'GET', path: `/v1/sessions/${target.id.slice(0, 8)}/screen`,
      tool: 'get_screen', sessionId: target.id,
      summary: uiText('模拟 · 读取 {0} 屏幕（{1} 行）', target.host.name, screen.lines.length), status: 'ok',
      source: 'user', hostId: target.host.id, hostName: target.host.name,
    })
    target.sendRaw('uptime', true)
    pushAudit({
      method: 'LOCAL', path: '/sandbox/exec', tool: 'exec_command', sessionId: target.id,
      summary: uiText('模拟 · 在本地沙盒输入 uptime'), status: 'ok',
      source: 'user', hostId: target.host.id, hostName: target.host.name,
    })
    this.notify(uiText('已在本地沙盒模拟巡检'))
  }
}
