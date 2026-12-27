
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { applyEdits, modify, parse as parseJson, visit, type ParseError } from 'jsonc-parser'
import { parse as parseToml } from 'smol-toml'
import { mcpSnippet, type AiStatus, type LocalMcpClient, type McpClientId } from '../src/core/ai-types'

type Doc=Record<string,unknown>
function record(x:unknown):x is Doc{return !!x && typeof x==='object' && !Array.isArray(x)}
function parse(text:string,toml:boolean):Doc {
  try{
    const errors:ParseError[]=[]
    const json=text.trim()?text:'{}'
    if(!toml){
      const keys:Set<string>[]=[]
      visit(json,{
        onObjectBegin:()=>{keys.push(new Set())},
        onObjectProperty:key=>{
          const local=keys[keys.length-1]
          if(local.has(key) || key==='__proto__')throw new Error('配置字段不明确')
          local.add(key)
        },
        onObjectEnd:()=>{keys.pop()},
      },{allowTrailingComma:true})
    }
    const result=toml?parseToml(text):parseJson(json,errors,{allowTrailingComma:true})
    if(!errors.length && record(result))return result
  }catch{ /* do not include file contents in IPC errors */ }
  throw new Error('原配置格式无法安全识别，已保留原件')
}
function strip(doc:Doc,key:string) {
  const table=doc[key]
  if(table===undefined)return
  if(!record(table))throw new Error('MCP 配置不是对象，已停止写入')
  const entry=table.astrashell
  delete table.astrashell
  if(!Object.keys(table).length)delete doc[key]
  return entry
}
// Preserve comments, unrelated settings and line endings. Verify semantic equality outside the owned key.
export function mergeClientConfig(source:string,id:McpClientId,status:AiStatus){
  const toml=id==='codex'
  const key=toml?'mcp_servers':'mcpServers'
  const bom=source.startsWith('\ufeff')?'\ufeff':''
  const text=source.slice(bom.length)
  const old=parse(text,toml)
  const current=strip(old,key)
  const snippet=mcpSnippet(id,status)
  const desired=strip(parse(snippet,toml),key)
  if(isDeepStrictEqual(current,desired))return source
  const eol=text.includes('\r\n')?'\r\n':'\n'
  let next:string
  if(!toml){
    const original=text.trim()?text:'{}'
    const edits=modify(original,[key,'astrashell'],desired,{formattingOptions:{tabSize:2,insertSpaces:true,eol}})
    next=applyEdits(original,edits)
  }else{
    const lines=text.split(eol)
    let inside=false,found=false
    const kept:string[]=[]
    for(const line of lines){
      if(/^\s*\[/.test(line)){
        inside=/^\s*\[\s*(?:"mcp_servers"|'mcp_servers'|mcp_servers)\s*\.\s*(?:"astrashell"|'astrashell'|astrashell)\s*(?:\.|\])/.test(line)
        if(inside)found=true
      }
      if(!inside || /^\s*#/.test(line))kept.push(line)
    }
    if(current!==undefined&&!found)throw new Error('现有 Codex 设置使用内联表，请手动合并 AstraShell 配置')
    const prefix=kept.join(eol)
    next=prefix+(prefix&&!prefix.endsWith(eol)?eol:'')+snippet.replaceAll('\n',eol)+eol
  }
  const changed=parse(next,toml)
  if(!isDeepStrictEqual(strip(changed,key),desired)||!isDeepStrictEqual(changed,old))throw new Error('合并校验未通过，已保留原件')
  return bom+next
}
async function info(path:string) {
  try {return await lstat(path)}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT') throw e}
}
export class McpClients{
  private busy=false
  constructor(private home:string,private appData:string){}
  async detect():Promise<LocalMcpClient[]>{
    const entries:[McpClientId,string,string][]=[
      ['cursor','Cursor',join(this.home,'.cursor','mcp.json')],
      ['claude','Claude Desktop',join(this.appData,'Claude','claude_desktop_config.json')],
      ['codex','Codex',join(this.home,'.codex','config.toml')],
    ]
    return Promise.all(entries.map(async([id,name,path])=>{
      const dir=await info(dirname(path))
      const file=await info(path)
      return {id,name,path,installed:!!dir?.isDirectory()&&(!file||file.isFile()),exists:!!file?.isFile()}
    }))
  }
  async write(ids:McpClientId[],status:AiStatus){
    if(this.busy||!status.running||!Array.isArray(ids)||!ids.length||ids.length>3)throw new Error('请先开启 MCP 并选择客户端')
    this.busy=true
    try{
      const clients=await this.detect()
      const plans=await Promise.all([...new Set(ids)].map(async id=>{
        const client=clients.find(c=>c.id===id && c.installed)
        if(!client)throw new Error('客户端未检测到或路径不安全')
        const {path,exists}=client
        const stat=await info(path)
        if(stat && (!stat.isFile()||stat.size>4*1024*1024||stat.nlink!==1))throw new Error('不支持的配置文件，已停止写入')
        const bytes=exists?await readFile(path):Buffer.alloc(0)
        const source=bytes.toString('utf8')
        if(!Buffer.from(source).equals(bytes))throw new Error('需要 UTF-8 格式的配置文件')
        const next=mergeClientConfig(source,id,status)
        return {path,source,exists,next,name:client.name}
      }))
      const results=[]
      for(const {path,source,exists,next,name} of plans){
        if(next===source){results.push(name+' 已是最新');continue}
        const backup=path+'.'+Date.now()+'.bak'
        const tmp=path+'.'+randomUUID()+'.tmp'
        if(exists)await writeFile(backup,source,{flag:'wx',mode:0o600})
        if(!exists)await writeFile(path,next,{flag:'wx',mode:0o600})
        else try{
          await writeFile(tmp,next,{flag:'wx',mode:0o600})
          if((await readFile(path,'utf8'))!==source)throw new Error('检测到并发修改，请重新检测')
          await rename(tmp,path)
        }finally{await rm(tmp,{force:true}).catch(()=>{})}
        results.push(name+(exists?' 已更新并备份':' 已创建配置'))
      }
      return results
    }finally{this.busy=false}
  }
}
