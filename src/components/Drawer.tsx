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
    type:'prompt', title:op==='mkdir'?uiText('新建文件夹'):op==='create'?uiText('新建文件'):uiText('重命名'),
    initial:name, placeholder:op==='mkdir'?uiText('文件夹名称'):uiText('文件名称'), confirm:op==='rename'?uiText('重命名'):uiText('创建'),
    action:async value => {
      if (!validName(value)) throw new Error(uiText('请输入有效的名称，不能包含斜杠或控制字符'))
      if (name === value) return
      const dest = paths.join(parent,value)
      if (op === 'rename') await s.change({op, path:paths.join(parent,name),target:dest})
      if (op === 'mkdir') await s.change({op,path:dest})
      if (op === 'create') await s.change({op:'write',path:dest,text:''})
      ws.notify(op === 'rename'?uiText('名称已更新'):uiText('已创建 ')+value)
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
    if (entry.broken) throw new Error(uiText('符号链接目标不存在'))
    const target = s.demo ? s.demo.resolveDemoLink(path) : await window.astra!.resolveLink(s.id,path)
    if (!ws.connected.includes(s) || ws.sheet) return
    ws.show({type:'confirm',title:uiText('打开链接目标？'),message:path+' → '+target.path+(target.type==='file'?uiText('。保存将修改目标文件。'):''),confirm:uiText('打开目标'),action:async()=>{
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
  if(!path.startsWith('/') || /[\x00-\x1f\x7f]/.test(path))throw new Error(uiText('目录路径无效'))
  s.sendRaw('cd '+shQuote(path));s.focus()
}
function entryMenu(ws:Workspace,s:Session,entry:RemoteEntry,anchor:Anchor) {
  const path = paths.join(s.path,entry.name)
  const file = entry.type === 'file'
  ws.openMenu(anchor, [
    {label:entry.type==='link'?uiText('打开链接目标'):file?uiText('预览与编辑'):uiText('打开目录'),icon:file?FileText:FolderOpen,disabled:entry.type==='other',run:() => openEntry(ws,s,entry)},
    ...(file?[{label:uiText('分块只读预览 · Hex'),icon:FileSearch,run:()=>previewFile(ws,s,path,'hex')},
      {label:uiText('跟踪日志 · 过滤与暂停'),icon:FileText,run:()=>previewFile(ws,s,path,'tail')}]:[]),
    {label:entry.type==='dir'?uiText('下载文件夹'):uiText('下载文件'),icon:Download,disabled:!file&&entry.type!=='dir',run:()=>ws.download(s,path)},
    ...(entry.type==='dir'?[{label:uiText('在终端中进入此目录'),icon:SquareTerminal,run:()=>enterDir(s,path)}]:[]),
    ...(file&&/\.(conf|ya?ml|json|env|log|sh|ini|toml)(?:\.\w+)?$/i.test(entry.name)?[{label:uiText('让 AI 解读此文件'),run:()=>ws.explainFile(s,path)}]:[]),
    ...(file&&/\.log$/i.test(entry.name)?[{label:uiText('终端实时跟踪日志 (tail -f)'),icon:SquareTerminal,run:()=>{s.sendRaw('tail -f -- '+shQuote(path));s.focus()}}]:[]),
    ...(file?[{label:uiText('同主机或本地对比'),icon:FileDiff,run:()=>ws.show({type:'relay',session:s,path,size:entry.size,compare:true,same:true})}]:[]),
    ...(!s.demo&&window.astra?.prepareDrag&&file&&entry.size<=16777216?[{label:uiText('准备拖出到系统'),icon:Download,run:()=>ws.show({
      type:'confirm',title:uiText('准备系统拖出？'),confirm:uiText('准备副本'),message:path+uiText(' 将下载到本机临时目录，2 分钟后尝试清理。请勿用于敏感文件。'),
      action:async()=>{
        const copy=await window.astra!.prepareDrag!(s.id,path)
        s.exportCopy=copy;ws.update()
        window.setTimeout(()=>{if(s.exportCopy===copy){s.exportCopy=undefined;ws.update()}},120000)
      },
    })}]:[]),
    ...(!s.demo&&window.astra?.watchText&&file&&entry.size<=262144?[{label:uiText('外部编辑 · 监听副本'),disabled:!!s.watchCount,icon:FileCode2,run:()=>ws.show({
      type:'confirm',title:uiText('编辑本地副本并自动回传？'),danger:true,confirm:uiText('选择副本位置'),
      message:s.label+' · '+path+uiText('。请自行用编辑器打开新建的 .txt 副本。修改稳定后自动覆盖远程原文件，冲突、断线或锁屏时停止。仅限非敏感 UTF-8 文本，副本会留在本机。'),
      action:async()=>{await window.astra!.watchText!(s.id,path)},
    })}]:[]),
    {label:uiText('跨主机对比'),icon:FileDiff,disabled:!file,run:()=>ws.show({type:'relay',session:s,path,size:entry.size,compare:true})},
    {label:uiText('复制到其他主机'),icon:ArrowLeftRight,disabled:!file&&(entry.type!=='dir'||!!s.demo),run:()=>ws.show({type:'relay',session:s,path,size:entry.size})},
    {label:uiText('复制远程路径'),icon:Copy,run:() => ws.copy(path)},
    {label:uiText('重命名'),icon:Pencil,run:() => modify(ws,s,'rename',entry.name)},
    {label:uiText('权限与属性'),icon:ShieldAlert,run:() => void ws.changeMode(s,path,entry.name,entry.mode)},
    {label:uiText('压缩为 tar.gz'),icon:FolderInput,disabled:entry.type==='other',run:() => void ws.run(() => ws.compressEntry(s, s.path, entry.name))},
    ...(!s.demo&&file&&/\.(zip|tar|tar\.gz|tgz|tar\.zst|tar\.br|gz|zst|br)$/i.test(entry.name)?[{label:uiText('预览与安全解压'),icon:FolderOpen,run:()=>ws.show({type:'archive',session:s,path})}]:[]),
    {label:uiText('删除'),icon:Trash2,separate:true,danger:true,run:() => ws.show({
      type:'confirm', title:uiText('删除“')+entry.name+'”？',
      message:entry.type === 'dir'?uiText('将删除 ')+s.host.name+uiText(' 上的目录及全部内容。删除后无法撤销。'):uiText('将从 ')+s.host.name+uiText(' 永久删除此文件，此操作无法撤销。'),
      confirm:uiText('删除'),danger:true,
      action:async () => {await s.change({op:'remove',path,directory:entry.type==='dir',recursive:entry.type==='dir'}); ws.notify(uiText('已删除 ')+entry.name)},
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
    <button className="upload-file" aria-label={uiText('上传文件')} data-tip={uiText('上传文件')} disabled={disabled}
      onClick={() => s?.demo ? ref.current?.click() : s && ws.run(() => ws.upload(s))}><Upload size={16}/><span>{t(ws.prefs.locale,'drawer.upload')}</span></button>
    <Tool label={uiText('上传文件夹')} icon={FolderUp} disabled={disabled || Boolean(s?.demo)} onClick={() => s && ws.run(() => ws.uploadDirectory(s))}/>
    <Tool label={uiText('目录增量同步')} icon={FolderSync} disabled={disabled || Boolean(s?.demo)} onClick={() => s && ws.run(() => ws.syncDirectory(s))}/>
    <Tool label={uiText('新建文件夹')} icon={FolderPlus} disabled={disabled} onClick={() => s && modify(ws,s,'mkdir')}/>
    <Tool label={uiText('新建文件')} className="new-file" icon={FilePlus2} disabled={disabled} onClick={() => s && modify(ws,s,'create')}/>
    <Tool label={uiText('刷新目录')} icon={RefreshCw} size={15} spinning={s?.loading} disabled={!s || s.state!=='connected'} onClick={() => void s?.refresh()}/>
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
  ws.show({type:'confirm',title:uiText('复制到 ')+target.host.name+'？',
    message:source.host.name+' · '+base+' → '+target.host.name+' · '+dir+'\n'+names.slice(0,6).join('、')+uiText('（共 ')+names.length+uiText(' 项）。通过本机中转，不覆盖同名文件，不跟随符号链接。'),
    confirm:uiText('开始复制'),action:async()=>{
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
  const remove=()=>ws.show({type:'confirm',title:uiText('删除所选 ')+batch.length+uiText(' 项？'),message:uiText('将从 ')+s.host.name+uiText(' 永久删除 ')+batch.slice(0,4).map(e=>e.name).join('、')+(batch.length>4?uiText(' 等'):'')+uiText('。包含所选目录的全部内容，删除后无法撤销。'),confirm:uiText('确认删除'),danger:true,action:async()=>{
    const failed=new Set<string>()
    try{
      for(const entry of batch){
        const action={op:'remove' as const,path:entry.path,directory:entry.type==='dir',recursive:entry.type==='dir'}
        try{if(s.demo)s.demo.change(action);else await window.astra!.change(s.id,action)}
        catch{failed.add(entry.name)}
      }
    }finally{await s.refresh();setSelected(failed)}
    ws.notify(failed.size?uiText('有 ')+failed.size+uiText(' 项未删除，请检查权限或目录内容'):uiText('已删除 ')+batch.length+uiText(' 项'),failed.size?'error':'success')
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
      ws.notify(uiText('已批量重命名 {0} 项', ok))
      setRenaming(false); setSelected(new Set()); anchor.current = ''
    } catch (err) {
      ws.notify(uiText('批量重命名中断：') + (err instanceof Error ? err.message : String(err)), 'error')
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
        onClick={()=>copyAcross(ws,s,peer,s.path,chosen.map(f=>f.name))}><ArrowLeftRight size={13}/>{uiText('复制到另一栏')}{chosen.length?' ('+chosen.length+')':''}</button>
    </div>}
    {s.exportCopy&&<div className="pair-caption">
      <button className="link" draggable onDragStart={e=>{
        e.preventDefault()
        if(s.exportCopy)ws.run(()=>window.astra!.beginDrag!(s.id,s.exportCopy!.key))
      }}>{uiText('从这里拖到系统 ·')} {s.exportCopy.name}</button>
      <button className="link" onClick={()=>{s.exportCopy=undefined;ws.update()}}>{uiText('收起')}</button>
    </div>}
    {s.watchCount>0&&<div className="pair-caption"><span>{uiText('正在自动回传 ·')} {s.watchCount} {uiText('个文件')}</span>
      <button className="link" onClick={()=>ws.run(()=>window.astra!.stopWatch!(s.id))}>{uiText('停止监听')}</button></div>}
    <div className="path-row">
      <Tool label={uiText('后退')} icon={ChevronLeft} size={16} disabled={!s.previous.length} onClick={() => void s.go(s.previous.at(-1)!,'back')}/>
      <Tool className="path-forward" label={uiText('前进')} icon={ChevronRight} size={16} disabled={!s.next.length} onClick={() => void s.go(s.next.at(-1)!,'forward')}/>
      <Tool label={uiText('上级目录')} icon={ArrowUp} size={15} disabled={s.path==='/'||s.path==='.'} onClick={() => void s.go(paths.parent(s.path))}/>
      <span className="divider"/>
      {editing ? <form className="path-input" onSubmit={submit}>
        <input aria-label={uiText('输入远程路径')} name="path" autoFocus defaultValue={s.path} onFocus={e => e.currentTarget.select()}
          onBlur={() => edit(false)} onKeyDown={e => {if (e.key==='Escape') edit(false)}} />
      </form> : <div className="crumbs" ref={crumbs} onDoubleClick={() => edit(true)}>
        <Tool label={uiText('主目录')} icon={Home} size={14} onClick={() => void s.go(s.home || '.')}/>
        <button className="slash" data-tip={uiText('根目录')} onClick={() => void s.go('/')}>/</button>
        {dirs.map((dir,i) => <div className="crumb" key={i}>
          <button onClick={() => i===dirs.length-1?edit(true):void s.go('/'+dirs.slice(0,i+1).join('/'))}>{dir}</button>
          {i!==dirs.length-1 && <span>/</span>}
        </div>)}
        <button className="path-space" aria-label={uiText('编辑路径')} onClick={() => edit(true)}/>
      </div>}
      {filtering && <input className="file-filter" aria-label={uiText('筛选文件')} autoFocus placeholder={uiText('筛选文件')} value={term} onChange={e => search(e.target.value)}
        onKeyDown={e => {if(e.key==='Escape') resetSearch()}}/>}
      <div className="follow-dir" title={uiText('收到终端的 OSC 7 目录通知后，文件面板自动切换')}><span>{t(ws.prefs.locale, 'drawer.followTerminal')}</span><Switch label={uiText('跟随终端目录')} on={ws.prefs.followTerminal} toggle={on=>ws.preference('followTerminal',on)}/>
        <button type="button" className="link" onClick={()=>ws.show({type:'shell-integration'})}>{uiText('Shell 集成说明')}</button></div>
      <Tool label={uiText('在终端中进入此目录')} icon={SquareTerminal} size={15} disabled={s.path==='.'} onClick={()=>ws.run(()=>enterDir(s,s.path))}/>
      <Tool className="path-bookmarks" label={uiText('常用目录')} icon={Bookmark} size={15} onClick={e => ws.openMenu(below(e.currentTarget,true),
        [{label:ws.bookmarkList(s).includes(s.path)?uiText('取消收藏当前目录'):uiText('收藏当前目录'),icon:Bookmark,disabled:s.path==='.',run:()=>ws.bookmark(s)},
        ...ws.bookmarkList(s).map(path=>({label:path,icon:Bookmark,run:()=>s.go(path)})),
        ...COMMON_DIRS.map(dir => ({
          label: `${dir.label} (${dir.path})`,
          icon: FolderOpen,
          run: () => void s.go(dir.path === '~' ? (s.home || '.') : dir.path),
        }))]
      )}/>
      {items.length > 0 && <span className="dir-count">{t(ws.prefs.locale,'drawer.itemsCount',{n:items.length})}</span>}
      <Tool label={filtering?uiText('关闭筛选'):uiText('筛选文件')} icon={filtering?X:Search} size={15} active={filtering} onClick={resetSearch}/>
      <Tool label={remoteSearchOpen?uiText('关闭远端搜索'):uiText('远端搜索')} icon={FolderSearch} size={15} active={remoteSearchOpen} onClick={() => setRemoteSearchOpen(v => !v)}/>
      <Tool label={uiText('文件显示选项')} icon={ListFilter} size={16} onClick={e => ws.openMenu(below(e.currentTarget,true),[
        {label:uiText('显示隐藏文件'),icon:ws.prefs.showHidden?Eye:EyeOff,active:ws.prefs.showHidden,run:() => ws.preference('showHidden',!ws.prefs.showHidden)},
        {label:uiText('输入路径'),icon:FolderInput,run:() => edit(true)},
        {label:uiText('复制当前路径'),icon:Copy,run:() => ws.copy(s.path)},
        ...titles.map(({key,labelKey},i) => ({label:uiText('按{0}排序', t(ws.prefs.locale,labelKey)),separate:i===0,active:key===sort.by,run:() => col(key)})),
      ])}/>
    </div>
    {remoteSearchOpen && <div className="sftp-subpane" role="region" aria-label={uiText('远端递归搜索')}>
      <form className="sftp-search-bar" onSubmit={e => void runRemoteSearch(e)}>
        <div className="ops-subtabs" role="tablist" aria-label={uiText('搜索模式')}>
          <button type="button" role="tab" aria-selected={remoteMode === 'name'} onClick={() => setRemoteMode('name')}>{uiText('文件名')}</button>
          <button type="button" role="tab" aria-selected={remoteMode === 'content'} onClick={() => setRemoteMode('content')}>{uiText('内容')}</button>
        </div>
        <input aria-label={uiText('远端搜索关键词')} autoFocus placeholder={remoteMode === 'name' ? uiText('在 {0} 下按文件名递归搜索…', s.path) : uiText('在 {0} 下按文件内容 grep 搜索…', s.path)}
          value={remoteQuery} onChange={e => setRemoteQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape') setRemoteSearchOpen(false) }}/>
        <button type="submit" className="secondary small-button" disabled={remoteBusy || !remoteQuery.trim()}>{remoteBusy ? uiText('搜索中…') : uiText('搜索')}</button>
        <Tool icon={X} label={uiText('关闭远端搜索')} size={14} onClick={() => setRemoteSearchOpen(false)}/>
      </form>
      {remoteErr && <div className="form-error">{remoteErr}</div>}
      {remoteHits.length > 0 && <ul className="sftp-search-results">
        {remoteHits.map((hit, i) => <li key={hit.path + ':' + (hit.line ?? i)}>
          <button type="button" className="sftp-hit-main" onClick={() => void s.go(hit.dir)} title={uiText('定位到目录 ') + hit.dir}>
            <code>{hit.path}{hit.line ? ':' + hit.line : ''}</code>
            {hit.snippet && <span>{hit.snippet}</span>}
          </button>
          <button type="button" className="link" onClick={() => ws.run(() => ws.openText(s, hit.path))}>{uiText('打开')}</button>
        </li>)}
      </ul>}
      {!remoteBusy && !remoteErr && remoteQuery.trim() && remoteHits.length === 0 && <div className="sftp-search-empty">{uiText('按 Enter 开始递归搜索，或暂无匹配项。')}</div>}
    </div>}
    {chosen.length>1&&<div className="batch-bar"><span>{uiText('已选')} {chosen.length} {uiText('项')}</span>
      <button className="link" disabled={batch.some(item=>item.type!=='dir'&&item.type!=='file')} onClick={()=>ws.run(download)}>{uiText('批量下载')}</button>
      <button className="link" onClick={()=>setRenaming(v=>!v)}>{uiText('批量重命名')}</button>
      <button className="link danger-text" onClick={remove}>{uiText('批量删除')}</button><span className="space"/><button className="link" onClick={()=>{setSelected(new Set());setRenaming(false);anchor.current=''}}>{uiText('取消选择')}</button>
    </div>}
    {renaming && chosen.length > 1 && <div className="sftp-subpane batch-rename-box" role="region" aria-label={uiText('批量重命名')}>
      <div className="sftp-search-bar">
        <div className="ops-subtabs" role="tablist" aria-label={uiText('重命名方式')}>
          <button type="button" role="tab" aria-selected={renameMode === 'replace'} onClick={() => setRenameMode('replace')}>{uiText('查找替换')}</button>
          <button type="button" role="tab" aria-selected={renameMode === 'affix'} onClick={() => setRenameMode('affix')}>{uiText('前缀/后缀')}</button>
          <button type="button" role="tab" aria-selected={renameMode === 'sequence'} onClick={() => setRenameMode('sequence')}>{uiText('序号编号')}</button>
        </div>
        {renameMode === 'replace' && <>
          <input aria-label={uiText('查找文本')} placeholder={uiText('查找')} value={rFind} onChange={e => setRFind(e.target.value)}/>
          <input aria-label={uiText('替换为')} placeholder={uiText('替换为')} value={rReplace} onChange={e => setRReplace(e.target.value)}/>
        </>}
        {renameMode === 'affix' && <>
          <input aria-label={uiText('前缀')} placeholder={uiText('前缀')} value={rPrefix} onChange={e => setRPrefix(e.target.value)}/>
          <input aria-label={uiText('后缀')} placeholder={uiText('后缀（扩展名前）')} value={rSuffix} onChange={e => setRSuffix(e.target.value)}/>
        </>}
        {renameMode === 'sequence' && <>
          <input aria-label={uiText('基础名称')} placeholder={uiText('前缀名，如 log-')} value={rBase} onChange={e => setRBase(e.target.value)}/>
          <input aria-label={uiText('起始序号')} style={{ maxWidth: 64 }} inputMode="numeric" value={rStart} onChange={e => setRStart(e.target.value.replace(/\D/g, ''))}/>
        </>}
        <button type="button" className="primary small-button" disabled={renameBusy || !renamePlan.some(p => p.changed) || renamePlan.some(p => p.error)} onClick={() => void applyBatchRename()}>
          {renameBusy ? uiText('处理中…') : uiText('应用')}
        </button>
        <Tool icon={X} label={uiText('关闭批量重命名')} size={14} onClick={() => setRenaming(false)}/>
      </div>
      <ul className="batch-rename-preview">
        {renamePlan.slice(0, 12).map(p => <li key={p.from} className={p.error ? 'err' : p.changed ? 'changed' : ''}>
          <span>{p.from}</span><span>→</span><strong>{p.to}</strong>{p.error && <em>{p.error}</em>}
        </li>)}
      </ul>
    </div>}
    {s.fileError && <div className="file-warning" role="alert"><span>{s.fileError}</span>
      <button className="link" onClick={() => void s.refresh()}>{uiText('刷新')}</button>
      <Tool icon={X} label={uiText('忽略错误')} size={14} onClick={() => {s.fileError='';ws.update()}}/>
    </div>}
    <div className="file-list" ref={list} role="table" aria-label={uiText('远程文件')} aria-busy={s.loading} aria-rowcount={items.length+1} data-virtual={items.length > 80 ? 'true' : undefined} data-count={items.length}>
      <div className="file-grid file-header" role="row">
        {titles.map(({key,labelKey}) => <button className={'file-'+key} role="columnheader" key={key}
          aria-sort={sort.by===key?(sort.ascending?'ascending':'descending'):'none'} onClick={() => col(key)}>
          {t(ws.prefs.locale,labelKey)}{sort.by===key && (sort.ascending ? <ChevronUp size={12}/> : <ChevronDown size={12}/>)}
        </button>)}<span/>
      </div>
      {!items.length && <div className="list-empty">{s.loading?<><Spinner/>{uiText('读取目录中')}</>:s.fileError?'':term?uiText('没有匹配的文件'):uiText('此目录为空')}</div>}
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
  const linkNote = type==='link' ? (entry.broken ? uiText('损坏的链接') : entry.target ? ' → ' + entry.target : '') : ''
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
    <button role="cell" className="file-name" aria-label={name+(entry.broken?' · '+uiText('损坏的链接'):'')} title={type==='link'?(entry.target||'')+(entry.broken?' · '+uiText('损坏的链接'):''):undefined} onClick={e => {e.stopPropagation(); select(name,e); if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey)openEntry(ws,s,entry)}}>
      {type==='dir' ? <FolderIcon/> : <Icon size={17} className={Icon===FileCode2?'code-file':''}/>}<span>{name}</span>{linkNote && <small aria-hidden="true" className={entry.broken?'danger-text':'muted'}>{linkNote}</small>}
    </button>
    <span role="cell" className="file-size">{type==='dir' ? '—' : formatBytes(size)}</span>
    <span role="cell" className="file-mtime">{fileTime(mtime)}</span>
    <span role="cell" className="file-mode" title={uiText('属主与组 · ')+entry.owner}>{permissions(mode,type)}</span>
    <div className="row-menu" onClick={e=>e.stopPropagation()}>
      {!short && (type==='file'||type==='dir') && <Tool size={14} icon={Download} label={uiText('下载 ')+name} onClick={() => ws.run(() => ws.download(s,paths.join(s.path,name)))}/>}
      <Tool label={uiText('管理 ')+name} size={16} icon={Ellipsis} onClick={e => entryMenu(ws,s,entry,below(e.currentTarget,true))}/>
    </div>
  </div>
})
const stateNames:Record<Transfer['state'],string>={get complete() { return uiText('已完成') },get cancelled() { return uiText('已取消') },get failed() { return uiText('失败') },get running() { return uiText('传输中') }}
function Transfers({ws}:UI) {
  const [filter,setFilter]=useState<'all'|'running'|'failed'>('all')
  if (!ws.transfers.length) return <Empty icon={ArrowLeftRight} title={uiText('暂无传输任务')} detail={uiText('上传或下载文件后，可在这里查看进度。')}/>
  const rows = ws.transfers.filter(t => filter==='all' || (filter==='running' ? t.state==='running' : t.state==='failed' || t.state==='cancelled'))
  const running = ws.transfers.filter(t => t.state==='running')
  const total = running.reduce((n,t)=>n+t.total,0)
  const done = running.reduce((n,t)=>n+t.bytes,0)
  const speed = running.reduce((n,t)=>n+(t.speed||0),0)
  const remain = speed>0 ? Math.max(0, Math.round((total-done)/speed)) : 0
  return <div className="activity-list">
    <div className="transfer-toolbar">
      <div className="button-group">
        <button className={filter==='all'?'primary':'secondary'} onClick={()=>setFilter('all')}>{uiText('全部')}</button>
        <button className={filter==='running'?'primary':'secondary'} onClick={()=>setFilter('running')}>{uiText('进行中')}</button>
        <button className={filter==='failed'?'primary':'secondary'} onClick={()=>setFilter('failed')}>{uiText('失败')}</button>
      </div>
      {!!running.length && <>
        <progress value={done} max={total||1}/>
        <small>{formatBytes(done)} / {formatBytes(total)}{speed? ' · '+formatBytes(speed)+'/s':''}{remain? ' · '+uiText('剩余约 {0} 秒', remain):''}</small>
        <button className="secondary" onClick={()=>ws.pauseAllTransfers(!running.every(t=>t.paused))}>{running.every(t=>t.paused)?uiText('全部继续'):uiText('全部暂停')}</button>
        <button className="secondary" onClick={()=>ws.cancelAllTransfers()}>{uiText('全部取消')}</button>
      </>}
    </div>
    {rows.map(t => {
      const Direction = t.direction==='relay'?ArrowLeftRight:t.direction==='up'?ArrowUpToLine:ArrowDownToLine
      const State = t.paused?Pause:t.state==='running'?LoaderCircle:t.state==='complete'?CheckCircle2:XCircle
      const eta = t.speed && t.state==='running' ? Math.max(0, Math.round((t.total-t.bytes)/t.speed)) : 0
      return <div key={t.id} className={'transfer-row '+t.state}>
        <span className="list-symbol"><Direction size={17}/></span>
        <div><strong>{t.name}</strong><small>{t.direction==='relay'?uiText('复制'):t.direction==='up'?uiText('上传'):uiText('下载')} · {t.host} · {t.path}{t.destination && ' → '+t.destination}</small>
          {t.state==='running' && <progress value={t.bytes} max={t.total||1}/>}
          {t.state==='running' && t.speed ? <small>{formatBytes(t.speed)}/s{eta? ' · '+uiText('剩余约 {0} 秒', eta):''}</small> : null}
          {t.error && <small className="danger-text">{uiNotice(t.error)}</small>}
        </div>
        <span>{t.state==='running'?formatBytes(t.bytes)+' / ':''}{formatBytes(t.total)}</span>
        <span className="transfer-state"><State size={15} className={!t.paused&&t.state==='running'?'spin':''}/>{t.paused?uiText('已暂停'):stateNames[t.state]}</span>
        {t.state==='running' && <Tool icon={t.paused?Play:Pause} label={t.paused?uiText('继续传输'):uiText('暂停传输')} onClick={()=>ws.pauseTransfer(t,!t.paused)}/>}
        {t.state==='running' && <Tool icon={X} label={uiText('取消传输')} onClick={() => ws.cancel(t)}/>}
        {(t.state==='failed'||t.state==='cancelled') && t.retryable!==false && <button className="secondary" onClick={()=>void ws.run(()=>ws.retryTransfer(t))}>{uiText('重试')}</button>}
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
      <div className="snippet-mode" role="tablist" aria-label={uiText('命令来源')}>
        <button type="button" role="tab" aria-selected={mode === 'mine'} onClick={() => setMode('mine')}>
          {uiText('我的命令')}<small>{ws.snippets.length}</small>
        </button>
        <button type="button" role="tab" aria-selected={mode === 'library'} onClick={() => setMode('library')}>
          {uiText('小白精选库')}<small>{SNIPPET_LIBRARY.length}</small>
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
        <button className="insert" data-tip={uiText('插入终端，不自动执行')} disabled={ws.active?.state!=='connected'}
          onClick={() => { if (ws.mobile) ws.toggle('bottom'); ws.insertSnippet(item.command) }}><CornerDownLeft size={14}/>{uiText('插入')}</button>
        <Tool icon={Clipboard} label={uiText('复制命令')} size={15} onClick={() => void ws.copy(item.command)}/>
        <Tool icon={Pencil} label={uiText('编辑命令')} size={15} onClick={() => ws.show({type:'snippet',snippet:item})}/>
        <Tool icon={Trash2} label={uiText('删除命令')} size={15} onClick={() => ws.show({type:'confirm',title:uiText('删除命令？'),
          message:uiText('移除命令“{0}”？', snippetCaption(item)),confirm:uiText('删除'),danger:true,action:() => ws.saveSnippets(ws.snippets.filter(a => a.id!==item.id))})}/>
      </div>)}
    </div>) : <div className="activity-list snippet-library-list">
      {libItems.map(item => <div key={item.id} className="snippet-row library">
        <span className={'list-symbol ' + item.risk}>
          {item.risk === 'caution' ? <ShieldAlert size={16}/> : <SquareTerminal size={16}/>}
        </span>
        <div>
          <strong>
            {item.name}
            <span className={'risk-tag ' + item.risk}>{item.risk === 'caution' ? uiText('需注意') : uiText('只读安全')}</span>
          </strong>
          <small className="snippet-desc">{item.desc}</small>
          <code>{item.command}</code>
        </div>
        <button className="insert" data-tip={uiText('填入终端，按回车后执行')} disabled={ws.active?.state!=='connected'}
          onClick={() => { if (ws.mobile) ws.toggle('bottom'); ws.insertSnippet(item.command) }}><CornerDownLeft size={14}/>{uiText('插入')}</button>
        <Tool icon={Plus} label={uiText('收藏到我的命令')} size={15} onClick={() => {
          if (ws.snippets.some(s => s.command === item.command)) { ws.notify(uiText('已在我的命令中'), 'info'); return }
          ws.saveSnippets([{ id: item.id + '-' + Date.now(), name: item.name, command: item.command }, ...ws.snippets])
          ws.notify(uiText('已添加到「我的命令」'))
        }}/>
      </div>)}
    </div>}
  </div>
}
const tunnelTypeLabel: Record<TunnelRule['type'], string> = { get local() { return uiText('本地转发') }, get remote() { return uiText('远程转发') }, get dynamic() { return uiText('动态 SOCKS5') } }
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
  if (!s || s.demo || !host) return <Empty icon={Network} title={uiText('连接真实主机后可配置隧道')}
    detail={uiText('支持本地转发、远程转发和动态 SOCKS5。规则保存在这台主机的配置里，密码等凭据不会写入。')} />
  const save = () => {
    const bp = Number(bindPort), tp = Number(targetPort)
    if (!validAddress(bindAddress.trim())) { setError(uiText('请填写有效的监听地址')); return }
    if (!/^\d{1,5}$/.test(bindPort) || bp < 0 || bp > 65535) { setError(uiText('监听端口应在 0 到 65535 之间')); return }
    if (type === 'dynamic' && !['127.0.0.1','localhost','::1'].includes(bindAddress.trim())) { setError(uiText('无认证 SOCKS5 仅允许本机回环地址')); return }
    if (type !== 'dynamic') {
      if (!validAddress(targetAddress.trim())) { setError(uiText('请填写有效的目标地址')); return }
      if (!/^\d{1,5}$/.test(targetPort) || tp < 1 || tp > 65535) { setError(uiText('目标端口应在 1 到 65535 之间')); return }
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
      <span className="select-wrap"><select aria-label={uiText('隧道类型')} value={type} onChange={e => { setType(e.target.value as TunnelRule['type']); setError('') }}>
        <option value="local">{uiText('本地转发 · 把远端服务映射到本机')}</option>
        <option value="remote">{uiText('远程转发 · 把本机服务映射到远端')}</option>
        <option value="dynamic">{uiText('动态 SOCKS5 · 本机 SOCKS 代理')}</option>
      </select></span>
      <input aria-label={uiText('监听地址')} value={bindAddress} spellCheck={false} placeholder={uiText('监听地址，默认 127.0.0.1')} onChange={e => { setBindAddress(e.target.value); setError('') }}/>
      <input aria-label={uiText('监听端口')} inputMode="numeric" maxLength={5} value={bindPort} placeholder={uiText('端口，0 为自动分配')} onChange={e => { setBindPort(e.target.value); setError('') }}/>
      {type !== 'dynamic' && <>
        <input aria-label={uiText('目标地址')} value={targetAddress} spellCheck={false} placeholder={uiText('目标地址')} onChange={e => { setTargetAddress(e.target.value); setError('') }}/>
        <input aria-label={uiText('目标端口')} inputMode="numeric" maxLength={5} value={targetPort} placeholder={uiText('目标端口')} onChange={e => { setTargetPort(e.target.value); setError('') }}/>
      </>}
      <label className="tunnel-auto"><input type="checkbox" checked={autoStart} onChange={e => setAutoStart(e.target.checked)}/>{uiText('连接后自动启动')}</label>
      <label className="tunnel-auto"><input type="checkbox" checked={autoReconnect} onChange={e => setAutoReconnect(e.target.checked)}/>{uiText('重连后恢复')}</label>
      <button type="button" className="primary small-button" onClick={save}><Plus size={14}/>{uiText('添加规则')}</button>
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
              <code>{running(rule.id)?.listen || (rule.bindAddress + ':' + (rule.bindPort || uiText('自动')))}{rule.type === 'dynamic' ? ' → SOCKS5' : ' → ' + rule.targetAddress + ':' + rule.targetPort}</code>
              <small className={status?.state === 'error' ? 'error-text' : active ? 'ok-text' : ''}>
                {status?.state === 'error' ? (status.error ? uiNotice(status.error) : uiText('启动失败')) : status?.state === 'starting' ? uiText('启动中') : active ? uiText('运行中') : uiText('未启动')}
                {rule.autoStart ? uiText(' · 连接后自动启动') : ''}{(rule.autoReconnect ?? rule.autoStart) ? uiText(' · 重连后恢复') : ''}
              </small>
            </div>
            {active
              ? <button type="button" className="secondary small-button" onClick={() => void ws.stopTunnel(s, rule.id)}>{uiText('停止')}</button>
              : <button type="button" className="secondary small-button" disabled={s.state !== 'connected'} onClick={() => void ws.startTunnel(s, rule)}>{uiText('启动')}</button>}
            <button type="button" className="link danger-text" aria-label={uiText('删除规则 ') + rule.bindPort} onClick={() => { void ws.stopTunnel(s, rule.id); ws.removeTunnel(host, rule.id) }}><Trash2 size={14}/></button>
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
      }} className="drawer-tabs" role="tablist" aria-label={uiText('远程工具')}>
        {pages.map(({id,labelKey}) => <button key={id} role="tab" aria-selected={page===id}
          onClick={() => ws.switchDrawer(id)}>{t(ws.prefs.locale,labelKey)}{id==='transfers' && !!ws.inProgress && <small>{ws.inProgress}</small>}</button>)}
      </div>
      <span className="space"/>
      <div className="tools drawer-tools">
        {page==='files' && s && !s.isLocal && <Tool icon={Columns2} label={uiText('双栏文件管理')} active={!!peer} onClick={e=>{
          if(!candidates.length){ws.notify(uiText('请先连接同类型的另一台主机'),'info');return}
          ws.openMenu(below(e.currentTarget,true),[
            ...(peer?[{label:uiText('关闭双栏'),icon:X,run:()=>setPair(undefined)}]:[]),
            ...candidates.map(p=>({label:uiText('并排浏览 · ')+p.host.name,active:peer===p,icon:Columns2,run:()=>setPair({left:s.id,right:p.id})})),
          ])
        }}/>}
        {page==='files' && <FileActions ws={ws} s={s}/>}
        {page==='transfers' && <>
          <Tool label={ws.transferSpeedLimit ? uiText('传输限速 · {0}', formatBytes(ws.transferSpeedLimit, 0, true)) : uiText('传输限速 · 不限')} icon={Gauge}
            active={ws.transferSpeedLimit > 0}
            onClick={e => ws.openMenu(below(e.currentTarget, true), [
              { label: uiText('不限速'), active: ws.transferSpeedLimit === 0, run: () => ws.setTransferSpeedLimit(0) },
              { label: '512 KB/s', active: ws.transferSpeedLimit === 512 * 1024, run: () => ws.setTransferSpeedLimit(512 * 1024) },
              { label: '1 MB/s', active: ws.transferSpeedLimit === 1024 * 1024, run: () => ws.setTransferSpeedLimit(1024 * 1024) },
              { label: '2 MB/s', active: ws.transferSpeedLimit === 2 * 1024 * 1024, run: () => ws.setTransferSpeedLimit(2 * 1024 * 1024) },
              { label: '5 MB/s', active: ws.transferSpeedLimit === 5 * 1024 * 1024, run: () => ws.setTransferSpeedLimit(5 * 1024 * 1024) },
              { label: '10 MB/s', active: ws.transferSpeedLimit === 10 * 1024 * 1024, run: () => ws.setTransferSpeedLimit(10 * 1024 * 1024) },
              { label: '20 MB/s', active: ws.transferSpeedLimit === 20 * 1024 * 1024, run: () => ws.setTransferSpeedLimit(20 * 1024 * 1024) },
            ])}/>
          <Tool label={uiText('清空已结束的任务')} icon={Trash2} disabled={ws.transfers.length===ws.inProgress}
            onClick={() => {ws.transfers=ws.transfers.filter(t => t.state==='running');ws.update()}}/>
        </>}
        {page==='snippets' && <button className="link" aria-label={uiText('添加快捷命令')} onClick={() => ws.show({type:'snippet'})}><Plus size={16}/><span>{uiText('添加命令')}</span></button>}
        <Tool className="drawer-close" icon={ArrowDown} size={16} label={uiText('关闭底部面板')} onClick={() => ws.toggle('bottom')}/>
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
