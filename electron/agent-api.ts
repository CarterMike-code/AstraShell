import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { appendFile, rename, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dispatchMcp, protocolVersions, version, RequestError, rpcError, validateTool } from './mcp'
import { assertPath, type RemoteFiles } from './files'
import { isRemoteTrashPath, removalAction, removalPreview } from '../src/core/file-removal'
import { executeMoveToTrash, planMoveToTrash } from './remote-trash'
import type { UndoManager } from './undo-manager'
import { dirname,resolve } from 'node:path'
import type {
  AiApprovalRequest,
  AiAuditEntry,
  AiPolicy,
  AiSessionSummary,
  AiStatus,
  AiUiAction,
  ApprovalRecoverability,
} from '../src/core/ai-types'
import { defaultAiPolicy } from '../src/core/ai-types'
import { actionNeedsApproval, detectRisk, productionApprovalReason } from '../src/core/beginner'
import { redactForChat } from '../src/core/privacy'
import { FileBackupStore, sanitizeBackupSummary, type UndoRecordSummary } from '../src/core/file-backups'
import type { FileAction, Host, Metrics } from '../src/core/types'
import { errorMessage } from '../src/core/shared'

export interface ExecResult {
  stdout: string
  stderr: string
  exitCode: number | null
  signal?: string
  durationMs: number
}

export interface AgentHostDeps {
  configPath: string
  auditPath?: string
  mcpScriptPath?:string
  connectHost?:(id:string)=>Promise<unknown>
  listTunnels?:(id:string)=>Promise<unknown>
  getHosts: () => Promise<Host[]>
  getSessions: () => Promise<AiSessionSummary[]>
  getTerminalScreen: (sessionId: string, lines: number) => Promise<{ sessionId: string; lines: string[]; text: string }>
  performUiAction: (action: AiUiAction) => Promise<unknown>
  exec: (sessionId: string, command: string, timeoutMs: number) => Promise<ExecResult>
  sendInput: (sessionId: string, text: string, appendEnter: boolean) => Promise<void>
  metrics: (sessionId: string) => Promise<Metrics>
  listFiles: (sessionId: string, path: string) => Promise<unknown>
  readFile: (sessionId: string, path: string) => Promise<unknown>
  changeFile: (sessionId: string, action: FileAction) => Promise<void>
  getFiles?: (sessionId: string) => Promise<RemoteFiles>
  trashRemove?: (sessionId: string, action: Extract<FileAction, { op: 'remove' }>) => Promise<UndoRecordSummary | void>
  undoManager?: UndoManager
  getSessionHostName: (sessionId: string) => string | undefined
  requestApproval: (req: AiApprovalRequest) => Promise<boolean>
  onStatus: (status: AiStatus) => void
  onAudit: (entry: AiAuditEntry) => void
  onBackup?: (backup: UndoRecordSummary) => void
}

const DEFAULT_PORT = 17823
const MAX_BODY_BYTES = 2 * 1024 * 1024
const MAX_AUDIT_ITEMS = 200

const OPENAPI_SPEC = (endpoint: string) => ({
  openapi: '3.1.0',
  info: {
    title: 'AstraShell Local AI Control API',
    version,
    description: 'Loopback-only authenticated API allowing AI agents and MCP clients to inspect sessions, execute commands, manage SFTP files, and guide the AstraShell UI.',
  },
  servers: [{ url: endpoint }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
  },
  security: [{ bearerAuth: [] }],
  paths: {
    '/v1/health': { get: { summary: 'Health check' } },
    '/v1/hosts/connect':{post:{summary:'Connect a saved host'}},
    '/v1/sessions/{id}/processes':{get:{summary:'List processes'}},
    '/v1/sessions/{id}/ports':{get:{summary:'List local listeners'}},
    '/v1/sessions/{id}/tunnels':{get:{summary:'List tunnels'}},
    '/v1/status': { get: { summary: 'Bridge status and permission policy' } },
    '/v1/hosts': { get: { summary: 'List saved SSH hosts (no credentials)' } },
    '/v1/sessions': { get: { summary: 'List open terminal sessions' } },
    '/v1/sessions/{id}/metrics': { get: { summary: 'Fetch live system metrics for a session' } },
    '/v1/sessions/{id}/screen': { get: { summary: 'Read trailing lines of the terminal screen' } },
    '/v1/sessions/{id}/exec': { post: { summary: 'Execute a non-interactive SSH command' } },
    '/v1/sessions/{id}/send': { post: { summary: 'Send input to an interactive terminal tab' } },
    '/v1/sessions/{id}/files': { get: { summary: 'List remote directory entries' } },
    '/v1/sessions/{id}/file': {
      get: { summary: 'Read UTF-8 text file with revision hash' },
      put: { summary: 'Create or atomically write UTF-8 text file' },
    },
    '/v1/sessions/{id}/file-action': { post: { summary: 'mkdir, rename, or remove remote entry' } },
    '/v1/ui/action': { post: { summary: 'Control AstraShell desktop UI state' } },
    '/v1/audit': { get: { summary: 'Retrieve AI control audit entries' } },
    '/v1/events': { get: { summary: 'SSE stream of status, audit, and MCP notifications/progress events' } },
  },
})

function sendJson(res: ServerResponse, code: number, data: unknown) {
  const payload = JSON.stringify(data)
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(payload)
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += buf.length
    if (bytes > MAX_BODY_BYTES) throw new Error('请求体超过 2 MB 限制')
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { throw new Error('请求体不是有效的 JSON') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('请求体必须是 JSON 对象')
  }
  return parsed as Record<string, unknown>
}


function safePolicy(base:AiPolicy,patch:Partial<AiPolicy>){
  const result={...base}
  for(const key of Object.keys(base) as (keyof AiPolicy)[])if(typeof patch?.[key]==='boolean')result[key]=patch[key]
  return result
}
const routes=new Map(Object.entries({
  'GET /v1/status':'status','GET /v1/hosts':'list_hosts','GET /v1/sessions':'list_sessions',
  'POST /v1/ui/action':'ui_action','POST /v1/hosts/connect':'connect_host',
  'GET /v1/sessions/{id}/metrics':'get_metrics','GET /v1/sessions/{id}/screen':'get_terminal_screen',
  'GET /v1/sessions/{id}/processes':'list_processes','GET /v1/sessions/{id}/ports':'list_ports','GET /v1/sessions/{id}/tunnels':'list_tunnels',
  'POST /v1/sessions/{id}/exec':'exec_command','POST /v1/sessions/{id}/send':'send_terminal_input',
  'GET /v1/sessions/{id}/files':'list_files','GET /v1/sessions/{id}/file':'read_file',
  'PUT /v1/sessions/{id}/file':'write_file','POST /v1/sessions/{id}/file-action':'file_action',
}))

export class AgentApiServer {
  private server: Server | null = null
  private sseClients = new Set<ServerResponse>()
  private auditLog: AiAuditEntry[] = []
  private backups = new FileBackupStore()
  private policy: AiPolicy = { ...defaultAiPolicy }
  private token = ''
  private port = DEFAULT_PORT
  private enabled = false
  private error = ''
  private lastMcpClientName = ''

  private sanitizeClientName(raw: unknown): string | undefined {
    if (typeof raw !== 'string') return undefined
    // oxlint-disable-next-line no-control-regex -- Strip control bytes from untrusted MCP client display names.
    const clean = raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 48)
    return clean || undefined
  }

  private requestClientName(req: IncomingMessage): string | undefined {
    const header = req.headers['x-mcp-client'] ?? req.headers['x-client-name']
    const fromHeader = this.sanitizeClientName(Array.isArray(header) ? header[0] : header)
    return fromHeader ?? (this.lastMcpClientName || undefined)
  }

  constructor(private deps: AgentHostDeps) {
    this.token = randomBytes(24).toString('base64url')
  }


  private changes:Promise<unknown> = Promise.resolve()
  private serialize<T>(fn:()=>Promise<T>) {
    const next=this.changes.then(fn,fn)
    this.changes=next.catch(()=>{})
    return next
  }
  loadSavedConfig() {
    return this.serialize(async()=>{
      await this.loadPersistedAudit()
      let saved:Partial<AiStatus>&{autoStart?:boolean}
      try {saved=JSON.parse(await readFile(this.deps.configPath,'utf8'))}
      catch(e) {
        if((e as NodeJS.ErrnoException).code!=='ENOENT') this.error='无法读取本地接口配置，请检查文件。'
        return
      }
      if(!saved || typeof saved.token!=='string' || !/^[a-zA-Z0-9_-]{24,256}$/.test(saved.token)) return
      this.token=saved.token
      if(Number.isInteger(saved.port) && saved.port!>=1024 && saved.port!<=65535) this.port=saved.port!
      this.policy=safePolicy(this.policy,saved.policy??{})
      this.enabled=saved.enabled===true || (saved.enabled===undefined && saved.autoStart===true)
      if(this.enabled) {
        try{await this.start(this.port)}catch{ /* keep the saved port and show a retryable error */ }
      }else {this.emitStatus()}
    })
  }

  private auditWriteChain: Promise<void> = Promise.resolve()
  private auditLinesWritten = 0

  private async loadPersistedAudit() {
    if (!this.deps.auditPath) return
    try {
      const raw = await readFile(this.deps.auditPath, 'utf8')
      const lines = raw.split('\n').filter(Boolean)
      const byId = new Map<string, AiAuditEntry>()
      for (const line of lines.slice(-2000)) {
        try {
          const item = JSON.parse(line) as AiAuditEntry
          if (item && typeof item.id === 'string' && typeof item.tool === 'string' && typeof item.time === 'number') {
            byId.set(item.id, item)
          }
        } catch { /* ignore corrupted tail line */ }
      }
      this.auditLog = [...byId.values()].sort((a, b) => b.time - a.time).slice(0, MAX_AUDIT_ITEMS)
      this.auditLinesWritten = lines.length
    } catch { /* no persisted audit yet */ }
  }

  private persistAuditEntry(entry: AiAuditEntry) {
    const file = this.deps.auditPath
    if (!file) return
    const safe: AiAuditEntry = { ...entry, summary: redactForChat(entry.summary, this.token).slice(0, 240) }
    this.auditWriteChain = this.auditWriteChain.then(async () => {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      this.auditLinesWritten++
      if (this.auditLinesWritten > 2000) {
        const compact = this.auditLog.slice().reverse().map(x => JSON.stringify(x)).join('\n') + '\n'
        const tmp = file + '.' + randomUUID() + '.tmp'
        try {
          await writeFile(tmp, compact, { flag: 'wx', mode: 0o600 })
          await rename(tmp, file)
          this.auditLinesWritten = this.auditLog.length
        } finally { await rm(tmp, { force: true }).catch(() => {}) }
      } else {
        await appendFile(file, JSON.stringify(safe) + '\n', { mode: 0o600 })
      }
    }).catch(() => {})
  }

  flushAudit() { return this.auditWriteChain }

  get status(): AiStatus {
    const running = Boolean(this.server?.listening)
    return {
      enabled: this.enabled,
      running,
      port: this.port,
      endpoint: `http://127.0.0.1:${this.port}`,
      token: this.token,
      configPath: this.deps.configPath,
      mcpScriptPath: this.deps.mcpScriptPath??resolve('scripts/mcp-server.mjs'),
      policy: { ...this.policy },
      error: this.error || undefined,
      connectedClients: this.sseClients.size,
    }
  }

  get audit(): AiAuditEntry[] {
    return [...this.auditLog]
  }

  get fileBackups(): UndoRecordSummary[] {
    if (this.deps.undoManager) return this.deps.undoManager.list()
    return this.backups.list()
  }

  async restoreBackup(backupId: string, opts?: { sessionId?: string }) {
    if (this.deps.undoManager) {
      await this.deps.undoManager.restore(backupId, opts)
      return
    }
    const backup = this.backups.get(backupId)
    if (!backup) throw new Error('快照已失效或不属于当前连接，请重新核对文件')
    if (backup.status && backup.status !== 'available') {
      throw new Error(backup.reason || '该记录当前状态不可恢复')
    }
    const sessions = await this.deps.getSessions()
    const targetSession = sessions.find(s => s.id === backup.sessionId && s.state === 'connected')
    if (!targetSession) throw new Error('目标会话已断开，请重新连接原主机后再恢复')

    const audit = this.recordAudit({
      method: 'LOCAL',
      path: '/undo/restore',
      tool: 'undo_restore',
      summary: `恢复 ${backup.path}`,
      sessionId: targetSession.id,
      hostId: targetSession.hostId,
      hostName: targetSession.hostName,
      source: 'user',
      status: 'pending',
      backupId: backup.id,
      undoKind: backup.kind ?? 'file-edit',
      relatedAuditId: backup.auditId,
      targetPath: backup.path,
    })

    const approved = await this.deps.requestApproval({
      id: audit.id,
      sessionId: targetSession.id,
      hostName: targetSession.hostName,
      hostUser: targetSession.user,
      hostAddress: targetSession.address,
      production: targetSession.production === true,
      tool: 'undo_restore',
      command: `restore [id=${backup.id.slice(0, 8)}] ${backup.path}`,
      reason: productionApprovalReason(
        targetSession.production,
        backup.created
          ? `撤销新建文件：将 ${backup.path} 移入远程回收站`
          : `恢复 ${backup.path} 为修改前的版本（核对版本一致性）`,
      ) || `恢复 ${backup.path}`,
      risk: targetSession.production ? 'danger' : 'caution',
      source: 'user',
      recoverability: backup.created ? 'trash' : 'irreversible',
      createdAt: Date.now(),
    })
    if (!approved) {
      this.updateAudit(audit.id, { status: 'denied', durationMs: Date.now() - audit.time })
      throw new Error('恢复操作未获用户批准')
    }

    try {
      if (backup.created) {
        if (this.deps.trashRemove) {
          await this.deps.trashRemove(backup.sessionId, { op: 'remove', path: backup.path, directory: false, recursive: false })
        } else if (this.deps.getFiles) {
          const fs = await this.deps.getFiles(backup.sessionId)
          const plan = await planMoveToTrash(fs, backup.path, { directory: false, recursive: false })
          await executeMoveToTrash(fs, backup.path, plan)
        } else {
          throw new Error('缺少远程回收站能力，拒绝永久删除新建文件')
        }
      } else {
        const current = await this.deps.readFile(backup.sessionId, backup.path) as { revision?: string }
        if (backup.afterRevision && current?.revision !== backup.afterRevision) {
          throw new Error('远端文件在操作后已被修改，已停止恢复以防覆盖后续变更')
        }
        await this.deps.changeFile(backup.sessionId, {
          op: 'write',
          path: backup.path,
          text: backup.beforeText ?? '',
          revision: backup.afterRevision ?? current?.revision,
        })
      }
      this.backups.update(backupId, { status: 'restored', restoreAuditId: audit.id })
      this.backups.remove(backupId)
      this.updateAudit(audit.id, { status: 'ok', durationMs: Date.now() - audit.time })
    } catch (err) {
      this.updateAudit(audit.id, { status: 'error', detail: errorMessage(err), durationMs: Date.now() - audit.time })
      throw err
    }
  }

  /** Record an authoritative main-process audit entry (e.g. built-in AI or restore actions). */
  recordExternalAudit(entry: Omit<AiAuditEntry, 'id' | 'time'>): AiAuditEntry {
    return this.recordAudit(entry)
  }

  /** Update an existing audit entry persisted in ai-audit.jsonl. */
  updateExternalAudit(id: string, patch: Partial<AiAuditEntry>) {
    this.updateAudit(id, patch)
  }

  clearAudit() {
    this.auditLog = []
    this.auditLinesWritten = 0
    if (this.deps.auditPath) {
      const file = this.deps.auditPath
      this.auditWriteChain = this.auditWriteChain.then(() => rm(file, { force: true })).catch(() => {})
    }
  }

  private broadcast(event: string, data: unknown) {
    if (!this.sseClients.size) return
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const res of this.sseClients) {
      if (res.destroyed || res.writableEnded) {
        this.sseClients.delete(res)
        continue
      }
      res.write(frame)
    }
  }

  private recordAudit(entry: Omit<AiAuditEntry, 'id' | 'time'>): AiAuditEntry {
    const full: AiAuditEntry = { id: randomUUID(), time: Date.now(), ...entry, summary: redactForChat(entry.summary, this.token).slice(0, 240) }
    this.auditLog = [full, ...this.auditLog].slice(0, MAX_AUDIT_ITEMS)
    this.persistAuditEntry(full)
    this.deps.onAudit(full)
    this.broadcast('audit', full)
    return full
  }

  private updateAudit(id: string, patch: Partial<AiAuditEntry>) {
    const idx = this.auditLog.findIndex(item => item.id === id)
    if (idx < 0) return
    const updated = { ...this.auditLog[idx], ...patch }
    this.auditLog[idx] = updated
    this.persistAuditEntry(updated)
    this.deps.onAudit(updated)
    this.broadcast('audit', updated)
  }


  private async persistConfig() {
    const file=this.deps.configPath
    await mkdir(dirname(file), { recursive: true, mode:0o700 })
    const {enabled,running,port,endpoint,token,policy}=this.status
    const tmp=file+'.'+randomUUID()+'.tmp'
    try {
      await writeFile(tmp,JSON.stringify({version:2,enabled,autoStart:enabled,running,port,endpoint,token,policy},null,2),{flag:'wx',mode:0o600})
      await rename(tmp,file)
    } finally {await rm(tmp,{force:true}).catch(()=>{})}
  }
  private emitStatus() {
    const s=this.status
    this.deps.onStatus(s)
    this.broadcast('status',{running:s.running,port:s.port,policy:s.policy,connectedClients:s.connectedClients})
  }
  private async start(port:number) {
    this.error=''
    try {
      if(this.server && port!==this.port)await this.closeServer()
      if(!this.server)await this.listen(port)
      this.enabled=true
      await this.persistConfig()
    }catch(e) {
      await this.closeServer()
      this.error=(e as NodeJS.ErrnoException).code==='EADDRINUSE'?'端口被占用，请关闭占用程序或更换端口':'本机接口启动失败，请检查端口和配置目录'
      throw new Error(this.error)
    }finally{this.emitStatus()}
    return this.status
  }
  setEnabled(next:boolean, requestedPort?:number) {
    return this.serialize(async()=>{
      if(next) {
        const port=requestedPort??this.port
        if(!Number.isInteger(port)||port!==0&&(port<1024||port>65535))throw new Error('端口应为 1024–65535')
        return this.start(port)
      }
      this.enabled=false
      this.error=''
      await this.closeServer()
      await this.persistConfig()
      this.emitStatus()
      return this.status
    })
  }
  updatePolicy(patch:Partial<AiPolicy>) {
    return this.serialize(async()=>{
      const previous=this.policy
      this.policy=safePolicy(previous,patch)
      try{await this.persistConfig()}catch(e){this.policy=previous;throw e}
      this.emitStatus()
      return this.status
    })
  }
  rotateToken(){
    return this.serialize(async()=>{
      const previous=this.token
      this.token=randomBytes(24).toString('base64url')
      this.endStreams()
      try{await this.persistConfig()}catch(e){this.token=previous;throw e}
      this.recordAudit({method:'LOCAL',path:'/token/rotate',tool:'rotate_token',summary:'已更新访问令牌',status:'ok'})
      this.emitStatus()
      return this.status
    })
  }
  private listen(port:number) {
    return new Promise<void>((resolve,reject)=>{
      const server=createServer((req,res)=>{
        void this.handleRequest(req,res).catch(()=>{if(!res.headersSent)sendJson(res,500,{error:'请求处理失败'});else res.end()})
      })
      server.on('error',reject)
      server.listen(port,'127.0.0.1',()=>{
        const addr=server.address()
        if(addr && typeof addr!=='string') this.port=addr.port
        this.server=server
        resolve()
      })
    })
  }
  private endStreams(){
    for(const res of this.sseClients)res.end()
    this.sseClients.clear()
  }
  private async closeServer(){
    this.endStreams()
    const server=this.server
    this.server=null
    if(server)await new Promise<void>(done=>{server.close(()=>done());server.closeAllConnections()})
  }
  // App shutdown is different from explicitly switching the service off.
  stop(){
    return this.serialize(async()=>{
      const wasRunning=!!this.server
      await this.closeServer()
      if(wasRunning || this.enabled)await this.persistConfig()
      this.emitStatus()
    })
  }
  private isAuthorized(req:IncomingMessage){
    const key=req.headers['x-api-key']
    const value=req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1]??(typeof key==='string'?key:'')
    const provided=Buffer.from(value.trim())
    const expected=Buffer.from(this.token)
    return provided.length===expected.length && timingSafeEqual(provided,expected)
  }

  async probe() {
    if(!this.server?.listening)throw new Error('请先开启 MCP')
    const start=performance.now()
    const request=async(method:string,id:number|undefined,params:object)=>{
      const response=await fetch(this.status.endpoint+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+this.token,'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':protocolVersions[0]},redirect:'error',signal:AbortSignal.timeout(5000),body:JSON.stringify({jsonrpc:'2.0',method,id,params})})
      if(!response.ok)throw new Error('MCP 请求失败')
      if(id===undefined){
        if(response.status!==202)throw new Error('MCP 初始化通知未被接受')
        return {}
      }
      const reply=await response.json() as {result?:{tools?:unknown[];protocolVersion?:string}}
      if(!reply.result)throw new Error('MCP 响应无效')
      return reply.result
    }
    const init=await request('initialize',1,{protocolVersion:protocolVersions[0],capabilities:{},clientInfo:{name:'AstraShell',version}})
    if(!init.protocolVersion)throw new Error('初始化失败')
    await request('notifications/initialized',undefined,{})
    const result=await request('tools/list',2,{})
    if(!result.tools)throw new Error('无法获取工具')
    return {count:result.tools.length,ms:Math.ceil(performance.now()-start)}
  }

  private async session(query?:string) {
    const connected=(await this.deps.getSessions()).filter(s=>s.state==='connected')
    if(!query) {
      const active=connected.find(s=>s.active)
      if(!active)throw new RequestError('请先在 AstraShell 中选中已连接的会话，或明确指定 sessionId',404)
      return active
    }
    const id=connected.find(s=>s.id===query)
    if(id)return id
    const q=query.trim().toLowerCase()
    const fields=(s:AiSessionSummary)=>[s.hostName,s.user+'@'+s.address,s.address].map(v=>v.toLowerCase())
    const exact=connected.filter(s=>fields(s).includes(q))
    const matches=exact.length?exact:connected.filter(s=>fields(s).some(v=>v.includes(q)))
    if(matches.length!==1)throw new RequestError(matches.length?'匹配多个会话，请指定唯一 sessionId':'找不到已连接会话',404)
    return matches[0]
  }
  private async call(name:string, args:Record<string,unknown>, method:string, path:string, authorized:()=>boolean, clientName?:string) {
    const spec=validateTool(name,args)
    const tool=name.slice('astrashell_'.length)
    const entry=this.recordAudit({method,path,tool,summary:spec.description.split('。')[0],status:'pending',source:'mcp'})
    const guard=(key?:keyof AiPolicy)=>{
      if(!authorized() || key && !this.policy[key])throw new RequestError('未授权此操作，请在 AstraShell 的 MCP 权限中检查设置',403)
    }
    const task=async()=>{
      guard()
      if(tool==='status') {
        const {running,port,endpoint,policy,connectedClients}=this.status
        return {running,port,endpoint,policy,connectedClients,version}
      }
      if(tool==='list_hosts')return {hosts:(await this.deps.getHosts()).map(({id,name,address,user,port,group,os,auth})=>({id,name,address,user,port,group,os,auth}))}
      if(tool==='list_sessions')return {sessions:await this.deps.getSessions()}
      if(tool==='connect_host') {
        guard('allowUiControl')
        const query=String(args.hostId??args.hostName)
        const hosts=(await this.deps.getHosts()).filter(h=>!h.demo)
        const matches=args.hostId!==undefined
          ? hosts.filter(h=>h.id===query)
          : hosts.filter(h=>h.name.toLowerCase()===query.trim().toLowerCase())
        if(matches.length!==1||!this.deps.connectHost)throw new RequestError('找不到唯一的已保存主机，请检查 hostId')
        guard('allowUiControl')
        return this.deps.connectHost(matches[0].id)
      }
      if(tool==='ui_action') {
        guard('allowUiControl')
        const action={...args} as unknown as AiUiAction
        if(action.sessionId || ['activate_session','navigate_dir'].includes(action.action))action.sessionId=(await this.session(action.sessionId)).id
        if(action.path) assertPath(action.path)
        guard('allowUiControl')
        return {ok:true,result:await this.deps.performUiAction(action)}
      }
      const session=await this.session(args.sessionId as string|undefined)
      const id=session.id
      this.updateAudit(entry.id,{sessionId:id,hostId:session.hostId,hostName:session.hostName,source:'mcp'})
      guard()
      const confirm=async(command:string,reason:string,risk:'safe'|'caution'|'danger'='caution',recoverability:ApprovalRecoverability='irreversible')=>{
        const approved=await this.deps.requestApproval({
          id:entry.id,sessionId:id,hostName:session.hostName,hostUser:session.user,hostAddress:session.address,
          production:session.production===true,tool,command,reason:productionApprovalReason(session.production, reason) || reason,
          risk,source:'mcp',...(clientName ? { clientName } : {}),recoverability,createdAt:Date.now(),
        })
        if(!approved)throw new RequestError('操作未获用户确认',403)
      }
      switch(tool){
        case 'get_metrics':return this.deps.metrics(id)
        case 'get_terminal_screen':return this.deps.getTerminalScreen(id,Number(args.lines??80))
        case 'list_processes':return this.deps.exec(id,'ps -eo pid,ppid,user,pcpu,pmem,comm --sort=-pcpu | head -n 101',12000)
        case 'list_ports':return this.deps.exec(id,'if command -v ss >/dev/null 2>&1; then ss -lntu; else netstat -lntu; fi',12000)
        case 'list_tunnels':return {tunnels:await this.deps.listTunnels?.(id)??[]}
        case 'exec_command':
        case 'send_terminal_input':{
          const interactive=tool==='send_terminal_input'
          const key=interactive?'allowTerminalInput':'allowExec'
          guard(key)
          const command=String(interactive?args.text:args.command)
          const risk=detectRisk(command)
          const needsConfirm=actionNeedsApproval({
            risk:risk.level, production:session.production===true, source:'mcp', interactive,
            requireConfirmDangerous:this.policy.requireConfirmDangerous,
          // oxlint-disable-next-line no-control-regex -- Interactive input with control bytes requires confirmation.
          }) || (interactive && /[\x00-\x1f\x7f]/.test(command))
          if(needsConfirm)await confirm(command,risk.reason||'终端输入可能改变系统状态',risk.level,'irreversible')
          guard(key)
          if(!interactive)return this.deps.exec(id,command,Number(args.timeoutMs??30000))
          await this.deps.sendInput(id,command,args.appendEnter!==false)
          return {ok:true}
        }
        case 'list_files':{
          const dir=String(args.path??(session.path||'.'))
          if(dir!=='.'){
            assertPath(dir)
            if(isRemoteTrashPath(dir))throw new RequestError('禁止访问远程回收站隔离目录',403)
          }
          return this.deps.listFiles(id,dir)
        }
        case 'read_file':{
          const remote=String(args.path)
          assertPath(remote,true)
          if(isRemoteTrashPath(remote))throw new RequestError('禁止访问远程回收站隔离目录',403)
          return this.deps.readFile(id,remote)
        }
        case 'file_action':
        case 'write_file':{
          guard('allowFileWrite')
          const remote=String(args.path)
          assertPath(remote,true)
          if(isRemoteTrashPath(remote))throw new RequestError('禁止通过常规文件操作修改或访问远程回收站',403)
          let action:FileAction
          if(tool==='write_file') action={op:'write',path:remote,text:String(args.text),revision:args.revision as string|undefined}
          else if(args.op==='rename') {
            const targetPath=String(args.target)
            assertPath(targetPath,true)
            if(isRemoteTrashPath(targetPath))throw new RequestError('禁止通过重命名操作访问远程回收站',403)
            action={op:'rename',path:remote,target:targetPath}
          }
          else if(args.op==='remove')action=removalAction(remote,args)
          else if(args.op==='chmod')action={op:'chmod',path:remote,mode:Number(args.mode)}
          else action={op:'mkdir',path:remote}
          const detail=action.op==='rename'?' → '+action.target:action.op==='chmod'?' '+action.mode.toString(8):action.op==='write'?' · '+Buffer.byteLength(action.text)+' B':''
          if (action.op === 'remove') {
            const preview = removalPreview(action)
            await confirm(preview.detail, preview.reason, 'danger', 'trash')
          } else {
            await confirm(action.op+' '+remote+detail,'外部 Agent 申请更改远端文件','caution','snapshot')
          }
          guard('allowFileWrite')
          if (this.deps.undoManager) {
            let record: UndoRecordSummary
            if (action.op === 'write') {
              record = await this.deps.undoManager.writeFileWithSnapshot({
                sessionId: id,
                path: remote,
                source: 'mcp',
                auditId: entry.id,
                expectedRevision: action.revision,
                performWrite: async fs => { await fs.change(action) },
              })
            } else if (action.op === 'remove') {
              record = await this.deps.undoManager.removeToTrash({
                sessionId: id,
                path: remote,
                directory: action.directory,
                recursive: action.recursive === true,
                source: 'mcp',
                auditId: entry.id,
              })
            } else {
              record = await this.deps.undoManager.runFsMutation({
                sessionId: id,
                action,
                source: 'mcp',
                auditId: entry.id,
              })
            }
            this.updateAudit(entry.id, { summary: `${action.op} ${remote}`, backupId: record.id, undoKind: record.kind, targetPath: remote })
            this.deps.onBackup?.(record)
            return { ok: true, undoId: record.id, ...(record.trashPath ? { trashPath: record.trashPath } : {}) }
          }

          // Fallback path for lightweight unit tests without UndoManager:
          // Still strictly enforces remote trash for remove and ENOENT-only create detection for write.
          if (action.op === 'remove') {
            if (this.deps.trashRemove) {
              const record = await this.deps.trashRemove(id, action)
              if (record) {
                const safe = sanitizeBackupSummary(record)
                this.backups.capture(safe)
                this.updateAudit(entry.id, { backupId: safe.id, undoKind: 'trash', targetPath: remote })
                this.deps.onBackup?.(safe)
                return { ok: true, undoId: safe.id, ...(safe.trashPath ? { trashPath: safe.trashPath } : {}) }
              }
              return { ok: true }
            }
            if (this.deps.getFiles) {
              const fs = await this.deps.getFiles(id)
              const plan = await planMoveToTrash(fs, remote, { directory: action.directory, recursive: action.recursive === true })
              await executeMoveToTrash(fs, remote, plan)
              const record = this.backups.capture({
                auditId: entry.id,
                kind: 'trash',
                status: 'available',
                sessionId: id,
                hostName: session.hostName,
                path: remote,
                created: false,
                trashDir: plan.trashDir,
                trashPath: plan.trashPath,
                entryType: plan.entryType,
                recursive: action.recursive === true,
                itemCount: plan.itemCount,
                linkTarget: plan.linkTarget,
                source: 'mcp',
              })
              this.updateAudit(entry.id, { backupId: record.id, undoKind: 'trash', targetPath: remote })
              this.deps.onBackup?.(record)
              return { ok: true, undoId: record.id, trashPath: plan.trashPath }
            }
            throw new Error('远程回收站不可用，拒绝回退为永久删除')
          }

          if (action.op === 'write') {
            let beforeText: string | undefined
            let beforeRevision: string | undefined
            let created = false
            try {
              const current = await this.deps.readFile(id, remote) as { text?: string; revision?: string }
              if (typeof current?.text === 'string') {
                beforeText = current.text
                beforeRevision = current.revision
                created = false
              } else {
                throw new Error('无法读取原文件内容，已中止写入')
              }
            } catch (err) {
              if ((err as { code?: unknown })?.code === 2 || /^(文件或目录不存在|missing|No such file)$/i.test(errorMessage(err))) {
                created = true
              } else {
                throw err
              }
            }
            const prepared = this.backups.capture({
              auditId: entry.id,
              kind: 'file-edit',
              status: 'preparing',
              sessionId: id,
              hostName: session.hostName,
              path: remote,
              created,
              beforeText,
              beforeRevision,
              source: 'mcp',
            })
            try {
              await this.deps.changeFile(id, action)
            } catch (err) {
              this.backups.remove(prepared.id)
              throw err
            }
            let afterRevision: string | undefined
            try {
              const after = await this.deps.readFile(id, remote) as { revision?: string }
              afterRevision = after?.revision
            } catch { /* keep revision undefined if stub doesn't track revisions */ }
            const ready = this.backups.update(prepared.id, { status: 'available', afterRevision }) ?? prepared
            this.updateAudit(entry.id, { backupId: ready.id, undoKind: 'file-edit', targetPath: remote })
            this.deps.onBackup?.(ready)
            return { ok: true, undoId: ready.id }
          }

          await this.deps.changeFile(id, action)
          return { ok: true }
        }
        default:throw new RequestError('不支持的工具')
      }
    }
    try{
      const result=await task()
      this.updateAudit(entry.id,{status:'ok',durationMs:Date.now()-entry.time})
      return result
    }catch(e){
      this.updateAudit(entry.id,{status:e instanceof RequestError && e.status===403?'denied':'error',durationMs:Date.now()-entry.time})
      throw e
    }
  }

  private async handleRequest(req:IncomingMessage,res:ServerResponse) {
    if(req.headers.origin!==undefined)return sendJson(res,403,{error:'禁止跨源浏览器访问本机接口'})
    if(!this.isAuthorized(req))return sendJson(res,401,{error:'请提供有效的 Bearer 或 X-API-Key'})
    const current=this.token
    const server=this.server
    const authorized=()=>this.token===current && !!server?.listening && this.server===server && !res.destroyed
    const method=req.method||'GET'
    const url=new URL(req.url||'/',this.status.endpoint)
    const path=url.pathname
    try {
      const clientName = this.requestClientName(req)
      if(path==='/mcp') {
        if(method!=='POST'){res.setHeader('Allow','POST');return sendJson(res,405,{error:'请使用 POST'})}
        const header=req.headers['mcp-protocol-version']
        if(header!==undefined && !protocolVersions.includes(String(header)))return sendJson(res,400,rpcError(null,-32600,'Unsupported protocol version'))
        let body
        try{body=await readJsonBody(req)}catch(e){return sendJson(res,400,rpcError(null,-32700,errorMessage(e)))}
        const response=await dispatchMcp(
          body,
          (tool,args)=>this.call(tool,args,method,path,authorized,clientName ?? (this.lastMcpClientName || undefined)),
          note => this.broadcast('progress', note),
          name => {
            const clean = this.sanitizeClientName(name)
            if (clean) this.lastMcpClientName = clean
          },
        )
        if(!response){res.writeHead(202,{'Cache-Control':'no-store'});res.end();return}
        return sendJson(res,200,response)
      }
      if(method==='GET' && path==='/v1/health')return sendJson(res,200,{ok:true,service:'AstraShell',version,running:true})
      if(method==='GET' && path==='/v1/openapi.json')return sendJson(res,200,OPENAPI_SPEC(this.status.endpoint))
      if(method==='GET' && path==='/v1/audit')return sendJson(res,200,{items:this.audit})
      if(method==='GET' && path==='/v1/events') {
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform',Connection:'keep-alive','X-Content-Type-Options':'nosniff'})
        res.write(`event: hello\ndata: ${JSON.stringify({running:true,port:this.port,policy:this.policy})}\n\n`)
        this.sseClients.add(res)
        this.emitStatus()
        res.once('close',()=>{this.sseClients.delete(res);this.emitStatus()})
        return
      }
      const match=path.match(/^\/v1\/sessions\/([^/]+)\/([a-z-]+)$/)
      const pattern=match?'/v1/sessions/{id}/'+match[2]:path
      const route=routes.get(method+' '+pattern)
      if(!route)return sendJson(res,404,{error:'接口不存在'})
      const args=method==='GET'?Object.fromEntries(url.searchParams):await readJsonBody(req)
      if(match)args.sessionId=decodeURIComponent(match[1])
      if(method==='GET' && args.lines!==undefined)args.lines=Number(args.lines)
      const result=await this.call('astrashell_'+route,args,method,pattern,authorized,clientName)
      sendJson(res,200,result)
    } catch(e){sendJson(res,e instanceof RequestError?e.status:400,{error:errorMessage(e)})}
  }
}
