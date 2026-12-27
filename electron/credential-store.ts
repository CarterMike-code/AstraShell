import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { target } from '../src/core/shared'
import type { Host } from '../src/core/types'

/** Encryption backend. In the desktop app this is Electron safeStorage (DPAPI / Keychain / libsecret). */
export interface SecretCipher {
  available(): boolean
  encrypt(plain: string): string
  decrypt(data: string): string
}

type StoredCredentials = {encrypted:boolean} & Partial<Record<'passwords'|'keys',Record<string,string>>>

const boundPassword = 'astrashell:ssh:v2:'

/** Keep only ciphertext in the cache. Reads and atomic writes share a single queue. */
export class CredentialStore {
  private secrets = new Map<string, string>()
  private loaded = false
  private pending: Promise<unknown> = Promise.resolve()

  constructor(private filePath: string, private cipher: SecretCipher,private field:'keys'|'passwords'='passwords') {}

  private validId(id: string) {
    return typeof id === 'string' && id.length > 0 && id.length <= 128 && !id.includes('\0')
  }

  private ordered<T>(fn:()=>Promise<T>) {
    const work=this.pending.then(fn,fn)
    this.pending=work.catch(()=>{})
    return work
  }

  private async ensureLoaded() {
    if (this.loaded) return
    try {
      const parsed = JSON.parse(await readFile(this.filePath, 'utf8')) as StoredCredentials
      const entries=parsed?.[this.field]
      if(!entries || typeof entries!=='object'||Array.isArray(entries)||
        !Object.entries(entries).every(([id,value])=>this.validId(id)&&typeof value==='string'&&value))throw new Error()
      if(this.field==='keys' && parsed.encrypted===false){
        if(!this.cipher.available())throw new Error()
        await this.persist(new Map(Object.entries(entries).map(([id,key])=>[id,this.cipher.encrypt(key)])))
      }else if(parsed.encrypted===true)this.secrets=new Map(Object.entries(entries))
      else throw new Error()
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code!=='ENOENT') throw new Error('凭据存储无法读取，已保留原文件')
    }
    this.loaded = true
  }

  private async persist(next: Map<string,string>) {
    await mkdir(dirname(this.filePath), { recursive: true })
    const payload: StoredCredentials = { encrypted: true, [this.field]: Object.fromEntries(next) }
    const tmp=this.filePath+'.'+randomUUID()+'.tmp'
    try {
      await writeFile(tmp, JSON.stringify(payload, null, 2), { encoding:'utf8', flag:'wx', mode:0o600 })
      await rename(tmp,this.filePath)
      this.secrets=next
    } finally {
      await rm(tmp,{force:true}).catch(()=>{})
    }
  }

  async has(id: string): Promise<boolean> {
    return Boolean(await this.get(id))
  }

  async get(id: string): Promise<string | undefined> {
    if (!this.validId(id)) return undefined
    return this.ordered(async()=>{
      await this.ensureLoaded()
      const saved=this.secrets.get(id)
      if(!saved || !this.cipher.available())return
      try{return this.cipher.decrypt(saved)}catch{return undefined}
    })
  }

  async set(id: string, secret: string,expected?:string) {
    if (!this.validId(id)) throw new Error('主机标识无效')
    if (!secret) { await this.remove(id); return }
    if (!this.cipher.available()) throw new Error('系统安全存储不可用，无法保存密码')
    return this.ordered(async()=>{
      await this.ensureLoaded()
      const next=new Map(this.secrets)
      if(expected!==undefined && (!next.has(id)||this.cipher.decrypt(next.get(id)!)!==expected))throw new Error('凭据已更新，请重试')
      next.set(id,this.cipher.encrypt(secret))
      await this.persist(next)
    })
  }

  async remove(id: string) {
    if (!this.validId(id)) return
    return this.ordered(async()=>{
      await this.ensureLoaded()
      const next=new Map(this.secrets)
      if(next.delete(id))await this.persist(next)
    })
  }

  setPassword(host:Host,password:string) {
    return this.set(host.id,boundPassword+JSON.stringify({target:target(host),user:host.user,password}))
  }

  async passwordFor(host:Host,confirmLegacy?:()=>Promise<boolean>):Promise<string|undefined> {
    if(host.auth!=='password'||host.demo)return
    const raw=await this.get(host.id)
    if(!raw)return
    if(!raw.startsWith(boundPassword))return await confirmLegacy?.()?raw:undefined
    try {
      const value=JSON.parse(raw.slice(boundPassword.length))
      if(value.target===target(host)&&value.user===host.user&&typeof value.password==='string')return value.password
    }catch{ /* Never reinterpret a malformed bound entry as an old password. */ }
  }
}
