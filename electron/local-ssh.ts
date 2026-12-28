
import { readFile, readdir, lstat, mkdir, writeFile } from 'node:fs/promises'
import { join, basename, resolve, dirname, isAbsolute } from 'node:path'
import ssh2 from 'ssh2'
import { connect } from 'node:net'
import type { ImportedHost } from '../src/core/types'
import { loadSshConfig } from './ssh-config'

export { parseSshConfig } from './ssh-config'

const VALID_KEY_NAME = /^[A-Za-z0-9._-]{1,64}$/
const FORBIDDEN_KEY_NAME = /^(?:known_hosts|authorized_keys|config)(?:\.|$)|\.pub$/i
export async function scanKeyFiles(dir:string) {
  try{
    const entries=await readdir(dir,{withFileTypes:true})
    return entries.filter(item=>item.isFile() && /^(?:id_(?:ed25519|ecdsa|rsa|dsa)(?:_[\w-]+)?|[^\\/]+\.pem)$/i.test(item.name) && !/^(known_hosts|authorized_keys)(\.|$)/i.test(item.name))
      .slice(0,100).map(item=>join(dir,item.name))
  }catch{return []}
}
async function bindImportedKeys(home:string,rows:Array<ImportedHost & {identityFile?:string}>,register:(path:string)=>{id:string;name:string}):Promise<ImportedHost[]>{
  const dir=join(home,'.ssh')
  return Promise.all(rows.map(async row=>{
    const identityFile=row.identityFile
    const safe={...row}
    delete safe.identityFile
    if(!identityFile)return safe
    // Only bind safe, local files in .ssh. Outside paths must be picked manually.
    const local=identityFile.replace(/^~[\\/]/,()=>home+'/')
    const path=resolve(isAbsolute(local)?local:join(dir,local))
    if(dirname(path)===resolve(dir) && !/(\.pub$|^known_hosts|^authorized_keys|^config$)/i.test(basename(path))){
      const stat=await lstat(path).catch(()=>null)
      if(stat?.isFile()&&stat.size<=256*1024)return {...safe,key:register(path)}
    }
    return {...safe,warning:row.warning||'请手动选择私钥'}
  }))
}
export async function scanConfig(home:string,register:(path:string)=>{id:string;name:string},user?:string):Promise<ImportedHost[]> {
  try{
    const {rows,notes}=await loadSshConfig(home,user)
    const bound=await bindImportedKeys(home,rows,register)
    if(notes.length&&bound[0])bound[0]={...bound[0],warning:[bound[0].warning,...notes].filter(Boolean).join('；')}
    return bound
  }catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw e}
}
export function agentPath(platform=process.platform,sshAuthSock=process.env.SSH_AUTH_SOCK){
  return platform==='win32'?'\\\\.\\pipe\\openssh-ssh-agent':sshAuthSock
}
export function agentAvailable(path=agentPath()):Promise<boolean>{
  if(!path)return Promise.resolve(false)
  return new Promise(resolve=>{
    const socket=connect(path)
    const settle=(ok:boolean)=>{socket.destroy();resolve(ok)}
    socket.once('connect',()=>settle(true)).once('error',()=>settle(false)).setTimeout(1000,()=>settle(false))
  })
}
export function browserUrl(input:string){
  // oxlint-disable-next-line no-control-regex -- Block whitespace and control characters before opening a URL.
  if(typeof input!=='string' || input.length>8192 || !/^https?:\/\//i.test(input) || /[\x00-\x20\x7f]/.test(input))throw new Error('仅允许打开网页链接')
  const url=new URL(input)
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw new Error('不支持此链接')
  return url.href
}
export function validKeyFileName(name: string): boolean {
  return VALID_KEY_NAME.test(name) && !FORBIDDEN_KEY_NAME.test(name) && !name.startsWith('.')
}
/** Generate an OpenSSH key in-process. No passwords in process arguments. Never returns private key bytes. */
export async function generateSshKeyPair(
  sshDir: string,
  opts: { name: string; comment?: string; passphrase?: string; algorithm?:'rsa'|'ed25519'|'ecdsa'; bits?:number },
): Promise<{ name: string; path: string; publicKey: string }> {
  const name = String(opts.name || '').trim()
  if (!validKeyFileName(name)) throw new Error('密钥文件名仅允许字母、数字、点、横线和下划线，且不能以 . 开头或以 .pub 结尾')
  await mkdir(sshDir, { recursive: true, mode: 0o700 })
  const targetPath = resolve(sshDir, name)
  if (dirname(targetPath) !== resolve(sshDir)) throw new Error('密钥路径无效')
  const existing = await lstat(targetPath).catch(() => null)
  if (existing) throw new Error(`密钥文件 ${name} 已存在，请换一个名称`)
  const comment = String(opts.comment || 'astrashell@local').replace(/[\r\n\0]/g, '').slice(0, 120)
  if(await lstat(targetPath+'.pub').catch(()=>null))throw new Error('同名公钥已存在')
  if(opts.passphrase!==undefined&&(typeof opts.passphrase!=='string'||opts.passphrase.length>512))throw new Error('口令过长或无效')
  const options={comment,...(opts.passphrase?{cipher:'aes256-ctr',passphrase:opts.passphrase,rounds:32}:{})}
  const keys=await new Promise<{public:string;private:string}>((resolve,reject)=>{
    const done=(err:Error|null,result:{public:string;private:string})=>err?reject(new Error('密钥生成失败')):resolve(result)
    if(opts.algorithm==='rsa'&&[3072,4096].includes(opts.bits??3072))ssh2.utils.generateKeyPair('rsa',{...options,bits:opts.bits??3072},done)
    else if(opts.algorithm==='ecdsa'&&[256,384,521].includes(opts.bits??256))ssh2.utils.generateKeyPair('ecdsa',{...options,bits:(opts.bits??256) as 256|384|521},done)
    else if(!opts.algorithm||opts.algorithm==='ed25519')ssh2.utils.generateKeyPair('ed25519',options,done)
    else reject(new Error('密钥类型或长度不支持'))
  })
  const publicKey=keys.public.trim()
  await writeFile(targetPath,keys.private,{flag:'wx',mode:0o600})
  try {await writeFile(targetPath+'.pub',publicKey+'\n',{flag:'wx',mode:0o600})}
  catch {throw new Error('私钥已生成，写入公钥失败。请保留私钥，检查目录权限和同名公钥。')}
  if (!/^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-)/.test(publicKey)) throw new Error('生成的公钥格式异常')
  return { name, path: targetPath, publicKey }
}
/** Safely read ONLY a public key (.pub) from ~/.ssh — private keys are never readable by the renderer. */
export async function readPublicKey(sshDir: string, keyName: string): Promise<string> {
  const clean = String(keyName || '').trim().replace(/\.pub$/i, '')
  if (!validKeyFileName(clean)) throw new Error('密钥名称无效')
  const pubPath = resolve(sshDir, clean + '.pub')
  if (dirname(pubPath) !== resolve(sshDir)) throw new Error('公钥路径无效')
  const info = await lstat(pubPath)
  if (!info.isFile() || info.size > 16 * 1024) throw new Error('公钥文件无效或过大')
  const content = (await readFile(pubPath, 'utf8')).trim()
  if (!/^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-|sk-ssh-)/.test(content)) throw new Error('文件内容不是有效的 SSH 公钥')
  return content
}
