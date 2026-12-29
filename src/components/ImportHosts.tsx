import { uiNotice, uiText } from '../core/ui-text'

import {useEffect,useRef,useState} from 'react'
import {hostIdentity,importMetadata} from '../core/host-import'
import {buildRedactedSshImportFeedback,defaultSelectedImportIds,diffImportedHosts} from '../core/ssh-import'
import {errorMessage,target} from '../core/shared'
import type {ImportedHost} from '../core/types'
import {web} from '../core/workspace'
import {Frame,FormError} from './DialogFrame'
import type {UI} from './common'
export function ImportHosts({ws}:UI){
  const [rows,set]=useState<ImportedHost[]>([])
  const [ids,select]=useState<string[]>([])
  const [message,info]=useState(uiText('import.chooseALocalConfigOrClientExport'))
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
          if(file.size>4*1024*1024)throw new Error(uiText('import.eachFileMustBe4MbOr'))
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
      select(defaultSelectedImportIds(list))
      setRescanned(again||!files)
      const added=list.filter(i=>i.status!=='unchanged'&&i.status!=='changed').length
      info(list.length?uiText('import.readyToImport')+added+uiText('import.hostsDuplicatesExcluded'):uiText('import.noNewHostsFoundCheckTheFormat'))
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
        setKnownNote(uiText('settings.imported')+summary.imported+uiText('error.hostFingerprints')+(summary.conflicts?uiText('files.skipped')+summary.conflicts+uiText('error.conflictingRecords'):''))
      }
      ws.dismiss();ws.notify(uiText('settings.imported')+items.length+uiText('settings.hosts2')+(failed?uiText('import.including')+failed+uiText('import.thatRequireANewPrivateKeySelection'):''),failed?'info':'success')
    }catch(e){fail(errorMessage(e))}
    finally{wait(false)}
  }
  const newImportable = rows.filter(r => r.status !== 'unchanged' && r.status !== 'changed')
  const allNewSelected = newImportable.length > 0 && newImportable.every(r => ids.includes(r.host.id))
  const unsupportedNames = [...new Set(rows.flatMap(r => r.unrecognized ?? []).map(d => d.trim()).filter(Boolean))]
  const feedbackSnippet = buildRedactedSshImportFeedback(rows)
  const copyFeedback = async () => {
    if (!feedbackSnippet) return
    await ws.copy(feedbackSnippet)
    ws.notify(uiText('import.redactedFeedbackCopied'), 'info')
  }
  return <Frame ws={ws} title={uiText('settings.importHosts')} className="import-dialog" busy={busy}>
    <div className="form-body">
      <div className="button-group">
        <button className="secondary" disabled={web||busy} onClick={()=>void load()}>{uiText('import.scanSshConfig')}</button>
        <button className="secondary" disabled={web||busy||!rescanned} onClick={()=>void load(undefined,true)}>{uiText('error.rescanAndCompare')}</button>
        <button className="secondary" disabled={busy} onClick={()=>ref.current?.click()}>{uiText('import.chooseExport')}</button>
      </div>
      <input type="file" ref={ref} hidden multiple accept=".reg,.json,.csv,.xsh,.ini,.mxtsessions,.session,.txt" onChange={e=>{const files=Array.from(e.target.files??[]);if(files.length)void load(files);e.target.value=''}}/>
      <p className="form-note">{uiText('error.supportsIncludeHostDefaultsAndProxyjumpChains')}</p>
      <p className="form-note">{uiText('import.keyPathOnlyNote')}</p>
      <p className="form-note">{uiText('import.importCommonSshProfilesFromFinalshellXshell')}</p>
      {!web&&<label className="import-known"><input type="checkbox" checked={importKnown} onChange={e=>setImportKnown(e.target.checked)}/>{uiText('error.alsoImportHostFingerprintsFromSshKnown')}</label>}
      <span role="status">{message}</span>
      {knownNote&&<p className="form-note">{knownNote}</p>}
      {unsupportedNames.length>0&&<div className="form-note import-unsupported" role="note">
        <span>{uiText('import.unsupportedSummary', unsupportedNames.slice(0, 8).join(', '))}</span>{' '}
        <button type="button" className="link" onClick={()=>void copyFeedback()}>{uiText('import.copyRedactedFeedback')}</button>
      </div>}
      {!!rows.length&&<div className="import-list">
        {newImportable.length>0&&<label><input type="checkbox" checked={allNewSelected} onChange={e=>{
          const existingChecked = ids.filter(id => !newImportable.some(r => r.host.id === id))
          select(e.target.checked ? [...existingChecked, ...newImportable.map(r => r.host.id)] : existingChecked)
        }}/>{uiText('import.selectAllNew')}</label>}
        {rows.map(row=>{
          const {host:h,key,warning}=row
          return <label key={h.id} className={row.status==='unchanged'?'muted':undefined}>
            <input type="checkbox" disabled={row.status==='unchanged'} checked={ids.includes(h.id)} onChange={e=>select(e.target.checked?[...ids,h.id]:ids.filter(id=>id!==h.id))}/>
            <strong>{h.name}</strong>
            <span>{h.user}@{target(h)}</span>
            <small>
              {row.status==='changed'?uiText('import.existsSkipDefault'):row.status==='unchanged'?uiText('error.upToDate'):''}
              {row.jumpChain?.length?uiText('error.jump')+row.jumpChain.join(' → '):''}
              {warning ? uiNotice(warning) : key?.name || h.proxy?.type}
              {row.unrecognized?.length?uiText('error.unrecognized')+row.unrecognized.slice(0,4).join(', '):''}
            </small>
          </label>
        })}
      </div>}
      <FormError message={error}/>
    </div>
    <footer className="dialog-actions"><button className="secondary" onClick={()=>ws.dismiss()}>{uiText('settings.cancel')}</button><button className="primary" disabled={busy||!ids.length} onClick={()=>void save()}>{uiText('import.importSelected')} {ids.length||''}</button></footer>
  </Frame>
}
