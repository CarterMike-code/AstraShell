import { mkdtemp,lstat,unlink,rmdir,writeFile,realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { paths } from '../src/core/shared'
import { sensitiveFile } from '../src/core/privacy'
import { verifyRemoteFolder } from './directory-sync'
import { assertPath,type RemoteFiles } from './files'
import { localFileName } from './transfers'

type Copy={id:string;root:string;file:string;ino:number;size:number;mtime:number;timer:NodeJS.Timeout}
export class DragOut{
  private copies=new Map<string,Copy>()
  private loading=new Set<string>()
  async prepare(fs:RemoteFiles,id:string,path:string,tmp:string,valid:()=>boolean){
    assertPath(path,true)
    const name=localFileName(paths.basename(path))
    if(sensitiveFile(path)||name!==paths.basename(path)||!/\.(txt|md|csv|json|log|ini|yaml|yml|conf|toml|jpe?g|png|gif|webp|pdf|zip|tar|gz|zst|mp3|mp4|wav|webm)$/i.test(name))throw Error('请使用普通下载保存此文件')
    if(this.loading.has(id)||this.copies.size+this.loading.size>=4)throw Error('请先完成现有拖出任务')
    this.loading.add(id)
    try{
      await verifyRemoteFolder(fs,paths.parent(path))
      const info=await fs.stat(path)
      if(!info.isFile()||info.size>16*1024*1024)throw Error('系统拖出仅支持 16 MiB 以内的普通文件')
      const data:Buffer[]=[]
      let size=0
      for await(const chunk of fs.sftp.createReadStream(path)){
        if(!valid()||(size+=chunk.length)>info.size)throw Error('文件或会话已变化')
        data.push(chunk)
      }
      const end=await fs.stat(path)
      if(!end.isFile()||size!==info.size||end.size!==size||end.mtime!==info.mtime||!valid())throw Error('文件或会话已变化')
      const root=await mkdtemp(join(await realpath(tmp),'astra-export-'))
      const file=join(root,name)
      try{
        await writeFile(file,Buffer.concat(data),{flag:'wx',mode:0o600})
        const local=await lstat(file)
        const key=randomUUID()
        const timer=setTimeout(()=>void this.release(key),120000)
        timer.unref()
        this.copies.set(key,{id,root,file,ino:local.ino,size,mtime:local.mtimeMs,timer})
        if(!valid()){await this.release(key);throw Error('会话已变化')}
        return {key,name}
      }catch(e){await rmdir(root).catch(()=>{});throw e}
    }finally{this.loading.delete(id)}
  }
  async take(id:string,key:string){
    const copy=this.copies.get(key)
    if(!copy||copy.id!==id||!await this.intact(copy)||!this.copies.has(key))throw Error('临时副本已失效，请重新准备')
    return copy.file
  }
  private async intact(copy:Copy){
    const now=await lstat(copy.file)
    return now.isFile()&&now.nlink===1&&now.ino===copy.ino&&now.size===copy.size&&now.mtimeMs===copy.mtime&&await realpath(copy.file)===copy.file
  }
  async release(key:string){
    const copy=this.copies.get(key)
    if(!copy)return
    this.copies.delete(key)
    clearTimeout(copy.timer)
    try{if(await this.intact(copy))await unlink(copy.file)}catch{/* External shell may still hold the copy. */}
    await rmdir(copy.root).catch(()=>{})
  }
  async clear(id?:string){
    await Promise.all(Array.from(this.copies,([k,v])=>!id||v.id===id?this.release(k):undefined))
  }
}
