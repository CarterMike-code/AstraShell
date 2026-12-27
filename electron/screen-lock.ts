import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
type RecordData={salt:string;check:string;minutes:number}
function derive(password:string,salt:string) {
  return new Promise<Buffer>((resolve,reject)=>scrypt(password,Buffer.from(salt,'hex'),32,{N:32768,r:8,p:2,maxmem:64*1024*1024},(error,b)=>error?reject(error):resolve(b)))
}
export class ScreenLock {
  private saved?:RecordData
  private busy=false
  private retry=0
  private failures=0
  private broken=false
  private last=0
  locked=false
  constructor(private path:string,private now=Date.now){}
  get status(){return {enabled:!!this.saved,locked:this.locked,minutes:this.saved?.minutes??15,broken:this.broken}}
  async load(){
    try{
      const record:RecordData=JSON.parse(await readFile(this.path,'utf8'))
      if(!/^[a-f0-9]{32}$/.test(record.salt)||!/^[a-f0-9]{64}$/.test(record.check)||![0,1,5,15,30,60].includes(record.minutes))throw Error()
      this.saved=record
      this.locked=true
    }catch(error){
      if((error as NodeJS.ErrnoException).code!=='ENOENT'){this.locked=true;this.broken=true}
    }
  }
  touch(){if(!this.locked)this.last=this.now()}
  idle(){return !!this.saved?.minutes&&!this.locked&&this.now()-this.last>=this.saved.minutes*60000}
  lock(){if(this.saved)this.locked=true}
  async change(current:string,next:string|undefined,minutes:number){
    if(this.busy||this.broken||this.retry>this.now()||typeof current!=='string'||current.length>512)return false
    const unlocking=next===undefined
    if(unlocking!==this.locked||!unlocking&&(![0,1,5,15,30,60].includes(minutes)||typeof next!=='string'||next!==''&&(next.length<10||next.length>512)))return false
    this.busy=true
    try{
      if(this.saved){
        const key=await derive(current,this.saved.salt)
        const valid=timingSafeEqual(key,Buffer.from(this.saved.check,'hex'))
        key.fill(0)
        if(!valid){this.retry=this.now()+Math.min(30000,500*2**this.failures++);return false}
      }
      if(next){
        const salt=randomBytes(16).toString('hex')
        const key=await derive(next,salt)
        const record={salt,minutes,check:key.toString('hex')}
        key.fill(0)
        const tmp=this.path+'.'+randomBytes(8).toString('hex')
        await writeFile(tmp,JSON.stringify(record),{flag:'wx',mode:0o600})
        if(this.locked){await unlink(tmp);return false}
        await rename(tmp,this.path)
        this.saved=record
      }else if(next===''){
        if(!this.saved||this.locked)return false
        await unlink(this.path)
        this.saved=undefined
      }
      this.failures=this.retry=0
      this.locked=false
      this.touch()
      return true
    }catch{return false}
    finally{this.busy=false}
  }
}
