import { uiNotice, uiText } from '../core/ui-text'

import {useEffect,useRef,useState} from 'react'
import {hostIdentity,importMetadata} from '../core/host-import'
import {errorMessage,target} from '../core/shared'
import type {ImportedHost} from '../core/types'
import {web} from '../core/workspace'
import {Frame,FormError} from './DialogFrame'
import type {UI} from './common'
export function ImportHosts({ws}:UI){
  const [rows,set]=useState<ImportedHost[]>([])
  const [ids,select]=useState<string[]>([])
  const [message,info]=useState(uiText('选择本机配置或客户端导出文件。'))
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const ref=useRef<HTMLInputElement>(null)
  const tokens=useRef<string[]>([])
  const release=()=>{for(const id of tokens.current)window.astra?.releaseKey(id);tokens.current=[]}
  useEffect(()=>release,[])
  const load=async(files?:File[])=>{
    wait(true);fail('');release()
    try{
      const seen=new Set(ws.hosts.map(hostIdentity))
      const items:ImportedHost[]=[]
      if(files){
        for(const file of files.slice(0,100)){
          if(file.size>4*1024*1024)throw new Error(uiText('单个配置文件不能超过 4 MB'))
          const bytes=new Uint8Array(await file.arrayBuffer())
          const text=new TextDecoder(bytes[0]===255&&bytes[1]===254?'utf-16le':'utf-8').decode(bytes)
          items.push(...importMetadata(text,file.name).map(host=>({host})))
        }
      }else items.push(...await window.astra!.scanSshConfig())
      tokens.current=items.flatMap(i=>i.key?[i.key.id]:[])
      const list=items.filter(({host})=>{const k=hostIdentity(host);if(seen.has(k))return false;seen.add(k);return true}).slice(0,500)
      set(list);select(list.filter(i=>!i.warning).map(r=>r.host.id))
      info(list.length?uiText('可导入 ')+list.length+uiText(' 台 · 重复项已过滤'):uiText('未发现新主机，请检查文件格式或是否已导入。'))
    }catch(e){fail(errorMessage(e));set([]);select([])}
    finally{wait(false)}
  }
  const save=async()=>{
    wait(true)
    try{
      const items=rows.filter(r=>ids.includes(r.host.id))
      ws.addHosts(items.map(r=>r.host))
      let failed=0
      for(const row of items)if(row.key)try{await window.astra!.rememberKey(row.host,row.key.id)}catch{failed++}
      ws.dismiss();ws.notify(uiText('已导入 ')+items.length+uiText(' 台主机')+(failed?uiText('，其中 ')+failed+uiText(' 台需要重新选择私钥'):''),failed?'info':'success')
    }catch(e){fail(errorMessage(e))}
    finally{wait(false)}
  }
  return <Frame ws={ws} title={uiText('导入外部主机')} className="import-dialog" busy={busy}>
    <div className="form-body">
      <div className="button-group"><button className="secondary" disabled={web||busy} onClick={()=>void load()}>{uiText('扫描 ~/.ssh/config')}</button><button className="secondary" disabled={busy} onClick={()=>ref.current?.click()}>{uiText('选择导出文件')}</button></div>
      <input type="file" ref={ref} hidden multiple accept=".reg,.json,.csv,.xsh,.ini,.mxtsessions,.session,.txt" onChange={e=>{const files=Array.from(e.target.files??[]);if(files.length)void load(files);e.target.value=''}}/>
      <p className="form-note">{uiText('支持 FinalShell、Xshell、MobaXterm、SecureCRT、PuTTY .reg、Termius CSV 和 Tabby JSON 的常见 SSH 元数据。只导入连接信息，不导入密码或执行配置命令。')}</p>
      <span role="status">{message}</span>
      {!!rows.length&&<div className="import-list">
        <label><input type="checkbox" checked={ids.length===rows.length} onChange={e=>select(e.target.checked?rows.map(r=>r.host.id):[])}/>{uiText('全选')}</label>
        {rows.map(({host:h,key,warning})=><label key={h.id}><input type="checkbox" checked={ids.includes(h.id)} onChange={e=>select(e.target.checked?[...ids,h.id]:ids.filter(id=>id!==h.id))}/><strong>{h.name}</strong><span>{h.user}@{target(h)}</span><small>{warning ? uiNotice(warning) : key?.name || h.proxy?.type}</small></label>)}
      </div>}
      <FormError message={error}/>
    </div>
    <footer className="dialog-actions"><button className="secondary" onClick={()=>ws.dismiss()}>{uiText('取消')}</button><button className="primary" disabled={busy||!ids.length} onClick={()=>void save()}>{uiText('导入所选')} {ids.length||''}</button></footer>
  </Frame>
}
