import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises'
import { join, posix, resolve } from 'node:path'
import type { Stats } from 'ssh2'
import type { SyncDiffSummary, SyncDirection } from '../src/core/types'
import {sensitiveFile} from '../src/core/privacy'
import { paths, validName } from '../src/core/shared'
import type { RemoteConnection } from './connection'
import { assertPath, sftpCall, type RemoteFiles } from './files'

type Stamp = { size: number; mtime: number; identity: string }
export type SyncItem = { rel: string; local?: Stamp; remote?: Stamp; direction: 'up'|'down' }
export type SyncDeleteItem = { rel: string; remote: Stamp }
export type SyncPlan = {
  connection: RemoteConnection
  summary: SyncDiffSummary
  root: string
  localId: string
  items: SyncItem[]
  deleteItems: SyncDeleteItem[]
  expires: number
}

export function exclusionRules(patterns:string[]) {
  if (!Array.isArray(patterns) || patterns.length > 24 ||
      // oxlint-disable-next-line no-control-regex -- Reject control bytes in synchronization globs.
      patterns.some(p=>typeof p!=='string' || !p || p.length>96 || /[\\\x00-\x1f!{}()[\]]/.test(p) || p.includes('..') || p.startsWith('/')))
    throw new Error('排除项仅支持文件名或相对路径，通配符 *、**、?，最多 24 条')
  return (rel:string) => {
    const name=paths.basename(rel)
    if (/^(?:\.git|node_modules|\.ssh|\.gnupg|\.aws|\.kube|\.env(?:\..*)?|\.astra-.*|id_(?:rsa|ed25519|dsa|ecdsa)|.*\.(?:pem|key|ppk|p12|pfx))$/i.test(name)) return true
    if(sensitiveFile(rel))return true
    return patterns.some(p=>posix.matchesGlob(p.includes('/')?rel:name,p))
  }
}
export async function verifyRemoteFolder(fs:RemoteFiles, path:string) {
  assertPath(path)
  const [canonical,attrs] = await Promise.all([
    sftpCall<string>(done=>fs.sftp.realpath(path,done)),
    sftpCall<Stats>(done=>fs.sftp.lstat(path,done)),
  ])
  if (canonical!==path || !attrs.isDirectory() || attrs.isSymbolicLink()) throw new Error('同步目录含链接或目标已改变，请选择真实目录')
}
function safeName(name:string) {
  return validName(name) && !/[\\:*?"<>|\u202a-\u202e\u2066-\u2069]|[. ]$/.test(name) &&
    !/^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i.test(name)
}
function compareName(rel:string) { return rel.normalize('NFC').toLowerCase() }
const localIdentity=(s:{dev:number;ino:number})=>s.dev+':'+s.ino
function localStamp(s:Awaited<ReturnType<typeof lstat>>) {
  return { size:Number(s.size), mtime: Number(s.mtimeMs), identity:[s.dev,s.ino,s.ctimeMs].join(':') }
}
function remoteStamp(s:Stats) {
  return { size:s.size, mtime:s.mtime*1000, identity:[s.uid,s.gid,s.mode].join(':') }
}
function matches(a?:Stamp,b?:Stamp) {
  return a?.size===b?.size && a?.mtime===b?.mtime && a?.identity===b?.identity
}
async function hash(stream:AsyncIterable<Buffer>,size:number) {
  const h=createHash('sha256')
  let n=0
  for await (const chunk of stream) {
    n+=chunk.length
    if(n>size) throw new Error('扫描时文件已改变')
    h.update(chunk)
  }
  if(n!==size) throw new Error('扫描时文件已改变')
  return h.digest('hex')
}

// Scan before showing the approval. No unlisted file may enter this plan later.
export async function planDirectory(connection:RemoteConnection, localDir:string, remoteDir:string, direction: SyncDirection, patterns:string[], options?:{allowDelete?:boolean}): Promise<SyncPlan> {
  assertPath(remoteDir)
  if (!['up','down','both'].includes(direction)) throw new Error('无效的同步方向')
  const exclude=exclusionRules(patterns)
  const root=await realpath(localDir)
  const rootInfo=await lstat(localDir)
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() || resolve(localDir)!==root) throw new Error('请选择本地真实目录')
  const fs=await connection.files()
  const summary:SyncDiffSummary={ticket:randomUUID(),localDir:root,remoteDir,direction,added:[],updated:[],downloads:[],replacedLocal:[],conflicts:[],skipped:0,excluded:0,totalBytes:0}
  const items:SyncItem[]=[]
  const deleteItems:SyncDeleteItem[]=[]
  const names=new Map<string,string>()
  const blocked=new Set<string>()
  const directories=new Set<string>()
  const local=new Map<string,Stamp>(),remote=new Map<string,Stamp>()
  let count=0
  const accept=(rel:string,dir:boolean)=>{
    if(++count>30000 || rel.length>2048 || rel.split('/').length>48) throw new Error('同步目录过大或过深，请选择较小的子目录')
    if(!safeName(paths.basename(rel)) || exclude(rel)){summary.excluded++; return false}
    const key=compareName(rel)
    if (names.has(key) && (names.get(key)!==rel || directories.has(rel)!==dir)) throw new Error('存在大小写或文件类型冲突，请先处理 '+rel)
    names.set(key,rel)
    if(dir)directories.add(rel)
    return true
  }
  const scanLocal=async(rel:string)=>{
    const dir=join(root,rel)
    if(await realpath(dir)!==dir)throw new Error('同步目录路径发生变化')
    for(const entry of await readdir(dir,{withFileTypes:true})){
      const child=rel?rel+'/'+entry.name:entry.name
      if(!accept(child,entry.isDirectory()))continue
      const s=await lstat(join(root,child))
      if(s.isDirectory() && !s.isSymbolicLink()) await scanLocal(child)
      else if(s.isFile() && s.nlink===1)local.set(child,localStamp(s))
      else blocked.add(child)
    }
  }
  const scanRemote=async(rel:string)=>{
    const dir=paths.join(remoteDir,rel)
    await verifyRemoteFolder(fs,dir)
    const listing=await fs.list(dir)
    for(const entry of listing.files){
      const child=rel?rel+'/'+entry.name:entry.name
      if(!accept(child,entry.type==='dir')) continue
      if(entry.type==='dir')await scanRemote(child)
      else if(entry.type==='file'){
        const s=await fs.stat(paths.join(dir,entry.name))
        if(!s.isFile())throw new Error('远程文件已变化，请重新预览')
        remote.set(child,remoteStamp(s))
      } else blocked.add(child)
    }
  }
  await scanLocal('')
  await scanRemote('')
  summary.excluded+=blocked.size
  let compareBudget=64*1024*1024
  for(const rel of [...new Set([...local.keys(),...remote.keys()])].sort()){
    if(blocked.has(rel))continue
    const a=local.get(rel), b=remote.get(rel)
    let way:'up'|'down'
    if(a&&b){
      if(a.size===b.size){
        if(a.size<=compareBudget){
          compareBudget-=a.size
          const [left,right]=await Promise.all([
            hash(createReadStream(join(root,rel)),a.size),
            hash(fs.sftp.createReadStream(paths.join(remoteDir,rel)),b.size),
          ])
          if(left===right){summary.skipped++;continue}
        }else if(Math.floor(a.mtime/1000)===Math.floor(b.mtime/1000)){
          // Never infer equality from metadata alone when the hash budget runs out.
          summary.conflicts.push(rel);continue
        }
      }
      if(direction==='both'){
        if(Math.abs(a.mtime-b.mtime)<2000){summary.conflicts.push(rel);continue}
        way=a.mtime>b.mtime?'up':'down'
      }else way=direction
    }else if(a&&direction!=='down') way='up'
    else if(b&&direction!=='up') way='down'
    else if(b&&direction==='up'&&options?.allowDelete===true){
      deleteItems.push({rel,remote:b})
      continue
    }
    else {summary.skipped++;continue}
    items.push({rel,local:a,remote:b,direction:way})
    if(way==='up') (b?summary.updated:summary.added).push(rel)
    else (a?summary.replacedLocal:summary.downloads).push(rel)
    summary.totalBytes+=(way==='up'?a!:b!).size
  }
  if(deleteItems.length)summary.deletes=deleteItems.map(d=>d.rel)
  if(direction==='up'){
    const eligible=[...local.keys()].filter(name=>!blocked.has(name)&&!summary.conflicts.includes(name)&&
      /\.(?:txt|md|conf|ini|json|ya?ml|toml|csv|css|html?|js|ts|py|go|rs|sh|xml|sql)$/i.test(name)&&local.get(name)!.size<=256*1024)
    if(eligible.length<=64)summary.watchable=eligible.sort()
  }
  return {connection,items,deleteItems,root,summary,localId:localIdentity(rootInfo),expires:Date.now()+300000}
}

export async function resolveSyncDelete(plan:SyncPlan, item:SyncDeleteItem, fs:RemoteFiles) {
  const {root,summary}=plan
  if(await realpath(root)!==root || localIdentity(await lstat(root))!==plan.localId)throw new Error('本地目录已改变')
  let b=summary.remoteDir
  await verifyRemoteFolder(fs,b)
  for(const part of item.rel.split('/').slice(0,-1)){
    b=paths.join(b,part)
    await verifyRemoteFolder(fs,b)
  }
  const remote=paths.join(summary.remoteDir,item.rel)
  const local=join(root,item.rel)
  const left=await lstat(local).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(left)throw new Error('本地已出现同名文件，停止镜像删除 '+item.rel)
  const right=await fs.stat(remote)
  if(!right.isFile() || !matches(item.remote,remoteStamp(right)))throw new Error('远程文件与预览不一致，已停止删除 '+item.rel)
  return remote
}

export async function resolveSyncItem(plan:SyncPlan, item:SyncItem, fs:RemoteFiles) {
  const {root,summary}=plan
  const local=join(root,item.rel)
  const remote=paths.join(summary.remoteDir,item.rel)
  if(await realpath(root)!==root || localIdentity(await lstat(root))!==plan.localId)throw new Error('本地目录已改变')
  let a=root,b=summary.remoteDir
  await verifyRemoteFolder(fs,b)
  for(const part of item.rel.split('/').slice(0,-1)){
    a=join(a,part)
    b=paths.join(b,part)
    if(item.direction==='down')await mkdir(a).catch(e=>{if(e.code!=='EEXIST')throw e})
    if(await realpath(a)!==a || !(await lstat(a)).isDirectory())throw new Error('本地目录路径已变化')
    if(item.direction==='up'){
      try{await fs.stat(b)}catch(e){
        if((e as {code:number}).code!==2)throw e
        await fs.change({op:'mkdir',path:b})
      }
    }
    await verifyRemoteFolder(fs,b)
  }
  const left=await lstat(local).catch(e=>{if(e.code!=='ENOENT')throw e})
  const right=await fs.stat(remote).catch(e=>{if(e.code!==2)throw e})
  if ((left && (!left.isFile() || left.nlink!==1)) || (right && !right.isFile()) ||
      !matches(item.local,left?localStamp(left):undefined) || !matches(item.remote,right?remoteStamp(right):undefined)) {
    throw new Error('文件与预览不一致，已停止同步，请重新预览 '+item.rel)
  }
  return {local,remote,left:left||undefined,right:right||undefined}
}
