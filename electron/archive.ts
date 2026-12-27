import { createHash, randomUUID } from 'node:crypto'
import { brotliDecompress, crc32, gunzip, inflateRaw, zstdDecompress } from 'node:zlib'
import { promisify } from 'node:util'
import { paths,validName } from '../src/core/shared'
import type {ArchiveSummary} from '../src/core/types'
import { assertPath, sftpCall, type RemoteFiles } from './files'
import { verifyRemoteFolder } from './directory-sync'

const compressedLimit=16*1024*1024
const expandedLimit=48*1024*1024
const countLimit=1000
const utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
type Entry={name:string;dir:boolean;data:Buffer}
function check(ok:unknown):asserts ok {
  if(!ok)throw Error('压缩包不安全、格式不支持或超出限制，已拒绝解压')
}

function pathsIndex(){
  const seen=new Map<string,{path:string;dir:boolean;explicit:boolean}>()
  let size=0
  return (raw:string,dir:boolean,bytes:number)=>{
    const name=raw.replace(/^\.\//,'').replace(/\/$/,'')
    const parts=name.split('/')
    check(name.length<=1024&&parts.length<=32&&parts.every(p=>validName(p)&&
      !/[\\:<>"|?*\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]|[. ]$/.test(p)&&
      !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)))
    check(Number.isSafeInteger(bytes)&&bytes>=0&&(!dir||!bytes)&&(size+=bytes)<=expandedLimit)
    for(let i=1;i<=parts.length;i++){
      const path=parts.slice(0,i).join('/')
      const key=path.normalize('NFC').toLowerCase()
      const explicit=i===parts.length
      const old=seen.get(key)
      if(old)check(old.path===path&&old.dir&&(!explicit||dir&&!old.explicit))
      if(!old||explicit)seen.set(key,{path,dir:!explicit||dir,explicit})
      check(seen.size<=countLimit)
    }
    return name
  }
}

// Read classic ZIP central directory and local headers independently. No filenames
// are passed to an OS extractor. Only store/deflate with verified lengths and CRC.
async function zip(buf:Buffer) {
  const end=buf.length-22
  check(end>=0&&buf.readUInt32LE(end)===0x06054b50&&buf.readUInt32LE(end+4)===0&&buf.readUInt16LE(end+20)===0)
  const count=buf.readUInt16LE(end+10), limit=buf.readUInt32LE(end+16)
  check(count>0&&count<=countLimit&&buf.readUInt16LE(end+8)===count&&limit+buf.readUInt32LE(end+12)===end)
  const add=pathsIndex(), entries:Entry[]=[]
  let p=limit
  for(let i=0;i<count;i++){
    check(p+46<=end&&buf.readUInt32LE(p)===0x02014b50)
    const flags=buf.readUInt16LE(p+8),method=buf.readUInt16LE(p+10)
    const crc=buf.readUInt32LE(p+16),packed=buf.readUInt32LE(p+20),size=buf.readUInt32LE(p+24)
    const length=buf.readUInt16LE(p+28),attr=buf.readUInt32LE(p+38),offset=buf.readUInt32LE(p+42)
    check(!(flags&~0x080e)&&(method===0||method===8)&&buf.readUInt16LE(p+34)===0)
    check(offset+30<=limit&&buf.readUInt32LE(offset)===0x04034b50&&buf.readUInt16LE(offset+6)===flags&&buf.readUInt16LE(offset+8)===method)
    const start=offset+30+length+buf.readUInt16LE(offset+28)
    const raw=buf.subarray(p+46,p+46+length)
    check(buf.readUInt16LE(offset+26)===length&&start+packed<=limit&&raw.equals(buf.subarray(offset+30,offset+30+length)))
    if(!(flags&8))check(buf.readUInt32LE(offset+14)===crc&&buf.readUInt32LE(offset+18)===packed&&buf.readUInt32LE(offset+22)===size)
    const path=utf8.decode(raw),dir=path.endsWith('/'),kind=attr>>>28
    check(!kind||kind===(dir?4:8))
    const name=add(path,dir,size)
    const input=buf.subarray(start,start+packed)
    const data=method===0?input:await promisify(inflateRaw)(input,{maxOutputLength:Math.max(1,size)})
    check(data.length===size&&crc32(data)===crc)
    entries.push({name,dir,data})
    p+=46+length+buf.readUInt16LE(p+30)+buf.readUInt16LE(p+32)
  }
  check(p===end)
  return entries
}

function tar(buf:Buffer){
  const add=pathsIndex(),entries:Entry[]=[]
  let p=0
  while(p+512<=buf.length){
    const block=buf.subarray(p,p+512)
    if(block.every(b=>!b))break
    const field=(offset:number,n:number)=>utf8.decode(block.subarray(offset,offset+n)).split('\0')[0]
    const octal=(offset:number,n:number)=>{
      const s=field(offset,n).trim()
      check(/^[0-7]+$/.test(s))
      return parseInt(s,8)
    }
    const expected=octal(148,8)
    check(block.reduce((sum,b,i)=>sum+(i>=148&&i<156?32:b),0)===expected)
    const size=octal(124,12),type=block[156],dir=type===53
    // Reject links, devices, sparse, PAX and GNU metadata overrides by default.
    check((dir||type===48||type===0)&&entries.length<countLimit&&p+512+size<=buf.length)
    const prefix=field(257,6)==='ustar'?field(345,155):''
    const path=(prefix?prefix+'/':'')+field(0,100)
    if(!dir||!/^\.\/?$/.test(path)){
      const name=add(path,dir,size)
      entries.push({name,dir,data:buf.subarray(p+512,p+512+size)})
    }
    p+=512+Math.ceil(size/512)*512
  }
  check(entries.length&&p+1024<=buf.length&&buf.subarray(p).every(b=>!b))
  return entries
}

export async function readArchive(path:string,input:Buffer):Promise<Entry[]> {
  check(input.length>0&&input.length<=compressedLimit)
  const opts={maxOutputLength:expandedLimit}
  if(/\.zip$/i.test(path))return zip(input)
  if(/\.(tar\.gz|tgz)$/i.test(path))return tar(await promisify(gunzip)(input,opts))
  if(/\.tar\.zst$/i.test(path))return tar(await promisify(zstdDecompress)(input,opts))
  if(/\.tar\.br$/i.test(path))return tar(await promisify(brotliDecompress)(input,{maxOutputLength:expandedLimit}))
  if(/\.tar$/i.test(path))return tar(input)
  const single=/^(.+)\.(gz|zst|br)$/i.exec(paths.basename(path))
  if(single){
    const inner=pathsIndex()(single[1],false,0)
    const ext=single[2].toLowerCase()
    const data=ext==='gz'
      ? await promisify(gunzip)(input,opts)
      : ext==='zst'
        ? await promisify(zstdDecompress)(input,opts)
        : await promisify(brotliDecompress)(input,{maxOutputLength:expandedLimit})
    check(data.length<=expandedLimit)
    return [{name:inner,dir:false,data}]
  }
  throw Error('仅支持 ZIP、TAR、TAR.GZ、TGZ、TAR.ZST、TAR.BR 及单文件 GZ/ZST/BR')
}

async function load(fs:RemoteFiles,path:string){
  assertPath(path,true)
  await verifyRemoteFolder(fs,paths.parent(path))
  const stat=await fs.stat(path)
  check(stat.isFile()&&stat.size<=compressedLimit)
  const chunks:Buffer[]=[]
  let total=0
  for await(const data of fs.sftp.createReadStream(path)){
    check((total+=data.length)<=stat.size)
    chunks.push(data)
  }
  check(total===stat.size)
  const raw=Buffer.concat(chunks)
  const digest=createHash('sha256').update(raw).digest('hex')
  return {digest,entries:await readArchive(path,raw)}
}

export class Archives {
  private plans=new Map<string,{fs:RemoteFiles;path:string;target:string;digest:string;expires:number}>()
  clear(){this.plans.clear()}
  async preview(fs:RemoteFiles,path:string):Promise<ArchiveSummary>{
    const {entries,digest}=await load(fs,path)
    const ticket=randomUUID()
    const target=paths.join(paths.parent(path),paths.basename(path).slice(0,160)+'.unpacked')
    for(const [key,v]of this.plans)if(v.fs===fs||Date.now()>=v.expires)this.plans.delete(key)
    if(this.plans.size>=16)this.plans.delete(this.plans.keys().next().value!)
    this.plans.set(ticket,{fs,path,target,digest,expires:Date.now()+120000})
    return {ticket,target,entries:entries.map(({name,dir,data})=>({name,dir,size:data.length}))}
  }
  async extract(fs:RemoteFiles,ticket:string,valid:()=>boolean){
    const plan=this.plans.get(ticket)
    this.plans.delete(ticket)
    if(!plan||plan.fs!==fs||Date.now()>=plan.expires||!valid())throw Error('预览已失效')
    const {entries,digest}=await load(fs,plan.path)
    if(digest!==plan.digest)throw Error('压缩包已更改，请重新预览')
    const target=plan.target
    const parent=paths.parent(target)
    const stage=paths.join(parent,'.astra-'+randomUUID()+'.unpack')
    const guard=()=>{if(!valid())throw Error('会话已更改，已停止解压')}
    await fs.assertNew(target)
    guard()
    await sftpCall(done=>fs.sftp.mkdir(stage,{mode:0o700},done))
    const dirs=new Set<string>()
    try{
      for(const e of entries){
        guard()
        const parts=e.name.split('/')
        if(!e.dir)parts.pop()
        let base=stage
        for(const p of parts){
          const next=paths.join(base,p)
          if(!dirs.has(next)){
            await verifyRemoteFolder(fs,base)
            guard()
            await sftpCall(done=>fs.sftp.mkdir(next,{mode:0o700},done))
            dirs.add(next)
          }
          base=next
        }
        if(!e.dir){
          await verifyRemoteFolder(fs,base)
          guard()
          const out=paths.join(stage,e.name)
          await sftpCall(done=>fs.sftp.writeFile(out,e.data,{flag:'wx',mode:0o600},done))
          const info=await fs.stat(out)
          check(info.isFile()&&info.size===e.data.length)
        }
      }
      await verifyRemoteFolder(fs,stage)
      guard()
      await fs.renameNew(stage,target)
    }catch{
      throw Error('解压中断，未覆盖目标。请核查远程临时目录 '+stage)
    }
  }
}
