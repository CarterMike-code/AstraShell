import { uiText } from '../core/ui-text'
import { useEffect, useState } from 'react'
import { ArrowLeftRight, ArrowUp, ChevronDown, FileDiff, FileText, FolderOpen, HardDrive, ShieldCheck } from 'lucide-react'
import type { Sheet } from '../core/workspace'
import type { Listing } from '../core/types'
import {sensitiveFile} from '../core/privacy'
import { errorMessage, TEXT_LIMIT, formatBytes, paths, validName } from '../core/shared'
import { Field, Frame, FormError, submit } from './DialogFrame'
import { FolderIcon, Spinner, Tool, type UI } from './common'

export function Relay({ws,sheet}: UI & {sheet:Extract<Sheet,{type:'relay'}>}) {
  const {session:source,path,size,compare} = sheet
  const targets=ws.connected.filter(s => s!==source && !!s.demo===!!source.demo && s.host.id!==source.host.id)
  if(compare)targets.push(source)
  const [to, setTo]=useState(sheet.same?source.id:targets[0]?.id)
  const destination=targets.find(s => s.id===to)
  const [directory,navigate]=useState(destination?.path || '.')
  const [listing,save]=useState<Listing>()
  const [name,rename]=useState(paths.basename(path))
  const [error,fail]=useState('')
  useEffect(()=>{
    if (!destination) return
    let ignored=false
    save(undefined); fail('')
    const read = async()=>{
      try {
        const listing = destination.demo ? destination.demo.list(directory) : await window.astra!.list(destination.id,directory)
        if (!ignored) save(listing)
      } catch(e) {if(!ignored) fail(errorMessage(e))}
    }
    void read()
    return ()=>{ignored=true}
  },[directory,destination])
  const compareLocal=async(file:File)=>{
    try{
      if(file.size>TEXT_LIMIT||sensitiveFile(file.name))throw Error(uiText('请选择 1 MB 以内的非敏感 UTF-8 文本'))
      const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())
      if(text.includes('\0'))throw Error(uiText('不支持二进制文件'))
      if(ws.sheet===sheet)ws.show({type:'compare',session:source,path,size,other:source,otherPath:file.name,local:text})
    }catch{fail(uiText('请选择 1 MB 以内的非敏感 UTF-8 文本'))}
  }
  const send = () => {
    if (!destination || !listing) return
    if (!validName(name)) {fail(uiText('目标文件名无效'));return}
    if (compare) {
      if (!listing.files.some(f=>f.type==='file' && f.name===name)) {fail(uiText('请选择目标目录内的普通文件'));return}
      ws.show({type:'compare',session:source,path,size,other:destination,otherPath:paths.join(listing.path,name)})
      return
    }
    if (listing.files.some(f=>f.name===name)) {fail(uiText('目标目录存在同名文件，请更换名称或目录'));return}
    ws.dismiss()
    ws.switchDrawer('transfers')
    ws.run(()=>ws.relay(source,path,destination,paths.join(listing.path,name)))
  }
  const folders = listing?.files.filter(f=>(f.type==='dir' || compare && f.type==='file') && (ws.prefs.showHidden || !f.name.startsWith('.')))
    .sort((a,b)=>Number(b.type==='dir')-Number(a.type==='dir') || a.name.localeCompare(b.name))??[]
  const selected = compare && listing?.files.some(item=>item.name===name && item.type==='file')
  const choose = (file:Listing['files'][number])=>{
    if (file.type === 'dir') navigate(paths.join(listing!.path,file.name))
    else {rename(file.name);fail('')}
  }
  return <Frame ws={ws} title={sheet.same?uiText('同主机或本地对比'):compare?uiText('跨主机对比'):uiText('复制到其他主机')} icon={compare?FileDiff:ArrowLeftRight} className="relay-dialog">
    <form onSubmit={submit(send)}>
      <div className="form-body">
        <div className="relay-source"><HardDrive size={15}/><span>{source.host.name} · {path}</span><small>{formatBytes(size)}</small></div>
        {!targets.length ? <p>{uiText('请先连接另一台主机。示例主机和真实主机的数据相互隔离。')}</p> : <>
          {compare&&<label className="local-compare">{uiText('与本地文件对比')}<input type="file" aria-label={uiText('选择本地对比文件')} onChange={e=>{
            const file=e.target.files?.[0];e.target.value=''
            if(file)void compareLocal(file)
          }}/></label>}
          <Field label={uiText('目标主机')}>
            <span className="select-wrap">
              <select value={to} onChange={e=>{setTo(e.target.value);navigate(targets.find(t => t.id===e.target.value)?.path || '.')}}>
                {targets.map(s=><option key={s.id} value={s.id}>{s===source?uiText('当前主机 · '):''}{s.host.name} · {s.host.user}@{s.host.address}</option>)}
              </select><ChevronDown size={14}/>
            </span>
          </Field>
          <div className="field"><span>{compare?uiText('选择对比文件'):uiText('目标目录')}</span>
            <div className={'folder-picker'+(compare?' compare-picker':'')}>
              <header><Tool icon={ArrowUp} size={14} label={uiText('返回父目录')} disabled={!listing || listing.path==='/'} onClick={()=>listing&&navigate(paths.parent(listing.path))}/>
                <span>{listing?.path??directory}</span>
                <Tool icon={FolderOpen} size={15} label={uiText('返回目标主目录')} onClick={()=>navigate('.')}/>
              </header>
              <div>
                {folders.map(f => <button key={f.name} type="button" className={f.type==='file' && f.name===name?'selected':''}
                  onClick={()=>choose(f)}>{f.type==='dir'?<FolderIcon/>:<FileText size={16}/>}<span>{f.name}</span></button>)}
                {!folders.length && <small>{listing?(compare?uiText('没有可对比的文件'):uiText('没有子目录')):error?uiText('无法读取此目录'):<Spinner/>}</small>}
              </div>
            </div>
          </div>
          <Field label={uiText('目标文件名')}><input value={name} onChange={e=>{rename(e.target.value);fail('')}} maxLength={255} /></Field>
          <p className="form-note"><ShieldCheck size={15}/>{compare?uiText('仅在本机对比 UTF-8 文本，不会修改远程文件。'):uiText('通过本机内存中转，不写入本地磁盘，不覆盖已有文件。')}</p>
        </>}
        <FormError message={error}/>
      </div>
      <footer className="dialog-actions">
        <button className="secondary" type="button" onClick={()=>ws.dismiss()}>{uiText('取消')}</button>
        {targets.length?<button className="primary" disabled={!listing||!destination||!name.trim()||!!compare&&!selected}>{compare?uiText('开始对比'):uiText('开始复制')}</button>
        :<button className="primary" type="button" onClick={()=>ws.show({type:'palette'})}>{uiText('选择主机')}</button>}
      </footer>
    </form>
  </Frame>
}
