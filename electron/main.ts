import {portableRoot,restoreWindow,restoreWindowSet,saveWindow,saveWindowSet,type WindowRecord} from './window-state'
import { app, screen, powerMonitor, BrowserWindow, Tray, globalShortcut, shell, clipboard, dialog, ipcMain, Menu, safeStorage, session } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import { join, basename, resolve, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { AiApprovalRequest, McpClientId, AiPolicy, AiSessionSummary } from '../src/core/ai-types'
import type { AiBridgeRequest, Credentials, DesktopEvent, Dimensions, FileAction, Host, ChallengeAnswer, TunnelRule } from '../src/core/types'
import { paths, target, validHost } from '../src/core/shared'
import { setUiLocale, uiText } from '../src/core/ui-text'
import { releasePageUrl } from '../src/core/update-check'
import { RemoteConnection, explain, probeSsh, type ChainHop, type Logon } from './connection'
import { resolveSshRoute, type ProxyAuth } from './ssh-proxy'
import { TunnelManager } from './tunnels'
import { KnownHosts } from './known-hosts'
import { Challenges } from './challenges'
import { agentAvailable, agentPath, browserUrl, generateSshKeyPair, readPublicKey, scanKeyFiles, scanConfig } from './local-ssh'
import { parseKnownHosts, readKnownHostsFile } from './known-hosts-import'
import { applySessionContinuity } from './session-continuity'
import { IpcError } from '../src/core/ipc-errors'
import { validateIpcArgs } from './ipc-validate'
import { LocalShellManager } from './local-shell'
import { McpClients } from './mcp-clients'
import { transferBatch } from './transfer-pool'
import type { SyncDirection } from '../src/core/types'
import { TransferManager, batchConflicts, localFileName } from './transfers'
import { assertPath } from './files'
import { AgentApiServer } from './agent-api'
import { readAssistantFile, remoteEditStore } from './ai-edits'
import { UndoStore } from './undo-store'
import { UndoManager, type ConnectedUndoSession } from './undo-manager'
import type { UndoRetentionPolicy } from '../src/core/file-backups'
import {discoverModels} from './local-models'
import { LlmService } from './llm-service'
import { CredentialStore } from './credential-store'
import type { LlmCompletionRequest, LlmProviderConfig } from '../src/core/llm-types'

import { LoginTickets } from './login-tickets'
import {DragOut} from './drag-out'
import {TextWatch} from './watch-text'
import { Archives } from './archive'
import { SessionLogs } from './session-log'
import { filteredLog, logFormats, type LogFormat } from '../src/core/session-log'
import { ScreenLock } from './screen-lock'
import { systemFonts } from './system-fonts'
import { checkForReleaseUpdate, checkForReleaseUpdateManual, UpdateInstallerManager } from './update-check'
import { prepareSilentInstall } from './update-install'
if(app.isPackaged&&process.platform==='win32'){
  const root=portableRoot(dirname(app.getPath('exe')))
  if(root){app.setPath('userData',root);app.setPath('sessionData',root)}
}
const lock=new ScreenLock(join(app.getPath('userData'),'screen-lock.json'))
function reportLock(){if(win&&!win.isDestroyed())win.webContents.send('astra:lock',lock.status)}
function lockNow(){
  if(lock.locked||!lock.status.enabled)return
  lock.lock()
  void drag.clear()
  archives.clear()
  watch.clear()
  void logs.closeAll()
  tickets.clear()
  llmService?.cancelAll()
  for(const resolve of pendingApprovals.values())resolve(false)
  for(const waiter of pendingBridge.values())waiter.reject(Error('界面已锁定'))
  pendingBridge.clear()
  void agentApi?.stop().catch(()=>{})
  reportLock()
}
const tickets=new LoginTickets()
const home = pathToFileURL(join(__dirname, '../dist/index.html')).href
const sessions = new Map<string, RemoteConnection>()
const preparing = new Map<string, AbortController>()
const selectedKeys = new Map<string, string>()
const pendingApprovals = new Map<string, (approved: boolean) => void>()
const pendingBridge = new Map<string, { resolve: (data: unknown) => void; reject: (err: Error) => void }>()
const windows = new Map<string, BrowserWindow>()
let win: BrowserWindow | null = null
let tray: Tray | null = null
let minimizeToTray = false
let closing = false
let pendingUpdate: ReturnType<typeof prepareSilentInstall> | undefined
let agentApi: AgentApiServer | null = null
let llmService: LlmService | undefined

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
function requestRendererBridge<T>(req: DistributiveOmit<AiBridgeRequest, 'requestId'>): Promise<T> {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
    return Promise.reject(new Error('应用窗口未就绪'))
  }
  const requestId = randomUUID()
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingBridge.delete(requestId)
      reject(new Error('等待界面响应超时'))
    }, 8000)
    pendingBridge.set(requestId, {
      resolve: data => { clearTimeout(timer); resolve(data as T) },
      reject: err => { clearTimeout(timer); reject(err) },
    })
    emit({ kind: 'ai-bridge-request', request: { ...req, requestId } as AiBridgeRequest })
  })
}

function requestHumanApproval(request: AiApprovalRequest): Promise<boolean> {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return Promise.resolve(false)
  return new Promise<boolean>(resolve => {
    const timer = setTimeout(() => {
      pendingApprovals.delete(request.id)
      emit({kind:'ai-approval-end',id:request.id})
      resolve(false)
    }, 120000)
    pendingApprovals.set(request.id, approved => {
      clearTimeout(timer)
      resolve(approved)
    })
    foreground()
    emit({ kind: 'ai-approval', request })
  })
}

const drag=new DragOut()
const watch=new TextWatch(()=>agentApi?.status.token??'',(sessionId,count,message)=>emit({kind:'watch-state',sessionId,count,message}))
const archives=new Archives()
const logs=new SessionLogs(()=>agentApi?.status.token??'',(sessionId,failed)=>emit({kind:'log-ended',sessionId,failed}))
function emit(event: DesktopEvent) {
  applySessionContinuity(event, sessions, logs, watch, drag)
  if(event.kind==='output')logs.output(event.sessionId,event.data)
  for (const w of windows.values()) {
    if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send('astra:event', event)
  }
}
const transfers = new TransferManager(emit, join(app.getPath('userData'), 'transfer-resume'))
const tunnels = new TunnelManager(emit, id => sessions.get(id))
const localShells = new LocalShellManager(emit, app.getPath('home'))
function dropAll() {
  archives.clear()
  watch.clear()
  void logs.closeAll()
  llmService?.cancelAll()
  localShells.closeAll()
  tickets.clear()
  selectedKeys.clear()
  for(const controller of preparing.values())controller.abort()
  preparing.clear()
  challenges.cancelAll()
  for (const conn of sessions.values()) conn.disconnect()
  for (const resolve of pendingApprovals.values()) resolve(false)
  pendingApprovals.clear()
  for (const waiter of pendingBridge.values()) waiter.reject(new Error('窗口已重置'))
  pendingBridge.clear()
}
function get(id: string) {
  const connection = sessions.get(id)
  if (!connection) throw new Error('会话已结束')
  return connection
}
function allowed(event: IpcMainEvent | IpcMainInvokeEvent) {
  for (const w of windows.values()) {
    if (!w.isDestroyed() && event.sender === w.webContents &&
        event.senderFrame === w.webContents.mainFrame && event.senderFrame.url === home) return true
  }
  return false
}
function handle<A extends unknown[]>(name: string, fn: (...args: A) => unknown) {
  ipcMain.handle(name, async (event, ...args) => {
    if (!allowed(event)) throw new Error('请求来源不受信任')
    if(lock.locked&&name!=='lock:status'&&name!=='lock:unlock')throw Error('界面已锁定')
    const checked = validateIpcArgs(name, args)
    if (!checked.ok) throw checked.error
    try { return await fn(...args as A) }
    catch (e) {
      if (e instanceof IpcError) throw e
      const message = explain(e)
      const parsed = e instanceof Error ? e.message : ''
      throw new Error(parsed.startsWith('[') ? parsed : message)
    }
  })
}
function listen<A extends unknown[]>(name: string, fn: (...args: A) => void) {
  ipcMain.on(name, (event, ...args) => {
    if (!allowed(event) || (lock.locked && !['ssh:ack','local:ack','window:control'].includes(name))) return
    const checked = validateIpcArgs(name, args)
    if (!checked.ok) return
    fn(...args as A)
  })
}

function foreground() {
  if(!win||win.isDestroyed())return
  if(win.isMinimized())win.restore()
  win.show()
  win.focus()
}
const challenges = new Challenges(event=>{
  if(event.kind==='challenge' && event.request.type!=='production-reconnect')foreground()
  emit(event)
})
function transferDecisions(){
  return batchConflicts(async(path,directory,canReplace,signal)=>{
    const answer=await challenges.request({type:'conflict',path,directory,canReplace},signal)
    if(!answer || typeof answer!=='object' || Array.isArray(answer) || !['skip','both','overwrite'].includes(answer.action))throw new Error('传输已取消或确认超时')
    return {action:answer.action,all:answer.all===true}
  })
}
const registerKey=(path:string)=>{
  const id=randomUUID()
  selectedKeys.set(id,path)
  return {id,name:basename(path)}
}
// Native menus are shared across windows. Only the presentation language changes here.
let nativeEnglish = false
function nativeText(zh: string, en: string) { return nativeEnglish ? en : zh }
function updateTrayMenu() {
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: nativeText('显示 AstraShell', 'Show AstraShell'), click: () => foreground() },
    { label: nativeText('新建窗口', 'New window'), click: () => { if (windows.size < 8) createWindow({ offset: windows.size * 28 }) } },
    { type: 'separator' },
    { label: nativeText('彻底退出', 'Quit AstraShell'), click: () => { closing = true; minimizeToTray = false; for (const w of windows.values()) w.close() } },
  ]))
}

function registerIpc() {
  handle('window:locale', (locale: unknown) => {
    if (locale !== 'en-US' && locale !== 'zh-CN') return
    nativeEnglish = locale === 'en-US'
    setUiLocale(locale)
    updateTrayMenu()
  })
  listen('challenge:answer',(id:string,answer:ChallengeAnswer)=>challenges.answer(id,answer))
  handle('link:open',(url:string)=>shell.openExternal(browserUrl(url)))
  const updateManager = new UpdateInstallerManager({
    updatesDir: join(app.getPath('userData'), 'updates'),
    tufCacheDir: join(app.getPath('userData'), 'sigstore-tuf-cache'),
    launchInstaller: async (filePath, plan) => {
      if (!app.isPackaged || process.platform !== 'win32' || process.arch !== 'x64' ||
          basename(plan.exe).toLowerCase() !== 'astrashell.exe') throw new Error('[UPDATE_PREPARE_FAILED]')
      if (!win || closing || pendingUpdate) throw new Error('[UPDATE_BUSY]')
      if (sessions.size || localShells.size || preparing.size) {
        const { response } = await dialog.showMessageBox(win, {
          type: 'warning', message: uiText('workspace.quitAstrashell'),
          detail: uiText('workspace.localForegroundTasksWillEndAndSsh'),
          buttons: [uiText('settings.cancel'), uiText('update.install')],
          defaultId: 0, cancelId: 0, noLink: true,
        })
        if (response !== 1) throw new Error('[UPDATE_CANCELLED]')
      }
      if (!win || closing || lock.locked) throw new Error('[UPDATE_CANCELLED]')
      pendingUpdate = prepareSilentInstall(filePath, plan)
      app.quit()
    },
  })
  handle('update:check', async () => {
    const notice = await checkForReleaseUpdate({
      currentVersion: app.getVersion(),
      stateFile: join(app.getPath('userData'), 'update-check.json'),
    })
    updateManager.rememberRelease(notice)
    return notice
  })
  handle('update:check-now', async () => {
    const result = await checkForReleaseUpdateManual({
      currentVersion: app.getVersion(),
      stateFile: join(app.getPath('userData'), 'update-check.json'),
    })
    updateManager.rememberRelease(result.latest)
    return result
  })
  handle('update:download', (version: string) =>
    updateManager.downloadUpdate(version, progress => emit({ kind: 'update-progress', progress })))
  handle('update:cancel', () => updateManager.cancelDownload())
  handle('update:install', (version: string) => updateManager.installUpdate(version))
  handle('update:reveal', (version: string) => {
    const filePath = updateManager.getVerifiedPath(version)
    if (!filePath) throw new Error('未找到已下载的更新安装包')
    shell.showItemInFolder(filePath)
    return true
  })
  handle('ssh:agent',()=>agentAvailable())
  handle('key:list',async()=> (await scanKeyFiles(join(app.getPath('home'),'.ssh'))).map(registerKey))
  handle('key:generate', (opts: { name: string; comment?: string; passphrase?: string }) =>
    generateSshKeyPair(join(app.getPath('home'), '.ssh'), opts))
  handle('key:read-public', (keyName: string) =>
    readPublicKey(join(app.getPath('home'), '.ssh'), keyName))
  handle('local:shells', () => localShells.list())
  handle('local:open', (id: string, shellId: string, size?:Dimensions) => localShells.open(id, shellId,size))
  listen('local:resize', (id:string,size:Dimensions) => localShells.resize(id,size))
  listen('local:ack', (id:string,bytes:number) => localShells.ack(id,bytes))
  listen('local:input', (id: string, data: string) => localShells.write(id, data))
  listen('local:close', (id: string) => localShells.close(id))
  handle('ssh:import',()=>scanConfig(app.getPath('home'),registerKey,process.env.USERNAME || process.env.USER || 'root'))

  handle('clipboard:read-text',async()=>(await clipboard.readText()).slice(0,2**21))
  handle('clipboard:write-text', (text: string) => {
    if (typeof text !== 'string' || text.length > 2 ** 21 || text.includes('\0')) {
      throw new Error('剪贴板文本无效或过长')
    }
    return clipboard.writeText(text)
  })
  const known = new KnownHosts(join(app.getPath('userData'), 'trusted-hosts.json'))
  handle('known:list', () => known.list())
  handle('known:forget', (target: string, algorithm?: string) => known.forget(target, algorithm))
  handle('ssh:import-known-hosts', async () => {
    const home = app.getPath('home')
    const text = await readKnownHostsFile(home)
    const scanned = await scanConfig(home, registerKey, process.env.USERNAME || process.env.USER || 'root')
    const parsed = parseKnownHosts(text, scanned.map(row => ({ address: row.host.address, port: row.host.port })))
    const merged = known.importMissing(parsed.records)
    return { imported: merged.imported, skipped: parsed.skipped, hashed: parsed.hashed, conflicts: merged.conflicts, unchanged: merged.unchanged }
  })
  const cipher:import('./credential-store').SecretCipher = {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: plain => safeStorage.encryptString(plain).toString('base64'),
    decrypt: data => safeStorage.decryptString(Buffer.from(data, 'base64')),
  }
  const savedCredentials = new CredentialStore(join(app.getPath('userData'), 'saved-credentials.json'),cipher)

  const keys=new CredentialStore(join(app.getPath('userData'),'key-locations.json'),cipher)
  const remembered=async(host:Host)=>{
    if(!validHost(host) || host.demo || host.auth!=='key')return
    const raw=await keys.get(host.id)
    if(!raw)return
    const item=JSON.parse(raw)
    if(item.target===target(host)&&item.user===host.user&&typeof item.path==='string')return item.path as string
  }
  const saveKey=async(host:Host,path:string)=>{
    if(!validHost(host)||host.demo||host.auth!=='key')throw new Error('主机信息无效')
    await keys.set(host.id,JSON.stringify({target:target(host),user:host.user,path}))
  }
  handle('key:has',async(host:Host)=>{
    const file=await remembered(host)
    if(!file)return false
    const info=await stat(file).catch(()=>undefined)
    return !!info?.isFile() && info.size<=256*1024
  })
  handle('key:forget',(id:string)=>keys.remove(id))
  handle('key:remember',async(host:Host,id:string)=>{
    const path=selectedKeys.get(id)
    if(!path)throw new Error('请重新选择私钥')
    await saveKey(host,path)
    selectedKeys.delete(id)
  })

  handle('credentials:has', async (ids: string[], hosts:Host[]) => {
    const out: Record<string, boolean> = Object.create(null)
    if(!Array.isArray(ids)||!Array.isArray(hosts))return out
    for(const host of hosts.slice(0,50)){
      if(!validHost(host)||!ids.includes(host.id))continue
      // Presence only. Loading a legacy password for actual authentication requires a separate confirmation.
      out[host.id]=!!await savedCredentials.passwordFor(host,async()=>true)
    }
    return out
  })
  handle('credentials:forget', (id: string) => savedCredentials.remove(String(id)))
  handle('key:pick', async () => {
    const {filePaths, canceled} = await dialog.showOpenDialog(win!, {title: nativeText('选择 SSH 私钥', 'Choose SSH private key'), properties: ['openFile', 'showHiddenFiles']})
    if (canceled || !filePaths[0]) return null
    return registerKey(filePaths[0])
  })
  listen('key:release', (key: string) => selectedKeys.delete(key))
  handle('ssh:route', (host: Host) => {
    if (!validHost(host) || host.demo) throw new Error('主机配置无效')
    return resolveSshRoute(host)
  })
  handle('ssh:probe', (host: Host) => {
    if (!validHost(host) || host.demo) throw new Error('主机配置无效')
    return probeSsh(host, known.list().filter(item => item.target === target(host)))
  })
  listen('ssh:stage',(ticket:string,host:Host,auth:Credentials)=>{if(validHost(host)&&auth)tickets.stage(ticket,host,auth)})
  listen('ssh:discard',(ticket:string)=>tickets.discard(ticket))
  handle('ssh:connect', async (id: string, host: Host, auth: Credentials, size: Dimensions, chain?: Host[], mode?: 'reconnect') => {
    if (!validHost(host) || host.demo || typeof id !== 'string' || !id || sessions.has(id) || preparing.has(id)) throw new Error('主机配置无效或会话已存在')
    if(auth.ticket){
      auth=tickets.take(auth.ticket,host)
      if(auth.ticket){
        const staged=tickets.take(auth.ticket,host)
        auth={...auth,password:auth.password||staged.password,passphrase:auth.passphrase||staged.passphrase}
      }
    }
    const jumpHosts = Array.isArray(chain) ? chain : []
    if (jumpHosts.length > 3) throw new Error('跳板机最多支持 3 级')
    for (const hop of jumpHosts) {
      if (!validHost(hop) || hop.demo) throw new Error('跳板机配置无效')
    }
    const keyChanges: Array<{host:Host;path?:string}>=[]
    const passwordChanges: Array<{ host: Host; secret: string | null }> = []
    const controller = new AbortController()
    preparing.set(id,controller)
    const legacyPassword = async (host:Host)=>{
      const accepted=await challenges.request({type:'legacy-password',target:host.user+'@'+target(host)},controller.signal)
      if(accepted!==true)throw new Error('已取消使用旧版密码，请重新输入登录凭据')
      return true
    }
    const readLogon = async (target: Host, cred: Credentials): Promise<Logon> => {
      controller.signal.throwIfAborted()
      if(target.auth==='agent'){
        const agent=agentPath()
        if(!agent||!await agentAvailable(agent))throw new Error('系统 SSH Agent 不可用，请先启动代理服务并加载密钥')
        return {agent,agentForward:target===host&&cred.forwardAgent===true}
      }
      if (target.auth === 'key') {
        const filename = cred.keyId ? selectedKeys.get(cred.keyId) : await remembered(target)
        if (!filename) throw new Error('请重新选择私钥')
        if(cred.keyId)selectedKeys.delete(cred.keyId)
        if(cred.remember!==undefined)keyChanges.push({host:target,path:cred.remember?filename:undefined})
        const info = await stat(filename)
        if (!info.isFile() || info.size > 256 * 1024) throw new Error('私钥文件无效或过大')
        return { privateKey: await readFile(filename), passphrase: cred.passphrase || undefined }
      }
      let password = typeof cred.password === 'string' ? cred.password : ''
      if (!password) password = (await savedCredentials.passwordFor(target,()=>legacyPassword(target))) || ''
      if (!password) return {} // A keyboard-interactive-only host can ask for credentials after trust.
      if (cred.remember === true) passwordChanges.push({ host: target, secret: password })
      else if (cred.password || cred.remember===false) passwordChanges.push({ host: target, secret: null })
      return { password }
    }
    const proxyAuthFor = (h: Host, cred: Credentials): ProxyAuth | undefined => {
      const proxy = h.proxy
      if (!proxy || proxy.type === 'direct' || !proxy.username) return undefined
      return { username: proxy.username, password: cred.proxyPassword || '' }
    }
    const hops: ChainHop[] = []
    let targetLogon:Logon|undefined
    try {
      for (const hop of jumpHosts) {
        const cred = auth.jump?.[hop.id] ?? {}
        hops.push({ host: hop, logon: await readLogon(hop, cred), proxyAuth: proxyAuthFor(hop, cred) })
      }
      targetLogon = await readLogon(host, auth)
      controller.signal.throwIfAborted()
      const connection = new RemoteConnection(id, host, emit, () => {
        watch.stop(connection)
        transfers.stop(id)
        tunnels.stopAll(id)
        sessions.delete(id)
      })
      if (!win || sessions.has(id)) { throw new Error('窗口已关闭或会话已存在') }
      sessions.set(id, connection)
      connection.setReconnectHooks({
        onInterrupted: () => { transfers.stop(id); tunnels.interrupt(id) },
        onReconnected: () => { void tunnels.restore(id) },
        onClosed: () => { transfers.stop(id); tunnels.stopAll(id) },
      })
      await connection.open(targetLogon,size,(hop,data,signal)=>known.verify(target(hop),data,
        async host=>await challenges.request({type:'fingerprint',host},signal)===true,
        (host,previous)=>{void challenges.request({type:'fingerprint',host,previous})}),
        {proxyAuth:proxyAuthFor(host,auth),chain:hops,keyboard:(data,signal)=>challenges.keyboard(data,signal),
          manualReconnect: mode === 'reconnect',
          confirmProductionReconnect: async (server, signal) => {
            const answer = await challenges.request({
              type: 'production-reconnect', sessionId: id, hostName: host.name,
              target: host.user + '@' + server.target, fingerprint: server.fingerprint,
              runsStartup: mode === 'reconnect' && !!host.startupCommand?.trim() && preparing.has(id),
            }, signal)
            return answer === true && !signal.aborted && !lock.locked && sessions.get(id) === connection
          },
          approveFile:async (check,signal)=>await challenges.request({type:'sftp-guard',target:host.user+'@'+target(host),...check},signal)===true,
          askPassphrase:async(h,signal)=>{
            const answer=await challenges.request({type:'passphrase',target:h.user+'@'+target(h)},signal)
            if(Array.isArray(answer)&&answer.length===1&&typeof answer[0]==='string'&&answer[0].length<=8192)return answer[0]
          }})
      if(!connection.connected || controller.signal.aborted)return
      const storageWarning = () => emit({kind:'storage-warning',message:'已连接，但未能更新本机登录凭据。请检查系统安全存储后重试。'})
      for(const {host:h,path} of keyChanges){
        try {
          if(path){
            await saveKey(h,path)
            if(h.id===host.id)emit({kind:'auth-saved',sessionId:id})
          } else await keys.remove(h.id)
        } catch { storageWarning() }
      }
      for(const change of passwordChanges){
        try {
          if(change.secret){
            await savedCredentials.setPassword(change.host,change.secret)
            if(change.host.id===host.id)emit({kind:'auth-saved',sessionId:id})
          } else await savedCredentials.remove(change.host.id)
        } catch { storageWarning() }
      }
      void tunnels.autoStart(id, host)
    } catch (e) {
      // Any half-built jump credentials never outlive a failed attempt.
      for (const hop of hops) { const k = hop.logon.privateKey; if (k) (k as Buffer).fill(0) }
      if(Buffer.isBuffer(targetLogon?.privateKey))targetLogon.privateKey.fill(0)
      throw e
    } finally {
      if(preparing.get(id)===controller)preparing.delete(id)
    }
  })
  listen('ssh:disconnect', (id: string) => {preparing.get(id)?.abort();sessions.get(id)?.disconnect()})
  listen('ssh:retry-now', (id: string) => {
    if (typeof id !== 'string' || !id) return
    sessions.get(id)?.retryNow()
  })
  listen('ssh:input', (id: string, input: string) => sessions.get(id)?.write(input))
  handle('ssh:exec', (id: string, command: string, timeoutMs?: number) => get(id).exec(command, timeoutMs))
  listen('ssh:ack', (id: string, size: number) => sessions.get(id)?.ack(size))
  listen('ssh:resize', (id: string, size: Dimensions) => sessions.get(id)?.resize(size))
  handle('ssh:metrics', (id: string) => get(id).metrics())
  handle('tunnel:start', (id: string, rule: TunnelRule) => tunnels.start(id, rule))
  handle('tunnel:stop', (id: string, ruleId: string) => tunnels.stop(id, ruleId))
  handle('tunnel:list', (id: string) => { get(id); return tunnels.status(id) })
  handle('fs:list', async (id: string, path: string) => (await get(id).files()).list(path))
  handle('fs:resolve-link', async (id:string,path:string) => (await get(id).files()).resolveLink(path))
  handle('fs:window', async (id:string,path:string,offset:number|'end',length:number)=>(await get(id).files()).window(path,offset,length))
  handle('fs:read', async (id: string, path: string, encoding?: import('../src/core/encoding').TextEncoding) => (await get(id).files()).read(path, encoding))
  handle('fs:change', async (id: string, action: FileAction) => (await get(id).files()).change(action))
  handle('fs:upload', async (id: string, folder: string) => {
    const conn = get(id)
    assertPath(folder)
    const {filePaths, canceled} = await dialog.showOpenDialog(win!, {
      title: nativeText('上传到 ', 'Upload to ') + conn.host.name + ' · ' + folder, properties: ['openFile', 'multiSelections'],
    })
    const choose=transferDecisions()
    if (!canceled) await transferBatch(filePaths,p=>basename(p),p=>transfers.upload(get(id),folder,p,choose))
  })
  handle('fs:upload-dir', async (id: string, folder: string) => {
    const conn = get(id)
    assertPath(folder)
    const {filePaths, canceled} = await dialog.showOpenDialog(win!, {
      title: nativeText('上传文件夹到 ', 'Upload folder to ') + conn.host.name + ' · ' + folder, properties: ['openDirectory', 'multiSelections'],
    })
    const choose=transferDecisions()
    if (!canceled) await transferBatch(filePaths,p=>basename(p),p=>transfers.upload(get(id),folder,p,choose))
  })
  handle('archive:preview',async(id:string,path:string)=>archives.preview(await get(id).files(),path))
  handle('archive:extract',async(id:string,ticket:string)=>{
    const connection=get(id)
    await archives.extract(await connection.files(),ticket,()=>!lock.locked&&sessions.get(id)===connection)
  })
  handle('session:start-log',async(id:string,format:LogFormat,size:Dimensions)=>{
    const remote=sessions.get(id)
    const owner=win, valid=()=>!!owner&&win===owner&&!owner.isDestroyed()&&!lock.locked&&
      (remote?sessions.get(id)===remote:localShells.has(id))
    if(!valid()||logs.has(id)||typeof format!=='string'||!Object.hasOwn(logFormats,format)||
        !size||!Number.isSafeInteger(size.cols)||!Number.isSafeInteger(size.rows))throw Error('无法开始录制')
    const name='session-'+new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')+'.'+format
    const {filePath,canceled}=await dialog.showSaveDialog(owner!,{
      title:nativeText('持续录制脱敏输出 · 仅新建文件', 'Record redacted output · New file only'),defaultPath:join(app.getPath('downloads'),name),
      filters:[{name:logFormats[format],extensions:[format]}],properties:['createDirectory','showOverwriteConfirmation'],
    })
    if(canceled||!filePath)return false
    if(!filePath.toLowerCase().endsWith('.'+format))throw Error('请保留 .'+format+' 扩展名')
    await logs.start(id,filePath,format,size,valid)
    return true
  })
  handle('session:stop-log',(id:string)=>logs.stop(id))
  handle('session:save-log', async (defaultName: string, content: string) => {
    if (typeof content !== 'string' || content.length > 4 * 1024 * 1024) throw new Error('会话日志内容过大')
    const safeName = localFileName(String(defaultName || 'session.log'))
    const { filePath, canceled } = await dialog.showSaveDialog(win!, {
      title: nativeText('保存会话日志', 'Save session log'),
      defaultPath: join(app.getPath('downloads'), safeName),
      filters: [{ name: nativeText('日志文件', 'Log files'), extensions: ['log', 'txt'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (canceled || !filePath) return null
    if(lock.locked||!/\.(log|txt)$/i.test(filePath))throw Error('请选择日志文件')
    await writeFile(filePath, filteredLog(content,agentApi?.status.token), 'utf8')
    return filePath
  })
  handle('sync:webdav', async (req: { method: 'GET' | 'PUT'; url: string; username?: string; password?: string; body?: string }) => {
    if (!req || (req.method !== 'GET' && req.method !== 'PUT')) throw new Error('无效的同步请求')
    const url = new URL(String(req.url || ''))
    const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1'
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
      throw new Error('WebDAV 同步地址仅支持 https://（或本机 http://127.0.0.1）')
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8' }
    if (req.username || req.password) {
      headers.Authorization = 'Basic ' + Buffer.from(`${req.username ?? ''}:${req.password ?? ''}`, 'utf8').toString('base64')
    }
    const res = await fetch(url.href, {
      method: req.method,
      headers,
      body: req.method === 'PUT' ? String(req.body ?? '') : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    const text = (await res.text()).slice(0, 4 * 1024 * 1024)
    return { ok: res.ok, status: res.status, text }
  })
  handle('fs:upload-paths', async (id: string, folder: string, paths: string[]) => {
    const conn = get(id)
    assertPath(folder)
    if (!Array.isArray(paths) || paths.length > 200) throw new Error('一次最多上传 200 个项目')
    const choose=transferDecisions()
    for (const local of paths) {
      if (typeof local !== 'string' || !local || local.length > 4096 || local.includes('\0')) throw new Error('本地路径无效')
    }
    await transferBatch(paths,p=>basename(p),p=>transfers.upload(conn,folder,p,choose))
  })
  handle('fs:download', async (id: string, path: string) => {
    assertPath(path, true)
    const conn = get(id)
    const info = await (await conn.files()).stat(path)
    const safeName = localFileName(paths.basename(path))
    if (info.isDirectory()) {
      const { filePaths, canceled } = await dialog.showOpenDialog(win!, {
        title: nativeText('下载文件夹 ' + safeName + ' 到', 'Download folder ' + safeName + ' to'), properties: ['openDirectory', 'createDirectory'],
      })
      if (canceled || !filePaths[0]) return
      const dest = join(filePaths[0], safeName)
      await transfers.download(conn, path, dest,transferDecisions())
      return
    }
    const {filePath, canceled} = await dialog.showSaveDialog(win!, {
      title: nativeText('从 ' + conn.host.name + ' 下载', 'Download from ' + conn.host.name), defaultPath: join(app.getPath('downloads'), safeName),
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (!canceled && filePath) await transfers.download(conn, path, filePath)
  })

  handle('fs:download-many',async(id:string,items:string[])=>{
    if(!Array.isArray(items)||!items.length||items.length>500)throw new Error('请选择 1–500 个项目')
    const conn=get(id)
    const names=items.map(path=>{assertPath(path,true);return localFileName(paths.basename(path))})
    const {filePaths,canceled}=await dialog.showOpenDialog(win!,{title:nativeText('下载 '+items.length+' 个项目到', 'Download ' + items.length + ' items to'),properties:['openDirectory','createDirectory']})
    if(canceled||!filePaths[0])return
    const choose=transferDecisions()
    await transferBatch(items,(_,i)=>names[i],(path,i)=>transfers.download(conn,path,join(filePaths[0],names[i]),choose))
  })

  handle('fs:relay', async (from: string, sourcePath: string, to: string, destPath: string) => {
    return transfers.relay(get(from), sourcePath, get(to), destPath)
  })
  handle('fs:speed-limit', (bytesPerSec: number) => {
    transfers.setSpeedLimit(Number(bytesPerSec) || 0)
    return transfers.getSpeedLimit()
  })
  handle('fs:sync-pick', async (id: string, remoteDir: string, direction: SyncDirection, excludes: string[], allowDelete?: boolean) => {
    const conn = get(id)
    assertPath(remoteDir)
    const { filePaths, canceled } = await dialog.showOpenDialog(win!, {
      title: nativeText('选择本地文件夹以预览同步 · ', 'Select a local folder to preview sync · ') + conn.host.name + ' · ' + remoteDir,
      properties: ['openDirectory'],
    })
    if (canceled || !filePaths[0]) return null
    return transfers.planSync(conn, filePaths[0], remoteDir, direction, excludes, { allowDelete: allowDelete === true })
  })
  handle('fs:sync-run', (id: string, ticket: string, listen?: boolean, confirmDelete?: boolean) => {
    const conn = get(id)
    const valid = () => !lock.locked && sessions.get(id) === conn
    return transfers.applySync(conn, ticket, listen === true ? async plan => {
      try { await watch.directory(conn, plan.localDir, plan.remoteDir, plan.watchable!, valid) }
      catch { throw Error('初始同步已完成，监听未开启。请检查文件内容及现有监听。') }
    } : undefined, { confirmDelete: confirmDelete === true })
  })
  handle('fs:watch-stop',(id:string)=>watch.stop(get(id)))
  handle('fs:drag-prepare',async(id:string,path:string)=>{
    const conn=get(id)
    return drag.prepare(await conn.files(),id,path,app.getPath('temp'),()=>!lock.locked&&sessions.get(id)===conn)
  })
  handle('fs:drag-begin',async(id:string,key:string)=>{
    const conn=get(id)
    const file=await drag.take(id,key)
    if(lock.locked||sessions.get(id)!==conn||!win||win.isDestroyed())throw Error('会话已结束')
    win.webContents.startDrag({file,icon:join(__dirname,'../dist/icon.png')})
  })
  handle('fs:watch-text',async(id:string,path:string)=>{
    const conn=get(id)
    assertPath(path,true)
    const {filePath,canceled}=await dialog.showSaveDialog(win!,{
      title:nativeText('新建编辑副本，保存修改后将自动回传', 'Create a copy for editing · Saved changes upload automatically'),defaultPath:join(app.getPath('downloads'),localFileName(paths.basename(path))+'.txt'),
      filters:[{name:nativeText('编辑副本', 'Working copy'),extensions:['txt']}],properties:['createDirectory','showOverwriteConfirmation']})
    if(canceled||!filePath)return false
    await watch.external(conn,path,filePath,()=>!lock.locked&&sessions.get(id)===conn)
    return true
  })
  listen('fs:pause', (id:string,value:boolean)=>transfers.pause(id,value))
  listen('fs:cancel', (id: string) => transfers.cancel(id))
  listen('fs:pause-all', (value:boolean)=>transfers.pauseAll(value))
  listen('fs:cancel-all', ()=>transfers.cancelAll())
  handle('fs:retry', (id:string) => transfers.retry(id))
  const undoSessions = new WeakMap<RemoteConnection, ConnectedUndoSession>()
  const toUndoSession = (conn: RemoteConnection): ConnectedUndoSession => {
    let wrapped = undoSessions.get(conn)
    if (!wrapped) {
      wrapped = {
        sessionId: conn.id,
        host: {
          hostId: conn.host.id,
          hostName: conn.host.name,
          target: target(conn.host),
          user: conn.host.user,
          get fingerprint() { return conn.verifiedHostKey?.fingerprint ?? '' },
          get algorithm() { return conn.verifiedHostKey?.algorithm ?? '' },
          production: conn.host.production === true,
        },
        isConnected: () => conn.connected && sessions.get(conn.id) === conn,
        files: () => conn.files(),
      }
      undoSessions.set(conn, wrapped)
    }
    return wrapped
  }
  const undoStore = new UndoStore({
    dir: join(app.getPath('userData'), 'undo-snapshots'),
    cipher,
  })
  let api!: AgentApiServer
  const undoManager = new UndoManager({
    store: undoStore,
    listSessions: () => [...sessions.values()].map(toUndoSession),
    getSession: sessionId => {
      const conn = sessions.get(sessionId)
      return conn ? toUndoSession(conn) : undefined
    },
    isLocked: () => lock.locked,
    requestApproval: requestHumanApproval,
    recordAudit: entry => api.recordExternalAudit(entry),
    updateAudit: (auditId, patch) => api.updateExternalAudit(auditId, patch),
    onRecordUpdated: backup => emit({ kind: 'ai-backup', backup }),
    redactToken: () => api.status.token,
  })
  const draftToUndo = new Map<string, string>()

  api = new AgentApiServer({
    configPath: join(app.getPath('userData'), 'ai-bridge.json'),
    auditPath: join(app.getPath('userData'), 'ai-audit.jsonl'),
    mcpScriptPath:app.isPackaged?join(dirname(process.execPath),'mcp-server.mjs'):resolve(__dirname,'../scripts/mcp-server.mjs'),
    listTunnels:async id=>{get(id);return tunnels.status(id)},
    connectHost:async hostId=>{
      const result=await requestRendererBridge<{sessionId?:string;waiting?:boolean;state?:string}>({kind:'connect_host',hostId})
      if(result.waiting)foreground()
      return result
    },
    getHosts: () => requestRendererBridge<Host[]>({ kind: 'hosts' }),
    getSessions: () => requestRendererBridge<AiSessionSummary[]>({ kind: 'sessions' }),
    getTerminalScreen: (sessionId, lines) => requestRendererBridge({ kind: 'screen', sessionId, lines }),
    performUiAction: action => requestRendererBridge({ kind: 'ui_action', action }),
    exec: (sessionId, command, timeoutMs) => get(sessionId).exec(command, timeoutMs),
    sendInput: async (sessionId, text, appendEnter) => {
      const conn = get(sessionId)
      conn.write(appendEnter ? text + '\r' : text)
    },
    metrics: sessionId => get(sessionId).metrics(),
    listFiles: async (sessionId, path) => (await get(sessionId).files()).list(path),
    readFile: async (sessionId, path) => (await get(sessionId).files()).read(path),
    changeFile: async (sessionId, action) => (await get(sessionId).files()).change(action),
    getFiles: sessionId => get(sessionId).files(),
    undoManager,
    getSessionHostName: sessionId => sessions.get(sessionId)?.host.name,
    requestApproval: requestHumanApproval,
    onStatus: status => emit({ kind: 'ai-status', status }),
    onAudit: entry => emit({ kind: 'ai-audit', entry }),
    onBackup: backup => emit({ kind: 'ai-backup', backup }),
  })
  agentApi = api

  const ready = lock.locked
    ? Promise.resolve()
    : Promise.all([api.loadSavedConfig(), undoManager.load()]).then(() => {})
  handle('fonts:list',systemFonts)
  handle('lock:status',()=>lock.status)
  handle('lock:configure',async(current:string,next:string,minutes:number)=>{
    if(typeof next!=='string')return false
    const success=await lock.change(current,next,minutes)
    reportLock()
    return success
  })
  listen('lock:now',lockNow)
  handle('lock:unlock',async(password:string)=>{
    if(!lock.locked||!await lock.change(password,undefined,0))return false
    await Promise.allSettled([api.loadSavedConfig(), undoManager.load()])
    reportLock()
    return true
  })
  const clients=new McpClients(app.getPath('home'),app.getPath('appData'))
  handle('ai:status',async()=>{await ready;return api.status})
  handle('ai:probe',()=>api.probe())
  handle('ai:clients',()=>clients.detect())
  handle('ai:write-clients',(ids:McpClientId[])=>clients.write(ids,api.status))

  handle('ai:enable', (enabled: boolean, port?: number) => api.setEnabled(Boolean(enabled), port))
  handle('ai:policy', (patch: Partial<AiPolicy>) => api.updatePolicy(patch))
  handle('ai:rotate', () => api.rotateToken())
  handle('ai:audit', async () => { await ready; return api.audit })
  handle('ai:clear-audit', () => { api.clearAudit() })
  handle('ai:record-audit', (input: { tool: string; summary: string; status: 'ok' | 'denied' | 'error'; durationMs?: number; sessionId?: string; undoReason?: string }) => {
    const conn = input.sessionId ? sessions.get(input.sessionId) : undefined
    return api.recordExternalAudit({
      method: 'AGENT',
      path: '/ai/tool',
      tool: input.tool,
      summary: input.summary,
      status: input.status,
      durationMs: input.durationMs,
      source: 'ai',
      sessionId: conn?.id,
      hostId: conn?.host.id,
      hostName: conn?.host.name,
      undoReason: input.undoReason,
    })
  })
  handle('ai:file-action', async (sessionId: string, action: FileAction) => {
    await ready
    const conn = get(sessionId)
    const started = Date.now()
    const detail = action.op === 'rename'
      ? `rename ${action.path} → ${action.target}`
      : action.op === 'chmod'
        ? `chmod ${action.mode.toString(8)} ${action.path}`
        : action.op === 'remove'
          ? `${action.recursive ? 'remove recursive=true' : 'remove'} ${action.path}`
          : `${action.op} ${action.path}`
    const audit = api.recordExternalAudit({
      method: 'AGENT',
      path: '/ai/file-action',
      tool: 'sftp_' + action.op,
      summary: detail,
      status: 'pending',
      source: 'ai',
      sessionId: conn.id,
      hostId: conn.host.id,
      hostName: conn.host.name,
      targetPath: action.path,
    })
    try {
      let record
      if (action.op === 'remove') {
        record = await undoManager.removeToTrash({
          sessionId,
          path: action.path,
          directory: action.directory,
          recursive: action.recursive === true,
          source: 'ai',
          auditId: audit.id,
        })
      } else if (action.op === 'mkdir' || action.op === 'rename' || action.op === 'chmod') {
        record = await undoManager.runFsMutation({
          sessionId,
          action,
          source: 'ai',
          auditId: audit.id,
        })
      } else {
        throw new Error('不支持的 AI 文件操作')
      }
      api.updateExternalAudit(audit.id, {
        status: 'ok',
        durationMs: Date.now() - started,
        backupId: record.id,
        undoKind: record.kind,
        targetPath: action.path,
      })
      return { ok: true, undoId: record.id, auditId: audit.id, ...(record.trashPath ? { trashPath: record.trashPath } : {}) }
    } catch (err) {
      api.updateExternalAudit(audit.id, {
        status: 'error',
        durationMs: Date.now() - started,
        detail: explain(err),
      })
      throw err
    }
  })
  handle('ai:backups', async () => { await ready; return undoManager.list() })
  handle('ai:restore-backup', async (backupId: string, sessionId?: string) => {
    await ready
    return undoManager.restore(backupId, { sessionId })
  })
  handle('ai:verify-undo', async (backupId: string, sessionId?: string) => {
    await ready
    return undoManager.verifyRecord(backupId, sessionId)
  })
  handle('ai:purge-trash', async (backupId: string, sessionId?: string) => {
    await ready
    return undoManager.purgeTrash(backupId, { sessionId })
  })
  handle('ai:undo-summary', async () => { await ready; return undoManager.summary() })
  handle('ai:undo-retention-preview', async (patch: Partial<UndoRetentionPolicy>) => {
    await ready
    return undoManager.previewRetention(patch)
  })
  handle('ai:undo-retention', async (patch: Partial<UndoRetentionPolicy>) => {
    await ready
    return undoManager.setRetention(patch)
  })
  handle('ai:undo-cleanup', async () => {
    await ready
    return undoManager.runCleanup()
  })
  listen('ai:approve', (id: string, approved: boolean) => {
    const fn = pendingApprovals.get(id)
    if (fn) { pendingApprovals.delete(id); fn(approved===true) }
  })
  listen('ai:bridge-reply', (requestId: string, payload: { ok: boolean; data?: unknown; error?: string }) => {
    const waiter = pendingBridge.get(requestId)
    if (!waiter) return
    pendingBridge.delete(requestId)
    if (payload.ok) waiter.resolve(payload.data)
    else waiter.reject(new Error(payload.error || '界面处理失败'))
  })
  const llm = new LlmService(join(app.getPath('userData'), 'llm-secrets.json'),cipher,
    async (provider,url,signal)=>await challenges.request({type:'legacy-provider',provider,url},signal)===true)
  llmService = llm
  handle('llm:discover',()=>discoverModels())
  handle('llm:has-keys', (ids: string[]) => llm.hasKeys(Array.isArray(ids) ? ids : []))
  handle('llm:set-key', (providerId: string, apiKey: string,baseUrl:string) => llm.setKey(providerId, apiKey,baseUrl))
  handle('llm:remove-key', (providerId: string) => llm.removeKey(providerId))
  handle('llm:models', (provider: Pick<LlmProviderConfig, 'id' | 'protocol' | 'baseUrl'>, inlineKey?: string) => llm.fetchModels(provider, inlineKey))
  handle('llm:read-text',async (id:string,path:string) => readAssistantFile(await get(id).files(),path,api.status.token))
  handle('llm:edit-preview',async (id:string,call:import('../src/core/llm-types').AgentToolCall) =>
    remoteEditStore(await get(id).files()).preview(call,api.status.token))
  handle('llm:edit-action',async (id:string,key:string,action:string) => {
    await ready
    const conn = get(id)
    const store = remoteEditStore(await conn.files())
    switch (action) {
      case 'discard': return store.discard(key)
      case 'commit': {
        const pending = store.peekPending(key)
        if (!pending) throw new Error('该修改预览已失效或不属于当前会话')
        const started = Date.now()
        const audit = api.recordExternalAudit({
          method: 'AGENT',
          path: '/ai/edit',
          tool: pending.created ? 'write_file' : 'edit_file',
          summary: pending.path,
          status: 'pending',
          source: 'ai',
          sessionId: conn.id,
          hostId: conn.host.id,
          hostName: conn.host.name,
          targetPath: pending.path,
        })
        try {
          let commitRev = ''
          const record = await undoManager.writeFileWithSnapshot({
            sessionId: id,
            path: pending.path,
            source: 'ai',
            auditId: audit.id,
            expectedRevision: pending.beforeRevision,
            performWrite: async () => {
              const committed = await store.commit(key)
              commitRev = committed.revision
            },
          })
          draftToUndo.set(key, record.id)
          if (draftToUndo.size > 64) draftToUndo.delete(draftToUndo.keys().next().value!)
          api.updateExternalAudit(audit.id, {
            status: 'ok',
            durationMs: Date.now() - started,
            backupId: record.id,
            undoKind: 'file-edit',
            targetPath: record.path,
          })
          return { path: record.path, created: record.created, revision: record.afterRevision ?? commitRev, undoId: record.id, auditId: audit.id }
        } catch (err) {
          api.updateExternalAudit(audit.id, {
            status: 'error',
            durationMs: Date.now() - started,
            detail: explain(err),
          })
          throw err
        }
      }
      case 'undo': {
        const undoId = draftToUndo.get(key) ?? key
        await undoManager.restore(undoId, { sessionId: id })
        return
      }
      default: throw new Error('不支持的文件操作')
    }
  })
  handle('llm:complete', (req: LlmCompletionRequest, requestId: string, streaming?: boolean) => {
    const recipient = win?.webContents
    return llm.complete(req, requestId, streaming === true ? text => {
      if (recipient && !recipient.isDestroyed() && recipient === win?.webContents && recipient.getURL() === home)
        recipient.send('llm:preview', requestId, text)
    } : undefined)
  })
  listen('llm:cancel', (requestId: string) => llm.cancel(requestId))
  handle('window:new', () => {
    if (windows.size >= 8) throw new Error('最多同时打开 8 个独立窗口')
    createWindow({ offset: windows.size * 28 })
    return windows.size
  })
  handle('window:tray', (enabled: boolean) => {
    minimizeToTray = enabled === true
    if (minimizeToTray && !tray && !process.env.CI) {
      try {
        tray = new Tray(join(__dirname, '../dist/icon.png'))
        tray.setToolTip('AstraShell')
        tray.on('click', () => foreground())
        updateTrayMenu()
      } catch { tray = null; minimizeToTray = false }
    } else if (!minimizeToTray && tray) {
      tray.destroy()
      tray = null
    }
    return minimizeToTray
  })
  const QUAKE_ACCEL = 'CommandOrControl+Shift+`'
  let quakeHotkey = false
  handle('window:quake', (enabled: boolean) => {
    const next = enabled === true
    if (!next) {
      if (quakeHotkey && !process.env.CI) { try { globalShortcut.unregister(QUAKE_ACCEL) } catch { /* ignore */ } }
      quakeHotkey = false
      return false
    }
    if (process.env.CI) {
      quakeHotkey = true
      return true
    }
    try {
      globalShortcut.unregister(QUAKE_ACCEL)
      quakeHotkey = globalShortcut.register(QUAKE_ACCEL, () => {
        if (!win || win.isDestroyed()) return
        if (win.isVisible() && win.isFocused()) win.hide()
        else foreground()
      })
    } catch { quakeHotkey = false }
    return quakeHotkey
  })
  listen('window:control', (action: string) => {
    if (!win) return
    if (action === 'minimize') win.minimize()
    if (action === 'maximize') {
      if (win.isMaximized()) win.unmaximize()
      else win.maximize()
    }
    if (action === 'close') win.close()
    if (action === 'confirm-close') { closing = true; win.close() }
  })
}
function persistAllWindows() {
  const multiLayout = join(app.getPath('userData'), 'windows-state.json')
  const records: WindowRecord[] = []
  for (const [id, w] of windows) {
    if (w.isDestroyed()) continue
    const b = w.getNormalBounds()
    records.push({ id, x: b.x, y: b.y, width: b.width, height: b.height, maximized: w.isMaximized() })
  }
  if (records.length) saveWindowSet(multiLayout, records)
}
function createWindow(opts?: { id?: string; state?: { x?: number; y?: number; width: number; height: number; maximized?: boolean }; offset?: number }) {
  closing = false
  const mac = process.platform === 'darwin'
  const layout=join(app.getPath('userData'),'window-state.json')
  const state=opts?.state ?? restoreWindow(layout,screen.getAllDisplays().map(d=>d.workArea))
  const shift = opts?.offset ?? 0
  const winId = opts?.id ?? randomUUID()
  const window = new BrowserWindow({
    width:state?.width??1480,height:state?.height??930,
    x:state?.x !== undefined ? state.x + shift : undefined,
    y:state?.y !== undefined ? state.y + shift : undefined,
    minWidth: 820, minHeight: 570, show: false,
    title: 'AstraShell', backgroundColor: '#21201E',
    titleBarStyle: 'hidden', frame: mac,
    ...(mac ? { trafficLightPosition: {x: 16, y: 22} } : {}),
    icon: join(__dirname, '../dist/icon.png'),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'), contextIsolation: true,
      sandbox: true, nodeIntegration: false, webSecurity: true, webviewTag: false,
      devTools: !app.isPackaged, spellcheck: false,
    },
  })
  windows.set(winId, window)
  win = window
  window.on('focus', () => { win = window })
  window.webContents.on('before-input-event',()=>lock.touch())
  window.webContents.on('before-mouse-event',()=>lock.touch())
  window.webContents.setWindowOpenHandler(() => ({action: 'deny'}))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.webContents.on('will-prevent-unload', () => {
    // A veto must not turn a later ordinary quit into an installation.
    pendingUpdate?.cancel()
    pendingUpdate = undefined
    window.show()
    window.focus()
  })
  window.webContents.on('render-process-gone', () => { if (windows.size <= 1) dropAll() })
  window.webContents.on('did-start-navigation', (_, __, inPlace, main) => {
    if (main && !inPlace && windows.size <= 1) dropAll()
  })
  window.on('maximize', () => emit({kind: 'maximize', maximized: true}))
  window.on('unmaximize', () => emit({kind: 'maximize', maximized: false}))
  window.on('close', event => {
    if (minimizeToTray && !closing && !pendingUpdate && tray && windows.size === 1) {
      event.preventDefault()
      window.hide()
      return
    }
    if (!closing && !pendingUpdate && windows.size === 1 && (sessions.size||localShells.size||preparing.size) && !window.webContents.isCrashed()) {
      event.preventDefault()
      emit({kind: 'request-close'})
      return
    }
    saveWindow(layout,window.getNormalBounds(),window.isMaximized())
    persistAllWindows()
  })
  window.on('closed', () => {
    windows.delete(winId)
    if (windows.size === 0) {
      dropAll()
      win = null
    } else if (win === window) {
      win = [...windows.values()].at(-1) ?? null
    }
  })
  window.once('ready-to-show', () => {if(state?.maximized)window.maximize();window.show()})
  void window.loadURL(home)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { win?.restore(); win?.focus() })
  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, respond) => respond(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([
      {role: 'appMenu'}, {role: 'editMenu'}, {role: 'windowMenu'},
    ]) : null)
    await lock.load()
    const timer=setInterval(()=>{if(lock.idle())lockNow()},5000)
    timer.unref()
    powerMonitor.on('lock-screen',lockNow)
    powerMonitor.on('suspend',lockNow)
    powerMonitor.on('resume', () => {
      emit({ kind: 'power-resume' })
      for (const conn of sessions.values()) void conn.probeLiveness()
    })
    registerIpc()
    const multiLayout = join(app.getPath('userData'), 'windows-state.json')
    const savedSet = restoreWindowSet(multiLayout, screen.getAllDisplays().map(d => d.workArea))
    if (savedSet.length > 0) {
      for (const rec of savedSet) createWindow({ id: rec.id, state: rec })
    } else {
      createWindow()
    }
    app.on('activate', () => { if (!win) createWindow() })
  })
  let stopping=false
  app.on('will-quit', event=>{
    if(stopping)return
    event.preventDefault()
    stopping=true
    try { globalShortcut.unregisterAll() } catch { /* ignore */ }
    if (tray) { tray.destroy(); tray = null }
    void Promise.allSettled([agentApi?.flushAudit(),agentApi?.stop(),logs.closeAll(),drag.clear()])
      .then(async () => {
        const update = pendingUpdate
        if (!update) return
        pendingUpdate = undefined
        try {
          await update.commit()
        } catch (error) {
          // All windows are closed. Keep manual recovery available even if CreateProcess fails.
          const invalid = error instanceof Error && error.message.includes('[UPDATE_UNVERIFIED]')
          const { response } = await dialog.showMessageBox({
            type: 'error', title: 'AstraShell',
            message: uiText(invalid ? 'update.unverified' : 'update.prepareFailed'),
            buttons: [uiText('settings.cancel'), uiText('update.open'), ...(invalid ? [] : [uiText('update.reveal')])],
            cancelId: 0, defaultId: 0, noLink: true,
          })
          if (response === 1) await shell.openExternal(releasePageUrl(undefined, update.version))
          if (response === 2) shell.showItemInFolder(update.setup)
        }
      // If cleanup resolves immediately, Electron is still processing the
      // prevented will-quit event and ignores a reentrant quit request.
      }).finally(() => { setImmediate(() => app.quit()) })
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
}
