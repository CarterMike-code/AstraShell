import { uiNotice, uiText } from '../core/ui-text'

import {useEffect,useRef,useState} from 'react'
import {hostIdentity,importMetadata} from '../core/host-import'
import {diffImportedHosts} from '../core/ssh-import'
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
  const [knownNote,setKnownNote]=useState('')
  const [importKnown,setImportKnown]=useState(false)
  const [rescanned,setRescanned]=useState(false)
  const ref=useRef<HTMLInputElement>(null)
  const tokens=useRef<string[]>([])
  const release=()=>{for(const id of tokens.current)window.astra?.releaseKey(id);tokens.current=[]}
  useEffect(()=>release,[])
  const load=async(files?:File[],again=false)=>{
    wait(true);fail('');release();setKnownNote('')
    try{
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
      const preview=files?items:diffImportedHosts(items,ws.hosts)
      const seen=new Set(ws.hosts.map(hostIdentity))
      const list=(files?preview.filter(({host})=>{const k=hostIdentity(host);if(seen.has(k))return false;seen.add(k);return true}):preview).slice(0,500)
      set(list)
      select(list.filter(i=>i.status!=='unchanged'&&!i.warning).map(r=>r.host.id))
      setRescanned(again||!files)
      const added=list.filter(i=>i.status!=='unchanged').length
      info(list.length?uiText('可导入 ')+added+uiText(' 台 · 重复项已过滤'):uiText('未发现新主机，请检查文件格式或是否已导入。'))
    }catch(e){fail(errorMessage(e));set([]);select([])}
    finally{wait(false)}
  }
  const save=async()=>{
    wait(true)
    try{
      const items=rows.filter(r=>ids.includes(r.host.id))
      if(rows.some(r=>r.sourceAlias||r.host.sshAlias))ws.applyImportedHosts(items.map(r=>r.host))
      else ws.addHosts(items.map(r=>r.host))
      let failed=0
      for(const row of items)if(row.key)try{await window.astra!.rememberKey(row.host,row.key.id)}catch{failed++}
      if(importKnown&&window.astra?.importKnownHosts){
        const summary=await window.astra.importKnownHosts()
        setKnownNote(uiText('已导入 ')+summary.imported+uiText(' 条主机指纹')+(summary.conflicts?uiText('，跳过 ')+summary.conflicts+uiText(' 条冲突记录'):''))
      }
      ws.dismiss();ws.notify(uiText('已导入 ')+items.length+uiText(' 台主机')+(failed?uiText('，其中 ')+failed+uiText(' 台需要重新选择私钥'):''),failed?'info':'success')
    }catch(e){fail(errorMessage(e))}
    finally{wait(false)}
  }
  return <Frame ws={ws} title={uiText('导入外部主机')} className="import-dialog" busy={busy}>
    <div className="form-body">
      <div className="button-group">
        <button className="secondary" disabled={web||busy} onClick={()=>void load()}>{uiText('扫描 ~/.ssh/config')}</button>
        <button className="secondary" disabled={web||busy||!rescanned} onClick={()=>void load(undefined,true)}>{uiText('重新扫描并对比')}</button>
        <button className="secondary" disabled={busy} onClick={()=>ref.current?.click()}>{uiText('选择导出文件')}</button>
      </div>
      <input type="file" ref={ref} hidden multiple accept=".reg,.json,.csv,.xsh,.ini,.mxtsessions,.session,.txt" onChange={e=>{const files=Array.from(e.target.files??[]);if(files.length)void load(files);e.target.value=''}}/>
      <p className="form-note">{uiText('支持 Include、Host * 默认值和 ProxyJump 跳板链。只导入连接信息，不导入密码或执行配置命令。')}</p>
      <p className="form-note">{uiText('支持 FinalShell、Xshell、MobaXterm、SecureCRT、PuTTY .reg、Termius CSV 和 Tabby JSON 的常见 SSH 元数据。只导入连接信息，不导入密码或执行配置命令。')}</p>
      {!web&&<label className="import-known"><input type="checkbox" checked={importKnown} onChange={e=>setImportKnown(e.target.checked)}/>{uiText('同时导入 ~/.ssh/known_hosts 中的主机指纹')}</label>}
      <span role="status">{message}</span>
      {knownNote&&<p className="form-note">{knownNote}</p>}
      {!!rows.length&&<div className="import-list">
        <label><input type="checkbox" checked={ids.length===rows.filter(r=>r.status!=='unchanged').length&&ids.length>0} onChange={e=>select(e.target.checked?rows.filter(r=>r.status!=='unchanged').map(r=>r.host.id):[])}/>{uiText('全选')}</label>
        {rows.map(row=>{
          const {host:h,key,warning}=row
          return <label key={h.id} className={row.status==='unchanged'?'muted':undefined}>
            <input type="checkbox" disabled={row.status==='unchanged'} checked={ids.includes(h.id)} onChange={e=>select(e.target.checked?[...ids,h.id]:ids.filter(id=>id!==h.id))}/>
            <strong>{h.name}</strong>
            <span>{h.user}@{target(h)}</span>
            <small>
              {row.status==='changed'?uiText('配置有变化'):row.status==='unchanged'?uiText('已是最新'):''}
              {row.jumpChain?.length?uiText('跳板 ')+row.jumpChain.join(' → '):''}
              {warning ? uiNotice(warning) : key?.name || h.proxy?.type}
              {row.unrecognized?.length?uiText('未识别：')+row.unrecognized.slice(0,4).join(', '):''}
            </small>
          </label>
        })}
      </div>}
      <FormError message={error}/>
    </div>
    <footer className="dialog-actions"><button className="secondary" onClick={()=>ws.dismiss()}>{uiText('取消')}</button><button className="primary" disabled={busy||!ids.length} onClick={()=>void save()}>{uiText('导入所选')} {ids.length||''}</button></footer>
  </Frame>
}
