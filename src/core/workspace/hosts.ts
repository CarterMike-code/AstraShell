import { uiText } from '../ui-text'
import { parseSshInput } from '../beginner'
import { applyImportedHosts, diffImportedHosts, linkImportedJumps } from '../ssh-import'
import { id, safeHost, validHost } from '../shared'
import type { Host } from '../types'
import type { Workspace } from '../workspace'
import { sameLogin } from './types'
import { store } from './storage'

export const hostMethods = {
  saveSyncBase(hosts: Host[], tombstones: Record<string, number>) {
    this.syncBaseHosts = hosts.map(safeHost)
    this.hostTombstones = { ...tombstones }
    this.persist('syncBaseHosts', this.syncBaseHosts)
    this.persist('hostTombstones', this.hostTombstones)
    this.update()
  },

  replaceHostsFromSync(hosts: Host[], tombstones: Record<string, number>) {
    const clean = hosts.filter(h => validHost(h) && !h.demo).map(safeHost)
    this.hosts = clean
    this.persist('hosts', this.hosts)
    this.saveSyncBase(clean, tombstones)
  },

  addHosts(hosts: Host[]) {
    if (!hosts.every(validHost)) throw new Error(uiText('workspace.invalidHostConfiguration'))
    const combined = this.hosts.concat(hosts.map(safeHost))
    if (!store('hosts', combined)) throw new Error(uiText('workspace.importFailedLocalStorageIsUnavailable'))
    this.hosts = combined
    this.update()
  },

  applyImportedHosts(hosts: Host[]) {
    const linked = linkImportedJumps(hosts, this.hosts)
    const combined = applyImportedHosts(this.hosts, linked)
    if (!combined.every(validHost)) throw new Error(uiText('workspace.invalidHostConfiguration'))
    if (!store('hosts', combined)) throw new Error(uiText('workspace.importFailedLocalStorageIsUnavailable'))
    this.hosts = combined
    this.update()
  },

  previewImportedHosts(rows: import('../types').ImportedHost[]) {
    return diffImportedHosts(rows, this.hosts)
  },

  batchHosts(hosts:Host[],field:'group'|'keepalive'|'port',value:string){
    const selected=hosts.filter(h=>!h.demo)
    if(!selected.length||selected.some(h=>!this.hosts.includes(h)))throw Error(uiText('workspace.hostsChangedSelectAgain'))
    if(field!=='group'&&!/^\d+$/.test(value))throw Error(uiText('workspace.enterANumber'))
    const next=this.hosts.map(h=>{
      if(!selected.includes(h))return h
      const item={...h,[field]:field==='group'?value.trim():Number(value)}
      if(!validHost(item))throw Error(uiText('workspace.invalidBatchSettingsNoChangesMade'))
      return safeHost(item)
    })
    if(!store('hosts',next))throw Error(uiText('workspace.localStorageUnavailable'))
    this.hosts=next;this.update()
  },

  setHost(host: Host) {
    if (!validHost(host)) throw new Error(uiText('workspace.checkConnectionDetails'))
    const clean = safeHost(host)
    if (this.hostTombstones[clean.id]) {
      delete this.hostTombstones[clean.id]
      this.persist('hostTombstones', this.hostTombstones)
    }
    this.hosts = this.hosts.some(h => h.id === host.id) ? this.hosts.map(h => h.id === host.id ? clean : h) : [...this.hosts, clean]
    this.persist('hosts', this.hosts)
    this.update()
  },

  removeHost(host: Host) {
    this.show({
      type: 'confirm', title: uiText('workspace.remove') + host.name + '”？',
      message: uiText('workspace.thisRemovesTheLocalProfileAndCloses'), confirm: uiText('rules.remove'), danger: true,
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
  },

  isFavorite(host: Host) { return host.demo ? this.demoFavorites.has(host.id) : !!(this.hosts.find(h=>h.id===host.id) ?? host).favorite },

  favorite(host: Host) {
    if (!host.demo) {
      const saved=this.hosts.find(h=>h.id===host.id)
      if (saved) this.setHost({...saved,favorite:!saved.favorite})
      return
    }
    if (this.demoFavorites.has(host.id)) this.demoFavorites.delete(host.id)
    else this.demoFavorites.add(host.id)
    this.persist('favorites', [...this.demoFavorites]); this.update()
  },

  async savedLoginReady(host: Host) {
    const desktop = window.astra
    if (!desktop || host.jumpHostId || (host.proxy && host.proxy.type !== 'direct' && host.proxy.username)) return false
    try {
      return host.auth === 'agent' ? await desktop.agentAvailable?.()
        : host.auth === 'key' ? await desktop.hasSavedKey?.(host)
        : (await desktop.hasSavedPasswords?.([host.id], [host]))?.[host.id]
    } catch { return false }
  },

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
  },

  quickConnect(raw:string) {
    const info=parseSshInput(raw)
    const host:Host={id:id(),name:info.address,address:info.address,port:Number(info.port??22),user:info.user||'root',os:'linux',auth:info.auth||'password',group:'我的主机'}
    if(!validHost(host)||!raw.trim()||/^(?:ssh:\/\/)?[^@/]+:[^@/]*@/i.test(raw.trim()))throw new Error(uiText('workspace.enterAnIpDomainOrSshCommand'))
    const saved=this.hosts.find(h=>h.address===host.address&&h.user===host.user&&h.port===host.port&&(!info.auth||h.auth===host.auth))
    return this.open(saved??host)
  },

} satisfies ThisType<Workspace>
