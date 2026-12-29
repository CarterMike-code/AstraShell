import { uiText } from './ui-text'
import {LogCache,LogFilter,type LogFormat} from './session-log'
import {OutputRules,type OutputAction} from './output-rules'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { UnicodeGraphemesAddon } from '@xterm/addon-unicode-graphemes'
import { registerDemoMark } from './demo-mark'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { ShellBlocks, fileLinks, publicCommand } from './terminal-shell'
import { TerminalRenderer, ligatureRanges } from './terminal-renderer'
import { directoryFromOsc,terminalColors } from './terminal-options'
import { detectZmodemTrigger, highlightTerminalText, updateAltScreenState } from './highlight'
import { DemoShell, demoMetric, type DemoFiles } from './demo'
import { errorMessage, id, paths } from './shared'
import { parseIpcError, type IpcErrorCode } from './ipc-errors'
import { OutputCoalescer } from './output-coalesce'
import type { ConnectionState, Credentials, FileAction, FileText, Host, Listing, Metrics, Preferences, ReconnectReview, RemoteEntry, TunnelStatus } from './types'

export const font = '"Cascadia Mono", "Cascadia Mono Variable", "JetBrains Mono Variable", "LXGW WenKai", "SFMono-Regular", Consolas, "Liberation Mono", "Sarasa Mono SC", "Microsoft YaHei UI", "PingFang SC", "Noto Sans Mono CJK SC", monospace'
const scrollback = (prefs:Preferences)=>Math.min(500000,Math.max(10000,Math.trunc(Number(prefs.scrollback)) || 10000))
export const CHART_SAMPLES = 52
export const MAX_METRIC_SAMPLES = 360
export class Session {
  readonly id = id()
  pinned=false
  unread=false
  tabColor=''
  tabName=''
  get label(){return this.tabName||this.host.name}
  macroRecording=false
  macroSource:'blocks'|'bar'='blocks'
  recordCommand(text:string,source:'blocks'|'bar'){
    if(!this.macroRecording||this.macroSource!==source||!text||text.length>2048||
      // oxlint-disable-next-line no-control-regex -- Keep control sequences out of recorded macros.
      /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(text)||!publicCommand(text,this.token()))return
    this.macro.push(text)
    if(this.macro.length>=32)this.macroRecording=false
    this.notify()
  }
  macro:string[]=[]
  onConnected?:()=>void
  onInterrupted?:()=>void
  onActivity?:()=>void
  token=()=>''
  readonly terminal: Terminal
  readonly fitAddon = new FitAddon()
  readonly search = new SearchAddon()
  readonly blocks: ShellBlocks
  readonly graphics: TerminalRenderer
  get renderer() { return this.graphics.mode }
  onFileLink?: (path:string, location:{line:number;column:number})=>void
  private joiner?: number
  state: ConnectionState = 'connecting'
  started = Date.now()
  reason = ''
  metrics: Metrics[] = []
  monitorError = ''
  path = '.'
  home = ''
  files: RemoteEntry[] = []
  fileError = ''
  loading = false
  previous: string[] = []
  next: string[] = []
  reconnectingInfo: { attempt: number; delayMs: number; hop?: string; reason?: string } | null = null
  reconnectReview?: ReconnectReview
  manualReconnect = false
  reconnectedAt?: number
  failCode?: IpcErrorCode
  failHop?: string
  tunnels: TunnelStatus[] = []
  readonly localShellId?: string
  recording = false
  onUserInput?: (data: string) => void
  onZmodem?: (kind: 'rz' | 'sz') => void
  private lastZmodemAt = 0
  private altScreen = false
  trigger?:OutputAction
  triggerReply?:string
  private triggerExpiry?:number
  onMatch?:()=>void
  dismissTrigger(){
    clearTimeout(this.triggerExpiry)
    this.trigger=undefined
    this.triggerReply=undefined
    this.notify()
  }
  private acknowledgements:(()=>void)[]=[]
  private readonly coalescer = new OutputCoalescer((text, done) => this.paint(text, done))
  setVisible(visible: boolean) {
    this.coalescer.setHidden(!visible)
    if (visible) this.refreshDisplay()
  }
  private readonly rules=new OutputRules(text=>{
    const callbacks=this.acknowledgements.splice(0)
    this.terminal.write(text,()=>callbacks.forEach(fn=>fn()))
  },(action,reply)=>{
    if(action&&!this.trigger&&this.state==='connected'&&!this.reconnectingInfo){
      this.trigger=action
      this.triggerReply=reply
      this.triggerExpiry=window.setTimeout(()=>this.dismissTrigger(),30000)
      this.notify()
    }
    this.onMatch?.()
  })
  private highlightKeywords = true
  exportCopy?:{name:string;key:string}
  watchCount=0
  diskLog?: LogFormat
  logBusy=false
  private cache=new LogCache()
  private filter=new LogFilter(()=>this.token())
  private decoder = new TextDecoder('utf-8')
  private dirCache = new Map<string, { files: RemoteEntry[]; ts: number }>()
  private prefetchInFlight = new Map<string, Promise<Listing>>()
  private navigation = 0
  private tick = 0
  private sampling = false
  private disposed = false
  private initialized = false
  private shell?: DemoShell
  private credentials?: Credentials
  private dirtySize = false
  private resizeTimer?: number
  private dirTimer?:number
  private followTerminal=true
  restored=false
  restorePath=''

  constructor(
    readonly host: Host, readonly demo: DemoFiles | undefined, prefs: Preferences, credentials: Credentials,
    private notify: () => void, private chain: Host[] = [], localShellId?: string,
  ) {
    if(host.terminalPalette)prefs={...prefs,terminalTheme:host.terminalPalette}
    this.localShellId = localShellId
    this.credentials = credentials
    this.highlightKeywords = prefs.highlightKeywords !== false
    this.recording = Boolean(prefs.autoRecordLog)
    this.terminal = new Terminal({
      theme: terminalColors(prefs,prefs.theme==='dark'||prefs.theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches), allowTransparency: true, allowProposedApi: true, fontFamily: font,
      fontSize: prefs.fontSize, fontWeight: 450, fontWeightBold: 650,
      lineHeight: 1.25, letterSpacing: 0, cursorBlink: prefs.cursorBlink, cursorStyle: prefs.cursor,
      cursorInactiveStyle: 'outline', scrollback: scrollback(prefs), scrollSensitivity: 1.3, smoothScrollDuration: 65,
      macOptionIsMeta: true, drawBoldTextInBrightColors: true, rightClickSelectsWord: false,
    })
    this.terminal.loadAddon(this.fitAddon)
    this.terminal.loadAddon(this.search)
    this.graphics = new TerminalRenderer(this.terminal,this.notify)
    this.blocks = new ShellBlocks(this.terminal,()=>{
      if(this.macroRecording)this.recordCommand(this.blocks.command(this.blocks.entries[0],this.token()),'blocks')
      this.notify()
    })
    this.terminal.onBell(()=>this.onActivity?.())
    this.terminal.parser.registerOscHandler(133,value=>this.blocks.handle(value))
    const mac=window.astra?.platform==='darwin' || (!window.astra && /Mac/.test(navigator.platform))
    const modifier=(event:MouseEvent)=>mac ? event.metaKey : event.ctrlKey
    const hint=(label:string)=>{ if(this.terminal.element)this.terminal.element.title=label }
    const click=mac?uiText('session.click'):uiText('session.ctrlClick')
    this.terminal.loadAddon(new WebLinksAddon((event,uri)=>{
      if(!modifier(event) || !/^https?:\/\//i.test(uri))return
      if(window.astra)void window.astra.openHttp?.(uri).catch(()=>{})
      else window.open(uri,'_blank','noopener,noreferrer')
    },{hover:()=>hint(click+uiText('session.openWebPage')),leave:()=>hint('')}))
    if (!localShellId) this.terminal.registerLinkProvider({provideLinks:(y,callback)=>{
      const line = this.terminal.buffer.active.getLine(y-1)
      if (!line || this.terminal.buffer.active.type!=='normal') return callback(undefined)
      const text=line.translateToString(true)
      const locations=fileLinks(text)
      if (!locations.length) return callback(undefined)
      // xterm ranges use one-based columns, not UTF-16 offsets.
      const cells:number[]=[]
      for (let x=0;x<line.length;x++) {
        const cell=line.getCell(x)
        if (!cell?.getWidth()) continue
        for (const _ of (cell.getChars() || ' ').split('')) cells.push(x+1)
      }
      callback(locations.map(({path,raw,start,line:row,column})=>({
        text:raw,range:{start:{x:cells[start],y},end:{x:cells[start+raw.length-1],y}},
        hover:()=>hint(click+uiText('session.openInRemoteEditor')),leave:()=>hint(''),
        activate:event=>{
          if (modifier(event) && this.state==='connected' && (path.startsWith('/') || this.path!=='.'))
            this.onFileLink?.(paths.join(this.path,path), {line:row,column})
        },
      })))
    }})
    this.followTerminal=prefs.followTerminal
    this.terminal.parser.registerOscHandler(7,value=>{
      const dir=directoryFromOsc(value)
      if(!dir||!this.followTerminal)return true
      clearTimeout(this.dirTimer)
      this.dirTimer=window.setTimeout(()=>{
        if(this.followTerminal&&!this.disposed&&!this.loading&&dir!==this.path&&this.state==='connected')void this.go(dir)
      },160)
      return true
    })
    this.terminal.loadAddon(new UnicodeGraphemesAddon())
    this.terminal.onData(data => {
      if (this.state !== 'connected') return
      this.onUserInput?.(data)
      if (this.localShellId) window.astra?.localShellInput?.(this.id, data)
      else if (this.shell) this.shell.input(data)
      else window.astra?.input(this.id, data)
    })
    this.terminal.onResize(size => {
      if (this.localShellId) {
        clearTimeout(this.resizeTimer)
        this.resizeTimer=window.setTimeout(()=>{
          if(!this.disposed && this.state==='connected')window.astra?.localShellResize?.(this.id,this.dimensions)
        },50)
      }
      else if (this.shell) this.shell.resize(size.cols)
      else if (this.state === 'connected') {
        // The local canvas follows every frame. Only send the settled size to the remote PTY.
        clearTimeout(this.resizeTimer)
        this.resizeTimer = window.setTimeout(() => {
          if (!this.disposed && this.state === 'connected') window.astra?.resize(this.id,this.dimensions)
        }, 65)
      } else this.dirtySize = true
      this.notify()
    })
    if (demo) {
      registerDemoMark(this.terminal,host.os)
      this.state = 'connected'
      this.metrics = Array.from({length: CHART_SAMPLES}, (_, i) => demoMetric(host, i + 1 - CHART_SAMPLES, Date.now() - (CHART_SAMPLES - i - 1) * 2000))
      this.shell = new DemoShell(host, demo, str => this.writeDisplay(str), () => this.disconnect(), () => void this.refresh())
    }
  }
  get dimensions() { return {cols: this.terminal.cols, rows: this.terminal.rows} }
  get latest() { return this.metrics.at(-1) }
  get isLocal() { return Boolean(this.localShellId) }
  get logLength() { return this.cache.length }
  toggleRecording() {
    this.recording = !this.recording
    this.filter.discardPartial()
    this.notify()
    return this.recording
  }
  getLogText(){return this.cache.text()}
  clearLog() {
    this.cache.clear()
    this.filter.discardPartial()
    this.notify()
  }
  private appendLog(rawText:string) {
    if(!this.recording||!rawText)return
    this.filter.feed(rawText,plain=>this.cache.add(plain+'\n'))
  }
  private writeDisplay(text: string, onDone?: () => void) {
    this.altScreen = updateAltScreenState(text, this.altScreen)
    this.appendLog(text)
    if(this.rules.active){
      if(onDone)this.acknowledgements.push(onDone)
      this.rules.push(text)
      return
    }
    const rendered = this.highlightKeywords && !this.altScreen ? highlightTerminalText(text) : text
    if (onDone) this.terminal.write(rendered, onDone)
    else this.terminal.write(rendered)
  }
  apply(prefs: Preferences,dark = prefs.theme==='dark'||prefs.theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches) {
    if(this.host.terminalPalette)prefs={...prefs,terminalTheme:this.host.terminalPalette}
    this.rules.configure(prefs.outputRules??[],this.host.id)
    this.followTerminal=prefs.followTerminal
    this.highlightKeywords = prefs.highlightKeywords !== false
    if(!this.followTerminal)clearTimeout(this.dirTimer)
    const theme=terminalColors(prefs,dark)
    const clean = (name?: string) => (name || '').replace(/["\\]/g, '').slice(0, 80)
    const families = [clean(prefs.fontFamily || (prefs.ligatures ? 'JetBrains Mono Variable' : '')), clean(prefs.fontCjk)].filter(Boolean).map(n => '"' + n + '"')
    if (prefs.ligatures && this.joiner===undefined && this.terminal.element) this.joiner=this.terminal.registerCharacterJoiner(ligatureRanges)
    else if (!prefs.ligatures && this.joiner!==undefined) {
      this.terminal.deregisterCharacterJoiner(this.joiner)
      this.joiner=undefined
    }
    this.terminal.options = {
      scrollback:scrollback(prefs),
      fontSize: prefs.fontSize, cursorBlink: prefs.cursorBlink && !prefs.reducedMotion, cursorStyle: prefs.cursor,
      smoothScrollDuration: prefs.reducedMotion ? 0 : 65, theme,
      fontFamily: families.length ? families.join(', ') + ', ' + font : font,
    }
  }
  async start() {
    if (this.initialized || this.disposed) return
    this.initialized = true
    if (this.restored) {
      this.state = 'disconnected'
      this.reason = uiText('error.previousSessionRestoredReconnectToContinue')
      this.notify()
      return
    }
    const credentials = this.credentials ?? {}
    this.credentials = undefined
    if (this.localShellId) {
      if (!window.astra?.localShellOpen) { this.closed(uiText('workspace.localTerminalIsAvailableInTheDesktop')); return }
      try {
        await window.astra.localShellOpen(this.id, this.localShellId, this.dimensions)
        if(!this.disposed)window.astra.localShellResize?.(this.id,this.dimensions)
        if (this.disposed || this.state === 'disconnected') { window.astra.localShellClose?.(this.id); return }
        this.started = Date.now()
        this.state = 'connected'
        this.notify()
      } catch (err) { this.closed(errorMessage(err)) }
      return
    }
    if (this.shell) this.shell.start(this.terminal.cols, this.terminal.rows)
    else {
      if (!window.astra) { this.closed(uiText('session.useTheDesktopAppToConnectTo')); return }
      try {
        await window.astra.connect(this.id, this.host, credentials, this.dimensions, this.chain, this.manualReconnect ? 'reconnect' : undefined)
        if (this.disposed || this.state === 'disconnected') { window.astra.disconnect(this.id); return }
        if (this.reconnectingInfo) return
        this.started = Date.now()
        if (this.manualReconnect) this.reconnectedAt = this.started
        this.state = 'connected'
        this.onConnected?.()
        this.reconnectingInfo = null
        if (this.dirtySize) window.astra.resize(this.id, this.dimensions)
        // oxlint-disable-next-line no-control-regex -- Never send a startup command containing control characters.
        if (this.host.startupCommand?.trim() && !/[\x00-\x1f\x7f]/.test(this.host.startupCommand)) {
          window.astra.input(this.id, this.host.startupCommand.trim() + '\n')
        }
        this.notify()
      } catch (err) { this.closed(errorMessage(err)); return }
    }
    void this.refresh()
  }
  async sample() {
    if (this.localShellId || this.sampling || this.state !== 'connected' || this.disposed) return
    this.sampling = true
    try {
      const current = this.demo ? demoMetric(this.host, ++this.tick, Date.now()) : await window.astra!.metrics(this.id)
      this.metrics = this.metrics.slice(-MAX_METRIC_SAMPLES + 1).concat(current)
      this.monitorError = ''
    } catch (err) { this.monitorError = errorMessage(err) }
    finally { this.sampling = false; this.notify() }
  }
  async completionFiles(path:string) {
    if (this.disposed || this.state!=='connected' || this.localShellId) return []
    if (path===this.path) return this.files
    const cached=this.dirCache.get(path)
    if (cached && Date.now()-cached.ts<3000) return cached.files
    return (await this.fetchListing(path)).files
  }
  private fetchListing(path: string): Promise<Listing> {
    if (this.demo) return Promise.resolve(this.demo.list(path))
    const existing = this.prefetchInFlight.get(path)
    if (existing) return existing
    const p = window.astra!.list(this.id, path).then(res => {
      this.dirCache.set(res.path, { files: res.files, ts: Date.now() })
      if (path !== res.path) this.dirCache.set(path, { files: res.files, ts: Date.now() })
      return res
    }).finally(() => {
      this.prefetchInFlight.delete(path)
    })
    this.prefetchInFlight.set(path, p)
    return p
  }
  prefetchDir(path: string) {
    if (this.disposed || this.state !== 'connected' || this.demo || this.localShellId || !path || path === '.') return
    const cached = this.dirCache.get(path)
    if (cached && Date.now() - cached.ts < 8000) return
    if (this.prefetchInFlight.has(path)) return
    void this.fetchListing(path).catch(() => {})
  }
  async go(path: string, action: 'open' | 'back' | 'forward' | 'refresh' = 'open') {
    if (this.state !== 'connected' || this.localShellId) return
    const token = ++this.navigation
    this.fileError = ''
    if (action === 'refresh') this.dirCache.delete(path)

    const cached = action !== 'refresh' ? this.dirCache.get(path) : undefined
    const cacheAge = cached ? Date.now() - cached.ts : Infinity
    const hitSWR = Boolean(cached && cacheAge < 30000 && path !== '.')

    if (hitSWR && cached) {
      if (this.path !== '.' && this.path !== path) {
        if (action === 'back') { this.previous.pop(); this.next.push(this.path) }
        else if (action === 'forward') { this.next.pop(); this.previous.push(this.path) }
        else if (action === 'open') { this.previous.push(this.path); this.next = [] }
      }
      this.files = cached.files
      this.path = path
      if (!this.home) this.home = this.path
      this.loading = false
      this.notify()
      if (cacheAge < 4000) return
      // Quiet background revalidation without showing a blocking spinner.
      try {
        const fresh = await this.fetchListing(path)
        if (this.disposed || token !== this.navigation) return
        this.files = fresh.files
        this.path = fresh.path
        this.notify()
      } catch { /* keep cached view on background refresh error */ }
      return
    }

    this.loading = true
    this.notify()
    try {
      const result = await this.fetchListing(path)
      if (this.disposed || token !== this.navigation) return
      if (this.path !== '.' && this.path !== result.path) {
        if (action === 'back') { this.previous.pop(); this.next.push(this.path) }
        else if (action === 'forward') { this.next.pop(); this.previous.push(this.path) }
        else if (action === 'open') { this.previous.push(this.path); this.next = [] }
      }
      this.files = result.files
      this.path = result.path
      if (!this.home) this.home = this.path
    } catch (err) { if (token === this.navigation) this.fileError = errorMessage(err) }
    finally { if (token === this.navigation) { this.loading = false; this.notify() } }
  }
  refresh() { this.dirCache.delete(this.path); return this.go(this.path, 'refresh') }
  openDir(input: string) {
    const path = input === '~' ? this.home : input.startsWith('~/') ? paths.join(this.home, input.slice(2)) : paths.join(this.path, input)
    return this.go(path)
  }
  async change(action: FileAction) {
    if (this.state !== 'connected') throw new Error(uiText('session.sessionEnded'))
    if (this.demo) this.demo.change(action)
    else await window.astra!.change(this.id, action)
    await this.refresh()
  }
  async read(path: string, encoding?: import('./encoding').TextEncoding): Promise<FileText> { return this.demo ? this.demo.read(path) : window.astra!.read(this.id, path, encoding) }
  output(data: Uint8Array) {
    if (this.disposed) return
    const ack = () => {
      if (this.localShellId) window.astra?.localShellAck?.(this.id,data.length)
      else window.astra?.ack(this.id, data.length)
    }
    const text = this.decoder.decode(data, { stream: true })
    if(!text){ack();return}
    if (!this.localShellId && !this.demo && text.includes('\x18B')) {
      const zm = detectZmodemTrigger(text)
      if (zm && Date.now() - this.lastZmodemAt > 2000) {
        this.lastZmodemAt = Date.now()
        // Send standard Zmodem abort (5x CAN + 5x BS) so the remote shell recovers immediately instead of freezing.
        window.astra?.input(this.id, '\x18\x18\x18\x18\x18\b\b\b\b\b\r')
        this.onZmodem?.(zm)
        ack()
        return
      }
    }
    this.onActivity?.()
    this.coalescer.push(text, ack)
  }
  private paint(text: string, ack?: () => void) {
    if (!this.rules.active && !this.highlightKeywords && !this.recording) {
      this.terminal.write(text, ack)
      return
    }
    this.writeDisplay(text, ack)
  }
  readScreen(maxLines = 80): { sessionId: string; lines: string[]; text: string } {
    const buf = this.terminal.buffer.active
    const end = buf.length
    const start = Math.max(0, end - maxLines)
    const lines: string[] = []
    for (let i = start; i < end; i++) {
      const line = buf.getLine(i)
      if (!line) continue
      lines.push(line.translateToString(true))
    }
    while (lines.length && !lines.at(-1)) lines.pop()
    return { sessionId: this.id, lines, text: lines.join('\n') }
  }
  sendRaw(text: string, appendEnter = true) {
    if (this.disposed || this.state !== 'connected') throw new Error(uiText('ops.sessionDisconnected'))
    const payload = appendEnter ? text + '\r' : text
    if (this.localShellId) window.astra?.localShellInput?.(this.id, payload)
    else if (this.shell) this.shell.input(payload)
    else window.astra?.input(this.id, payload)
  }
  async execCommand(command: string, timeoutMs = 30000): Promise<{ stdout: string; stderr: string; exitCode: number | null; durationMs: number }> {
    if (this.disposed || this.state !== 'connected') throw new Error(uiText('ops.sessionDisconnected'))
    if (this.shell) return this.shell.exec(command)
    if (!window.astra) throw new Error(uiText('session.desktopChannelDisconnected'))
    return window.astra.exec(this.id, command, timeoutMs)
  }
  jumpCommand(direction: -1 | 1) {
    const block = this.blocks.jump(direction)
    if (block) this.notify()
    return block
  }
  currentBlock() { return this.blocks.nearest() }
  focus() { if (!this.disposed && this.state === 'connected') this.terminal.focus() }
  disconnect() {
    if (this.localShellId) window.astra?.localShellClose?.(this.id)
    else if (!this.demo) window.astra?.disconnect(this.id)
    this.closed(uiText('terminal.disconnected'))
  }
  closed(reason: string, hop?: string) {
    if (this.disposed) return
    this.reconnectReview = undefined
    this.reconnectingInfo = null
    this.filter.discardPartial()
    this.state = 'disconnected'
    this.onInterrupted?.()
    this.rules.reset();this.dismissTrigger()
    const parsed = parseIpcError(reason)
    this.failCode = parsed.code
    this.failHop = hop
    this.reason = reason
    this.notify()
  }
  reconnecting(attempt: number, delayMs: number, hop?: string, reason?: string) {
    if (this.disposed || this.state === 'disconnected') return
    // Do not let terminal input, broadcast, file changes or AI treat a retry as a live shell.
    this.state = 'connecting'
    this.reconnectReview = undefined
    this.onInterrupted?.()
    this.filter.discardPartial()
    this.blocks.clear()
    this.reconnectingInfo = { attempt, delayMs, hop, reason }
    this.failHop = hop
    this.rules.reset();this.dismissTrigger()
    this.reason = uiText('session.connectionLostReconnectingAttempt') + attempt + uiText('session.text')
    this.notify()
  }
  retryNow() {
    if (this.disposed || !this.reconnectingInfo) return
    window.astra?.retryNow?.(this.id)
  }
  refreshDisplay() {
    if (this.disposed || !this.terminal.element) return
    this.terminal.refresh(0, Math.max(0, this.terminal.rows - 1))
    try { this.fitAddon.fit() } catch { /* hidden panes may not be measurable yet */ }
  }
  reconnected() {
    if (this.disposed || !this.reconnectingInfo || this.reconnectReview) return
    this.reconnectingInfo = null
    this.state = 'connected'
    this.reason = ''
    this.failCode = undefined
    this.failHop = undefined
    this.started = Date.now()
    this.reconnectedAt = this.started
    this.notify()
    this.refreshDisplay()
    void this.refresh()
    void this.sample()
  }
  dispose() {
    this.coalescer.dispose()
    this.rules.reset()
    clearTimeout(this.triggerExpiry)
    this.disposed = true
    this.blocks.clear()
    this.graphics.dispose()
    clearTimeout(this.dirTimer)
    clearTimeout(this.resizeTimer)
    if (this.credentials?.ticket) window.astra?.discardLogin?.(this.credentials.ticket)
    if (this.credentials?.keyId) window.astra?.releaseKey(this.credentials.keyId)
    this.credentials = undefined
    if (this.localShellId) window.astra?.localShellClose?.(this.id)
    else if (!this.demo && this.state !== 'disconnected') window.astra?.disconnect(this.id)
    this.terminal.dispose()
  }
}
