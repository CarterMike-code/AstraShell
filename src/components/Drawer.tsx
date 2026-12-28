import { uiLabel, uiNotice, uiText } from '../core/ui-text'
import {lazy,Suspense} from 'react'
const Operations=lazy(async()=>({default:(await import('./Operations')).Operations}))
import { useCallback, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent,MouseEvent } from 'react'
import {
  ArrowDown, ArrowDownToLine, ArrowLeftRight, ArrowUp, ArrowUpToLine, Bookmark, CheckCircle2, ChevronDown,
  ChevronLeft, ChevronRight, ChevronUp, Clipboard, Copy, CornerDownLeft, Cpu, Download, Ellipsis,
  Eye, EyeOff, File, FileCode2, FileDiff, FilePlus2, FileText, FolderInput, FolderOpen, FolderPlus, FolderSearch, FolderSync, FolderUp, Gauge, Home,
  Link2, ListFilter, LoaderCircle, Network, Pencil, Plus, RefreshCw, Search, Server, ShieldAlert, SquareTerminal,
  Trash2, Upload, X, XCircle, Columns2, Pause, Play, FileSearch,
} from 'lucide-react'
import '../styles/file-pair.css'
import { COMMON_DIRS, SNIPPET_CATEGORIES, SNIPPET_LIBRARY } from '../core/beginner'
import { ProcessesPage, NetworkPage } from './Ops'
import { buildRemoteSearchCommand, parseRemoteSearchOutput, planBatchRename, type BatchRenameMode, type RemoteSearchHit } from '../core/sftp-tools'
import { snippetCaption, TEXT_LIMIT,shQuote,fileTime, formatBytes, id, paths, permissions, validAddress, validName } from '../core/shared'
import { shouldVirtualize, visibleRange } from '../core/file-list'
import type { Session } from '../core/session'
import type { RemoteEntry, Transfer, TunnelRule } from '../core/types'
import { below, type Anchor, type DrawerPage, type Workspace } from '../core/workspace'
import { t, type MessageKey } from '../core/i18n'
import { Switch,Empty, FolderIcon, Spinner, Tool, type UI } from './common'

type WithSession = UI & {s:Session}
const pages: ReadonlyArray<{ id: DrawerPage; labelKey: MessageKey; icon: typeof FolderOpen }> = [
  {id:'files', labelKey:'drawer.files', icon:FolderOpen},
  {id:'transfers', labelKey:'drawer.transfers', icon:ArrowLeftRight},
  {id:'snippets', labelKey:'drawer.snippets', icon:SquareTerminal},
  {id:'tunnels', labelKey:'drawer.tunnels', icon:Network},
  {id:'services', labelKey:'drawer.services', icon:Server},
  {id:'processes', labelKey:'drawer.processes', icon:Cpu},
  {id:'network', labelKey:'drawer.network', icon:Network},
]
function modify(ws: Workspace,s:Session,op:'mkdir'|'create'|'rename',name='') {
  const parent = s.path
  ws.show({
    type:'prompt', title:op==='mkdir'?uiText('sftp.newFolder'):op==='create'?uiText('sftp.newFile'):uiText('sftp.rename'),
    initial:name, placeholder:op==='mkdir'?uiText('sftp.folderName'):uiText('sftp.fileName'), confirm:op==='rename'?uiText('sftp.rename'):uiText('sftp.create'),
    action:async value => {
      if (!validName(value)) throw new Error(uiText('sftp.enterAValidNameWithoutSlashesOr'))
      if (name === value) return
      const dest = paths.join(parent,value)
      if (op === 'rename') await s.change({op, path:paths.join(parent,name),target:dest})
      if (op === 'mkdir') await s.change({op,path:dest})
      if (op === 'create') await s.change({op:'write',path:dest,text:''})
      ws.notify(op === 'rename'?uiText('sftp.nameUpdated'):uiText('sftp.created')+value)
    },
  })
}
function previewFile(ws:Workspace,s:Session,path:string,mode:'text'|'tail'|'hex'|'image') {
  ws.show({type:'file-preview',session:s,path,mode})
}
function openEntry(ws:Workspace,s:Session,entry:RemoteEntry) {
  const path = paths.join(s.path,entry.name)
  if (entry.type === 'dir') void s.go(path)
  if (entry.type === 'link') void ws.run(async()=>{
    if (entry.broken) throw new Error(uiText('error.theSymlinkTargetDoesNotExist'))
    const target = s.demo ? s.demo.resolveDemoLink(path) : await window.astra!.resolveLink(s.id,path)
    if (!ws.connected.includes(s) || ws.sheet) return
    ws.show({type:'confirm',title:uiText('sftp.openLinkTarget'),message:path+' → '+target.path+(target.type==='file'?uiText('sftp.savingWillModifyTheTargetFile'):''),confirm:uiText('sftp.openTarget'),action:async()=>{
      ws.dismiss()
      if(!ws.connected.includes(s))return
      if(target.type==='file' && ws.active!==s)return previewFile(ws,s,target.path,'text')
      if(target.type==='file')void ws.run(()=>ws.openText(s,target.path))
      else void s.go(target.path)
    }})
  })
  if (entry.type === 'file') {
    if (/\.(png|jpe?g|gif|webp)$/i.test(path)) previewFile(ws,s,path,'image')
    else if (/\.(bin|dat|exe|zip|gz|7z|bz2|xz|pdf|mp[34]|wasm|dll|o)$/i.test(path)) previewFile(ws,s,path,'hex')
    else if (entry.size>TEXT_LIMIT || ws.active!==s) previewFile(ws,s,path,'text')
    else ws.run(() => ws.openText(s,path))
  }
}
function enterDir(s:Session,path:string){
  // oxlint-disable-next-line no-control-regex -- Reject control characters in a pasted directory path.
  if(!path.startsWith('/') || /[\x00-\x1f\x7f]/.test(path))throw new Error(uiText('sftp.invalidDirectoryPath'))
  s.sendRaw('cd '+shQuote(path));s.focus()
}
function entryMenu(ws:Workspace,s:Session,entry:RemoteEntry,anchor:Anchor) {
  const path = paths.join(s.path,entry.name)
  const file = entry.type === 'file'
  ws.openMenu(anchor, [
    {label:entry.type==='link'?uiText('sftp.openLinkTarget2'):file?uiText('sftp.previewAndEdit'):uiText('sftp.openDirectory'),icon:file?FileText:FolderOpen,disabled:entry.type==='other',run:() => openEntry(ws,s,entry)},
    ...(file?[{label:uiText('sftp.readOnlyChunksHex'),icon:FileSearch,run:()=>previewFile(ws,s,path,'hex')},
      {label:uiText('sftp.followLogFilterAndPause'),icon:FileText,run:()=>previewFile(ws,s,path,'tail')}]:[]),
    {label:entry.type==='dir'?uiText('sftp.downloadFolder'):uiText('sftp.downloadFile'),icon:Download,disabled:!file&&entry.type!=='dir',run:()=>ws.download(s,path)},
    ...(entry.type==='dir'?[{label:uiText('sftp.openThisDirectoryInTheTerminal'),icon:SquareTerminal,run:()=>enterDir(s,path)}]:[]),
    ...(file&&/\.(conf|ya?ml|json|env|log|sh|ini|toml)(?:\.\w+)?$/i.test(entry.name)?[{label:uiText('sftp.askAiToExplainThisFile'),run:()=>ws.explainFile(s,path)}]:[]),
    ...(file&&/\.log$/i.test(entry.name)?[{label:uiText('sftp.followInTerminalTailF'),icon:SquareTerminal,run:()=>{s.sendRaw('tail -f -- '+shQuote(path));s.focus()}}]:[]),
    ...(file?[{label:uiText('sftp.compareOnHostOrWithLocalFile'),icon:FileDiff,run:()=>ws.show({type:'relay',session:s,path,size:entry.size,compare:true,same:true})}]:[]),
    ...(!s.demo&&window.astra?.prepareDrag&&file&&entry.size<=16777216?[{label:uiText('sftp.prepareToDragToDesktop'),icon:Download,run:()=>ws.show({
      type:'confirm',title:uiText('sftp.prepareACopyForDragging'),confirm:uiText('sftp.prepareCopy'),message:path+uiText('sftp.willBeDownloadedToALocalTemporary'),
      action:async()=>{
        const copy=await window.astra!.prepareDrag!(s.id,path)
        s.exportCopy=copy;ws.update()
        window.setTimeout(()=>{if(s.exportCopy===copy){s.exportCopy=undefined;ws.update()}},120000)
      },
    })}]:[]),
    ...(!s.demo&&window.astra?.watchText&&file&&entry.size<=262144?[{label:uiText('sftp.externalEditorWatchCopy'),disabled:!!s.watchCount,icon:FileCode2,run:()=>ws.show({
      type:'confirm',title:uiText('sftp.editALocalCopyAndUploadChanges'),danger:true,confirm:uiText('sftp.chooseCopyLocation'),
      message:s.label+' · '+path+uiText('sftp.openTheNewTxtCopyInYour'),
      action:async()=>{await window.astra!.watchText!(s.id,path)},
    })}]:[]),
    {label:uiText('sftp.compareAcrossHosts'),icon:FileDiff,disabled:!file,run:()=>ws.show({type:'relay',session:s,path,size:entry.size,compare:true})},
    {label:uiText('sftp.copyToAnotherHost'),icon:ArrowLeftRight,disabled:!file&&(entry.type!=='dir'||!!s.demo),run:()=>ws.show({type:'relay',session:s,path,size:entry.size})},
    {label:uiText('sftp.copyRemotePath'),icon:Copy,run:() => ws.copy(path)},
    {label:uiText('sftp.rename'),icon:Pencil,run:() => modify(ws,s,'rename',entry.name)},
    {label:uiText('sftp.permissionsAndProperties'),icon:ShieldAlert,run:() => void ws.changeMode(s,path,entry.name,entry.mode)},
    {label:uiText('sftp.compressAsTarGz'),icon:FolderInput,disabled:entry.type==='other',run:() => void ws.run(() => ws.compressEntry(s, s.path, entry.name))},
    ...(!s.demo&&file&&/\.(zip|tar|tar\.gz|tgz|tar\.zst|tar\.br|gz|zst|br)$/i.test(entry.name)?[{label:uiText('sftp.previewAndExtractSafely'),icon:FolderOpen,run:()=>ws.show({type:'archive',session:s,path})}]:[]),
    {label:uiText('sftp.delete'),icon:Trash2,separate:true,danger:true,run:() => ws.show({
      type:'confirm', title:uiText('sftp.delete2')+entry.name+'”？',
      message:entry.type === 'dir'?uiText('sftp.permanentlyRemoveTheDirectoryOn')+s.host.name+uiText('sftp.andAllItsContentsThisCannotBe'):uiText('sftp.from')+s.host.name+uiText('sftp.permanentlyRemoveThisFileThisCannotBe'),
      confirm:uiText('sftp.delete'),danger:true,
      action:async () => {await s.change({op:'remove',path,directory:entry.type==='dir',recursive:entry.type==='dir'}); ws.notify(uiText('sftp.deleted')+entry.name)},
    })},
  ])
}
function FileActions({ws,s}:{ws:Workspace;s?:Session}) {
  const ref = useRef<HTMLInputElement>(null)
  const disabled = !s || s.state !== 'connected' || s.path==='.'
  return <>
    <input hidden ref={ref} multiple type="file" onChange={e => {
      const files = e.currentTarget.files
      if (s && files) ws.run(() => ws.upload(s,files))
      e.currentTarget.value=''
    }}/>
    <button className="upload-file" aria-label={uiText('sftp.uploadFiles')} data-tip={uiText('sftp.uploadFiles')} disabled={disabled}
      onClick={() => s?.demo ? ref.current?.click() : s && ws.run(() => ws.upload(s))}><Upload size={16}/><span>{t(ws.prefs.locale,'drawer.upload')}</span></button>
    <Tool label={uiText('sftp.uploadFolder')} icon={FolderUp} disabled={disabled || Boolean(s?.demo)} onClick={() => s && ws.run(() => ws.uploadDirectory(s))}/>
    <Tool label={uiText('sftp.incrementalFolderSync')} icon={FolderSync} disabled={disabled || Boolean(s?.demo)} onClick={() => s && ws.run(() => ws.syncDirectory(s))}/>
    <Tool label={uiText('sftp.newFolder')} icon={FolderPlus} disabled={disabled} onClick={() => s && modify(ws,s,'mkdir')}/>
    <Tool label={uiText('sftp.newFile')} className="new-file" icon={FilePlus2} disabled={disabled} onClick={() => s && modify(ws,s,'create')}/>
    <Tool label={uiText('sftp.refreshDirectory')} icon={RefreshCw} size={15} spinning={s?.loading} disabled={!s || s.state!=='connected'} onClick={() => void s?.refresh()}/>
  </>
}
type Column = 'name'|'size'|'mode'|'mtime'
const titles: {key: Column; labelKey: MessageKey}[] = [
  {key:'name',labelKey:'drawer.colName'}, {key:'size',labelKey:'drawer.colSize'}, {key:'mtime',labelKey:'drawer.colMtime'}, {key:'mode',labelKey:'drawer.colMode'},
]
const nameOrder = new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})
type FileDrag={source:Session;names:string[];base:string}
function copyAcross(ws:Workspace,source:Session,target:Session,base:string,names:string[]) {
  if(!names.length || names.length>100 || source===target || ws.sheet || target.path==='.' || !ws.connected.includes(source) || !ws.connected.includes(target))return
  const dir=target.path
  ws.show({type:'confirm',title:uiText('sftp.copyTo')+target.host.name+'？',
    message:source.host.name+' · '+base+' → '+target.host.name+' · '+dir+'\n'+names.slice(0,6).join('、')+uiText('sftp.text')+names.length+uiText('sftp.itemsRelayedThroughThisDeviceExistingNames'),
    confirm:uiText('sftp.startCopy'),action:async()=>{
      ws.dismiss()
      await ws.run(async()=>{
        for(const name of names)await ws.relay(source,paths.join(base,name),target,paths.join(dir,name))
      })
    },
  })
}
function FilePane({ws,s,peer,drag}: WithSession & {peer?:Session;drag:React.RefObject<FileDrag|null>}) {
  const [selected,setSelected]=useState<Set<string>>(new Set())
  const anchor=useRef('')
  const [editing, edit] = useState(false)
  const [filtering, filter] = useState(false)
  const [term, search] = useState('')
  const [remoteSearchOpen, setRemoteSearchOpen] = useState(false)
  const [remoteMode, setRemoteMode] = useState<'name' | 'content'>('name')
  const [remoteQuery, setRemoteQuery] = useState('')
  const [remoteBusy, setRemoteBusy] = useState(false)
  const [remoteErr, setRemoteErr] = useState('')
  const [remoteHits, setRemoteHits] = useState<RemoteSearchHit[]>([])
  const [renaming, setRenaming] = useState(false)
  const [renameMode, setRenameMode] = useState<BatchRenameMode>('replace')
  const [rFind, setRFind] = useState('')
  const [rReplace, setRReplace] = useState('')
  const [rPrefix, setRPrefix] = useState('')
  const [rSuffix, setRSuffix] = useState('')
  const [rBase, setRBase] = useState('file-')
  const [rStart, setRStart] = useState('1')
  const [renameBusy, setRenameBusy] = useState(false)
  const [sort,setSort] = useState<{by:Column;ascending:boolean}>({by:'name',ascending:true})
  const list = useRef<HTMLDivElement>(null)
  const crumbs = useRef<HTMLDivElement>(null)
  const last = useRef('')
  useLayoutEffect(() => {
    setSelected(new Set());anchor.current=''
    if (list.current) list.current.scrollTop = 0
    if (crumbs.current) crumbs.current.scrollLeft = crumbs.current.scrollWidth
    if (last.current !== s.path) { search(''); filter(false); setRenaming(false); last.current = s.path }
  },[s.path])
  const items = useMemo(() => s.files.filter(f => (ws.prefs.showHidden || !f.name.startsWith('.')) && (!term || f.name.toLowerCase().includes(term.toLowerCase())))
    .sort((a,b) => {
      if (a.type !== b.type && (a.type==='dir' || b.type==='dir')) return a.type==='dir'?-1:1
      const value = sort.by==='name' ? nameOrder.compare(a.name,b.name) : a[sort.by]-b[sort.by]
      return (sort.ascending ? 1 : -1)*value
    }),[s.files,ws.prefs.showHidden,term,sort])
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = 0 },[term,sort])
  const select=useCallback((name:string,e?:MouseEvent)=>{
    const multi=!!(e?.ctrlKey||e?.metaKey)
    const start=items.findIndex(item=>item.name===anchor.current),end=items.findIndex(item=>item.name===name)
    if(e?.shiftKey&&start>=0&&end>=0){
      const range=items.slice(Math.min(start,end),Math.max(start,end)+1).map(item=>item.name)
      setSelected(current=>new Set([...(multi?current:[]),...range]))
    }else{
      anchor.current=name
      setSelected(current=>{
        const next=new Set<string>(multi?current:[])
        if(multi&&next.has(name))next.delete(name)
        else next.add(name)
        return next
      })
    }
  },[items])
  const chosen=items.filter(entry=>selected.has(entry.name))
  const batch=chosen.map(entry=>({...entry,path:paths.join(s.path,entry.name)}))
  const download=async()=>{
    if(!s.demo)return window.astra?.downloadMany(s.id,batch.map(entry=>entry.path))
    for(const entry of batch)await ws.download(s,entry.path)
  }
  const remove=()=>ws.show({type:'confirm',title:uiText('sftp.delete3')+batch.length+uiText('sftp.selectedItems'),message:uiText('sftp.from')+s.host.name+uiText('sftp.permanentlyRemove')+batch.slice(0,4).map(e=>e.name).join('、')+(batch.length>4?uiText('sftp.andOthers'):'')+uiText('sftp.thisIncludesAllContentsOfSelectedDirectories'),confirm:uiText('sftp.confirmDeletion'),danger:true,action:async()=>{
    const failed=new Set<string>()
    try{
      for(const entry of batch){
        const action={op:'remove' as const,path:entry.path,directory:entry.type==='dir',recursive:entry.type==='dir'}
        try{if(s.demo)s.demo.change(action);else await window.astra!.change(s.id,action)}
        catch{failed.add(entry.name)}
      }
    }finally{await s.refresh();setSelected(failed)}
    ws.notify(failed.size?uiText('sftp.couldNotDelete')+failed.size+uiText('sftp.itemsCheckPermissionsOrDirectoryContents'):uiText('sftp.deleted')+batch.length+uiText('sftp.items'),failed.size?'error':'success')
  }})
  const runRemoteSearch = async (e?: FormEvent) => {
    e?.preventDefault()
    const q = remoteQuery.trim()
    if (!q || remoteBusy) return
    setRemoteBusy(true); setRemoteErr(''); setRemoteHits([])
    try {
      if (s.demo) {
        const lower = q.toLowerCase()
        const out: RemoteSearchHit[] = []
        const walk = (dir: string, depth: number) => {
          if (depth > 6 || out.length >= 150) return
          const listing = s.demo!.list(dir)
          for (const entry of listing.files) {
            const full = paths.join(dir, entry.name)
            if (remoteMode === 'name' && entry.name.toLowerCase().includes(lower)) {
              out.push({ path: full, dir, name: entry.name })
            } else if (remoteMode === 'content' && entry.type === 'file') {
              try {
                const lines = s.demo!.read(full).text.split(/\r?\n/)
                lines.forEach((ln, i) => {
                  if (out.length < 150 && ln.toLowerCase().includes(lower)) {
                    out.push({ path: full, dir, name: entry.name, line: i + 1, snippet: ln.trim().slice(0, 140) })
                  }
                })
              } catch { /* skip unreadable */ }
            }
            if (entry.type === 'dir') walk(full, depth + 1)
          }
        }
        walk(s.path === '.' ? s.demo.home : s.path, 0)
        setRemoteHits(out)
      } else {
        const cmd = buildRemoteSearchCommand(s.path, q, remoteMode)
        const res = await s.execCommand(cmd, 20000)
        setRemoteHits(parseRemoteSearchOutput(remoteMode, res.stdout))
      }
    } catch (err) {
      setRemoteErr(err instanceof Error ? err.message : String(err))
    } finally {
      setRemoteBusy(false)
    }
  }
  const renamePlan = useMemo(() => {
    if (!renaming || chosen.length < 2) return []
    return planBatchRename(
      chosen.map(item => ({ name: item.name, isDir: item.type === 'dir' })),
      { mode: renameMode, find: rFind, replace: rReplace, prefix: rPrefix, suffix: rSuffix, base: rBase, start: Number(rStart) || 1, pad: 2 },
      s.files.map(f => f.name),
    )
  }, [renaming, chosen, renameMode, rFind, rReplace, rPrefix, rSuffix, rBase, rStart, s.files])
  const applyBatchRename = async () => {
    const actionable = renamePlan.filter(p => p.changed)
    if (!actionable.length || renamePlan.some(p => p.error) || renameBusy) return
    const base=s.path
    setRenameBusy(true)
    try {
      let ok = 0
      for (const item of actionable) {
        const action={op:'rename' as const,path:paths.join(base,item.from),target:paths.join(base,item.to)}
        if(s.demo)s.demo.change(action)
        else await window.astra!.change(s.id,action)
        ok++
      }
      ws.notify(uiText('sftp.renamedP0Items', ok))
      setRenaming(false); setSelected(new Set()); anchor.current = ''
    } catch (err) {
      ws.notify(uiText('sftp.batchRenameInterrupted') + (err instanceof Error ? err.message : String(err)), 'error')
    } finally {
      await s.refresh()
      setRenameBusy(false)
    }
  }
  const dirs = s.path.split('/').filter(Boolean)
  const col = (key:Column) => setSort({by:key,ascending:sort.by!==key||!sort.ascending})
  const resetSearch = () => {search('');filter(!filtering)}
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const value = String(new FormData(e.currentTarget).get('path') ?? '')
    if (value) void s.openDir(value)
    edit(false)
  }
  const short = ws.screen < 650 || ws.drawerHeight > 0 && ws.drawerHeight < 230
  const canRelay=(entry:RemoteEntry)=>entry.type==='file'||(entry.type==='dir'&&!s.demo)
  return <div className="file-pane" onDragStart={e=>{
      if(!peer)return
      const name=(e.target as HTMLElement).closest<HTMLElement>('[data-relay]')?.dataset.relay
      const names=name && selected.has(name)?chosen.filter(canRelay).map(f=>f.name):name?[name]:[]
      if(!names.length || names.length>100 || name&&selected.has(name)&&names.length!==chosen.length){e.preventDefault();return}
      drag.current={source:s,names,base:s.path}
      e.dataTransfer.effectAllowed='copy'
      e.dataTransfer.setData('application/x-astra-transfer','copy')
    }} onDragEnd={()=>{drag.current=null}}
    onDragOver={e=>{if(peer && drag.current?.source===peer){e.preventDefault();e.dataTransfer.dropEffect='copy'}}}
    onDrop={e=>{
      if(!peer)return
      e.stopPropagation();e.preventDefault()
      if(e.dataTransfer.files?.length){void ws.dropUpload(s,e.dataTransfer.files);return}
      const current=drag.current
      drag.current=null
      if(current?.source===peer)copyAcross(ws,peer,s,current.base,current.names)
    }}>
    {peer && <div className="pair-caption"><span title={s.host.name}>{s.host.name}</span>
      <button type="button" className="link" disabled={!chosen.length || chosen.length>100 || !chosen.every(canRelay)||peer.path==='.'}
        onClick={()=>copyAcross(ws,s,peer,s.path,chosen.map(f=>f.name))}><ArrowLeftRight size={13}/>{uiText('sftp.copyToOtherPane')}{chosen.length?' ('+chosen.length+')':''}</button>
    </div>}
    {s.exportCopy&&<div className="pair-caption">
      <button className="link" draggable onDragStart={e=>{
        e.preventDefault()
        if(s.exportCopy)ws.run(()=>window.astra!.beginDrag!(s.id,s.exportCopy!.key))
      }}>{uiText('sftp.dragToDesktop')} {s.exportCopy.name}</button>
      <button className="link" onClick={()=>{s.exportCopy=undefined;ws.update()}}>{uiText('sftp.collapse')}</button>
    </div>}
    {s.watchCount>0&&<div className="pair-caption"><span>{uiText('sftp.syncingEdits')} {s.watchCount} {uiText('sftp.files')}</span>
      <button className="link" onClick={()=>ws.run(()=>window.astra!.stopWatch!(s.id))}>{uiText('sftp.stopWatching')}</button></div>}
    <div className="path-row">
      <Tool label={uiText('sftp.back')} icon={ChevronLeft} size={16} disabled={!s.previous.length} onClick={() => void s.go(s.previous.at(-1)!,'back')}/>
      <Tool className="path-forward" label={uiText('sftp.forward')} icon={ChevronRight} size={16} disabled={!s.next.length} onClick={() => void s.go(s.next.at(-1)!,'forward')}/>
      <Tool label={uiText('sftp.parentDirectory')} icon={ArrowUp} size={15} disabled={s.path==='/'||s.path==='.'} onClick={() => void s.go(paths.parent(s.path))}/>
      <span className="divider"/>
      {editing ? <form className="path-input" onSubmit={submit}>
        <input aria-label={uiText('sftp.enterARemotePath')} name="path" autoFocus defaultValue={s.path} onFocus={e => e.currentTarget.select()}
          onBlur={() => edit(false)} onKeyDown={e => {if (e.key==='Escape') edit(false)}} />
      </form> : <div className="crumbs" ref={crumbs} onDoubleClick={() => edit(true)}>
        <Tool label={uiText('sftp.homeDirectory')} icon={Home} size={14} onClick={() => void s.go(s.home || '.')}/>
        <button className="slash" data-tip={uiText('sftp.rootDirectory')} onClick={() => void s.go('/')}>/</button>
        {dirs.map((dir,i) => <div className="crumb" key={i}>
          <button onClick={() => i===dirs.length-1?edit(true):void s.go('/'+dirs.slice(0,i+1).join('/'))}>{dir}</button>
          {i!==dirs.length-1 && <span>/</span>}
        </div>)}
        <button className="path-space" aria-label={uiText('sftp.editPath')} onClick={() => edit(true)}/>
      </div>}
      {filtering && <input className="file-filter" aria-label={uiText('sftp.filterFiles')} autoFocus placeholder={uiText('sftp.filterFiles')} value={term} onChange={e => search(e.target.value)}
        onKeyDown={e => {if(e.key==='Escape') resetSearch()}}/>}
      <div className="follow-dir" title={uiText('sftp.followOsc7DirectoryNotificationsFromThe')}><span>{t(ws.prefs.locale, 'drawer.followTerminal')}</span><Switch label={uiText('sftp.followTerminalDirectory')} on={ws.prefs.followTerminal} toggle={on=>ws.preference('followTerminal',on)}/>
        <button type="button" className="link" onClick={()=>ws.show({type:'shell-integration'})}>{uiText('error.shellIntegrationNotes')}</button></div>
      <Tool label={uiText('sftp.openThisDirectoryInTheTerminal')} icon={SquareTerminal} size={15} disabled={s.path==='.'} onClick={()=>ws.run(()=>enterDir(s,s.path))}/>
      <Tool className="path-bookmarks" label={uiText('sftp.savedDirectories')} icon={Bookmark} size={15} onClick={e => ws.openMenu(below(e.currentTarget,true),
        [{label:ws.bookmarkList(s).includes(s.path)?uiText('sftp.removeDirectoryFromFavorites'):uiText('sftp.addDirectoryToFavorites'),icon:Bookmark,disabled:s.path==='.',run:()=>ws.bookmark(s)},
        ...ws.bookmarkList(s).map(path=>({label:path,icon:Bookmark,run:()=>s.go(path)})),
        ...COMMON_DIRS.map(dir => ({
          label: `${dir.label} (${dir.path})`,
          icon: FolderOpen,
          run: () => void s.go(dir.path === '~' ? (s.home || '.') : dir.path),
        }))]
      )}/>
      {items.length > 0 && <span className="dir-count">{t(ws.prefs.locale,'drawer.itemsCount',{n:items.length})}</span>}
      <Tool label={filtering?uiText('sftp.closeFilter'):uiText('sftp.filterFiles')} icon={filtering?X:Search} size={15} active={filtering} onClick={resetSearch}/>
      <Tool label={remoteSearchOpen?uiText('sftp.closeRemoteSearch'):uiText('sftp.remoteSearch')} icon={FolderSearch} size={15} active={remoteSearchOpen} onClick={() => setRemoteSearchOpen(v => !v)}/>
      <Tool label={uiText('sftp.fileViewOptions')} icon={ListFilter} size={16} onClick={e => ws.openMenu(below(e.currentTarget,true),[
        {label:uiText('settings.showHiddenFiles'),icon:ws.prefs.showHidden?Eye:EyeOff,active:ws.prefs.showHidden,run:() => ws.preference('showHidden',!ws.prefs.showHidden)},
        {label:uiText('sftp.enterAPath'),icon:FolderInput,run:() => edit(true)},
        {label:uiText('sftp.copyCurrentPath'),icon:Copy,run:() => ws.copy(s.path)},
        ...titles.map(({key,labelKey},i) => ({label:uiText('sftp.sortByP0', t(ws.prefs.locale,labelKey)),separate:i===0,active:key===sort.by,run:() => col(key)})),
      ])}/>
    </div>
    {remoteSearchOpen && <div className="sftp-subpane" role="region" aria-label={uiText('sftp.recursiveRemoteSearch')}>
      <form className="sftp-search-bar" onSubmit={e => void runRemoteSearch(e)}>
        <div className="ops-subtabs" role="tablist" aria-label={uiText('sftp.searchMode')}>
          <button type="button" role="tab" aria-selected={remoteMode === 'name'} onClick={() => setRemoteMode('name')}>{uiText('sftp.fileName2')}</button>
          <button type="button" role="tab" aria-selected={remoteMode === 'content'} onClick={() => setRemoteMode('content')}>{uiText('sftp.contents')}</button>
        </div>
        <input aria-label={uiText('sftp.remoteSearchTerms')} autoFocus placeholder={remoteMode === 'name' ? uiText('sftp.findFilesByNameUnderP0', s.path) : uiText('sftp.searchFileContentsWithGrepUnderP0', s.path)}
          value={remoteQuery} onChange={e => setRemoteQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape') setRemoteSearchOpen(false) }}/>
        <button type="submit" className="secondary small-button" disabled={remoteBusy || !remoteQuery.trim()}>{remoteBusy ? uiText('sftp.searching') : uiText('sftp.search')}</button>
        <Tool icon={X} label={uiText('sftp.closeRemoteSearch')} size={14} onClick={() => setRemoteSearchOpen(false)}/>
      </form>
      {remoteErr && <div className="form-error">{remoteErr}</div>}
      {remoteHits.length > 0 && <ul className="sftp-search-results">
        {remoteHits.map((hit, i) => <li key={hit.path + ':' + (hit.line ?? i)}>
          <button type="button" className="sftp-hit-main" onClick={() => void s.go(hit.dir)} title={uiText('sftp.goToDirectory') + hit.dir}>
            <code>{hit.path}{hit.line ? ':' + hit.line : ''}</code>
            {hit.snippet && <span>{hit.snippet}</span>}
          </button>
          <button type="button" className="link" onClick={() => ws.run(() => ws.openText(s, hit.path))}>{uiText('palette.open')}</button>
        </li>)}
      </ul>}
      {!remoteBusy && !remoteErr && remoteQuery.trim() && remoteHits.length === 0 && <div className="sftp-search-empty">{uiText('sftp.pressEnterToSearchRecursivelyNoMatches')}</div>}
    </div>}
    {chosen.length>1&&<div className="batch-bar"><span>{uiText('sftp.selected')} {chosen.length} {uiText('sftp.items2')}</span>
      <button className="link" disabled={batch.some(item=>item.type!=='dir'&&item.type!=='file')} onClick={()=>ws.run(download)}>{uiText('sftp.downloadSelected')}</button>
      <button className="link" onClick={()=>setRenaming(v=>!v)}>{uiText('sftp.batchRename')}</button>
      <button className="link danger-text" onClick={remove}>{uiText('sftp.deleteSelected')}</button><span className="space"/><button className="link" onClick={()=>{setSelected(new Set());setRenaming(false);anchor.current=''}}>{uiText('sftp.clearSelection')}</button>
    </div>}
    {renaming && chosen.length > 1 && <div className="sftp-subpane batch-rename-box" role="region" aria-label={uiText('sftp.batchRename')}>
      <div className="sftp-search-bar">
        <div className="ops-subtabs" role="tablist" aria-label={uiText('sftp.renameMethod')}>
          <button type="button" role="tab" aria-selected={renameMode === 'replace'} onClick={() => setRenameMode('replace')}>{uiText('sftp.findAndReplace')}</button>
          <button type="button" role="tab" aria-selected={renameMode === 'affix'} onClick={() => setRenameMode('affix')}>{uiText('sftp.prefixSuffix')}</button>
          <button type="button" role="tab" aria-selected={renameMode === 'sequence'} onClick={() => setRenameMode('sequence')}>{uiText('sftp.numbering')}</button>
        </div>
        {renameMode === 'replace' && <>
          <input aria-label={uiText('sftp.findText')} placeholder={uiText('terminal.find')} value={rFind} onChange={e => setRFind(e.target.value)}/>
          <input aria-label={uiText('sftp.replaceWith')} placeholder={uiText('sftp.replaceWith')} value={rReplace} onChange={e => setRReplace(e.target.value)}/>
        </>}
        {renameMode === 'affix' && <>
          <input aria-label={uiText('sftp.prefix')} placeholder={uiText('sftp.prefix')} value={rPrefix} onChange={e => setRPrefix(e.target.value)}/>
          <input aria-label={uiText('sftp.suffix')} placeholder={uiText('sftp.suffixBeforeExtension')} value={rSuffix} onChange={e => setRSuffix(e.target.value)}/>
        </>}
        {renameMode === 'sequence' && <>
          <input aria-label={uiText('sftp.baseName')} placeholder={uiText('sftp.prefixEGLog')} value={rBase} onChange={e => setRBase(e.target.value)}/>
          <input aria-label={uiText('sftp.startNumber')} style={{ maxWidth: 64 }} inputMode="numeric" value={rStart} onChange={e => setRStart(e.target.value.replace(/\D/g, ''))}/>
        </>}
        <button type="button" className="primary small-button" disabled={renameBusy || !renamePlan.some(p => p.changed) || renamePlan.some(p => p.error)} onClick={() => void applyBatchRename()}>
          {renameBusy ? uiText('sftp.working') : uiText('chrome.apply')}
        </button>
        <Tool icon={X} label={uiText('sftp.closeBatchRename')} size={14} onClick={() => setRenaming(false)}/>
      </div>
      <ul className="batch-rename-preview">
        {renamePlan.slice(0, 12).map(p => <li key={p.from} className={p.error ? 'err' : p.changed ? 'changed' : ''}>
          <span>{p.from}</span><span>→</span><strong>{p.to}</strong>{p.error && <em>{p.error}</em>}
        </li>)}
      </ul>
    </div>}
    {s.fileError && <div className="file-warning" role="alert"><span>{s.fileError}</span>
      <button className="link" onClick={() => void s.refresh()}>{uiText('sftp.refresh')}</button>
      <Tool icon={X} label={uiText('sftp.dismissError')} size={14} onClick={() => {s.fileError='';ws.update()}}/>
    </div>}
    <div className="file-list" ref={list} role="table" aria-label={uiText('sftp.remoteFiles')} aria-busy={s.loading} aria-rowcount={items.length+1} data-virtual={items.length > 80 ? 'true' : undefined} data-count={items.length}>
      <div className="file-grid file-header" role="row">
        {titles.map(({key,labelKey}) => <button className={'file-'+key} role="columnheader" key={key}
          aria-sort={sort.by===key?(sort.ascending?'ascending':'descending'):'none'} onClick={() => col(key)}>
          {t(ws.prefs.locale,labelKey)}{sort.by===key && (sort.ascending ? <ChevronUp size={12}/> : <ChevronDown size={12}/>)}
        </button>)}<span/>
      </div>
      {!items.length && <div className="list-empty">{s.loading?<><Spinner/>{uiText('sftp.readingDirectory')}</>:s.fileError?'':term?uiText('sftp.noMatchingFiles'):uiText('sftp.thisDirectoryIsEmpty')}</div>}
      <FileRows locale={ws.prefs.locale} paired={!!peer} ws={ws} s={s} items={items} list={list} selected={selected} select={select} short={short}/>
    </div>
  </div>
}
// Pass the locale through memoized rows even when the workspace and files keep their identity.
type RowProps = WithSession & {locale?: import('../core/i18n').Locale;paired:boolean;select:(name:string,e?:MouseEvent)=>void;short:boolean}
const FileRows = memo(function FileRows({s,ws,paired,items,selected,select,short,list}: RowProps & {
  items:RemoteEntry[];selected:Set<string>;list:React.RefObject<HTMLDivElement | null>
}) {
  // Bound DOM work per frame even when a directory contains thousands of entries.
  const large = shouldVirtualize(items.length)
  const [range,setRange] = useState({start:0,end:50,height:28})
  useLayoutEffect(() => {
    const el = list.current
    if (!large || !el) return
    let frame = 0
    const measure = () => {
      const height = el.querySelector('.file-row')?.getBoundingClientRect().height
      const next = visibleRange(el.scrollTop, el.clientHeight, items.length, height || 28)
      setRange(old => old.start===next.start && old.end===next.end && old.height===next.height ? old : next)
    }
    const onScroll = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    el.addEventListener('scroll',onScroll,{passive:true})
    window.addEventListener('resize',measure)
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('scroll',onScroll)
      window.removeEventListener('resize',measure)
      observer.disconnect()
    }
  },[large,list,items])
  const start = large ? Math.min(range.start,Math.max(0,items.length - 10)) : 0
  const end = large ? Math.min(items.length,range.end) : items.length
  return <>
    {start>0 && <div aria-hidden="true" style={{height:start*range.height}}/>}
    {items.slice(start,end).map((entry,i) =>
      <FileRow locale={ws.prefs.locale} paired={paired} key={entry.name} ws={ws} s={s} entry={entry} selected={selected.has(entry.name)} select={select}
        short={short} index={start+i+2}/>)}
    {end<items.length && <div aria-hidden="true" style={{height:(items.length-end)*range.height}}/>}
  </>
})
const FileRow = memo(function FileRow({s,ws,paired,entry,selected,select,short,index}: RowProps & {
  entry:RemoteEntry;selected:boolean;index:number
}) {
  const {name,type,size,mtime,mode} = entry
  const Icon = type==='link' ? Link2 : /\.(conf|ya?ml|sh|js|html|css|json)$/i.test(name) ? FileCode2 : /\.(md|log|txt)$/i.test(name)?FileText:File
  const linkNote = type==='link' ? (entry.broken ? uiText('error.brokenLink') : entry.target ? ' → ' + entry.target : '') : ''
  const draggable=paired && (type==='file'||(type==='dir'&&!s.demo))
  const hoverTimer = useRef<number>(0)
  useEffect(()=>()=>clearTimeout(hoverTimer.current),[entry])
  const parent = s.path
  useEffect(() => () => clearTimeout(hoverTimer.current), [s,parent,name])
  return <div className={'file-grid file-row'+(selected?' selected':'')} role="row" aria-selected={selected} aria-rowindex={index}
    draggable={draggable} data-relay={draggable?name:undefined}
    onMouseEnter={() => {
      if (type !== 'dir' || s.demo) return
      clearTimeout(hoverTimer.current)
      hoverTimer.current = window.setTimeout(() => {
        if (s.path===parent && !s.loading) s.prefetchDir(paths.join(parent, name))
      }, 90)
    }}
    onMouseLeave={() => clearTimeout(hoverTimer.current)}
    onClick={e => select(name,e)} onContextMenu={e => {e.preventDefault(); if(!selected)select(name); entryMenu(ws,s,entry,{x:e.clientX,y:e.clientY})}}
    onDoubleClick={e => {if (!(e.target as Element).closest('button')) openEntry(ws,s,entry)}}>
    <button role="cell" className="file-name" aria-label={name+(entry.broken?' · '+uiText('error.brokenLink'):'')} title={type==='link'?name+(entry.broken?' · '+uiText('error.brokenLink'):'')+(entry.target?' → '+entry.target:''):name} onClick={e => {e.stopPropagation(); select(name,e); if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey)openEntry(ws,s,entry)}}>
      {type==='dir' ? <FolderIcon/> : <Icon size={17} className={Icon===FileCode2?'code-file':''}/>}<span>{name}</span>{linkNote && <small aria-hidden="true" className={entry.broken?'danger-text':'muted'}>{linkNote}</small>}
    </button>
    <span role="cell" className="file-size">{type==='dir' ? '—' : formatBytes(size)}</span>
    <span role="cell" className="file-mtime">{fileTime(mtime)}</span>
    <span role="cell" className="file-mode" title={uiText('sftp.ownerAndGroup')+entry.owner}>{permissions(mode,type)}</span>
    <div className="row-menu" onClick={e=>e.stopPropagation()}>
      {!short && (type==='file'||type==='dir') && <Tool size={14} icon={Download} label={uiText('sftp.download')+name} onClick={() => ws.run(() => ws.download(s,paths.join(s.path,name)))}/>}
      <Tool label={uiText('chrome.manage')+name} size={16} icon={Ellipsis} onClick={e => entryMenu(ws,s,entry,below(e.currentTarget,true))}/>
    </div>
  </div>
})
const stateNames:Record<Transfer['state'],string>={get complete() { return uiText('sftp.completed') },get cancelled() { return uiText('ai.canceled') },get failed() { return uiText('ai.failed') },get running() { return uiText('sftp.transferring') }}
function Transfers({ws}:UI) {
  const [filter,setFilter]=useState<'all'|'running'|'failed'>('all')
  if (!ws.transfers.length) return <Empty icon={ArrowLeftRight} title={uiText('sftp.noTransfers')} detail={uiText('sftp.uploadOrDownloadFilesToSeeProgress')}/>
  const rows = ws.transfers.filter(t => filter==='all' || (filter==='running' ? t.state==='running' : t.state==='failed' || t.state==='cancelled'))
  const running = ws.transfers.filter(t => t.state==='running')
  const total = running.reduce((n,t)=>n+t.total,0)
  const done = running.reduce((n,t)=>n+t.bytes,0)
  const speed = running.reduce((n,t)=>n+(t.speed||0),0)
  const remain = speed>0 ? Math.max(0, Math.round((total-done)/speed)) : 0
  return <div className="activity-list">
    <div className="transfer-toolbar">
      <div className="button-group">
        <button className={filter==='all'?'primary':'secondary'} onClick={()=>setFilter('all')}>{uiText('sftp.all')}</button>
        <button className={filter==='running'?'primary':'secondary'} onClick={()=>setFilter('running')}>{uiText('error.inProgress')}</button>
        <button className={filter==='failed'?'primary':'secondary'} onClick={()=>setFilter('failed')}>{uiText('ai.failed')}</button>
      </div>
      {!!running.length && <>
        <progress value={done} max={total||1}/>
        <small>{formatBytes(done)} / {formatBytes(total)}{speed? ' · '+formatBytes(speed)+'/s':''}{remain? ' · '+uiText('error.aboutP0SLeft', remain):''}</small>
        <button className="secondary" onClick={()=>ws.pauseAllTransfers(!running.every(t=>t.paused))}>{running.every(t=>t.paused)?uiText('error.resumeAll'):uiText('error.pauseAll')}</button>
        <button className="secondary" onClick={()=>ws.cancelAllTransfers()}>{uiText('error.cancelAll')}</button>
      </>}
    </div>
    {rows.map(t => {
      const Direction = t.direction==='relay'?ArrowLeftRight:t.direction==='up'?ArrowUpToLine:ArrowDownToLine
      const State = t.paused?Pause:t.state==='running'?LoaderCircle:t.state==='complete'?CheckCircle2:XCircle
      const eta = t.speed && t.state==='running' ? Math.max(0, Math.round((t.total-t.bytes)/t.speed)) : 0
      return <div key={t.id} className={'transfer-row '+t.state}>
        <span className="list-symbol"><Direction size={17}/></span>
        <div><strong>{t.name}</strong><small>{t.direction==='relay'?uiText('terminal.copy'):t.direction==='up'?uiText('sftp.upload'):uiText('sftp.download2')} · {t.host} · {t.path}{t.destination && ' → '+t.destination}</small>
          {t.state==='running' && <progress value={t.bytes} max={t.total||1}/>}
          {t.state==='running' && t.speed ? <small>{formatBytes(t.speed)}/s{eta? ' · '+uiText('error.aboutP0SLeft', eta):''}</small> : null}
          {t.error && <small className="danger-text">{uiNotice(t.error)}</small>}
        </div>
        <span>{t.state==='running'?formatBytes(t.bytes)+' / ':''}{formatBytes(t.total)}</span>
        <span className="transfer-state"><State size={15} className={!t.paused&&t.state==='running'?'spin':''}/>{t.paused?uiText('sftp.paused'):stateNames[t.state]}</span>
        {t.state==='running' && <Tool icon={t.paused?Play:Pause} label={t.paused?uiText('sftp.resumeTransfer'):uiText('sftp.pauseTransfer')} onClick={()=>ws.pauseTransfer(t,!t.paused)}/>}
        {t.state==='running' && <Tool icon={X} label={uiText('sftp.cancelTransfer')} onClick={() => ws.cancel(t)}/>}
        {(t.state==='failed'||t.state==='cancelled') && t.retryable!==false && <button className="secondary" onClick={()=>void ws.run(()=>ws.retryTransfer(t))}>{uiText('monitor.retry')}</button>}
      </div>
    })}
  </div>
}
function Snippets({ws}:UI) {
  const [mode, setMode] = useState<'mine' | 'library'>('mine')
  const [cat, setCat] = useState<string>('全部')
  const libItems = SNIPPET_LIBRARY.filter(item => cat === '全部' || item.category === cat)
  return <div className="snippets-pane">
    <div className="snippet-toolbar">
      <div className="snippet-mode" role="tablist" aria-label={uiText('sftp.snippetSource')}>
        <button type="button" role="tab" aria-selected={mode === 'mine'} onClick={() => setMode('mine')}>
          {uiText('sftp.mySnippets')}<small>{ws.snippets.length}</small>
        </button>
        <button type="button" role="tab" aria-selected={mode === 'library'} onClick={() => setMode('library')}>
          {uiText('sftp.starterLibrary')}<small>{SNIPPET_LIBRARY.length}</small>
        </button>
      </div>
      {mode === 'library' && <div className="snippet-cats">
        {SNIPPET_CATEGORIES.map(c => <button key={c} type="button" className={cat === c ? 'active' : ''} onClick={() => setCat(c)}>{uiLabel(c)}</button>)}
      </div>}
    </div>
    {mode === 'mine' ? (!ws.snippets.length ? <Empty icon={SquareTerminal} title={t(ws.prefs.locale,'drawer.noSnippets')} detail={t(ws.prefs.locale,'drawer.noSnippetsDetail')}>
      <button className="link" onClick={() => ws.show({type:'snippet'})}>{t(ws.prefs.locale,'drawer.addSnippet')}</button>
    </Empty> : <div className="activity-list">
      {ws.snippets.map(item => <div key={item.id} className="snippet-row">
        <span className="list-symbol"><SquareTerminal size={17}/></span>
        <div><strong>{snippetCaption(item)}</strong><code>{item.command}</code></div>
        <button className="insert" data-tip={uiText('sftp.insertIntoTerminalWithoutRunning')} disabled={ws.active?.state!=='connected'}
          onClick={() => { if (ws.mobile) ws.toggle('bottom'); ws.insertSnippet(item.command) }}><CornerDownLeft size={14}/>{uiText('sftp.insert')}</button>
        <Tool icon={Clipboard} label={uiText('ai.copyCommand')} size={15} onClick={() => void ws.copy(item.command)}/>
        <Tool icon={Pencil} label={uiText('sftp.editSnippet')} size={15} onClick={() => ws.show({type:'snippet',snippet:item})}/>
        <Tool icon={Trash2} label={uiText('sftp.deleteSnippet')} size={15} onClick={() => ws.show({type:'confirm',title:uiText('sftp.deleteSnippet2'),
          message:uiText('sftp.removeTheSnippetP0', snippetCaption(item)),confirm:uiText('sftp.delete'),danger:true,action:() => ws.saveSnippets(ws.snippets.filter(a => a.id!==item.id))})}/>
      </div>)}
    </div>) : <div className="activity-list snippet-library-list">
      {libItems.map(item => <div key={item.id} className="snippet-row library">
        <span className={'list-symbol ' + item.risk}>
          {item.risk === 'caution' ? <ShieldAlert size={16}/> : <SquareTerminal size={16}/>}
        </span>
        <div>
          <strong>
            {item.name}
            <span className={'risk-tag ' + item.risk}>{item.risk === 'caution' ? uiText('sftp.caution') : uiText('sftp.readOnly')}</span>
          </strong>
          <small className="snippet-desc">{item.desc}</small>
          <code>{item.command}</code>
        </div>
        <button className="insert" data-tip={uiText('sftp.insertIntoTerminalAndPressEnterTo')} disabled={ws.active?.state!=='connected'}
          onClick={() => { if (ws.mobile) ws.toggle('bottom'); ws.insertSnippet(item.command) }}><CornerDownLeft size={14}/>{uiText('sftp.insert')}</button>
        <Tool icon={Plus} label={uiText('sftp.saveToMySnippets')} size={15} onClick={() => {
          if (ws.snippets.some(s => s.command === item.command)) { ws.notify(uiText('sftp.alreadyInMySnippets'), 'info'); return }
          ws.saveSnippets([{ id: item.id + '-' + Date.now(), name: item.name, command: item.command }, ...ws.snippets])
          ws.notify(uiText('sftp.addedToMySnippets'))
        }}/>
      </div>)}
    </div>}
  </div>
}
const tunnelTypeLabel: Record<TunnelRule['type'], string> = { get local() { return uiText('sftp.localForwarding') }, get remote() { return uiText('sftp.remoteForwarding') }, get dynamic() { return uiText('sftp.dynamicSocks5') } }
function Tunnels({ws,s}:{ws:Workspace;s?:Session}) {
  const host = s ? (ws.allHosts.find(h => h.id === s.host.id) ?? s.host) : undefined
  const rules = host?.tunnels ?? []
  const [type, setType] = useState<TunnelRule['type']>('local')
  const [bindAddress, setBindAddress] = useState('127.0.0.1')
  const [bindPort, setBindPort] = useState('')
  const [targetAddress, setTargetAddress] = useState('127.0.0.1')
  const [targetPort, setTargetPort] = useState('')
  const [autoStart, setAutoStart] = useState(false)
  const [autoReconnect, setAutoReconnect] = useState(true)
  const [error, setError] = useState('')
  if (!s || s.demo || !host) return <Empty icon={Network} title={uiText('sftp.connectToANonDemoHostTo')}
    detail={uiText('sftp.supportsLocalAndRemoteForwardingAndDynamic')} />
  const save = () => {
    const bp = Number(bindPort), tp = Number(targetPort)
    if (!validAddress(bindAddress.trim())) { setError(uiText('sftp.enterAValidListenAddress')); return }
    if (!/^\d{1,5}$/.test(bindPort) || bp < 0 || bp > 65535) { setError(uiText('sftp.listenPortMustBe065535')); return }
    if (type === 'dynamic' && !['127.0.0.1','localhost','::1'].includes(bindAddress.trim())) { setError(uiText('sftp.socks5WithoutAuthenticationIsRestrictedToLoopbac')); return }
    if (type !== 'dynamic') {
      if (!validAddress(targetAddress.trim())) { setError(uiText('sftp.enterAValidDestinationAddress')); return }
      if (!/^\d{1,5}$/.test(targetPort) || tp < 1 || tp > 65535) { setError(uiText('sftp.destinationPortMustBe165535')); return }
    }
    const rule: TunnelRule = {
      id: id(), type, bindAddress: bindAddress.trim(), bindPort: bp,
      ...(type !== 'dynamic' ? { targetAddress: targetAddress.trim(), targetPort: tp } : {}),
      autoStart, autoReconnect,
    }
    ws.saveTunnel(host, rule)
    setBindPort(''); setTargetPort(''); setAutoStart(false); setError('')
  }
  const running = (ruleId: string) => s.tunnels.find(t => t.ruleId === ruleId)
  return <div className="tunnel-page">
    <div className="tunnel-form">
      <span className="select-wrap"><select aria-label={uiText('sftp.tunnelType')} value={type} onChange={e => { setType(e.target.value as TunnelRule['type']); setError('') }}>
        <option value="local">{uiText('sftp.localForwardRemoteServiceToThisDevice')}</option>
        <option value="remote">{uiText('sftp.remoteForwardLocalServiceToRemoteHost')}</option>
        <option value="dynamic">{uiText('sftp.dynamicLocalSocks5Proxy')}</option>
      </select></span>
      <input aria-label={uiText('sftp.listenAddress')} value={bindAddress} spellCheck={false} placeholder={uiText('sftp.listenAddressDefault127001')} onChange={e => { setBindAddress(e.target.value); setError('') }}/>
      <input aria-label={uiText('sftp.listenPort')} inputMode="numeric" maxLength={5} value={bindPort} placeholder={uiText('sftp.port0ForAutomatic')} onChange={e => { setBindPort(e.target.value); setError('') }}/>
      {type !== 'dynamic' && <>
        <input aria-label={uiText('sftp.destinationAddress')} value={targetAddress} spellCheck={false} placeholder={uiText('sftp.destinationAddress')} onChange={e => { setTargetAddress(e.target.value); setError('') }}/>
        <input aria-label={uiText('sftp.destinationPort')} inputMode="numeric" maxLength={5} value={targetPort} placeholder={uiText('sftp.destinationPort')} onChange={e => { setTargetPort(e.target.value); setError('') }}/>
      </>}
      <label className="tunnel-auto"><input type="checkbox" checked={autoStart} onChange={e => setAutoStart(e.target.checked)}/>{uiText('sftp.startOnConnect')}</label>
      <label className="tunnel-auto"><input type="checkbox" checked={autoReconnect} onChange={e => setAutoReconnect(e.target.checked)}/>{uiText('sftp.restoreOnReconnect')}</label>
      <button type="button" className="primary small-button" onClick={save}><Plus size={14}/>{uiText('rules.addRule')}</button>
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    {rules.length === 0 ? <Empty icon={Network} title={t(ws.prefs.locale,'drawer.noTunnels')} detail={t(ws.prefs.locale,'drawer.noTunnelsDetail')}/> :
      <div className="tunnel-list">
        {rules.map(rule => {
          const status = running(rule.id)
          const active = status?.state === 'running' || status?.state === 'starting'
          return <div className="tunnel-row" key={rule.id}>
            <div className="tunnel-main">
              <strong>{tunnelTypeLabel[rule.type]}</strong>
              <code>{running(rule.id)?.listen || (rule.bindAddress + ':' + (rule.bindPort || uiText('hosts.auto')))}{rule.type === 'dynamic' ? ' → SOCKS5' : ' → ' + rule.targetAddress + ':' + rule.targetPort}</code>
              <small className={status?.state === 'error' ? 'error-text' : active ? 'ok-text' : ''}>
                {status?.state === 'error' ? (status.error ? uiNotice(status.error) : uiText('sftp.failedToStart')) : status?.state === 'starting' ? uiText('sftp.starting') : active ? uiText('sftp.running') : uiText('sftp.stopped')}
                {rule.autoStart ? uiText('sftp.startOnConnect2') : ''}{(rule.autoReconnect ?? rule.autoStart) ? uiText('sftp.restoreOnReconnect2') : ''}
              </small>
            </div>
            {active
              ? <button type="button" className="secondary small-button" onClick={() => void ws.stopTunnel(s, rule.id)}>{uiText('sftp.stop')}</button>
              : <button type="button" className="secondary small-button" disabled={s.state !== 'connected'} onClick={() => void ws.startTunnel(s, rule)}>{uiText('sftp.start')}</button>}
            <button type="button" className="link danger-text" aria-label={uiText('sftp.deleteRule') + rule.bindPort} onClick={() => { void ws.stopTunnel(s, rule.id); ws.removeTunnel(host, rule.id) }}><Trash2 size={14}/></button>
          </div>
        })}
      </div>}
  </div>
}
export function Drawer({ws}:UI) {
  const s = ws.active
  const page:DrawerPage = ws.drawer
  const drag=useRef<FileDrag|null>(null)
  const [pair,setPair]=useState<{left:string;right:string}>()
  const candidates=ws.connected.filter(peer=>peer!==s && s && !peer.isLocal && !!peer.demo===!!s.demo && peer.host.id!==s.host.id)
  const peer=pair && pair.left===s?.id?candidates.find(p=>p.id===pair.right):undefined
  useEffect(() => {
    if (peer && peer.state === 'connected' && peer.path === '.' && !peer.loading) void peer.refresh()
  }, [peer, peer?.state, peer?.path])
  const current = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!current.current) return
    const reposition = () => {
      const el = current.current?.querySelector<HTMLButtonElement>('button[aria-selected=true]')
      if (el) {
        const tabs = current.current!
        if (el.offsetLeft < tabs.scrollLeft || el.offsetLeft + el.offsetWidth > tabs.scrollLeft + tabs.clientWidth) {
          tabs.scrollLeft = el.offsetLeft - (tabs.clientWidth - el.offsetWidth) / 2
        }
      }
    }
    reposition()
    const observer = new ResizeObserver(reposition)
    observer.observe(current.current)
    return () => observer.disconnect()
  },[page,ws.inProgress])
  return <section aria-label={t(ws.prefs.locale,'drawer.aria')} className="drawer" inert={!ws.bottom || ws.focused}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
    onDrop={e => { if (s && e.dataTransfer.files?.length) { e.preventDefault(); void ws.dropUpload(s, e.dataTransfer.files) } }}>
    <header className="drawer-head">
      <div ref={current} onWheel={e => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
      }} className="drawer-tabs" role="tablist" aria-label={uiText('sftp.remoteTools')}>
        {pages.map(({id,labelKey}) => <button key={id} role="tab" aria-selected={page===id}
          onClick={() => ws.switchDrawer(id)}>{t(ws.prefs.locale,labelKey)}{id==='transfers' && !!ws.inProgress && <small>{ws.inProgress}</small>}</button>)}
      </div>
      <span className="space"/>
      <div className="tools drawer-tools">
        {page==='files' && s && !s.isLocal && <Tool icon={Columns2} label={uiText('sftp.dualPaneFiles')} active={!!peer} onClick={e=>{
          if(!candidates.length){ws.notify(uiText('sftp.connectAnotherHostOfTheSameType'),'info');return}
          ws.openMenu(below(e.currentTarget,true),[
            ...(peer?[{label:uiText('sftp.closeDualPane'),icon:X,run:()=>setPair(undefined)}]:[]),
            ...candidates.map(p=>({label:uiText('sftp.sideBySide')+p.host.name,active:peer===p,icon:Columns2,run:()=>setPair({left:s.id,right:p.id})})),
          ])
        }}/>}
        {page==='files' && <FileActions ws={ws} s={s}/>}
        {page==='transfers' && <>
          <Tool label={ws.transferSpeedLimit ? uiText('sftp.transferLimitP0', formatBytes(ws.transferSpeedLimit, 0, true)) : uiText('sftp.transferLimitUnlimited')} icon={Gauge}
            active={ws.transferSpeedLimit > 0}
            onClick={e => ws.openMenu(below(e.currentTarget, true), [
              { label: uiText('sftp.unlimited'), active: ws.transferSpeedLimit === 0, run: () => ws.setTransferSpeedLimit(0) },
              { label: '512 KB/s', active: ws.transferSpeedLimit === 512 * 1024, run: () => ws.setTransferSpeedLimit(512 * 1024) },
              { label: '1 MB/s', active: ws.transferSpeedLimit === 1024 * 1024, run: () => ws.setTransferSpeedLimit(1024 * 1024) },
              { label: '2 MB/s', active: ws.transferSpeedLimit === 2 * 1024 * 1024, run: () => ws.setTransferSpeedLimit(2 * 1024 * 1024) },
              { label: '5 MB/s', active: ws.transferSpeedLimit === 5 * 1024 * 1024, run: () => ws.setTransferSpeedLimit(5 * 1024 * 1024) },
              { label: '10 MB/s', active: ws.transferSpeedLimit === 10 * 1024 * 1024, run: () => ws.setTransferSpeedLimit(10 * 1024 * 1024) },
              { label: '20 MB/s', active: ws.transferSpeedLimit === 20 * 1024 * 1024, run: () => ws.setTransferSpeedLimit(20 * 1024 * 1024) },
            ])}/>
          <Tool label={uiText('sftp.clearFinishedTransfers')} icon={Trash2} disabled={ws.transfers.length===ws.inProgress}
            onClick={() => {ws.transfers=ws.transfers.filter(t => t.state==='running');ws.update()}}/>
        </>}
        {page==='snippets' && <button className="link" aria-label={uiText('dialogs.addSnippet')} onClick={() => ws.show({type:'snippet'})}><Plus size={16}/><span>{uiText('sftp.addSnippet')}</span></button>}
        <Tool className="drawer-close" icon={ArrowDown} size={16} label={uiText('sftp.closeBottomPanel')} onClick={() => ws.toggle('bottom')}/>
      </div>
    </header>
    <div className="drawer-body" key={page}>
      {page==='files' && (s?.state==='connected' ? <div className={peer?'file-pair':'file-solo'}>
        <FilePane key={s.id} ws={ws} s={s} peer={peer} drag={drag}/>
        {peer && <FilePane key={peer.id} ws={ws} s={peer} peer={s} drag={drag}/>}
      </div> : <Empty icon={FolderOpen} title={t(ws.prefs.locale,'drawer.connectToBrowse')}/>)}
      {page==='transfers' && <Transfers ws={ws}/>}
      {page==='snippets' && <Snippets ws={ws}/>}
      {page==='tunnels' && <Tunnels ws={ws} s={s}/>}
      {page==='services' && <Suspense fallback={<Spinner/>}><Operations key={s?.id} ws={ws} s={s}/></Suspense>}
      {page==='processes' && <ProcessesPage ws={ws} s={s}/>}
      {page==='network' && <NetworkPage ws={ws} s={s}/>}
    </div>
  </section>
}
