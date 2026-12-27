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
      if(file.size>TEXT_LIMIT||sensitiveFile(file.name))throw Error(uiText('relay.chooseNonSensitiveUtf8TextUp'))
      const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())
      if(text.includes('\0'))throw Error(uiText('relay.binaryFilesAreUnsupported'))
      if(ws.sheet===sheet)ws.show({type:'compare',session:source,path,size,other:source,otherPath:file.name,local:text})
    }catch{fail(uiText('relay.chooseNonSensitiveUtf8TextUp'))}
  }
  const send = () => {
    if (!destination || !listing) return
    if (!validName(name)) {fail(uiText('relay.invalidDestinationFileName'));return}
    if (compare) {
      if (!listing.files.some(f=>f.type==='file' && f.name===name)) {fail(uiText('relay.chooseARegularFileInTheDestination'));return}
      ws.show({type:'compare',session:source,path,size,other:destination,otherPath:paths.join(listing.path,name)})
      return
    }
    if (listing.files.some(f=>f.name===name)) {fail(uiText('relay.nameAlreadyExistsChooseAnotherNameOr'));return}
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
  return <Frame ws={ws} title={sheet.same?uiText('sftp.compareOnHostOrWithLocalFile'):compare?uiText('sftp.compareAcrossHosts'):uiText('sftp.copyToAnotherHost')} icon={compare?FileDiff:ArrowLeftRight} className="relay-dialog">
    <form onSubmit={submit(send)}>
      <div className="form-body">
        <div className="relay-source"><HardDrive size={15}/><span>{source.host.name} · {path}</span><small>{formatBytes(size)}</small></div>
        {!targets.length ? <p>{uiText('relay.connectAnotherHostDemoAndRealHosts')}</p> : <>
          {compare&&<label className="local-compare">{uiText('relay.compareWithLocalFile')}<input type="file" aria-label={uiText('relay.chooseALocalFileToCompare')} onChange={e=>{
            const file=e.target.files?.[0];e.target.value=''
            if(file)void compareLocal(file)
          }}/></label>}
          <Field label={uiText('relay.destinationHost')}>
            <span className="select-wrap">
              <select value={to} onChange={e=>{setTo(e.target.value);navigate(targets.find(t => t.id===e.target.value)?.path || '.')}}>
                {targets.map(s=><option key={s.id} value={s.id}>{s===source?uiText('relay.currentHost'):''}{s.host.name} · {s.host.user}@{s.host.address}</option>)}
              </select><ChevronDown size={14}/>
            </span>
          </Field>
          <div className="field"><span>{compare?uiText('relay.chooseFileToCompare'):uiText('relay.destinationDirectory')}</span>
            <div className={'folder-picker'+(compare?' compare-picker':'')}>
              <header><Tool icon={ArrowUp} size={14} label={uiText('relay.parentDirectory')} disabled={!listing || listing.path==='/'} onClick={()=>listing&&navigate(paths.parent(listing.path))}/>
                <span>{listing?.path??directory}</span>
                <Tool icon={FolderOpen} size={15} label={uiText('relay.destinationHomeDirectory')} onClick={()=>navigate('.')}/>
              </header>
              <div>
                {folders.map(f => <button key={f.name} type="button" className={f.type==='file' && f.name===name?'selected':''}
                  onClick={()=>choose(f)}>{f.type==='dir'?<FolderIcon/>:<FileText size={16}/>}<span>{f.name}</span></button>)}
                {!folders.length && <small>{listing?(compare?uiText('relay.noFilesToCompare'):uiText('relay.noSubdirectories')):error?uiText('relay.cannotReadDirectory'):<Spinner/>}</small>}
              </div>
            </div>
          </div>
          <Field label={uiText('relay.destinationFileName')}><input value={name} onChange={e=>{rename(e.target.value);fail('')}} maxLength={255} /></Field>
          <p className="form-note"><ShieldCheck size={15}/>{compare?uiText('relay.comparesUtf8TextLocallyRemoteFiles'):uiText('relay.relayedThroughLocalMemoryNoLocalDisk')}</p>
        </>}
        <FormError message={error}/>
      </div>
      <footer className="dialog-actions">
        <button className="secondary" type="button" onClick={()=>ws.dismiss()}>{uiText('settings.cancel')}</button>
        {targets.length?<button className="primary" disabled={!listing||!destination||!name.trim()||!!compare&&!selected}>{compare?uiText('relay.compare'):uiText('sftp.startCopy')}</button>
        :<button className="primary" type="button" onClick={()=>ws.show({type:'palette'})}>{uiText('relay.selectHosts')}</button>}
      </footer>
    </form>
  </Frame>
}
