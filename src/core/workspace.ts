import { layout, leaves } from './panes'
import { sampleHosts, type DemoFiles } from './demo'
import { defaultAiPolicy, type AiAuditEntry, type AiContextSnapshot, type AiStatus } from './ai-types'
import { FileBackupStore, type UndoRecordSummary, type UndoRetentionPolicy, type UndoStoreSummary } from './file-backups'
import { readMemories } from './ai-memory'
import { AiUsageTracker } from './ai-usage'
import { ExtensionRegistry, type ExtensionManifest } from './extensions'
import { normalizeContextTokens } from './ai-agent'
import type { ChatTurnItem, LlmMessage, LlmProviderConfig, ReasoningEffort } from './llm-types'
import { Session } from './session'
import { parseCustomTheme, registerCustomThemes } from './themes'
import { starterSnippets } from './shared'
import type { DialogChallenge, Host, Snippet, Transfer } from './types'
import type { Pane } from './panes'
import type { Axis, PaneDir } from './panes'
import type { Credentials, TunnelRule } from './types'
import type { Preferences } from './types'
import { uiNotice, uiText } from './ui-text'
import {
  type DrawerPage, type InspectorTab, type AiChatThread, type Sheet, type Option, type Anchor,
  below, isMac, mod, appMod, web, sameLogin,
} from './workspace/types'
import {
  read, restoreLockLocale, applyLocale, savedMaxTurns, savedCommandTimeout, savedPermission,
  savedMonitorPreference, savedChatThreads, savedHosts, savedProviders, initialPrefs, threadTitleFromTurns,
  type MonitorPreference,
} from './workspace/storage'
import { hostMethods } from './workspace/hosts'
import { sessionMethods } from './workspace/sessions'
import { fileMethods } from './workspace/files'
import { prefMethods } from './workspace/prefs'
import { aiMethods } from './workspace/ai'
import { redactForChat } from './privacy'
import type { OpsRunbook } from './ai-runbook'
import type { FsUndoEntry } from './ai-edits'
import type { AgentStepRecord, LlmAttachment, LlmCompletionRequest, LlmProviderInput } from './llm-types'
import type { AiBridgeRequest } from './types'
import type { AiMemoryEntry, MemoryController } from './ai-memory'
import type { AppControlController } from './ai-app-control'
import type { FleetRunReport } from './ai-runbook'
import type { AiPolicy, AiSessionSummary, AiUiAction } from './ai-types'

export type { DrawerPage, InspectorTab, AiChatThread, Sheet, Option, Anchor }
export { below, isMac, mod, appMod, web, restoreLockLocale, redactForChat }

export class Workspace {

  watchers = new Set<() => void>()
  version = 0
  systems = new Map<string, DemoFiles>()
  timeout?: number
  demoRemoved = new Set(read<string[]>('hiddenExamples', []))
  demoFavorites = new Set(sampleHosts.filter(h=>{
    const ids=read<unknown>('favorites',[])
    return Array.isArray(ids)&&ids.includes(h.id)
  }).map(h=>h.id))
  unsubscribe?: () => void
  prefs = initialPrefs()
  customThemes = read<ReturnType<typeof parseCustomTheme>[]>('customThemes', [])
  hosts = savedHosts()
  snippets = read<Snippet[]>('snippets', starterSnippets)
  sessions: Session[] = []
  activeId = ''
  tree:Pane|null = null
  get panes(){return this.tree?leaves(this.tree):[]}
  get paneLayout(){return layout(this.tree)}
  transfers: Transfer[] = []
  sheet: Sheet | null = null
  challenges: DialogChallenge[]=[]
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
  memoryBank = readMemories(read<unknown>('aiMemories', []))
  readonly aiUsage = new AiUsageTracker()
  readonly extensionRegistry = new ExtensionRegistry()
  hostTombstones: Record<string, number> = read<Record<string, number>>('hostTombstones', {})
  syncBaseHosts: Host[] = read<Host[]>('syncBaseHosts', [])
  get aiUsageSummary() { return this.aiUsage.summarize() }
  get extensionList(): ExtensionManifest[] { return this.extensionRegistry.list() }
  get activeExtensionRunbooks(): OpsRunbook[] { return this.extensionRegistry.activeRunbooks() }
  get memoryArchive() {return [...this.memoryBank]}
  get unboundMemories() {return this.memoryBank.filter(m=>!m.scope)}
  activeRun?: { id: string; controller: AbortController }
  pausedRun?: { scope: string; history: LlmMessage[] }
  modelEfforts = read<Record<string, ReasoningEffort>>('modelEfforts', {})
  stepWaiters = new Map<string, (approved: boolean) => void>()
  aiStatus: AiStatus = {
    enabled: false,
    running: false,
    port: 17823,
    endpoint: 'http://127.0.0.1:17823',
    token: web ? 'demo-preview-token-not-listening' : '',
    mcpScriptPath: '',
    get configPath() { return web ? uiText('workspace.onlyTheDesktopAppCanCreateA') : '' },
    policy: { ...defaultAiPolicy },
    connectedClients: 0,
    demo: web,
  }
  aiAudit: AiAuditEntry[] = []
  aiBackups: UndoRecordSummary[] = []
  undoSummary?: UndoStoreSummary
  lastAiContext?: AiContextSnapshot
  readonly fileBackups = new FileBackupStore()
  aiBusy = false
  guideSeen = read<boolean>('guideSeen', false)
  screen = window.innerWidth
  height = window.innerHeight
  side = this.screen >= 880
  monitorPreference: MonitorPreference = savedMonitorPreference()
  monitor = false
  bottom = this.height > 600 && this.screen >= 650
  sideWidth = read<number>('sideWidth', 0)
  monitorWidth = read<number>('monitorWidth', 0)
  drawerHeight = read<number>('drawerHeight', 0)
  get splitRatio(){return this.tree&&typeof this.tree!=='string'?this.tree.ratio:.5}
  set splitRatio(n:number){if(this.tree&&typeof this.tree!=='string')this.tree.ratio=n}
  splitLayout: 'none' | 'horizontal' | 'vertical' | 'grid' = 'none'
  broadcastInput = false
  transferSpeedLimit = read<number>('transferSpeedLimit', 0)
  autoCollapsed = new Set<'side' | 'monitor'>()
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
  layoutTimer = 0
  layoutReady = false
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
    this.syncMonitorOnConnectionChange(true)
    this.layoutReady = true
    if (window.astra) {
      window.astra.aiStatus().then(status => { this.aiStatus = status; this.update() }, () => {})
      window.astra.aiAudit().then(items => { this.aiAudit = items; this.update() }, () => {})
      window.astra.aiBackups?.().then(items => {
        this.aiBackups = items
        this.update()
      }, () => {})
      window.astra.aiUndoSummary?.().then(summary => {
        this.undoSummary = summary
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
        case 'update-progress':
          window.dispatchEvent(new CustomEvent('astra:update-progress', { detail: ev.progress }))
          break
        case 'challenge': {
          const request = ev.request
          if (request.type === 'production-reconnect') {
            const s = this.sessions.find(item => item.id === request.sessionId)
            // A retry belongs to its pane. Never steal focus from another live shell.
            if (s && s.state === 'connecting') s.reconnectReview = request
          } else {
            this.menu = null
            this.challenges = [...this.challenges, request]
          }
          this.update()
          break
        }
        case 'challenge-end': {
          const s = this.sessions.find(item => item.reconnectReview?.id === ev.id)
          if (s) {
            s.reconnectReview = undefined
            this.update()
          } else if (this.challenges.some(r => r.id === ev.id)) {
            this.challenges = this.challenges.filter(r => r.id !== ev.id)
            this.update()
            this.refocus()
          }
          break
        }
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
          if(s){s.watchCount=ev.count;this.notify(s.label+' · '+uiText('error.restoredAutoUploadFor') + ev.count + uiText('error.files'),'success');this.update()}
          break
        }
        case 'log-ended': {
          const s=this.sessions.find(s=>s.id===ev.sessionId)
          if(s)s.diskLog=undefined
          if(ev.failed)this.notify(uiText('workspace.logWriteFailedRecordingStopped'),'error')
          this.update()
          break
        }
        case 'output': this.sessions.find(s => s.id === ev.sessionId)?.output(ev.data); break
        case 'closed': this.sessions.find(s => s.id === ev.sessionId)?.closed(ev.code ? '[' + ev.code + '] ' + ev.reason : ev.reason, ev.hop); this.syncMonitorOnConnectionChange(); this.update(); break
        case 'reconnecting': this.sessions.find(s => s.id === ev.sessionId)?.reconnecting(ev.attempt, ev.delayMs, ev.hop, ev.reason); this.update(); break
        case 'reconnected': this.sessions.find(s => s.id === ev.sessionId)?.reconnected(); this.syncMonitorOnConnectionChange(); this.update(); break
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
          const idx = this.aiBackups.findIndex(item => item.id === ev.backup.id)
          if (idx < 0) this.aiBackups = [ev.backup, ...this.aiBackups]
          else this.aiBackups = this.aiBackups.map((item, i) => i === idx ? ev.backup : item)
          void window.astra?.aiUndoSummary?.().then(summary => { this.undoSummary = summary; this.update() }, () => {})
          this.update()
          break
        }
        case 'ai-approval-end':
          if(this.sheet?.type==='ai-approval' && this.sheet.request.id===ev.id){
            this.sheet=null
            this.notify(uiText('workspace.approvalTimedOutNothingRan'),'info')
            this.refocus()
          }
          break
        case 'ai-approval':
          if (this.challenges.length || (this.sheet && !(ev.request.source === 'user' && this.sheet.type === 'ai-bridge'))) {
            window.astra?.aiApprove(ev.request.id, false)
            this.notify(uiText('workspace.busyTheNewExternalApprovalRequestWas'), 'info')
          } else this.show({ type: 'ai-approval', request: ev.request })
          break
        case 'ai-bridge-request':
          this.handleBridgeRequest(ev.request)
          break
        case 'request-close':
          if (this.sheet?.type === 'editor') {
            this.notify(uiText('workspace.saveOrCloseTheEditorBeforeQuitting'), 'info')
            break
          }
          this.show({type: 'confirm', title: uiText('workspace.quitAstrashell'), message: uiText('workspace.localForegroundTasksWillEndAndSsh'), confirm: uiText('lock.quit'), danger: true, action: () => window.astra?.control('confirm-close')})
      }
    })
  }
  dispose() {
    this.stopChat()
    this.unsubscribe?.()
    this.sessions.forEach(s => s.dispose())
    clearTimeout(this.timeout)
  }
  recent=read<{id:string;time:number}[]>('recentHosts',[])
  pendingAiCommand?: {sessionId:string; text:string}
  pendingQuestion=''
  opening = new Set<string>()
  demoRetries = new Map<string, () => Promise<void>>()
  demoWait = new Map<string, () => void>()
  batchSelected = new Set<string>()
  batchAnchor = ''
  lastFsUndo?: FsUndoEntry
  saveSyncBase(hosts: Host[], tombstones: Record<string, number>) { return hostMethods.saveSyncBase.call(this, hosts, tombstones) }
  replaceHostsFromSync(hosts: Host[], tombstones: Record<string, number>) { return hostMethods.replaceHostsFromSync.call(this, hosts, tombstones) }
  addHosts(hosts: Host[]) { return hostMethods.addHosts.call(this, hosts) }
  applyImportedHosts(hosts: Host[]) { return hostMethods.applyImportedHosts.call(this, hosts) }
  previewImportedHosts(rows: import('./types').ImportedHost[]) { return hostMethods.previewImportedHosts.call(this, rows) }
  batchHosts(hosts:Host[], field:'group'|'keepalive'|'port', value:string) { return hostMethods.batchHosts.call(this, hosts, field, value) }
  setHost(host: Host) { return hostMethods.setHost.call(this, host) }
  removeHost(host: Host) { return hostMethods.removeHost.call(this, host) }
  isFavorite(host: Host) { return hostMethods.isFavorite.call(this, host) }
  favorite(host: Host) { return hostMethods.favorite.call(this, host) }
  savedLoginReady(host: Host) { return hostMethods.savedLoginReady.call(this, host) }
  open(host: Host, duplicate = false) { return hostMethods.open.call(this, host, duplicate) }
  quickConnect(raw:string) { return hostMethods.quickConnect.call(this, raw) }
  replacePane(id:string, next:Pane|null) { return sessionMethods.replacePane.call(this, id, next) }
  splitPane(id:string, axis:Axis, otherId?:string) { return sessionMethods.splitPane.call(this, id, axis, otherId) }
  broadcastPanes() { return sessionMethods.broadcastPanes.call(this) }
  endSplit() { return sessionMethods.endSplit.call(this) }
  fitSplit() { return sessionMethods.fitSplit.call(this) }
  insertSnippet(command:string, apply?:(value:string)=>void) { return sessionMethods.insertSnippet.call(this, command, apply) }
  saveSnippets(items: Snippet[]) { return sessionMethods.saveSnippets.call(this, items) }
  create(host: Host, credentials: Credentials = {}, chain: Host[] = [], localShellId?: string) { return sessionMethods.create.call(this, host, credentials, chain, localShellId) }
  connect(host: Host, credentials: Credentials = {}, replace?: Session, chain: Host[] = [], splitFrom?: {id:string;axis:Axis}) { return sessionMethods.connect.call(this, host, credentials, replace, chain, splitFrom) }
  reconnect(session: Session, prompt = false) { return sessionMethods.reconnect.call(this, session, prompt) }
  close(session: Session) { return sessionMethods.close.call(this, session) }
  askClose(session: Session) { return sessionMethods.askClose.call(this, session) }
  togglePin(s:Session) { return sessionMethods.togglePin.call(this, s) }
  closeOthers(s:Session, right=false) { return sessionMethods.closeOthers.call(this, s, right) }
  bookmarkList(s:Session) { return sessionMethods.bookmarkList.call(this, s) }
  bookmark(s:Session) { return sessionMethods.bookmark.call(this, s) }
  activate(session: Session) { return sessionMethods.activate.call(this, session) }
  openLocalShell(shellId = 'powershell', shellName?: string) { return sessionMethods.openLocalShell.call(this, shellId, shellName) }
  deployPublicKey(session: Session, publicKey: string) { return sessionMethods.deployPublicKey.call(this, session, publicKey) }
  toggleSplit() { return sessionMethods.toggleSplit.call(this) }
  setSplitLayout(layout: 'none' | 'horizontal' | 'vertical' | 'grid') { return sessionMethods.setSplitLayout.call(this, layout) }
  toggleBroadcast() { return sessionMethods.toggleBroadcast.call(this) }
  diskRecord(session:Session, format?:import('./session-log').LogFormat) { return sessionMethods.diskRecord.call(this, session, format) }
  saveSessionLog(session: Session) { return sessionMethods.saveSessionLog.call(this, session) }
  toggleSearch() { return sessionMethods.toggleSearch.call(this) }
  paste(text: string, session = this.active) { return sessionMethods.paste.call(this, text, session) }
  pasteLines(text: string, session = this.active) { return sessionMethods.pasteLines.call(this, text, session) }
  jumpCommand(direction: -1 | 1) { return sessionMethods.jumpCommand.call(this, direction) }
  copyCurrentCommand() { return sessionMethods.copyCurrentCommand.call(this) }
  copyCurrentOutput() { return sessionMethods.copyCurrentOutput.call(this) }
  focusPane(dir: PaneDir) { return sessionMethods.focusPane.call(this, dir) }
  openText(session: Session, path: string, location?:{line:number;column:number}) { return sessionMethods.openText.call(this, session, path, location) }
  onTransfer(transfer: Transfer) { return fileMethods.onTransfer.call(this, transfer) }
  upload(session: Session, files?: FileList) { return fileMethods.upload.call(this, session, files) }
  download(session: Session, path: string) { return fileMethods.download.call(this, session, path) }
  pumpDemo(id: string) { return fileMethods.pumpDemo.call(this, id) }
  relay(source: Session, path: string, dest: Session, output: string) { return fileMethods.relay.call(this, source, path, dest, output) }
  cancel(t: Transfer) { return fileMethods.cancel.call(this, t) }
  pauseTransfer(t: Transfer, paused: boolean) { return fileMethods.pauseTransfer.call(this, t, paused) }
  pauseAllTransfers(paused: boolean) { return fileMethods.pauseAllTransfers.call(this, paused) }
  cancelAllTransfers() { return fileMethods.cancelAllTransfers.call(this) }
  retryTransfer(t: Transfer) { return fileMethods.retryTransfer.call(this, t) }
  retryDemo(t: Transfer) { return fileMethods.retryDemo.call(this, t) }
  tunnelsOf(host: Host): TunnelRule[] { return fileMethods.tunnelsOf.call(this, host) }
  toggleBatchSelect(id: string, range = false) { return fileMethods.toggleBatchSelect.call(this, id, range) }
  clearBatchSelection() { return fileMethods.clearBatchSelection.call(this) }
  startTunnel(session: Session, rule: TunnelRule) { return fileMethods.startTunnel.call(this, session, rule) }
  stopTunnel(session: Session, ruleId: string) { return fileMethods.stopTunnel.call(this, session, ruleId) }
  saveTunnel(host: Host, rule: TunnelRule) { return fileMethods.saveTunnel.call(this, host, rule) }
  removeTunnel(host: Host, ruleId: string) { return fileMethods.removeTunnel.call(this, host, ruleId) }
  setTransferSpeedLimit(bytesPerSec: number) { return fileMethods.setTransferSpeedLimit.call(this, bytesPerSec) }
  syncDirectory(session: Session) { return fileMethods.syncDirectory.call(this, session) }
  uploadDirectory(session: Session) { return fileMethods.uploadDirectory.call(this, session) }
  dropUpload(session: Session, files: FileList | null) { return fileMethods.dropUpload.call(this, session, files) }
  changeMode(session: Session, path: string, name: string, mode: number) { return fileMethods.changeMode.call(this, session, path, name, mode) }
  compressEntry(session: Session, dir: string, name: string) { return fileMethods.compressEntry.call(this, session, dir, name) }
  scheduleLayout() { return prefMethods.scheduleLayout.call(this) }
  saveLayout() { return prefMethods.saveLayout.call(this) }
  restoreSavedLayout() { return prefMethods.restoreSavedLayout.call(this) }
  persist(key: string, data: unknown) { return prefMethods.persist.call(this, key, data) }
  preference<K extends keyof Preferences>(key: K, value: Preferences[K]) { return prefMethods.preference.call(this, key, value) }
  syncMonitorOnConnectionChange(initial = false) { return prefMethods.syncMonitorOnConnectionChange.call(this, initial) }
  resize() { return prefMethods.resize.call(this) }
  saveSizes() { return prefMethods.saveSizes.call(this) }
  toggle(which: 'side' | 'bottom' | 'monitor' | 'focused') { return prefMethods.toggle.call(this, which) }
  switchDrawer(page: DrawerPage) { return prefMethods.switchDrawer.call(this, page) }
  declinePendingApproval() { return prefMethods.declinePendingApproval.call(this) }
  show(sheet: Sheet) { return prefMethods.show.call(this, sheet) }
  dismiss() { return prefMethods.dismiss.call(this) }
  openMenu(anchor: Anchor, options: Option[]) { return prefMethods.openMenu.call(this, anchor, options) }
  dismissMenu() { return prefMethods.dismissMenu.call(this) }
  run(action: () => unknown) { return prefMethods.run.call(this, action) }
  notify(message: string, kind: 'error' | 'success' | 'info' = 'success') { return prefMethods.notify.call(this, message, kind) }
  refocus() { return prefMethods.refocus.call(this) }
  copy(text: string) { return prefMethods.copy.call(this, text) }
  markGuideSeen() { return prefMethods.markGuideSeen.call(this) }
  openInspector(tab: InspectorTab) { return prefMethods.openInspector.call(this, tab) }
  importTerminalTheme(text: string) { return prefMethods.importTerminalTheme.call(this, text) }
  removeTerminalTheme(id: string) { return prefMethods.removeTerminalTheme.call(this, id) }
  clearAiUsage() { return aiMethods.clearAiUsage.call(this) }
  syncExtensionsToRuntime() { return aiMethods.syncExtensionsToRuntime.call(this) }
  installExtension(raw: string | ExtensionManifest): ExtensionManifest { return aiMethods.installExtension.call(this, raw) }
  toggleExtension(extId: string, enabled: boolean) { return aiMethods.toggleExtension.call(this, extId, enabled) }
  removeExtension(extId: string) { return aiMethods.removeExtension.call(this, extId) }
  exportMemoriesText(): string { return aiMethods.exportMemoriesText.call(this) }
  importMemoriesText(raw: string): number { return aiMethods.importMemoriesText.call(this, raw) }
  runFleetRunbook(runbook: OpsRunbook, sessionIds: string[], approve: (req: { target: { sessionId: string; hostId: string; hostName: string; production?: boolean }; step: { id: string; title: string; command: string }; risk: string; reason: string }) => Promise<boolean>): Promise<FleetRunReport> { return aiMethods.runFleetRunbook.call(this, runbook, sessionIds, approve) }
  get memoryScope() { return Object.getOwnPropertyDescriptor(aiMethods, 'memoryScope')!.get!.call(this) }
  get aiMemories() { return Object.getOwnPropertyDescriptor(aiMethods, 'aiMemories')!.get!.call(this) }
  set aiMemories(items:AiMemoryEntry[]) { Object.getOwnPropertyDescriptor(aiMethods, 'aiMemories')!.set!.call(this, items) }
  assignMemory(memoryId:string) { return aiMethods.assignMemory.call(this, memoryId) }
  importMemories(entries:unknown[]) { return aiMethods.importMemories.call(this, entries) }
  askAi(text:string) { return aiMethods.askAi.call(this, text) }
  explainFile(s:Session, path:string) { return aiMethods.explainFile.call(this, s, path) }
  requestTerminalAdvice(question:string, explain:boolean, signal:AbortSignal) { return aiMethods.requestTerminalAdvice.call(this, question, explain, signal) }
  get currentProvider(): LlmProviderConfig | undefined { return Object.getOwnPropertyDescriptor(aiMethods, 'currentProvider')!.get!.call(this) }
  get effortKey() { return Object.getOwnPropertyDescriptor(aiMethods, 'effortKey')!.get!.call(this) }
  get reasoningEffort(): ReasoningEffort { return Object.getOwnPropertyDescriptor(aiMethods, 'reasoningEffort')!.get!.call(this) }
  setReasoningEffort(value: string) { return aiMethods.setReasoningEffort.call(this, value) }
  setAgentMaxTurns(value: number) { return aiMethods.setAgentMaxTurns.call(this, value) }
  setAgentCommandTimeout(value: number) { return aiMethods.setAgentCommandTimeout.call(this, value) }
  setAgentMultiAgent(value: boolean) { return aiMethods.setAgentMultiAgent.call(this, value) }
  setAgentPermission(value: string) { return aiMethods.setAgentPermission.call(this, value) }
  setAgentContextTokens(value: number) { return aiMethods.setAgentContextTokens.call(this, value) }
  saveMemory(input: { text: string; kind?: string; id?: string }): AiMemoryEntry { return aiMethods.saveMemory.call(this, input) }
  forgetMemory(memoryId: string): boolean { return aiMethods.forgetMemory.call(this, memoryId) }
  clearMemories() { return aiMethods.clearMemories.call(this) }
  consolidateMemories() { return aiMethods.consolidateMemories.call(this) }
  recordConversationMemory(question: string, answer: string, steps?: AgentStepRecord[]) { return aiMethods.recordConversationMemory.call(this, question, answer, steps) }
  get memoryController(): MemoryController { return Object.getOwnPropertyDescriptor(aiMethods, 'memoryController')!.get!.call(this) }
  get appController(): AppControlController { return Object.getOwnPropertyDescriptor(aiMethods, 'appController')!.get!.call(this) }
  sanitizeTurns(turns: ChatTurnItem[]): ChatTurnItem[] { return aiMethods.sanitizeTurns.call(this, turns) }
  persistChatTurns() { return aiMethods.persistChatTurns.call(this) }
  newChatThread() { return aiMethods.newChatThread.call(this) }
  selectChatThread(threadId: string) { return aiMethods.selectChatThread.call(this, threadId) }
  deleteChatThread(threadId: string) { return aiMethods.deleteChatThread.call(this, threadId) }
  get chatScopeChanged() { return Object.getOwnPropertyDescriptor(aiMethods, 'chatScopeChanged')!.get!.call(this) }
  get chatScope() { return Object.getOwnPropertyDescriptor(aiMethods, 'chatScope')!.get!.call(this) }
  get canContinueChat() { return Object.getOwnPropertyDescriptor(aiMethods, 'canContinueChat')!.get!.call(this) }
  ensureModelSelection() { return aiMethods.ensureModelSelection.call(this) }
  selectModel(providerId: string, model: string) { return aiMethods.selectModel.call(this, providerId, model) }
  saveProvider(input: LlmProviderInput, isEditing = false) { return aiMethods.saveProvider.call(this, input, isEditing) }
  removeProvider(providerId: string) { return aiMethods.removeProvider.call(this, providerId) }
  fetchProviderModels(draft: Pick<LlmProviderConfig, 'id' | 'protocol' | 'baseUrl'>, inlineKey?: string): Promise<string[]> { return aiMethods.fetchProviderModels.call(this, draft, inlineKey) }
  rememberContext(req: LlmCompletionRequest) { return aiMethods.rememberContext.call(this, req) }
  callLlm(req: LlmCompletionRequest, requestId: string, signal: AbortSignal, preview?: (text:string)=>void) { return aiMethods.callLlm.call(this, req, requestId, signal, preview) }
  stopChat() { return aiMethods.stopChat.call(this) }
  clearChat() { return aiMethods.clearChat.call(this) }
  resolveStepConfirm(stepId: string, approved: boolean) { return aiMethods.resolveStepConfirm.call(this, stepId, approved) }
  continueChat() { return aiMethods.continueChat.call(this) }
  sendChatMessage(rawPrompt: string, attachments?: LlmAttachment[]) { return aiMethods.sendChatMessage.call(this, rawPrompt, attachments) }
  sessionSummaries(): AiSessionSummary[] { return aiMethods.sessionSummaries.call(this) }
  executeUiAction(action: AiUiAction) { return aiMethods.executeUiAction.call(this, action) }
  handleBridgeRequest(req: AiBridgeRequest) { return aiMethods.handleBridgeRequest.call(this, req) }
  setAiEnabled(enabled: boolean, port?: number) { return aiMethods.setAiEnabled.call(this, enabled, port) }
  setAiPolicy(patch: Partial<AiPolicy>) { return aiMethods.setAiPolicy.call(this, patch) }
  rotateAiToken() { return aiMethods.rotateAiToken.call(this) }
  clearAiAudit() { return aiMethods.clearAiAudit.call(this) }
  respondAiApproval(requestId: string, approved: boolean, fill = false) { return aiMethods.respondAiApproval.call(this, requestId, approved, fill) }
  fillStepCommand(step: AgentStepRecord) { return aiMethods.fillStepCommand.call(this, step) }
  openAiContext() { return aiMethods.openAiContext.call(this) }
  filteredAudit(host = '', source: 'all' | 'user' | 'ai' | 'mcp' = 'all') { return aiMethods.filteredAudit.call(this, host, source) }
  exportAiAudit(host = '', source: 'all' | 'user' | 'ai' | 'mcp' = 'all') { return aiMethods.exportAiAudit.call(this, host, source) }
  restoreAiBackup(backupId: string) { return aiMethods.restoreAiBackup.call(this, backupId) }
  verifyAiUndo(backupId: string) { return aiMethods.verifyAiUndo.call(this, backupId) }
  purgeAiTrash(backupId: string) { return aiMethods.purgeAiTrash.call(this, backupId) }
  previewUndoRetention(patch: Partial<UndoRetentionPolicy>) { return aiMethods.previewUndoRetention.call(this, patch) }
  updateUndoRetention(patch: Partial<UndoRetentionPolicy>) { return aiMethods.updateUndoRetention.call(this, patch) }
  runUndoCleanup() { return aiMethods.runUndoCleanup.call(this) }
  runAiDemoCheck() { return aiMethods.runAiDemoCheck.call(this) }
}
