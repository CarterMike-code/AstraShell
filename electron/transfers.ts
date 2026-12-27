import { constants, createReadStream, createWriteStream, type Stats as LocalStats } from 'node:fs'
import type { Stats } from 'ssh2'
import { utimes, readdir, stat, lstat, realpath, rm, rename, mkdir, link, copyFile, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve, posix } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { pipelinedRead } from './transfer-pool'
import { verifyRemoteFolder, planDirectory, resolveSyncItem, resolveSyncDelete, type SyncPlan } from './directory-sync'
import type { SyncDirection, Transfer } from '../src/core/types'
import { paths, validName } from '../src/core/shared'
import { Bandwidth } from './bandwidth'
import { assertPath, sftpCall, type RemoteFiles } from './files'
import { explain, type RemoteConnection } from './connection'

interface ResumeMeta { total: number; mtime: number }
async function readMeta(file: string): Promise<ResumeMeta | undefined> {
  try { return JSON.parse(await readFile(file, 'utf8')) as ResumeMeta } catch { return undefined }
}

type Decision = 'overwrite' | 'both' | 'skip'
export type CollisionHandler = (path:string, directory:boolean, canReplace:boolean, signal?:AbortSignal) => Promise<Decision>
export function batchConflicts(choose: (path:string, directory:boolean, canReplace:boolean, signal?:AbortSignal) => Promise<{action:Decision; all:boolean}>):CollisionHandler {
  // Merging directories never implies consent to replace the files they contain.
  const decisions=new Map<boolean,Decision>()
  let tail=Promise.resolve()
  const decide:CollisionHandler=async(path, directory, canReplace, signal) => {
    signal?.throwIfAborted()
    const saved=decisions.get(directory)
    if (saved && (saved !== 'overwrite' || canReplace)) return saved
    const result = await choose(path, directory, canReplace, signal)
    signal?.throwIfAborted()
    if (result.all) decisions.set(directory,result.action)
    return result.action
  }
  return (...args) => {
    const answer=tail.then(()=>decide(...args))
    tail=answer.then(()=>{},()=>{})
    return answer
  }
}

// The SFTP name is a POSIX path. Only 'meta' and a download scratch file ever touch local fs.
export function resumePaths(dir:string, host:RemoteConnection['host'], remote:string, local:string, direction:'up'|'down', size:number, mtime:number) {
  const hash = createHash('sha256').update(JSON.stringify([direction,host.user,host.address,host.port,remote,resolve(local),size,mtime])).digest('hex')
  const name = '.astra-' + hash.slice(0,32) + '.part'
  return {meta:join(dir,hash+'.meta'), tmp:direction === 'up' ? paths.join(paths.parent(remote),name) : join(dirname(local),name)}
}
export function relayResumePaths(dir:string, source:RemoteConnection['host'], srcPath:string, target:RemoteConnection['host'], destPath:string, size:number, mtime:number) {
  const hash = createHash('sha256').update(JSON.stringify(['relay',source.user,source.address,source.port,srcPath,target.user,target.address,target.port,destPath,size,mtime])).digest('hex')
  const name = '.astra-' + hash.slice(0,32) + '.part'
  return {meta:join(dir,hash+'.meta'), tmp:paths.join(paths.parent(destPath),name)}
}

async function remoteStat(fs:RemoteFiles, path:string) {
  try {return await fs.stat(path)} catch(e) {if((e as {code?:number}).code !== 2) throw e}
}
async function localStat(path:string) {
  try {return await lstat(path)} catch(e) {if((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e}
}
export function localFileName(value:string) {
  const name = value.replace(/[\\:*?"<>|\u202a-\u202e]/g,'_').replace(/[. ]+$/g,'')
  if (!validName(name) || /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i.test(name)) throw new Error('无法在本机保存此文件名')
  return name
}
type Destination<T> = {path:string;original?:T}
async function destination<T extends {isDirectory():boolean;isFile():boolean}>(
  path:string, directory:boolean, inspect:(value:string)=>Promise<T|undefined>,
  suffix:(value:string)=>string, choose?:CollisionHandler, signal?:AbortSignal,
):Promise<Destination<T>|undefined>{
  const original=await inspect(path)
  if(!original)return {path}
  if(!choose)throw new Error('同名文件或目录已存在，请更换名称')
  const compatible=directory?original.isDirectory():original.isFile()
  const action=await choose(path,directory,compatible,signal)
  signal?.throwIfAborted()
  if(action==='skip')return
  if(action==='overwrite' && compatible)return {path,original}
  if(action!=='both')throw new Error('不能覆盖其他类型的文件')
  const ext=directory?'':suffix(path)
  const base=path.slice(0,path.length-ext.length)
  for(let i=1;i<=1000;i++){
    const candidate=base+' ('+i+')'+ext
    if(!await inspect(candidate))return {path:candidate}
  }
  throw new Error('同名文件过多，请手动改名')
}
function choosePath(fs:RemoteFiles,path:string,directory:boolean,choose?:CollisionHandler,signal?:AbortSignal){
  return destination(path,directory,p=>remoteStat(fs,p),posix.extname,choose,signal)
}
async function localDirectory(dest:Destination<LocalStats>){
  if(!dest.original)await mkdir(dest.path)
  const current=await lstat(dest.path)
  if(!current.isDirectory() || (dest.original && (dest.original.dev!==current.dev||dest.original.ino!==current.ino)))throw new Error('目标文件夹已改变，下载已停止')
  return {path:dest.path,canonical:await realpath(dest.path)}
}
async function publishDownload(tmp:string,local:string,original?:LocalStats){
  if(original){
    const current=await lstat(local)
    if(!current.isFile()||current.dev!==original.dev||current.ino!==original.ino||current.size!==original.size||current.mtimeMs!==original.mtimeMs||current.ctimeMs!==original.ctimeMs){
      throw new Error('目标文件已改变，未覆盖原文件')
    }
    await rename(tmp,local)
  } else {
    // Publish without replacing a file that appeared after the destination was chosen.
    try { await link(tmp,local) }
    catch(e){
      if(!['ENOTSUP','EOPNOTSUPP','EPERM','ENOSYS','EXDEV'].includes((e as NodeJS.ErrnoException).code??''))throw e
      await copyFile(tmp,local,constants.COPYFILE_EXCL)
    }
    await rm(tmp,{force:true})
  }
}
type Meter = (offset?:number) => Transform
const interrupted = Symbol('session interrupted')
/** Walk a local directory without following symlinks (prevents loops and escapes). */
async function walkLocal(root: string, rel = '', out: { rel: string; size: number }[] = []): Promise<{ rel: string; size: number }[]> {
  const entries = await readdir(join(root, rel), { withFileTypes: true })
  for (const entry of entries) {
    const childRel = rel ? rel + '/' + entry.name : entry.name
    if (!validName(entry.name)) continue
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) { out.push({ rel: childRel + '/', size: 0 }); await walkLocal(root, childRel, out) }
    else if (entry.isFile()) { const info = await stat(join(root, childRel)); out.push({ rel: childRel, size: info.size }) }
  }
  return out
}
async function walkRemote(connection: RemoteConnection, root: string, rel = '', out: { rel: string; size: number; mtime: number }[] = []): Promise<{ rel: string; size: number; mtime: number }[]> {
  const fs = await connection.files()
  if(rel.split('/').length>64 || out.length>100000)throw new Error('远程目录过深或项目过多，请分批操作')
  await verifyRemoteFolder(fs,paths.join(root,rel))
  const list = await fs.list(rel ? paths.join(root, rel) : root)
  for (const entry of list.files) {
    const childRel = rel ? rel + '/' + entry.name : entry.name
    if (entry.type === 'dir') { out.push({ rel: childRel + '/', size: 0, mtime: entry.mtime }); await walkRemote(connection, root, childRel, out) }
    else if (entry.type === 'file') out.push({ rel: childRel, size: entry.size, mtime: entry.mtime })
  }
  return out
}

export class TransferManager {
  private tasks = new Map<string, { session: string; destinationId?: string; abort: AbortController; pause:(value:boolean)=>void }>()
  private retries = new Map<string, () => Promise<unknown>>()
  private bandwidth = new Bandwidth()

  private pendingPaths = new Set<string>()
  constructor(private emit: (event: TransferEvent) => void, private resumeDir:string) {}
  setSpeedLimit(bytesPerSec: number) {
    this.bandwidth.limit = bytesPerSec
  }
  getSpeedLimit() { return this.bandwidth.limit }
  cancel(id: string) { this.tasks.get(id)?.abort.abort() }
  pause(id:string,value:boolean) { if(typeof value==='boolean')this.tasks.get(id)?.pause(value) }
  pauseAll(paused: boolean) { for (const task of this.tasks.values()) task.pause(paused) }
  cancelAll() { for (const task of this.tasks.values()) task.abort.abort() }
  async retry(id: string) {
    const run = this.retries.get(id)
    if (!run) throw new Error('该传输无法重试')
    this.retries.delete(id)
    return run()
  }
  stop(session: string) {
    for(const [key,p] of this.plans)if(p.connection.id===session)this.plans.delete(key)
    for (const task of this.tasks.values()) if (task.session === session || task.destinationId === session) task.abort.abort(interrupted)
  }
  async upload(connection: RemoteConnection, directory: string, local: string, choose?:CollisionHandler) {
    assertPath(directory)
    const info = await lstat(local)
    const name = basename(local)
    if (!validName(name)) throw new Error('文件名无效')
    const fs = await connection.files()
    const requested = paths.join(directory, name)
    if (info.isDirectory()) {
      const target = await choosePath(fs,requested,true,choose)
      if (!target) return
      const entries = await walkLocal(local)
      const total = entries.reduce((sum, e) => sum + e.size, 0)
      return void await this.transfer(connection, target.path, 'up', total, async (meter, signal) => {
        if (!target.original) await fs.change({op:'mkdir',path:target.path})
        const mappings = new Map<string,string>([['',target.path]])
        for(const entry of entries) {
          signal.throwIfAborted()
          const rel = entry.rel.replace(/\/$/,'')
          const parent = mappings.get(rel.substring(0,rel.lastIndexOf('/')))
          const dir = entry.rel.endsWith('/')
          const dest = parent && await choosePath(fs,paths.join(parent,paths.basename(rel)),dir,choose,signal)
          if (!dest) { meter(entry.size).destroy();continue }
          if(dir) {
            if (!dest.original) await fs.change({op:'mkdir',path:dest.path})
            mappings.set(rel,dest.path)
          } else {
            const file=join(local,rel)
            const current=await lstat(file)
            if(!current.isFile() || current.size!==entry.size) throw new Error('本地文件已发生变化')
            await this.uploadFile(connection,fs,file,dest,current.size,current.mtimeMs,meter,signal)
          }
        }
      }, undefined, undefined, () => this.upload(connection, directory, local, choose))
    }
    if (!info.isFile()) throw new Error('请选择普通文件')
    const dest=choose ? await choosePath(fs,requested,false,choose) : {path:requested}
    if (!dest) return
    return void await this.transfer(connection,dest.path,'up',info.size,async (meter,signal)=>{
      if(!choose) await fs.assertNew(requested)
      await this.uploadFile(connection,fs,local,dest,info.size,info.mtimeMs,meter,signal)
    }, undefined, undefined, () => this.upload(connection, directory, local, choose))
  }
  private async uploadFile(connection:RemoteConnection, fs:RemoteFiles, local:string, dest:{path:string; original?:Stats}, size:number, mtime:number, meter:Meter, signal:AbortSignal) {
    const {path,original}=dest
    const {tmp,meta}=resumePaths(this.resumeDir,connection.host,path,local,'up',size,mtime)
    if(this.pendingPaths.has(meta)) throw new Error('该文件正在上传')
    this.pendingPaths.add(meta)
    let owned=false
    try {
      await mkdir(this.resumeDir,{recursive:true,mode:0o700})
      const prior=await readMeta(meta)
      const part=await remoteStat(fs,tmp)
      if(part && (!part.isFile() || prior?.total!==size || prior.mtime!==mtime || part.size>size)) throw new Error('远端临时文件不匹配，已停止上传')
      const offset=part?.size ?? 0
      await writeFile(meta, JSON.stringify({total:size,mtime}), {mode:0o600})
      owned=true
      signal.throwIfAborted()
      if(!part || offset<size) {
        await pipeline(createReadStream(local,{start:offset}),meter(offset),fs.sftp.createWriteStream(tmp,{flags:part?'r+':'wx',mode:0o600,start:offset}),{signal})
      } else meter(offset).destroy()
      signal.throwIfAborted()
      const current=await lstat(local)
      try {
        await sftpCall(done=>fs.sftp.utimes(tmp,Math.floor(Date.now()/1000),Math.floor(mtime/1000),done))
      } catch(e) {
        // A v3 server may not implement SETSTAT. Preserve the existing fallback for these devices.
        if(![3,8].includes((e as {code:number}).code)) throw e
      }
      const staged=await fs.stat(tmp)
      if (!staged.isFile() || staged.size!==size || !current.isFile() || current.size!==size || current.mtimeMs!==mtime) throw new Error('上传不完整或源文件已变化')
      if(original) {
        await fs.replace(tmp,path,original,staged,{signal})
      } else {signal.throwIfAborted();await fs.renameNew(tmp,path)}
      await rm(meta,{force:true}).catch(()=>{})
    } catch(e) {
      // Network loss preserves both parts. Explicit cancellation removes only this transfer's scratch files.
      if(owned && signal.aborted && signal.reason!==interrupted) {
        // Do not orphan a part if the user cancels just as the network goes away.
        try { await fs.unlink(tmp); await rm(meta,{force:true}) } catch { /* retry can still recognize the part */ }
      }
      throw e
    } finally {this.pendingPaths.delete(meta)}
  }

  async download(connection:RemoteConnection,path:string,local:string,choose?:CollisionHandler) {
    assertPath(path,true)
    const fs=await connection.files()
    const info=await fs.stat(path)
    const folder=info.isDirectory()
    if(!folder&&!info.isFile())throw new Error('仅支持下载普通文件和文件夹')
    // A single file save dialog has already asked before replacing an existing file.
    const confirmed:CollisionHandler=async()=> 'overwrite'
    const dest=await destination(local,folder,localStat,extname,choose??(folder?undefined:confirmed))
    if(!dest)return
    if(!folder){
      return void await this.transfer(connection,path,'down',info.size,(meter,signal)=>this.downloadFile(connection,fs,path,dest,info.size,info.mtime*1000,meter,signal), undefined, undefined, () => this.download(connection, path, local, choose))
    }
    const entries=await walkRemote(connection,path)
    const total=entries.reduce((sum,e)=>sum+e.size,0)
    return void await this.transfer(connection,path,'down',total,async(meter,signal)=>{
      const root=await localDirectory(dest)
      const folders=new Map([['',root]])
      for(const entry of entries){
        signal.throwIfAborted()
        const rel=entry.rel.replace(/\/$/,'')
        const directory=entry.rel.endsWith('/')
        const parent=folders.get(rel.substring(0,rel.lastIndexOf('/')))
        if(!parent){meter(entry.size).destroy();continue}
        if(await realpath(parent.path)!==parent.canonical)throw new Error('目标文件夹已改变，下载已停止')
        const requested=join(parent.path,localFileName(paths.basename(rel)))
        const child=await destination(requested,directory,localStat,extname,choose,signal)
        signal.throwIfAborted()
        if(!child){meter(entry.size).destroy();continue}
        if(await realpath(parent.path)!==parent.canonical)throw new Error('目标文件夹已改变，下载已停止')
        if(directory){folders.set(rel,await localDirectory(child));continue}
        const source=paths.join(path,rel)
        const current=await fs.stat(source)
        if(!current.isFile() || current.size!==entry.size)throw new Error('源文件已发生变化')
        await this.downloadFile(connection,fs,source,child,current.size,current.mtime*1000,meter,signal)
      }
    }, undefined, undefined, () => this.download(connection, path, local, choose))
  }
  private async downloadFile(connection:RemoteConnection,fs:RemoteFiles,path:string,dest:Destination<LocalStats>,size:number,mtime:number,meter:Meter,signal:AbortSignal) {
    const local=dest.path
    const parent=await realpath(dirname(local))
    const {tmp,meta}=resumePaths(this.resumeDir,connection.host,path,local,'down',size,mtime)
    const key=process.platform==='win32'?resolve(local).toLowerCase():resolve(local)
    if(this.pendingPaths.has(key)) throw new Error('该文件正在下载')
    this.pendingPaths.add(key)
    let owned=false
    try {
      await mkdir(this.resumeDir,{recursive:true,mode:0o700})
      const prior=await readMeta(meta)
      const part=await localStat(tmp)
      if(part && (!part.isFile() || part.nlink!==1 || prior?.total!==size || prior.mtime!==mtime || part.size>size)) throw new Error('本地临时文件不匹配，已停止下载')
      const offset=part?.size ?? 0
      await writeFile(meta,JSON.stringify({total:size,mtime}),{mode:0o600})
      owned=true
      signal.throwIfAborted()
      if(!part || offset<size) {
        await pipeline(pipelinedRead(fs,path,offset,size,signal),meter(offset),createWriteStream(tmp,{flags:part?'r+':'wx',mode:0o600,start:offset}),{signal})
      } else meter(offset).destroy()
      const current=await fs.stat(path)
      if(!current.isFile() || current.size!==size || current.mtime*1000!==mtime || (await lstat(tmp)).size!==size) throw new Error('下载不完整或源文件已变化')
      if(await realpath(dirname(local))!==parent)throw new Error('目标文件夹已改变，下载已停止')
      signal.throwIfAborted()
      const staged=await lstat(tmp)
      if(!staged.isFile() || staged.nlink!==1)throw new Error('临时文件已变化')
      await utimes(tmp,new Date(),new Date(mtime))
      signal.throwIfAborted()
      await publishDownload(tmp,local,dest.original)
      await rm(meta,{force:true}).catch(()=>{})
    } catch(e) {
      if(owned && signal.aborted && signal.reason!==interrupted) {
        try { await rm(tmp,{force:true}); await rm(meta,{force:true}) } catch { /* leave the resume record with its part */ }
      }
      throw e
    } finally {this.pendingPaths.delete(key)}
  }
  private async relayFile(source:RemoteConnection, from:RemoteFiles, src:string, target:RemoteConnection, to:RemoteFiles, dest:Destination<Stats>, size:number, mtime:number, meter:Meter, signal:AbortSignal) {
    const {path,original}=dest
    const {tmp,meta}=relayResumePaths(this.resumeDir,source.host,src,target.host,path,size,mtime)
    if(this.pendingPaths.has(meta))throw new Error('该文件正在跨机复制')
    this.pendingPaths.add(meta)
    let owned=false
    try{
      await mkdir(this.resumeDir,{recursive:true,mode:0o700})
      const prior=await readMeta(meta)
      const part=await remoteStat(to,tmp)
      if(part && (!part.isFile() || prior?.total!==size || prior.mtime!==mtime || part.size>size))throw new Error('远端中转临时文件不匹配，已停止复制')
      const offset=part?.size ?? 0
      await writeFile(meta,JSON.stringify({total:size,mtime}),{mode:0o600})
      owned=true
      signal.throwIfAborted()
      if(!part || offset<size){
        await pipeline(pipelinedRead(from,src,offset,size,signal),meter(offset),to.sftp.createWriteStream(tmp,{flags:part?'r+':'wx',mode:0o600,start:offset}),{signal})
      } else meter(offset).destroy()
      signal.throwIfAborted()
      const [end,staged]=await Promise.all([from.stat(src),to.stat(tmp)])
      if(!staged.isFile() || staged.size!==size || !end.isFile() || end.mtime*1000!==mtime || end.size!==size)
        throw new Error('复制不完整或源文件已变化')
      if(original) await to.replace(tmp,path,original,staged,{signal})
      else {signal.throwIfAborted();await to.renameNew(tmp,path)}
      await rm(meta,{force:true}).catch(()=>{})
    }catch(err){
      if(owned && signal.aborted && signal.reason!==interrupted){
        try{await to.unlink(tmp);await rm(meta,{force:true})}catch{/* retry can still recognize the part */}
      }
      throw err
    }finally{this.pendingPaths.delete(meta)}
  }
  async relay(source: RemoteConnection, path: string, target: RemoteConnection, destination: string, choose?:CollisionHandler) {
    assertPath(path, true)
    assertPath(destination, true)
    if (source === target) throw new Error('请选择另一条会话')
    const [from, to] = await Promise.all([source.files(), target.files()])
    const info = await from.stat(path)
    const dir=info.isDirectory()
    if(!dir && !info.isFile())throw new Error('仅支持复制普通文件和文件夹')
    if(dir && (source.host.address===target.host.address && source.host.port===target.host.port) &&
      (path===destination || destination.startsWith(path+'/'))) throw new Error('不能将目录复制到自身')
    const rootTarget=choose ? await choosePath(to,destination,dir,choose) : {path:destination}
    if(!rootTarget)return
    const entries=dir ? await walkRemote(source,path) : [{rel:'',size:info.size,mtime:info.mtime*1000}]
    const total=entries.reduce((sum,x)=>sum+x.size,0)
    await this.transfer(source,path,'relay',total,async(meter,signal)=>{
      if(!choose)await to.assertNew(rootTarget.path)
      if(dir && !rootTarget.original)await to.change({op:'mkdir',path:rootTarget.path})
      const mappings=new Map<string,string>([['',rootTarget.path]])
      for(const entry of entries){
        signal.throwIfAborted()
        const src=paths.join(path,entry.rel)
        if(dir){
          const rel=entry.rel.replace(/\/$/,'')
          const parent=mappings.get(rel.substring(0,rel.lastIndexOf('/')))
          const isDir=entry.rel.endsWith('/')
          const targetDest=parent && (choose ? await choosePath(to,paths.join(parent,paths.basename(rel)),isDir,choose,signal) : {path:paths.join(parent,paths.basename(rel))})
          if(!targetDest){meter(entry.size).destroy();continue}
          if(isDir){
            if(!targetDest.original)await to.change({op:'mkdir',path:targetDest.path})
            mappings.set(rel,targetDest.path)
            continue
          }
          const current=await from.stat(src)
          if(!current.isFile() || current.size!==entry.size || current.mtime*1000!==entry.mtime)throw new Error('源文件已变化')
          await this.relayFile(source,from,src,target,to,targetDest,current.size,current.mtime*1000,meter,signal)
        } else {
          const current=await from.stat(src)
          if(!current.isFile() || current.size!==entry.size || current.mtime*1000!==entry.mtime)throw new Error('源文件已变化')
          await this.relayFile(source,from,src,target,to,rootTarget,current.size,current.mtime*1000,meter,signal)
        }
      }
    },target,rootTarget.path, () => this.relay(source, path, target, destination, choose))
  }
  private readonly plans = new Map<string, SyncPlan>()
  async planSync(connection:RemoteConnection,local:string,remote:string,direction:SyncDirection,patterns:string[],options?:{allowDelete?:boolean}) {
    const plan = await planDirectory(connection,local,remote,direction,patterns,options)
    for(const [key,p] of this.plans) if(p.connection===connection || p.expires<Date.now())this.plans.delete(key)
    this.plans.set(plan.summary.ticket,plan)
    return plan.summary
  }
  async applySync(connection:RemoteConnection,ticket:string,watch?:(summary:SyncPlan['summary'])=>Promise<void>,options?:{confirmDelete?:boolean}) {
    const plan=this.plans.get(ticket)
    if(!plan || plan.connection!==connection || plan.expires<Date.now()) throw new Error('预览已失效，请重新选择目录')
    this.plans.delete(ticket)
    const fs=await connection.files()
    let uploaded=0,downloaded=0,deleted=0
    for(const direction of ['up','down'] as const){
      const batch=plan.items.filter(x=>x.direction===direction)
      if(!batch.length)continue
      const total=batch.reduce((n,item)=>n+(direction==='up'?item.local!:item.remote!).size,0)
      const result=await this.transfer(connection,plan.summary.remoteDir,direction,total,async(meter,signal)=>{
        for(const item of batch){
          signal.throwIfAborted()
          const {local,remote,left,right}=await resolveSyncItem(plan,item,fs)
          signal.throwIfAborted()
          if(direction==='up'){
            await this.uploadFile(connection,fs,local,{path:remote,original:right},left!.size,left!.mtimeMs,meter,signal)
            uploaded++
          } else {
            await this.downloadFile(connection,fs,remote,{path:local,original:left},right!.size,right!.mtime*1000,meter,signal)
            downloaded++
          }
        }
      })
      if(result.state!=='complete')throw new Error((result.error || '同步已中断')+'。已上传 '+uploaded+' 项，下载 '+downloaded+' 项')
    }
    if(options?.confirmDelete===true && plan.deleteItems.length){
      for(const item of plan.deleteItems){
        const remote=await resolveSyncDelete(plan,item,fs)
        await fs.unlink(remote)
        deleted++
      }
    }
    if(watch&&plan.summary.direction==='up'&&plan.summary.watchable?.length)await watch(plan.summary)
    return {uploaded, downloaded, skipped:plan.summary.skipped, ...(options?.confirmDelete!==undefined||deleted>0?{deleted}:{})}
  }
  private async transfer(connection: RemoteConnection, path: string, direction: Transfer['direction'], total: number, run: (makeMeter: Meter, signal: AbortSignal) => Promise<void>, target?: RemoteConnection, dest?: string, retry?: () => Promise<unknown>) {
    const id = randomUUID()
    const abort = new AbortController()

    const transfer: Transfer = {
      id, direction, total, sessionId: connection.id, host: connection.host.name,
      destinationId: target?.id, destination: target ? target.host.name + ' · ' + dest : undefined,
      path, name: paths.basename(path)||'/', bytes: 0, started: Date.now(), state: 'running',
    }
    const update = () => this.emit({kind: 'transfer', transfer: {...transfer}})
    let wake: (()=>void) | undefined
    const pause=(value:boolean)=>{
      if (abort.signal.aborted || !!transfer.paused===value) return
      transfer.paused=value
      update()
      if(!value) wake?.()
    }
    abort.signal.addEventListener('abort',()=>wake?.(),{once:true})
    this.tasks.set(id, {session:connection.id,destinationId:target?.id,abort,pause})
    let lastUpdate = 0
    let lastBytes = 0
    let lastSpeedAt = Date.now()
    const bandwidth = this.bandwidth
    // Each pipeline needs its own Transform: a Transform ends with its pipeline and
    // cannot be reused for the next file in a directory transfer.
    const makeMeter:Meter = (offset=0) => {
      transfer.bytes+=offset
      if(offset) update()
      return new Transform({
      transform(chunk, _, callback) {
        if (transfer.bytes + chunk.length > total) { callback(new Error('传输期间文件大小发生变化')); return }
        const take=()=>bandwidth.take(chunk.length, abort.signal, error => {
          if (error) { callback(error); return }
          transfer.bytes += chunk.length
          if (Date.now() - lastUpdate >= 100) {
            const now = Date.now()
            const elapsed = Math.max(1, now - lastSpeedAt)
            transfer.speed = Math.round((transfer.bytes - lastBytes) * 1000 / elapsed)
            lastBytes = transfer.bytes
            lastSpeedAt = now
            lastUpdate = now
            update()
          }
          if(transfer.paused && !abort.signal.aborted)wake=()=>{wake=undefined;callback(null,chunk)}
          else callback(null, chunk)
        })
        if(transfer.paused && !abort.signal.aborted)wake=()=>{wake=undefined;take()}
        else take()
      },
    })}
    update()
    try {
      await run(makeMeter, abort.signal)
      if (transfer.bytes !== total) throw new Error('文件传输不完整')
      transfer.state = 'complete'
    } catch (e) {
      if (abort.signal.reason === interrupted) {
        transfer.state = 'failed'
        transfer.error = direction==='relay'?'连接中断，请重新复制':'连接中断。重新连接后选择相同文件和位置可尝试续传。'
      } else if (abort.signal.aborted) { transfer.state = 'cancelled'; transfer.error = '已取消' }
      else { transfer.state = 'failed'; transfer.error = explain(e) }
    } finally {
      this.tasks.delete(id)
      transfer.paused=false
      if ((transfer.state === 'failed' || transfer.state === 'cancelled') && retry) {
        transfer.retryable = true
        this.retries.set(id, retry)
      }
      update()
    }
    return transfer
  }
}
type TransferEvent = { kind: 'transfer'; transfer: Transfer }
