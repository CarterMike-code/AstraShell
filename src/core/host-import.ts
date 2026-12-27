import { uiText } from './ui-text'

import { id, validHost } from './shared'
import type { Host } from './types'

const fields=(row:string)=>{
  const out:string[]=[]
  let quoted=false,value=''
  for(let i=0;i<row.length;i++){
    if(row[i]==='"'){
      if(quoted && row[i+1]==='"'){value+='"';i++}
      else quoted=!quoted
    }else if(!quoted && (row[i]===','||row[i]==='\t')){out.push(value.trim());value=''}
    else value+=row[i]
  }
  out.push(value.trim())
  return out
}
export function importMetadata(text:string,filename:string):Host[] {
  const rows:Host[]=[]
  const jumpRefs=new Map<string,string>()
  const data=text.replace(/^\ufeff/,'').trim()
  if(!data||data.length>4*1024*1024)return rows
  const add=(item:Record<string,unknown>)=>{
    if(rows.length>=500)return
    const m=new Map<string,string>()
    for(const [key,v] of Object.entries(item)){
      if(typeof v==='string'||typeof v==='number')m.set(key.toLowerCase().replace(/[\s_-]/g,''),String(v).trim())
    }
    const first=(...keys:string[])=>keys.map(k=>m.get(k)).find(Boolean)
    const address=first('host','hostname','address','hostaddress','ip','ipaddress','server','主机','地址','主机地址')
    if(!address || /^(?:rdp|telnet|serial|ftp)$/i.test(first('protocol')||''))return
    const host:Host={id:id(),address,port:Number(first('port','portnumber','端口')??22),user:first('username','user','login','loginname','用户名','用户')??'root',name:first('name','label','sessionname','displayname','alias','名称','连接名称')||address,group:first('group','grouppath','folder','groupname','分组')||'导入的主机',auth:first('identityfile','privatekeypath')?'key':'password',os:'linux'}
    const jump=first('proxyjump','jumphost','jumphostname','bastion','跳板机')
    if(validHost(host)){
      rows.push(host)
      if(jump)jumpRefs.set(host.id,jump)
    }
  }
  if(/\.json$/i.test(filename)||data.startsWith('{')||/^\[\s*\{/.test(data)){
    const visit=(obj:unknown,depth=0,parent='')=>{
      if(depth>24||!obj||typeof obj!=='object'||rows.length>=500)return
      if(Array.isArray(obj)){for(const child of obj)visit(child,depth+1,parent);return}
      const item=obj as Record<string,unknown>
      if(item.type==='ssh'&&item.options&&typeof item.options==='object'){
        add({...item.options,name:item.name,group:item.group??parent});return
      }
      add({...item,...(parent&&!item.group?{group:parent}:{})})
      for(const [key,child] of Object.entries(item)){
        if(!child||typeof child!=='object'||/credentials|password|keys?|secret|authentication/i.test(key))continue
        const group=/^(children|folders|sessions|hosts|connections)$/i.test(key)&&typeof item.name==='string'?[parent,item.name].filter(Boolean).join('/'):parent
        visit(child,depth+1,group)
      }
    }
    try{visit(JSON.parse(data))}catch{throw new Error(uiText('demo.cannotReadThisJsonFile'))}
  }else if(/\.reg$/i.test(filename)){
    // Parse exported PuTTY sessions as inert text. Never query or import the registry.
    for(const section of data.split(/^\[/m)){
      const match=/^HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\([^\]\r\n]+)\]/i.exec(section)
      if(!match)continue
      const item:Record<string,string>={}
      try{item.name=decodeURIComponent(match[1])}catch{item.name=match[1]}
      for(const line of section.split(/\r?\n/)){
        const text=/^"(HostName|UserName|Protocol)"="([^"]*)"$/.exec(line)
        const port=/^"PortNumber"=dword:([0-9a-f]{8})$/i.exec(line)
        if(text)item[text[1]]=text[2]
        if(port)item.port=String(parseInt(port[1],16))
      }
      if(!item.Protocol||item.Protocol==='ssh')add({...item,group:'PuTTY'})
    }
  }else if(/\.csv$/i.test(filename)||/^(?:name|host|名称|主机)[^\n]*,/i.test(data)){
    const [header,...rest]=data.split(/\r?\n/)
    const names=fields(header)
    for(const row of rest){
      const values=fields(row)
      add(Object.fromEntries(names.map((n,i)=>[n,values[i]])))
      if(rows.length>=500)break
    }
  }else{
    // Xshell .xsh and MobaXterm [Bookmarks] SSH entries. No password fields or commands are imported.
    const values:Record<string,string>=Object.create(null)
    for(const line of data.split(/\r?\n/)){
      const crt=/^([SD]):"(Hostname|Username|\[SSH2\] Port|Protocol Name)"=(.*)$/i.exec(line)
      if(crt){
        if(crt[1]==='D'&&/^[a-f0-9]{8}$/i.test(crt[3]))values.port=String(parseInt(crt[3],16))
        else if(crt[2]==='Protocol Name')values.protocol=crt[3]
        else values[crt[2]]=crt[3]
        continue
      }
      const parts=line.match(/^\s*([^=;#]+?)\s*=\s*(.+)$/)
      if(!parts)continue
      const [,key,v]=parts
      if(/^#[^#]*#0%/.test(v)){
        const [,host,port,user]=v.split('%')
        add({name:key,host,port,user})
      }else if(/^(?:host|port|username|user|hostname|protocol|name|sessionname|loginname)$/i.test(key))values[key]=v.trim()
    }
    add({name:filename.replace(/\.[^.]+$/,''),...values})
  }
  resolveImportedJumpChains(rows,jumpRefs)
  return rows
}

/** Resolve imported jump-host references (by name, address, or user@address[:port])
 * into jumpHostId links while rejecting self-links, cycles, and chains deeper than 3 hops. */
export function resolveImportedJumpChains(rows:Host[], refs:Map<string,string>){
  if(!refs.size)return
  const byId=new Map(rows.map(h=>[h.id,h]))
  const findTarget=(ref:string,selfId:string)=>{
    const clean=ref.trim().toLowerCase()
    const matches=rows.filter(h=>h.id!==selfId&&(
      h.name.toLowerCase()===clean ||
      h.address.toLowerCase()===clean ||
      (h.user+'@'+h.address).toLowerCase()===clean ||
      (h.user+'@'+h.address+':'+h.port).toLowerCase()===clean
    ))
    return matches.length===1?matches[0].id:undefined
  }
  for(const [hostId,ref] of refs){
    const host=byId.get(hostId)
    const jumpId=findTarget(ref,hostId)
    if(host&&jumpId)host.jumpHostId=jumpId
  }
  const invalid=new Set<string>()
  for(const host of rows){
    if(!host.jumpHostId)continue
    const seen=new Set<string>([host.id])
    let cur:Host|undefined=byId.get(host.jumpHostId),hops=0
    while(cur){
      hops++
      if(hops>3||seen.has(cur.id)){invalid.add(host.id);break}
      seen.add(cur.id)
      cur=cur.jumpHostId?byId.get(cur.jumpHostId):undefined
    }
  }
  for(const hostId of invalid)delete byId.get(hostId)!.jumpHostId
}
export const hostIdentity=(h:Host)=>JSON.stringify([h.address.toLowerCase(),h.port,h.user])
