import { snippetCaption } from '../core/shared'
import { groupCaption } from '../core/host-groups'
import { uiText } from '../core/ui-text'
import { useLayoutEffect, useState } from 'react'
import { ArrowDown, ArrowLeftRight, ArrowUp, Columns2, CornerDownLeft, FolderOpen, HelpCircle, Maximize, Plug, Plus, Search, Settings, MessageSquare, Sparkles, SquareTerminal, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { appMod, mod, type Workspace } from '../core/workspace'
import { looksLikeQuickConnect, SNIPPET_LIBRARY } from '../core/beginner'
import type { Host } from '../core/types'
import { Frame } from './DialogFrame'
import { OSIcon, Tool, type UI } from './common'

interface Pick {
  title: string; info?:string; shortcut?:string; host?:Host; icon?: LucideIcon; section:string; run:()=>void
}
function rank(label:string,query:string){
  label=label.toLowerCase()
  if(label.includes(query))return 0
  let pos=-1, start=-1
  for(const char of query){
    pos=label.indexOf(char,pos+1)
    if(pos===-1)return Infinity
    if(start<0)start=pos
  }
  return pos-start+1
}
function commands(ws:Workspace):Pick[] {
  return [
    {title:uiText('多机监控墙'),icon:Maximize,run:()=>ws.show({type:'fleet'}),section:uiText('操作')},
    {title:uiText('切换深浅主题'),icon:Settings,run:()=>ws.preference('theme',document.documentElement.dataset.theme==='light'?'dark':'light'),section:uiText('操作')},
    ...(window.astra?.localShellOpen?[{title:uiText('本地终端'),icon:SquareTerminal,run:()=>void ws.openLocalShell(),section:uiText('操作')}]:[]),
    {title:uiText('新建连接'),icon:Plus,shortcut:appMod+'N',run:()=>ws.show({type:'host'}),section:uiText('操作')},
    {title:uiText('AI 助手'),info:uiText('使用大模型排查与操控当前服务器'),icon:MessageSquare,run:()=>ws.openInspector('ai'),section:uiText('操作')},
    {title:uiText('接入大模型 API'),info:uiText('常用服务商 / 自定义模型 API'),icon:Plus,run:()=>ws.show({type:'provider',initialMode:'preset'}),section:uiText('操作')},
    {title:uiText('外部 MCP / HTTP 接口'),info:uiText('供 Claude / Cursor / Codex 调用的本地接口'),icon:Plug,run:()=>ws.show({type:'ai-bridge'}),section:uiText('操作')},
    {title:uiText('新手向导'),info:uiText('3 步上手 SSH 与服务器管理'),icon:HelpCircle,run:()=>ws.show({type:'guide'}),section:uiText('操作')},
    {title:uiText('文件管理'),icon:FolderOpen,run:()=>ws.switchDrawer('files'),section:uiText('操作')},
    {title:uiText('传输列表'),icon:ArrowLeftRight,run:()=>ws.switchDrawer('transfers'),section:uiText('操作')},
    {title:uiText('快捷命令'),icon:SquareTerminal,run:()=>ws.switchDrawer('snippets'),section:uiText('操作')},
    {title:uiText('设置'),icon:Settings,shortcut:mod+',',run:()=>ws.show({type:'settings'}),section:uiText('操作')},
    ...(ws.active && !ws.mobile ? [
      {title:ws.split?uiText('结束分屏'):uiText('左右分屏'),icon:Columns2,run:()=>ws.toggleSplit(),section:uiText('操作')},
      {title:ws.focused?uiText('退出专注模式'):uiText('专注模式'),icon:Maximize,run:()=>ws.toggle('focused'),section:uiText('操作')},
      {title:uiText('上一条命令'),icon:ArrowUp,shortcut:'Ctrl Shift ↑',run:()=>ws.jumpCommand(-1),section:uiText('操作')},
      {title:uiText('下一条命令'),icon:ArrowDown,shortcut:'Ctrl Shift ↓',run:()=>ws.jumpCommand(1),section:uiText('操作')},
      {title:uiText('Shell 集成说明'),icon:SquareTerminal,run:()=>ws.show({type:'shell-integration'}),section:uiText('操作')},
    ]:[]),
  ]
}
export function Palette({ws}:UI) {
  const [query, set] = useState('')
  const [current, select] = useState(0)
  const q = query.toLowerCase().trim()
  const hosts: Pick[] = ws.allHosts.map(host => ({
    title:host.name,info:host.user+'@'+host.address+':'+host.port,host,section:uiText('主机'),run:()=>ws.open(host),
  }))
  const snippets: Pick[] = q && ws.active?.state==='connected' ? [
    ...ws.snippets.map(item => ({
      title:snippetCaption(item),info:item.command,icon:SquareTerminal,section:uiText('插入快捷命令'),run:()=>ws.insertSnippet(item.command),
    })),
    ...SNIPPET_LIBRARY.map(item => ({
      title:item.name,info:item.desc+' · '+item.command,icon:Sparkles,section:uiText('小白精选命令'),run:()=>ws.insertSnippet(item.command),
    })),
  ] : []
  const tabs:Pick[]=q?ws.sessions.map(s=>({title:s.host.name,info:uiText('切换标签页'),section:uiText('会话'),icon:SquareTerminal,run:()=>ws.activate(s)})):[]
  const recent:Pick[]=(Array.isArray(ws.recent)?ws.recent:[]).flatMap(item=>{
    const h=ws.hosts.find(h=>h.id===item?.id)
    return !h||!Number.isFinite(item.time)?[]:[{title:h.name,host:h,section:uiText('最近连接'),info:new Date(item.time).toLocaleString()+' · '+h.user+'@'+h.address,run:()=>ws.open(h)}]
  })
  const options = [...recent,...hosts.filter(p=>!recent.some(x=>x.host===p.host)),...commands(ws),...tabs,...snippets].map(p=>({p,n:rank(
    [p.title,p.info,p.host?.group,p.host?.tags?.join(' '),p.host?.os,p.section].filter(Boolean).join(' '),q)}))
    .filter(v=>Number.isFinite(v.n)).sort((a,b)=>a.n-b.n).map(v=>v.p)
  const typed = query.trim()
  const knownHost = ws.allHosts.some(host =>
    host.address === typed || host.name.toLowerCase() === q ||
    host.user+'@'+host.address === typed || host.user+'@'+host.address+':'+host.port === typed)
  if(!knownHost && looksLikeQuickConnect(typed))options.unshift({title:uiText('快速连接'),info:typed,section:'SSH',icon:Plug,run:()=>ws.run(()=>ws.quickConnect(typed))})
  const choose = (i:number) => {
    if (!options[i]) return
    ws.dismiss()
    options[i].run()
  }
  useLayoutEffect(() => {
    const el = document.getElementById('choice-'+current)
    if (current===0 && el?.parentElement?.parentElement) el.parentElement.parentElement.scrollTop=0
    else el?.scrollIntoView({block:'nearest'})
  },[current,query])
  return <Frame ws={ws} title={uiText('搜索主机与操作')} className="palette" hideTitle>
    <div className="palette-input">
      <Search size={19}/>
      <input role="combobox" aria-expanded="true" aria-controls="choices" aria-label={uiText('搜索主机与操作')}
        aria-activedescendant={options[current]?'choice-'+current:undefined} autoFocus value={query}
        placeholder={uiText('搜索主机、地址或操作…')} onChange={e => {set(e.target.value);select(0)}}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || !options.length) return
          if (e.key==='Enter') { e.preventDefault(); choose(current) }
          if (['ArrowDown','ArrowUp'].includes(e.key)) {
            e.preventDefault()
            select((current+(e.key==='ArrowDown'?1:-1)+options.length)%options.length)
          }
        }}/>
      {query ? <Tool label={uiText('清除搜索')} icon={X} onClick={() => {set('');select(0)}}/> : <kbd>esc</kbd>}
    </div>
    <div className="choices" role="listbox" id="choices">
      {!options.length && <div className="no-results">{uiText('没有匹配的结果')}<button className="link" onClick={() => ws.show({type:'host'})}><Plus size={15}/>{uiText('新建连接')}</button></div>}
      {options.map(({title,info,section,icon:Icon,host,shortcut},i) => <div key={(host?.id??title)+i}>
        {section!==options[i-1]?.section && <h3>{section}</h3>}
        <button role="option" id={'choice-'+i} aria-selected={i===current} onMouseMove={() => select(i)} onClick={() => choose(i)}>
          {host ? <OSIcon kind={host.os} size={27}/> : Icon && <span className="choice-icon"><Icon size={16}/></span>}
          <strong>{title}</strong>
          {info && <small>{info}</small>}
          <span className="space"/>
          {host && <span className="tiny-tag">{host.demo?uiText('示例 · '):''}{groupCaption(host.group)}</span>}
          {shortcut && <kbd>{shortcut}</kbd>}
          {i===current && <CornerDownLeft size={14}/>}
        </button>
      </div>)}
    </div>
    <div className="palette-footer"><ArrowUp size={13}/><ArrowDown size={13}/>{uiText('选择')}<CornerDownLeft size={13}/>{uiText('打开')}<span className="space"/><kbd>esc</kbd>{uiText('关闭')}</div>
  </Frame>
}
