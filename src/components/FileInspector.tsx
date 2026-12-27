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
          if(first.size>IMAGE_LIMIT)throw new Error('图片预览上限为 8 MB，请下载后查看')
          const type=imageType(first.bytes)
          while(pos<first.size){
            const part=pos===0?first:await read(pos,256*1024)
            if(closed)return
            if(!part.bytes.length || part.offset!==pos || part.mtime!==first.mtime || part.size!==first.size)throw new Error('图片已被修改，请刷新')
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
  return <Frame ws={ws} title={'只读预览 · '+paths.basename(path)} icon={FileSearch} className="file-inspector">
    <div className="inspect-tools">
      <Segments label="预览模式" value={mode} onChange={v=>{pick(v);pause(false);setOffset(0);setSearch('')}} items={[
        {value:'text',label:'文本'}, {value:'hex',label:'Hex'}, {value:'tail',label:'跟踪日志'}, {value:'image',label:'图片'},
      ] as const}/>
      {mode!=='image' && <input aria-label="过滤预览行" placeholder="过滤当前行…" value={search} onChange={e=>setSearch(e.target.value)}/>}
      {(tail||mode==='text') && <select aria-label="预览编码" value={encoding} onChange={e=>setEncoding(e.target.value)}>
        {['utf-8','gbk','gb18030','shift_jis'].map(f=><option key={f} value={f}>{f.toUpperCase()}</option>)}
      </select>}
      {tail && <Tool icon={paused?Play:Pause} label={paused?'恢复跟踪':'暂停跟踪'} onClick={()=>pause(!paused)}/>}
      <Tool icon={RefreshCw} label="刷新预览" onClick={()=>{pause(false);reload(tick+1)}}/>
    </div>
    <div className="inspect-content">
      {!data && !error && <Spinner/>}
      {data && (mode==='image'?<img alt={paths.basename(path)} src={image} onError={()=>fail('图片无法解码')}/>:
        <pre ref={output} className={mode==='hex'?'hex':''}>{text || (search?'没有匹配的行':'空文件')}</pre>)}
    </div>
    <FormError message={error}/>
    <footer className="dialog-actions">
      <small title={session.host.name+' · '+path}>{session.host.name} · {data && formatBytes(data.size)} {tail?(paused?'已暂停':'每 1.5 秒更新 · 最近 64 KB'):mode!=='image' && data?'· '+data.offset+' – '+end+' 字节':''}</small>
      <span className="space"/>
      {!tail && mode!=='image' && <>
        <Tool icon={ChevronLeft} label="上一页" disabled={!offset} onClick={()=>setOffset(Math.max(0,offset-size))}/>
        <input type="number" min="1" max={data?Math.max(Math.ceil(data.size/size),1):1} aria-label="预览页码" key={offset} defaultValue={1+Math.floor(offset/size)}
          onKeyDown={e=>{if(e.key==='Enter' && e.currentTarget.checkValidity() && data && e.currentTarget.value)setOffset((Number(e.currentTarget.value)-1)*size)}}/>
        <small>/ {data?Math.max(Math.ceil(data.size/size),1):'—'}</small>
        <Tool icon={ChevronRight} label="下一页" disabled={!data||end>=data.size} onClick={()=>setOffset(offset+size)}/>
      </>}
      <button className="secondary" onClick={()=>ws.dismiss()}>关闭</button>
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
    ...plan.updated.map(name=>({name,op:'覆盖远程',up:true})),
    ...plan.replacedLocal.map(name=>({name,op:'覆盖本地',up:false})),
    ...plan.added.map(name=>({name,op:'新增远程',up:true})),
    ...plan.downloads.map(name=>({name,op:'新增本地',up:false})),
    ...(plan.deletes??[]).map(name=>({name,op:'镜像删除',up:null as boolean|null})),
    ...plan.conflicts.map(name=>({name,op:'冲突跳过',up:null as boolean|null})),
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
    if((plan.deletes?.length??0)>0 && !confirmDelete){fail('请先勾选确认删除多余文件');return}
    wait(true);fail('')
    try{
      const result=await window.astra!.runSyncDir!(session.id,plan.ticket,listen,confirmDelete)
      if(ws.sheet===sheet)ws.dismiss()
      ws.notify('已上传 '+result.uploaded+' 项，下载 '+result.downloaded+' 项'+(result.deleted?'，删除 '+result.deleted+' 项':'')+'，跳过 '+(result.skipped+plan.conflicts.length)+' 项')
    }catch(e){fail(errorMessage(e));preview(undefined)}finally{wait(false);void session.refresh()}
  }
  const deleteCount=plan?.deletes?.length??0
  const count=plan?rows.length-plan.conflicts.length:0
  return <Frame ws={ws} title="目录增量同步" icon={FolderSync} className="directory-sync" busy={busy}>
    <div className="form-body">
      <p>{session.host.name} · {path}</p>
      <fieldset disabled={busy}>
        <Segments label="同步方向" value={direction} onChange={d=>{choose(d);preview(undefined)}} items={[
          {value:'up',label:'本地 → 远程'},{value:'down',label:'远程 → 本地'},{value:'both',label:'双向'},
        ] as const}/>
        <Field label="排除规则" hint="逗号分隔，支持 *、** 和 ?。自动排除 .git、node_modules、链接和常见密钥文件。">
          <input value={exclude} onChange={e=>{setExclude(e.target.value);preview(undefined)}}/>
        </Field>
        {direction!=='both'&&<label className="save-choice"><input type="checkbox" checked={allowDelete} onChange={e=>{setAllowDelete(e.target.checked);setConfirmDelete(false);preview(undefined)}}/>允许镜像删除目标多余文件（默认关闭，预览后需再次确认）</label>}
        <button type="button" className="secondary" onClick={()=>void chooseDirectory()}>{plan?'重新选择并预览':'选择本地目录并预览'}</button>
      </fieldset>
      <p>{direction==='both'?'双向以较新版本为准。修改时间相差不足 2 秒的不同文件将跳过。':'单向按选定方向覆盖有差异的文件，包括目标较新的文件。'}{allowDelete?'已启用镜像删除预览，需二次核对后才执行。':'默认不删除文件，不复制空目录。'}预览 5 分钟内有效。</p>
      {plan && <>
        <strong>{plan.localDir}</strong>
        {deleteCount>0 && <label className="save-choice danger-text"><input type="checkbox" checked={confirmDelete} disabled={busy} onChange={e=>setConfirmDelete(e.target.checked)}/>我已核对并确认镜像删除以上 {deleteCount} 项多余文件（不可撤销）</label>}
        {!!plan.watchable?.length&&!session.watchCount&&window.astra?.stopWatch&&<div>
          <label><input type="checkbox" checked={listen} disabled={busy} onChange={e=>setListen(e.target.checked)}/> 同步后自动回传下列 {plan.watchable.length} 个文本文件的修改</label>
          <details><summary>核对监听文件</summary><p>仅限列表中 256 KiB 内的 UTF-8 文本。不同步新增和删除，冲突或锁屏停止。</p>
          {plan.watchable.map(x=><div key={x}>{x}</div>)}</details>
        </div>}
        <div className="sync-total" aria-live="polite">变更 {count} 项 · {formatBytes(plan.totalBytes)} · 跳过 {plan.skipped} · 排除 {plan.excluded} · 冲突 {plan.conflicts.length}</div>
        {rows.length>0 && <ul>{rows.slice(offset,offset+100).map(row=><li key={row.name}>
          {row.up===null?'—':row.up?<ArrowUpRight size={15}/>:<ArrowDownLeft size={15}/>} <span>{row.op}</span><code>{row.name}</code>
        </li>)}</ul>}
        {rows.length>100 && <div className="sync-pages">
          <Tool icon={ChevronLeft} label="上一批" disabled={!offset} onClick={()=>page(offset-100)}/>
          {offset+1}–{Math.min(offset+100,rows.length)} / {rows.length}
          <Tool icon={ChevronRight} label="下一批" disabled={offset+100>=rows.length} onClick={()=>page(offset+100)}/>
        </div>}
      </>}
      <FormError message={error}/>
    </div>
    <footer className="dialog-actions">
      <button type="button" className="secondary" disabled={busy} onClick={()=>ws.dismiss()}>关闭</button>
      <button type="button" className="primary" disabled={busy||(deleteCount>0&&!confirmDelete)||(!count&&!(listen&&plan?.watchable?.length))} onClick={()=>void apply()}>{busy?<Spinner/>:null}确认同步 {count} 项{listen?'并监听':''}</button>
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
      ws.notify('已解压到 '+plan.target)
    }catch(e){fail(errorMessage(e));preview(undefined)}
    finally{wait(false)}
  }
  return <Frame ws={ws} title="预览与安全解压" icon={FileSearch} className="directory-sync" busy={busy}>
    <div className="form-body">
      <p>{session.label} · {path}</p>
      <p>仅新建目录。拒绝链接、路径冲突和已有目标。压缩包上限 16 MiB，展开上限 48 MiB，最多 1000 项。预览 2 分钟内有效。</p>
      {plan?<><strong>{plan.entries.length} 项 · {formatBytes(plan.entries.reduce((n,e)=>n+e.size,0))}</strong>
        <Field label="筛选路径"><input value={q} onChange={e=>filter(e.target.value)}/></Field>
        <ul>{plan.entries.filter(e=>e.name.includes(q)).map(e=><li key={e.name}><span>{e.dir?'目录':formatBytes(e.size)}</span><code>{e.name}</code></li>)}</ul>
        <p>解压全部到 {plan.target}</p>
      </>:!error&&<Spinner/>}
      <FormError message={error}/>
    </div>
    <footer className="dialog-actions">
      <button className="secondary" disabled={busy} onClick={()=>ws.dismiss()}>关闭</button>
      <button className="primary" disabled={busy||!plan} onClick={()=>void extract()}>确认解压全部</button>
    </footer>
  </Frame>
}
