import { lstat,open,realpath,writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename,join } from 'node:path'
import { sensitiveFile,redactForChat } from '../src/core/privacy'
import {paths} from '../src/core/shared'
import type {RemoteConnection} from './connection'
import {verifyRemoteFolder} from './directory-sync'
import {assertPath} from './files'

const cap=256*1024
type Pair={local:string;remote:string}
type Revision=Pair&{revision:string;pending?:string;stamp:string}
type Live={controller:AbortController;timer?:ReturnType<typeof setTimeout>;inFlight?:Promise<void>;paused?:boolean;rows:Revision[];valid:()=>boolean;fs?:Awaited<ReturnType<RemoteConnection['files']>>}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const same=(a:{ino:number;dev:number},b:{ino:number;dev:number})=>a.ino===b.ino&&a.dev===b.dev
const stamp=(s:{ino:number;mtimeMs:number;ctimeMs:number;size:number})=>[s.ino,s.mtimeMs,s.ctimeMs,s.size].join('/')
function validate(text:string,token:string){
  if(text.includes('\0')||Buffer.byteLength(text)>cap||redactForChat(text,token)!==text||/-----BEGIN [\w ]*PRIVATE KEY/.test(text))throw Error('检测到敏感、二进制或超限内容')
}
async function localText(path:string,token:string,last?:string){
  const info=await lstat(path)
  if(!info.isFile()||info.nlink!==1||info.size>cap||await realpath(path)!==path||sensitiveFile(path.replaceAll('\\','/')))throw Error('本地文件不符合回传条件')
  if(last===stamp(info))return
  const file=await open(path,'r')
  try{
    const current=await file.stat()
    if(!same(current,info)||current.nlink!==1||stamp(current)!==stamp(info)||await realpath(path)!==path)throw Error('本地文件已变化')
    const buf=Buffer.alloc(info.size+1)
    let bytes=0
    while(bytes<buf.length){
      const result=await file.read(buf,bytes,buf.length-bytes,bytes)
      if(!result.bytesRead)break
      bytes+=result.bytesRead
    }
    if(bytes!==info.size||stamp(await file.stat())!==stamp(current))throw Error('本地文件仍在写入')
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buf.subarray(0,bytes))
    validate(text,token)
    return {text,revision:hash(text),stamp:stamp(current)}
  }finally{await file.close()}
}

/** Immutable allowlist per SSH connection. Two stable checks before each upload.
 * New names, deletions, binary data and conflicts never propagate automatically. */
export class TextWatch {
  private live=new Map<RemoteConnection,Live>()
  constructor(private token:()=>string,private report:(id:string,count:number,message:string)=>void,private interval=1500){}
  stop(conn:RemoteConnection,message='已停止监听'){
    const entry=this.live.get(conn)
    if(!entry)return
    if(entry.timer)clearTimeout(entry.timer)
    entry.controller.abort()
    this.live.delete(conn)
    this.report(conn.id,0,message)
  }
  pause(conn:RemoteConnection){
    const entry=this.live.get(conn)
    if(!entry||entry.paused)return 0
    entry.paused=true
    if(entry.timer)clearTimeout(entry.timer)
    entry.timer=undefined
    this.report(conn.id,entry.rows.length,'已暂停文本监听')
    return entry.rows.length
  }
  async resume(conn:RemoteConnection){
    const entry=this.live.get(conn)
    if(!entry||!entry.paused)return 0
    if(entry.inFlight)await entry.inFlight.catch(()=>{})
    try{
      const fs=await conn.files()
      if(this.live.get(conn)!==entry)return 0
      entry.fs=fs
      entry.paused=false
      this.report(conn.id,entry.rows.length,'已恢复 '+entry.rows.length+' 个文件的自动回传')
      this.schedule(conn,entry)
      return entry.rows.length
    }catch{
      if(this.live.get(conn)===entry)this.stop(conn,'监听已停止，请检查冲突、权限、文件类型或敏感内容')
      return 0
    }
  }
  private schedule(conn:RemoteConnection,state:Live){
    if(state.paused||state.controller.signal.aborted||this.live.get(conn)!==state||!state.valid())return
    state.timer=setTimeout(()=>{
      state.timer=undefined
      state.inFlight=this.tick(conn,state).finally(()=>{state.inFlight=undefined})
    },this.interval)
    state.timer.unref()
  }
  private async tick(conn:RemoteConnection,state:Live){
    const rows=state.rows
    const ok=()=>!state.paused&&!state.controller.signal.aborted&&this.live.get(conn)===state&&state.valid()
    try{
      const fs=state.fs??await conn.files()
      state.fs=fs
      if(!ok()||await conn.files()!==fs)throw Error()
      for(const item of rows){
        if(!ok())throw Error()
        const local=await localText(item.local,this.token(),item.stamp)
        if(!local){item.pending=undefined;continue}
        if(local.revision===item.revision){item.pending=undefined;item.stamp=local.stamp;continue}
        if(item.pending!==local.revision){item.pending=local.revision;continue}
        await verifyRemoteFolder(fs,paths.parent(item.remote))
        if(!ok()||await conn.files()!==fs||!ok())throw Error()
        await fs.change({op:'write',path:item.remote,text:local.text,revision:item.revision},state.controller.signal)
        item.revision=local.revision
        item.pending=undefined
        item.stamp=local.stamp
        if(ok())this.report(conn.id,rows.length,'已回传文本修改')
      }
      this.schedule(conn,state)
    }catch{if(this.live.get(conn)===state&&!state.paused)this.stop(conn,'监听已停止，请检查冲突、权限、文件类型或敏感内容')}
  }
  async stopAndWait(conn:RemoteConnection,message='已停止监听'){
    const entry=this.live.get(conn)
    this.stop(conn,message)
    if(entry?.inFlight)await entry.inFlight.catch(()=>{})
  }
  clear(){for(const conn of this.live.keys())this.stop(conn)}
  async external(conn:RemoteConnection,remote:string,local:string,valid:()=>boolean){
    assertPath(remote,true)
    if(!basename(local).toLowerCase().endsWith('.txt')||sensitiveFile(remote))throw Error('请新建普通 .txt 副本')
    const fs=await conn.files()
    await verifyRemoteFolder(fs,paths.parent(remote))
    const {text}=await fs.read(remote)
    validate(text,this.token())
    if(!valid())throw Error('会话不可用')
    await writeFile(local,text,{flag:'wx',mode:0o600})
    await this.start(conn,[{local,remote}],valid)
  }
  async directory(conn:RemoteConnection,localDir:string,remoteDir:string,names:string[],valid:()=>boolean){
    const pairs=names.map(rel=>({local:join(localDir,rel),remote:paths.join(remoteDir,rel)}))
    return this.start(conn,pairs,valid)
  }
  private async start(conn:RemoteConnection,pairs:Pair[],valid:()=>boolean){
    if(!valid()||!pairs.length||pairs.length>64||this.live.has(conn))throw Error('请先停止原监听，单次可选 1 到 64 个文本文件')
    const controller=new AbortController()
    const state:Live={controller,rows:[],valid}
    this.live.set(conn,state)
    const ok=()=>!controller.signal.aborted&&this.live.get(conn)===state&&valid()
    try{
      const fs=await conn.files()
      state.fs=fs
      for(const item of pairs){
        assertPath(item.remote,true)
        if(!ok()||sensitiveFile(item.remote))throw Error('不支持监听此路径')
        const local=await localText(item.local,this.token())
        await verifyRemoteFolder(fs,paths.parent(item.remote))
        if(!local||local.revision!==(await fs.read(item.remote)).revision)throw Error('两端文件需一致')
        state.rows.push({...item,revision:local.revision,stamp:local.stamp})
      }
      if(!ok())throw Error('会话已变化')
      this.report(conn.id,state.rows.length,'已启用文本监听')
      this.schedule(conn,state)
    }catch(e){
      if(this.live.get(conn)===state)this.stop(conn)
      throw e
    }
  }
}
