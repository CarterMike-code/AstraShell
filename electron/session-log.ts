import { createWriteStream, type WriteStream } from 'node:fs'
import { finished } from 'node:stream/promises'
import { once } from 'node:events'
import { LogEncoder, LogFilter, type LogFormat } from '../src/core/session-log'
import type { Dimensions } from '../src/core/types'

/** Only main-process PTY output enters this stream. Never accept paths or
 * recording frames from the renderer. A stalled disk must not stall SSH. */
export class SessionLogs {
  private streams=new Map<string,Recording>()
  private paused=new Set<string>()
  private pending=new Set<Promise<boolean>>()
  constructor(private token:()=>string, private report:(id:string,failed:boolean)=>void, private maxBufferBytes=4*1024*1024){}
  has(id:string){return this.streams.has(id)}
  isPaused(id:string){return this.paused.has(id)}
  pause(id:string){
    if(!this.streams.has(id))return false
    this.paused.add(id)
    return true
  }
  resume(id:string,marker='连接已恢复，继续录制'){
    const rec=this.streams.get(id)
    if(!rec)return false
    this.paused.delete(id)
    rec.write(rec.encoder.line(marker,marker))
    return true
  }
  async start(id:string,path:string,format:LogFormat,size:Dimensions,valid:()=>boolean,opts?:{midStream?:boolean}){
    if(this.has(id)||this.streams.size>=16||!valid())throw Error('当前会话不能开启录制')
    const stream=createWriteStream(path,{flags:'wx',mode:0o600})
    try{await once(stream,'open')}catch{throw Error('无法新建日志，请选择未使用的文件名')}
    if(!valid()||this.has(id)||this.streams.size>=16){stream.end();throw Error('会话已改变，未开始录制')}
    const rec=new Recording(stream,new LogFilter(this.token,opts),new LogEncoder(format),()=>{
      if(this.streams.get(id)===rec)void this.stop(id,true)
    },this.maxBufferBytes)
    this.streams.set(id,rec)
    rec.write(rec.encoder.header(size.cols,size.rows))
  }
  output(id:string,bytes:Uint8Array){
    if(this.paused.has(id))return
    this.streams.get(id)?.push(bytes)
  }
  stop(id:string,failed=false){
    const rec=this.streams.get(id)
    if(!rec)return Promise.resolve(false)
    this.streams.delete(id)
    this.paused.delete(id)
    const task=rec.close(failed).then(ok=>{
      this.pending.delete(task)
      if(!this.has(id))this.report(id,failed||!ok)
      return ok&&!failed
    })
    this.pending.add(task)
    return task
  }
  async closeAll(){
    for(const id of this.streams.keys())void this.stop(id)
    await Promise.all(this.pending)
  }
}

class Recording {
  private decoder=new TextDecoder()
  private done:Promise<boolean>
  private closed=false
  constructor(private stream:WriteStream,private filter:LogFilter,readonly encoder:LogEncoder,private failed:()=>void,private maxBufferBytes:number){
    stream.on('error',()=>{if(!this.closed)this.failed()})
    this.done=finished(stream).then(()=>true,()=>{this.failed();return false})
  }
  push(bytes:Uint8Array){
    if(this.closed)return
    let batch=''
    const now=Date.now()
    this.filter.feed(this.decoder.decode(bytes,{stream:true}),(plain,ansi)=>{
      if(this.closed)return
      batch+=this.encoder.line(plain,ansi,now)
      if(batch.length>=65536){this.write(batch);batch=''}
    })
    this.write(batch)
  }
  write(text:string){
    if(this.closed||!text)return
    if(this.stream.destroyed||this.stream.writableLength+Buffer.byteLength(text)>this.maxBufferBytes){this.failed();return}
    this.stream.write(text)
  }
  close(abort=false){
    this.closed=true
    this.filter.discardPartial()
    if(!this.stream.destroyed){
      if(abort)this.stream.destroy()
      else this.stream.end(this.encoder.end())
    }
    return this.done
  }
}
