import { uiText } from '../core/ui-text'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, FileSearch, FolderSync, Pause, Play, RefreshCw } from 'lucide-react'
import type { FileWindow, SyncDiffSummary, SyncDirection } from '../core/types'
import type { Sheet } from '../core/workspace'
import { errorMessage, formatBytes, paths } from '../core/shared'
import { combineTail, hexDump, IMAGE_LIMIT, imageType, PAGE_SIZE, textChunk } from '../core/preview'
import { Field, FormError, Frame, Segments } from './DialogFrame'
import { Spinner, Tool, type UI } from './common'
import '../styles/file-inspector.css'

export function FilePreview({ws,sheet}:UI & {sheet:Extract<Sheet,{type:'file-preview'}>}) {
  const {session,path}=sheet
  const [mode,pick]=useState(sheet.mode)
  const [data,setData]=useState<FileWindow>()
  const [image,setImage]=useState('')
  const [encoding,setEncoding]=useState('utf-8')
  const [error,fail]=useState('')
  const [paused,pause]=useState(false)
  const [offset,setOffset]=useState(0)
  const [search,setSearch]=useState('')
  const [tick,reload]=useState(0)
  const output=useRef<HTMLPreElement>(null)
  const tail=mode==='tail'
  const size=mode==='hex'?4096:PAGE_SIZE
  useEffect(()=>{
    let closed=false,timer:number|undefined,url=''
    if(tail&&paused)return
    let previous:FileWindow|undefined
    fail('');setImage('');setData(undefined)
    const read=async(start:number|'end',length:number):Promise<FileWindow>=>{
      if(!session.demo)return window.astra!.fileWindow(session.id,path,start,length)
      const bytes=session.demo.bytes(path)
      const position=start==='end'?Math.max(0,bytes.length-length):Math.min(start,bytes.length)
      return {offset:position, size:bytes.length,mtime:session.demo.get(path).mtime,bytes:bytes.slice(position,position+length)}
    }
    const fetchNext=async()=>{
      try{
        if(tail && document.hidden){timer=window.setTimeout(fetchNext,2000);return}
        if(mode==='image'){
          const buffers:ArrayBuffer[]=[]
          let pos=0
          const first=await read(0,256*1024)
          if(closed)return
          if(first.size>IMAGE_LIMIT)throw new Error(uiText('files.imagePreviewsAreLimitedTo8Mb'))
          const type=imageType(first.bytes)
          while(pos<first.size){
            const part=pos===0?first:await read(pos,256*1024)
            if(closed)return
            if(!part.bytes.length || part.offset!==pos || part.mtime!==first.mtime || part.size!==first.size)throw new Error(uiText('files.imageChangedRefreshToContinue'))
            buffers.push(new Uint8Array(part.bytes).buffer)
            pos+=part.bytes.length
          }
          url=URL.createObjectURL(new Blob(buffers,{type}))
          setImage(url)
          setData(first)
          return
        }
        const cursor=previous?previous.offset+previous.bytes.length:0
        let next=await read(tail?previous?cursor:'end':offset,tail?PAGE_SIZE*2:size+(mode==='text'?3:0))
        if(closed)return
        if(tail && previous && (next.size<cursor || next.size-cursor>PAGE_SIZE*2 || (next.size===cursor && next.mtime!==previous.mtime))){
          next=await read('end',PAGE_SIZE*2)
          previous=undefined
        }
        if(closed)return
        if(!previous || next.bytes.length){
          previous=tail?combineTail(previous,next):next
          setData(previous)
        }
        if(tail)timer=window.setTimeout(fetchNext,1500)
      }catch(e){if(!closed)fail(errorMessage(e))}
    }
    void fetchNext()
    return ()=>{closed=true;clearTimeout(timer);if(url)URL.revokeObjectURL(url)}
  },[mode,offset,tick,paused,path,session,size,tail])
  const text=useMemo(()=>{
    if(!data || mode==='image')return ''
    const raw=mode==='hex'?hexDump(data):textChunk(data,data.offset,tail?PAGE_SIZE*2:size,encoding)
    return search?raw.split(/\r?\n/).filter(s=>s.toLowerCase().includes(search.toLowerCase())).join('\n'):raw
  },[data,mode,tail,size,encoding,search])
  useEffect(()=>{
    const el=output.current
    if(el)el.scrollTop=tail && !paused?el.scrollHeight:0
  },[data,tail,paused])
  const end=data?Math.min(data.size,data.offset+(tail?data.bytes.length:size)):0
  return <Frame ws={ws} title={uiText('files.readOnlyPreview')+paths.basename(path)} icon={FileSearch} className="file-inspector">
    <div className="inspect-tools">
      <Segments label={uiText('files.previewMode')} value={mode} onChange={v=>{pick(v);pause(false);setOffset(0);setSearch('')}} items={[
        {value:'text',label:uiText('files.text')}, {value:'hex',label:'Hex'}, {value:'tail',label:uiText('files.followLog')}, {value:'image',label:uiText('files.image')},
      ] as const}/>
      {mode!=='image' && <input aria-label={uiText('files.filterPreviewLines')} placeholder={uiText('files.filterLines')} value={search} onChange={e=>setSearch(e.target.value)}/>}
      {(tail||mode==='text') && <select aria-label={uiText('files.previewEncoding')} value={encoding} onChange={e=>setEncoding(e.target.value)}>
        {['utf-8','gbk','gb18030','shift_jis'].map(f=><option key={f} value={f}>{f.toUpperCase()}</option>)}
      </select>}
      {tail && <Tool icon={paused?Play:Pause} label={paused?uiText('files.resumeFollowing'):uiText('files.pauseFollowing')} onClick={()=>pause(!paused)}/>}
      <Tool icon={RefreshCw} label={uiText('files.refreshPreview')} onClick={()=>{pause(false);reload(tick+1)}}/>
    </div>
    <div className="inspect-content">
      {!data && !error && <Spinner/>}
      {data && (mode==='image'?<img alt={paths.basename(path)} src={image} onError={()=>fail(uiText('files.cannotDecodeImage'))}/>:
        <pre ref={output} className={mode==='hex'?'hex':''}>{text || (search?uiText('files.noMatchingLines'):uiText('files.emptyFile'))}</pre>)}
    </div>
    <FormError message={error}/>
    <footer className="dialog-actions">
      <small title={session.host.name+' · '+path}>{session.host.name} · {data && formatBytes(data.size)} {tail?(paused?uiText('sftp.paused'):uiText('files.updatedEvery15SLast64')):mode!=='image' && data?'· '+data.offset+' – '+end+uiText('files.bytes'):''}</small>
      <span className="space"/>
      {!tail && mode!=='image' && <>
        <Tool icon={ChevronLeft} label={uiText('files.previousPage')} disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-size))}/>
        <input type="number" min="1" max={data?Math.max(Math.ceil(data.size/size),1):1} aria-label={uiText('files.previewPage')} key={offset} defaultValue={1+Math.floor(offset/size)}
          onKeyDown={e=>{if(e.key==='Enter' && e.currentTarget.checkValidity() && data && e.currentTarget.value)setOffset((Number(e.currentTarget.value)-1)*size)}}/>
        <small>/ {data?Math.max(Math.ceil(data.size/size),1):'—'}</small>
        <Tool icon={ChevronRight} label={uiText('files.nextPage')} disabled={!data||end>=data.size} onClick={()=>setOffset(offset+size)}/>
      </>}
      <button className="secondary" onClick={()=>ws.dismiss()}>{uiText('palette.close')}</button>
    </footer>
  </Frame>
}

export function DirectorySync({ws,sheet}:UI & {sheet:Extract<Sheet,{type:'directory-sync'}>}) {
  const {session,path}=sheet
  const [direction,choose]=useState<SyncDirection>('up')
  const [exclude,setExclude]=useState('*.tmp, *.bak')
  const [listen,setListen]=useState(false)
  const [allowDelete,setAllowDelete]=useState(false)
  const [confirmDelete,setConfirmDelete]=useState(false)
  const [plan,preview]=useState<SyncDiffSummary>()
  const [busy,wait]=useState(false)
  const [error,fail]=useState('')
  const [offset,page]=useState(0)
  const rows=useMemo(()=>plan?[
    ...plan.updated.map(name=>({name,op:uiText('files.overwriteRemote'),up:true})),
    ...plan.replacedLocal.map(name=>({name,op:uiText('files.overwriteLocal'),up:false})),
    ...plan.added.map(name=>({name,op:uiText('files.addRemote'),up:true})),
    ...plan.downloads.map(name=>({name,op:uiText('files.addLocal'),up:false})),
    ...(plan.deletes??[]).map(name=>({name,op:uiText('files.mirrorDeletion'),up:null as boolean|null})),
    ...plan.conflicts.map(name=>({name,op:uiText('files.skipConflict'),up:null as boolean|null})),
  ]:[],[plan])
  const chooseDirectory=async()=>{
    wait(true);fail('');setListen(false);setConfirmDelete(false);preview(undefined);page(0)
    try {
      const next=await window.astra!.pickSyncDir!(session.id,path,direction,exclude.split(',').map(s=>s.trim()).filter(Boolean),allowDelete)
      preview(next??undefined)
    }catch(e){fail(errorMessage(e))}finally{wait(false)}
  }
  const apply=async()=>{
    if(!plan || busy)return
    if((plan.deletes?.length??0)>0 && !confirmDelete){fail(uiText('files.confirmDeletionOfExtraFilesFirst'));return}
    wait(true);fail('')
    try{
      const result=await window.astra!.runSyncDir!(session.id,plan.ticket,listen,confirmDelete)
      if(ws.sheet===sheet)ws.dismiss()
      ws.notify(uiText('files.uploaded')+result.uploaded+uiText('files.downloaded')+result.downloaded+uiText('sftp.items')+(result.deleted?uiText('files.deleted')+result.deleted+uiText('sftp.items'):'')+uiText('files.skipped')+(result.skipped+plan.conflicts.length)+uiText('sftp.items'))
    }catch(e){fail(errorMessage(e));preview(undefined)}finally{wait(false);void session.refresh()}
  }
  const deleteCount=plan?.deletes?.length??0
  const count=plan?rows.length-plan.conflicts.length:0
  return <Frame ws={ws} title={uiText('sftp.incrementalFolderSync')} icon={FolderSync} className="directory-sync" busy={busy}>
    <div className="form-body">
      <p>{session.host.name} · {path}</p>
      <fieldset disabled={busy}>
        <Segments label={uiText('files.syncDirection')} value={direction} onChange={d=>{choose(d);preview(undefined)}} items={[
          {value:'up',label:uiText('files.localRemote')},{value:'down',label:uiText('files.remoteLocal')},{value:'both',label:uiText('files.twoWay')},
        ] as const}/>
        <Field label={uiText('files.exclusions')} hint={uiText('files.separatePatternsWithCommasSupportsAndAlways')}>
          <input value={exclude} onChange={e=>{setExclude(e.target.value);preview(undefined)}}/>
        </Field>
        {direction!=='both'&&<label className="save-choice"><input type="checkbox" checked={allowDelete} onChange={e=>{setAllowDelete(e.target.checked);setConfirmDelete(false);preview(undefined)}}/>{uiText('files.allowMirrorDeletionOfExtraFilesAt')}</label>}
        <button type="button" className="secondary" onClick={()=>void chooseDirectory()}>{plan?uiText('files.selectAgainAndPreview'):uiText('files.chooseLocalDirectoryAndPreview')}</button>
      </fieldset>
      <p>{direction==='both'?uiText('files.twoWaySyncKeepsTheNewerCopy'):uiText('files.oneWaySyncOverwritesDifferingFilesAt')}{allowDelete?uiText('files.mirrorDeletionsAreInThePreviewReview'):uiText('files.byDefaultNoFilesAreDeletedEmpty')}{uiText('files.previewExpiresIn5Minutes')}</p>
      {plan && <>
        <strong>{plan.localDir}</strong>
        {deleteCount>0 && <label className="save-choice danger-text"><input type="checkbox" checked={confirmDelete} disabled={busy} onChange={e=>setConfirmDelete(e.target.checked)}/>{uiText('files.iHaveReviewedAndAgreeToPermanently')} {deleteCount} {uiText('files.extraFilesThisCannotBeUndone')}</label>}
        {!!plan.watchable?.length&&!session.watchCount&&window.astra?.stopWatch&&<div>
          <label><input type="checkbox" checked={listen} disabled={busy} onChange={e=>setListen(e.target.checked)}/> {uiText('files.afterSyncAutomaticallyUploadEditsToThese')} {plan.watchable.length} {uiText('files.textFiles')}</label>
          <details><summary>{uiText('files.reviewWatchedFiles')}</summary><p>{uiText('files.onlyListedUtf8FilesUpTo')}</p>
          {plan.watchable.map(x=><div key={x}>{x}</div>)}</details>
        </div>}
        <div className="sync-total" aria-live="polite">{uiText('files.changes')} {count} {uiText('files.items')} {formatBytes(plan.totalBytes)} {uiText('files.skipped2')} {plan.skipped} {uiText('files.excluded')} {plan.excluded} {uiText('files.conflicts')} {plan.conflicts.length}</div>
        {rows.length>0 && <ul>{rows.slice(offset,offset+100).map(row=><li key={row.name}>
          {row.up===null?'—':row.up?<ArrowUpRight size={15}/>:<ArrowDownLeft size={15}/>} <span>{row.op}</span><code>{row.name}</code>
        </li>)}</ul>}
        {rows.length>100 && <div className="sync-pages">
          <Tool icon={ChevronLeft} label={uiText('files.previousBatch')} disabled={!offset} onClick={()=>page(offset-100)}/>
          {offset+1}–{Math.min(offset+100,rows.length)} / {rows.length}
          <Tool icon={ChevronRight} label={uiText('files.nextBatch')} disabled={offset+100>=rows.length} onClick={()=>page(offset+100)}/>
        </div>}
      </>}
      <FormError message={error}/>
    </div>
    <footer className="dialog-actions">
      <button type="button" className="secondary" disabled={busy} onClick={()=>ws.dismiss()}>{uiText('palette.close')}</button>
      <button type="button" className="primary" disabled={busy||(deleteCount>0&&!confirmDelete)||(!count&&!(listen&&plan?.watchable?.length))} onClick={()=>void apply()}>{busy?<Spinner/>:null}{uiText('files.confirmSync')} {count} {uiText('sftp.items2')}{listen?uiText('files.andWatch'):''}</button>
    </footer>
  </Frame>
}

export function ArchiveView({ws,sheet}:UI & {sheet:Extract<Sheet,{type:'archive'}>}){
  const {session,path}=sheet
  const [plan,preview]=useState<import('../core/types').ArchiveSummary>()
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const [q,filter]=useState('')
  useEffect(()=>{
    let closed=false
    void window.astra!.previewArchive!(session.id,path).then(data=>{if(!closed)preview(data)}).catch(e=>{if(!closed)fail(errorMessage(e))})
    return ()=>{closed=true}
  },[session,path])
  const extract=async()=>{
    if(!plan||busy)return
    wait(true)
    try{
      await window.astra!.extractArchive!(session.id,plan.ticket)
      await session.refresh()
      if(ws.sheet===sheet)ws.dismiss()
      ws.notify(uiText('files.extractedTo')+plan.target)
    }catch(e){fail(errorMessage(e));preview(undefined)}
    finally{wait(false)}
  }
  return <Frame ws={ws} title={uiText('sftp.previewAndExtractSafely')} icon={FileSearch} className="directory-sync" busy={busy}>
    <div className="form-body">
      <p>{session.label} · {path}</p>
      <p>{uiText('files.extractsToANewDirectoryOnlyLinks')}</p>
      {plan?<><strong>{plan.entries.length} {uiText('files.items')} {formatBytes(plan.entries.reduce((n,e)=>n+e.size,0))}</strong>
        <Field label={uiText('files.filterPaths')}><input value={q} onChange={e=>filter(e.target.value)}/></Field>
        <ul>{plan.entries.filter(e=>e.name.includes(q)).map(e=><li key={e.name}><span>{e.dir?uiText('files.directory'):formatBytes(e.size)}</span><code>{e.name}</code></li>)}</ul>
        <p>{uiText('files.extractAllTo')} {plan.target}</p>
      </>:!error&&<Spinner/>}
      <FormError message={error}/>
    </div>
    <footer className="dialog-actions">
      <button className="secondary" disabled={busy} onClick={()=>ws.dismiss()}>{uiText('palette.close')}</button>
      <button className="primary" disabled={busy||!plan} onClick={()=>void extract()}>{uiText('files.confirmExtraction')}</button>
    </footer>
  </Frame>
}
