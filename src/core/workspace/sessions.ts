import { uiText } from '../ui-text'
import { grid, neighbor, pair, substitute, type Axis, type Pane, type PaneDir } from '../panes'
import { pasteLines, pasteNeedsGuard } from '../paste'
import { templateParams } from '../templates'
import { shouldPromptCredentials } from '../connection-errors'
import { DemoFiles } from '../demo'
import { id, shQuote, target, visibleIdentity } from '../shared'
import { Session } from '../session'
import type { Credentials, Host, Snippet, SystemKind } from '../types'
import { redactForChat, sensitiveFile } from '../privacy'
import type { Workspace } from '../workspace'
import { sameLogin, web } from './types'
import { read } from './storage'

export const sessionMethods = {
  replacePane(id:string,next:Pane|null){
    if(!this.tree)return
    this.tree=substitute(this.tree,id,next)
    if(typeof this.tree==='string'||!this.tree)this.endSplit()
    else this.splitLayout=this.tree.axis
  },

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
      else this.notify(uiText('workspace.dragATabWithoutSplitsToThe'),'info')
      return
    }
    const node=pair(axis,id,other.id)
    this.tree=this.tree?substitute(this.tree,id,node):node
    this.splitLayout=typeof this.tree==='object'&&this.tree?this.tree.axis:axis
    this.fitSplit()
    this.activate(other)
  },

  broadcastPanes(){
    const ids=this.panes.filter(id=>this.connected.some(s=>s.id===id))
    if(ids.length<2){this.notify(uiText('workspace.atLeastTwoConnectedPanesAreRequired'),'info');return}
    this.show({type:'confirm',title:uiText('workspace.broadcastKeystrokesToAllVisiblePanes'),message:uiText('workspace.everyCharacterIncludingPasswordsWillBeSent')+ids.length+uiText('workspace.terminalsVerifyAllDestinations'),danger:true,confirm:uiText('workspace.enableBroadcast'),action:()=>{
      if(ids.some(id=>!this.panes.includes(id)||!this.connected.some(s=>s.id===id)))return
      this.batchSelected=new Set(ids);this.broadcastInput=true;this.update()
    }})
  },

  endSplit() {
    this.tree=null
    this.broadcastInput=false
    this.splitLayout = 'none'
    if (this.autoCollapsed.has('side') && !this.narrow) this.side = true
    if (this.autoCollapsed.has('monitor') && !this.overlayMonitor) this.monitor = true
    this.autoCollapsed.clear()
  },

  fitSplit() {
    if (this.screen < 1430 && this.monitor) {
      if (!this.overlayMonitor) this.autoCollapsed.add('monitor')
      this.monitor = false
    }
    if (this.screen < 1080 && this.side) {
      if (!this.narrow) this.autoCollapsed.add('side')
      this.side = false
    }
  },

  insertSnippet(command:string, apply?:(value:string)=>void) {
    const session=this.active
    if(!session || session.state!=='connected')return
    const insert=(value:string)=>{
      if(!this.sessions.includes(session) || session.state!=='connected' || this.active!==session) {
        this.notify(uiText('workspace.sessionChangedCommandWasNotInserted'),'error')
        return
      }
      if (apply) apply(value)
      else this.paste(value,session)
    }
    const names=templateParams(command)
    if(!names.length){ insert(command);return }
    if(names.length>32){this.notify(uiText('workspace.aCommandCanHaveAtMost32'),'error');return}
    this.show({type:'template',command,names,insert})
  },

  saveSnippets(items: Snippet[]) { this.snippets = items; this.persist('snippets', items); this.update() },

  create(host: Host, credentials: Credentials = {}, chain: Host[] = [], localShellId?: string) {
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
    session.onInterrupted = () => {
      // The next transport must never inherit a broadcast or a pending paste.
      if (this.batchSelected.has(session.id)) this.clearBatchSelection()
      if (this.sheet?.type === 'paste' && this.sheet.session === session) this.dismiss()
    }
    session.onMatch=()=>this.notify(session.label+uiText('workspace.terminalOutputMatchedAnAlertRule'),'info')
    session.token=()=>this.aiStatus.token
    session.onConnected=()=>{
      this.syncMonitorOnConnectionChange()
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
        this.notify(uiText('workspace.rzRequestDetectedOpenedTheResumableSftp'), 'info')
        void this.run(() => this.upload(session))
      } else {
        this.notify(uiText('workspace.szRequestDetectedChooseAFileIn'), 'info')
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
  },

  connect(host: Host, credentials: Credentials = {}, replace?: Session, chain: Host[] = [], splitFrom?: {id:string;axis:Axis}) {
    if (!host.demo && web) { this.show({type: 'login', host}); return }
    const session = this.create(host, credentials, chain)
    // Reopening a dropped production profile from the sidebar also starts a new transport.
    session.manualReconnect = !host.demo && (!!replace || (host.production === true &&
      this.sessions.some(s => s.state === 'disconnected' && sameLogin(s.host, host))))
    if (replace && this.sessions.includes(replace)) {
      this.sessions = this.sessions.map(s => s === replace ? session : s)
      this.replacePane(replace.id,session.id)
      replace.dispose()
    } else this.sessions = [...this.sessions, session]
    if(splitFrom&&(this.split?this.panes.includes(splitFrom.id):this.activeId===splitFrom.id))
      this.splitPane(splitFrom.id,splitFrom.axis,session.id)
    else this.activate(session)
    const beforeMonitor = this.monitor
    this.syncMonitorOnConnectionChange()
    if (this.monitor !== beforeMonitor) this.update()
    return session
  },

  async reconnect(session: Session, prompt = false) {
    const host = this.allHosts.find(h => h.id === session.host.id) ?? session.host
    if (host.demo) { this.connect(host, {}, session); return }
    if (!sameLogin(host, session.host) || !!host.production !== !!session.host.production) {
      const describe = (h: Host) => (h.production ? uiText('terminal.production') + ' · ' : 'SSH · ') + visibleIdentity(h.user + '@' + target(h))
      this.show({
        type: 'confirm', danger: true, title: uiText('terminal.targetChanged'),
        message: uiText('terminal.compareTargets', describe(session.host), describe(host)),
        confirm: uiText('terminal.reviewLogin'),
        action: () => {
          if (this.sessions.includes(session) && session.state === 'disconnected') this.show({ type: 'login', host, replace: session })
        },
      })
      return
    }
    if (!prompt && !shouldPromptCredentials(session.reason) && await this.savedLoginReady(host)) {
      if (!this.sessions.includes(session) || session.state !== 'disconnected') return
      this.connect(host, { password: undefined, remember: true }, session)
      return
    }
    this.show({type: 'login', host, replace: session})
  },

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
    this.syncMonitorOnConnectionChange()
    this.update()
    this.refocus()
  },

  askClose(session: Session) {
    if (session.demo || session.state === 'disconnected') this.close(session)
    else this.show({type: 'confirm', title: uiText('chrome.close') + session.host.name + '？', message: uiText('workspace.thisDisconnectsTheSshSessionAndStops'), confirm: uiText('terminal.closeSession'), danger: true, action: () => this.close(session)})
  },

  togglePin(s:Session){
    s.pinned=!s.pinned
    this.sessions=[...this.sessions.filter(t=>t.pinned),...this.sessions.filter(t=>!t.pinned)]
    this.update()
  },

  closeOthers(s:Session,right=false){
    const list=this.sessions.filter((t,i)=>t!==s&&!t.pinned&&(!right||i>this.sessions.indexOf(s)))
    if(!list.length){this.notify(uiText('workspace.noUnpinnedTabsToClose'),'info');return}
    this.show({type:'confirm',title:uiText('chrome.close')+list.length+uiText('workspace.tabs'),message:uiText('workspace.thisEndsTheSessionsTransfersAndForeground')+list.map(t=>t.label).join('、'),danger:true,confirm:uiText('workspace.confirmClose'),action:()=>{
      for(const t of list)if(!t.pinned)this.close(t)
      if(this.sessions.includes(s))this.activate(s)
    }})
  },

  bookmarkList(s:Session){
    const items=read<unknown>('bookmarks.'+encodeURIComponent(JSON.stringify([s.host.id,s.host.user,target(s.host)])),[])
    // oxlint-disable-next-line no-control-regex -- Discard saved directory paths with embedded controls.
    return Array.isArray(items)?items.filter((p):p is string=>typeof p==='string'&&p.startsWith('/')&&p.length<=2048&&!/[\x00-\x1f]/.test(p)).slice(0,32):[]
  },

  bookmark(s:Session){
    const items=this.bookmarkList(s)
    const remove=items.includes(s.path)
    if(!remove&&(items.length>=32||!s.path.startsWith('/')||s.path.length>2048||sensitiveFile(s.path)||redactForChat(s.path,this.aiStatus.token)!==s.path))throw Error(uiText('workspace.cannotBookmarkThisPathOrThe32'))
    this.persist('bookmarks.'+encodeURIComponent(JSON.stringify([s.host.id,s.host.user,target(s.host)])),remove?items.filter(p=>p!==s.path):[s.path,...items])
    this.notify(remove?uiText('workspace.directoryBookmarkRemoved'):uiText('workspace.directoryBookmarkedForThisHost'))
  },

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
  },

  async openLocalShell(shellId = 'powershell', shellName?: string) {
    if (!window.astra?.localShellOpen) {
      this.notify(uiText('workspace.localTerminalIsAvailableInTheDesktop'), 'info')
      return
    }
    const list = await window.astra.localShells?.().catch(() => []) ?? []
    const chosen = list.find(s => s.id === shellId) ?? list[0]
    const idUsed = chosen?.id ?? shellId
    const label = shellName || chosen?.name || uiText('chrome.localTerminal')
    const os: SystemKind = window.astra.platform === 'darwin' ? 'mac' : window.astra.platform === 'win32' ? 'windows' : 'linux'
    const host: Host = {
      id: 'local-' + id(),
      name: label,
      address: 'localhost',
      user: 'local',
      port: 0,
      group: uiText('chrome.localTerminal'),
      os,
      auth: 'agent',
    }
    const session = this.create(host, {}, [], idUsed)
    this.sessions = [...this.sessions, session]
    this.activate(session)
    return session
  },

  async deployPublicKey(session: Session, publicKey: string) {
    if (!session || session.state !== 'connected' || session.demo || session.isLocal) {
      throw new Error(uiText('workspace.connectToANonDemoLinuxOr'))
    }
    const key = publicKey.trim().replace(/[\r\n]+/g, ' ')
    if (!/^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-|sk-ssh-)/.test(key)) {
      throw new Error(uiText('workspace.invalidPublicKeyFormat'))
    }
    const quoted = shQuote(key)
    const cmd = `mkdir -p ~/.ssh && chmod 700 ~/.ssh && touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys && (grep -qxF ${quoted} ~/.ssh/authorized_keys || printf '%s\\n' ${quoted} >> ~/.ssh/authorized_keys)`
    const res = await session.execCommand(cmd, 12000)
    if (res.exitCode !== 0) throw new Error((res.stderr || uiText('workspace.failedToWriteAuthorizedKeys')).trim())
    this.notify(uiText('workspace.publicKeyInstalledOnP0SshAuthorized', session.host.name))
  },

  toggleSplit() {
    if (!this.active || this.mobile) return
    if (this.split) { this.endSplit(); this.update(); this.refocus(); return }
    this.setSplitLayout('horizontal')
  },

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
        this.notify(uiText('workspace.gridLayoutRequiresAtLeastTwoOpen'), 'info')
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
      this.notify(uiText('workspace.openASecondSessionBeforeSplitting'), 'info')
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
  },

  toggleBroadcast() {
    if (this.batchSelected.size < 2) {
      this.broadcastInput = false
      this.notify(uiText('workspace.ctrlClickOrShiftClickTabsTo'), 'info')
    } else {
      this.broadcastInput = !this.broadcastInput
      this.notify(this.broadcastInput ? uiText('workspace.broadcastingKeystrokesToP0Sessions', this.batchSelected.size) : uiText('workspace.keyboardBroadcastDisabled'), 'info')
    }
    this.update()
  },

  async diskRecord(session:Session,format?:import('../session-log').LogFormat){
    const bridge=window.astra
    if(session.logBusy||!bridge?.startLog||!bridge.stopLog||session.demo||session.state!=='connected')return
    session.logBusy=true; this.update()
    try{
      if(session.diskLog){
        const ok=await bridge.stopLog(session.id)
        session.diskLog=undefined
        if(ok)this.notify(uiText('workspace.logSaved'))
      }else if(format&&await bridge.startLog(session.id,format,session.dimensions)){
        session.diskLog=format
        this.notify(uiText('workspace.recordingRedactedOutputIncompleteLinesAreSkipped'),'info')
      }
    }finally{session.logBusy=false; this.update()}
  },

  async saveSessionLog(session: Session) {
    const text = session.getLogText()
    if (!text.trim()) { this.notify(uiText('workspace.noLogDataToExportInThis'), 'info'); return }
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
    const filename = 'session-'+stamp+'.log'
    if (window.astra?.saveSessionLog) {
      const saved = await window.astra.saveSessionLog(filename, text)
      if (saved) this.notify(uiText('workspace.sessionLogSaved') + saved)
    } else {
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url; a.download = filename; a.click()
      URL.revokeObjectURL(url)
      this.notify(uiText('workspace.sessionLogExported') + filename)
    }
  },

  toggleSearch() {
    if (!this.active) return
    this.searchSession = this.searchSession ? '' : this.activeId
    this.update()
    if (!this.searchSession) this.refocus()
  },

  paste(text: string, session = undefined as Session | undefined) {
    session ??= this.active
    if (!session || session.state !== 'connected') return
    if (text.length > 2 ** 20) { this.notify(uiText('workspace.pasteIsLimitedTo1Mb'), 'error'); return }
    if (pasteNeedsGuard(text) && this.prefs.confirmMultilinePaste !== false) this.show({type: 'paste', session, text})
    else { session.terminal.paste(text); session.focus() }
  },

  pasteLines(text: string, session = undefined as Session | undefined) {
    session ??= this.active
    if (!session || session.state !== 'connected') return
    for (const line of pasteLines(text)) session.sendRaw(line, true)
    session.focus()
  },

  jumpCommand(direction: -1 | 1) {
    const session = this.active
    if (!session) return
    const block = session.jumpCommand(direction)
    if (!block) this.notify(uiText('error.thisSessionHasNoCommandBlocksTo'), 'info')
    else session.focus()
  },

  copyCurrentCommand() {
    const session = this.active
    const block = session?.currentBlock()
    const command = session && block ? session.blocks.command(block, this.aiStatus.token) : ''
    if (!command) { this.notify(uiText('error.noCommandToCopy'), 'info'); return }
    return this.copy(command)
  },

  copyCurrentOutput() {
    const session = this.active
    const block = session?.currentBlock()
    const output = session && block ? session.blocks.outputText(block, this.aiStatus.token) : undefined
    if (output === undefined) { this.notify(uiText('terminal.outputLeftTheScrollbackBufferOrExceeds'), 'info'); return }
    if (!output) { this.notify(uiText('terminal.noOutput'), 'info'); return }
    return this.copy(output)
  },

  focusPane(dir: PaneDir) {
    if (!this.split || !this.activeId) return
    const next = neighbor(this.paneLayout.boxes, this.activeId, dir)
    const session = next && this.sessions.find(s => s.id === next)
    if (session) this.activate(session)
  },

  async openText(session: Session, path: string, location?:{line:number;column:number}) {
    const original = await session.read(path)
    if (this.active === session && !this.sheet) this.show({type: 'editor', session, path, original, location})
  },

} satisfies ThisType<Workspace>
