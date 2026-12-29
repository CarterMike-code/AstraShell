import { uiText } from '../ui-text'
import { MiB } from '../demo'
import { errorMessage, formatBytes, id, paths, shQuote } from '../shared'
import { Session } from '../session'
import type { Host, Transfer, TunnelRule } from '../types'
import type { Workspace } from '../workspace'

export const fileMethods = {
  onTransfer(transfer: Transfer) {
    const index = this.transfers.findIndex(t => t.id === transfer.id)
    if (index < 0) this.transfers = [transfer, ...this.transfers]
    else this.transfers[index] = transfer
    this.transfers = this.transfers.filter((t, i) => i < 200 || t.state === 'running')
    if (transfer.state === 'complete') {
      if (transfer.direction === 'up') void this.sessions.find(s => s.id === transfer.sessionId)?.refresh()
      if (transfer.direction === 'relay') void this.sessions.find(s => s.id === transfer.destinationId)?.refresh()
      this.notify(({up:uiText('workspace.uploadComplete'),down:uiText('workspace.downloadComplete'),relay:uiText('workspace.hostToHostCopyComplete')})[transfer.direction] + transfer.name)
    }
    if (transfer.state === 'failed') this.notify(transfer.error || uiText('workspace.fileTransferFailed'), 'error')
    this.update()
  },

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
        if (file.size > 16 * MiB) throw new Error(uiText('workspace.demoFilesAreLimitedTo16Mb'))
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
  },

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
          if(/[\\:]/.test(entry.name))throw new Error(uiText('workspace.fileNameIsInvalidForALocal'))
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
  },

  async pumpDemo(id: string) {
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
  },

  async relay(source: Session, path: string, dest: Session, output: string) {
    if (source === dest || !!source.demo !== !!dest.demo || source.state !== 'connected' || dest.state !== 'connected') {
      throw new Error(uiText('workspace.chooseADifferentConnectedHostTransfersBetween'))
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
  },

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
  },

  pauseTransfer(t: Transfer, paused: boolean) {
    if (this.sessions.find(s => s.id === t.sessionId)?.demo) {
      const current = this.transfers.find(item => item.id === t.id) ?? t
      if (current.state !== 'running') return
      this.onTransfer({ ...current, paused })
      if (!paused) this.demoWait.get(t.id)?.()
      return
    }
    window.astra?.pauseTransfer(t.id, paused)
  },

  pauseAllTransfers(paused: boolean) {
    const running = this.transfers.filter(t => t.state === 'running')
    if (running.every(t => this.sessions.find(s => s.id === t.sessionId)?.demo)) {
      for (const t of running) this.pauseTransfer(t, paused)
      return
    }
    window.astra?.pauseAllTransfers?.(paused)
  },

  cancelAllTransfers() {
    for (const t of this.transfers.filter(item => item.state === 'running')) this.cancel(t)
    window.astra?.cancelAllTransfers?.()
  },

  async retryTransfer(t: Transfer) {
    if (t.state !== 'failed' && t.state !== 'cancelled') return
    const demo = this.demoRetries.get(t.id)
    if (demo) { this.demoRetries.delete(t.id); await demo(); return }
    if (!window.astra?.retryTransfer) { this.notify(uiText('error.thisTransferCannotBeRetried'), 'error'); return }
    await window.astra.retryTransfer(t.id)
  },

  async retryDemo(t: Transfer) {
    const session = this.sessions.find(s => s.id === t.sessionId)
    if (!session?.demo) throw new Error(uiText('session.sessionEnded'))
    if (t.direction === 'down') await this.download(session, t.path)
    else this.notify(uiText('error.chooseTheFileToUploadAgain'), 'info')
  },

  tunnelsOf(host: Host): TunnelRule[] { return host.tunnels ?? [] },

  toggleBatchSelect(id: string, range = false) {
    // A paused connection must not silently join a broadcast when it comes back.
    const ids = this.connected.map(s => s.id)
    if (!ids.includes(id)) return
    if (range && this.batchAnchor) {
      const a = ids.indexOf(this.batchAnchor), b = ids.indexOf(id)
      if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) this.batchSelected.add(ids[i])
    } else if (this.batchSelected.has(id)) this.batchSelected.delete(id)
    else this.batchSelected.add(id)
    this.batchAnchor = id
    this.update()
  },

  clearBatchSelection() { this.batchSelected.clear(); this.batchAnchor = ''; this.broadcastInput = false; this.update() },

  async startTunnel(session: Session, rule: TunnelRule) {
    if (session.demo) { this.notify(uiText('workspace.tunnelsAreUnavailableOnDemoHosts'), 'info'); return }
    try { session.tunnels = await window.astra!.startTunnel(session.id, rule); this.update() }
    catch (e) { this.notify(errorMessage(e), 'error') }
  },

  async stopTunnel(session: Session, ruleId: string) {
    if (session.demo) return
    try { session.tunnels = await window.astra!.stopTunnel(session.id, ruleId); this.update() }
    catch (e) { this.notify(errorMessage(e), 'error') }
  },

  saveTunnel(host: Host, rule: TunnelRule) {
    const rules = host.tunnels ?? []
    const next = rules.some(r => r.id === rule.id) ? rules.map(r => r.id === rule.id ? rule : r) : [...rules, rule]
    this.setHost({ ...host, tunnels: next })
  },

  removeTunnel(host: Host, ruleId: string) {
    const rules = (host.tunnels ?? []).filter(r => r.id !== ruleId)
    this.setHost({ ...host, tunnels: rules.length ? rules : undefined })
  },

  setTransferSpeedLimit(bytesPerSec: number) {
    const val = Number.isFinite(bytesPerSec) && bytesPerSec > 0 ? Math.floor(bytesPerSec) : 0
    this.transferSpeedLimit = val
    this.persist('transferSpeedLimit', val)
    void window.astra?.setTransferSpeedLimit?.(val).catch(() => {})
    this.notify(val ? uiText('workspace.transferLimitSetToP0', formatBytes(val, 1, true)) : uiText('workspace.transferLimitRemoved'), 'info')
    this.update()
  },

  async syncDirectory(session: Session) {
    if (session.demo || session.isLocal || !window.astra?.pickSyncDir || !window.astra.runSyncDir) {
      this.notify(uiText('workspace.incrementalDirectorySyncRequiresANonDemo'), 'info')
      return
    }
    this.show({type:'directory-sync',session,path:session.path})
  },

  async uploadDirectory(session: Session) {
    if (session.demo) { this.notify(uiText('workspace.folderUploadsAreUnavailableOnDemoHosts'), 'info'); return }
    if (window.astra?.uploadDirectory) {
      await window.astra.uploadDirectory(session.id, session.path)
      await session.refresh()
    }
  },

  async dropUpload(session: Session, files: FileList | null) {
    if (!session || session.state !== 'connected' || !files?.length) return
    if (session.demo) { await this.upload(session, files); return }
    const paths: string[] = []
    for (const file of Array.from(files)) {
      try { const p = window.astra?.pathForFile(file); if (p) paths.push(p) } catch { /* ignore */ }
    }
    if (!paths.length) { this.notify(uiText('workspace.cannotReadTheLocalPathOfThe'), 'error'); return }
    try { await window.astra!.uploadPaths(session.id, session.path, paths) }
    catch (e) { this.notify(errorMessage(e), 'error') }
  },

  async changeMode(session: Session, path: string, name: string, mode: number) {
    const apply = async () => {
      await session.change({ op: 'chmod', path, mode })
      this.notify(uiText('workspace.updatedPermissionsOn') + name + uiText('workspace.to') + mode.toString(8).padStart(4, '0'))
    }
    this.show({
      type: 'prompt', title: uiText('workspace.changePermissions') + name, initial: (mode & 0o7777).toString(8).padStart(3, '0'),
      placeholder: uiText('workspace.octalModeEG644Or755'), confirm: uiText('chrome.apply'),
      action: async value => {
        if (!/^[0-7]{3,4}$/.test(value.trim())) throw new Error(uiText('workspace.enterA3Or4DigitOctal'))
        const next = parseInt(value.trim(), 8)
        if (next & 0o7000) {
          this.show({
            type: 'confirm', title: uiText('workspace.applySpecialPermissionBitsSetuidSetgidSticky'),
            message: uiText('workspace.setPermissionsOn') + name + uiText('workspace.to2') + next.toString(8).padStart(4, '0') + uiText('workspace.specialBitsCanIntroduceSecurityRisks'),
            confirm: uiText('workspace.applyAnyway'), danger: true, action: apply,
          })
          return
        }
        await session.change({ op: 'chmod', path, mode: next })
        this.notify(uiText('workspace.updatedPermissionsOn') + name + uiText('workspace.to') + next.toString(8).padStart(3, '0'))
      },
    })
  },

  async compressEntry(session: Session, dir: string, name: string) {
    if (session.demo) { this.notify(uiText('workspace.compressionIsUnavailableOnDemoHosts'), 'info'); return }
    const archive = name + '.tar.gz'
    const exists = await session.execCommand('cd ' + shQuote(dir) + ' && test -e ' + shQuote(archive) + ' && echo yes', 10000)
    if (exists.stdout.trim() === 'yes') { this.notify(uiText('workspace.anArchiveAlreadyExists') + archive, 'error'); return }
    const res = await session.execCommand('cd ' + shQuote(dir) + ' && tar -czf ' + shQuote(archive) + ' -- ' + shQuote(name), 120000)
    if (res.exitCode !== 0) throw new Error((res.stderr || uiText('workspace.compressionFailed')).trim())
    this.notify(uiText('workspace.compressedTo') + archive)
    await session.refresh()
  },

} satisfies ThisType<Workspace>
