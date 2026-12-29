import { groupCaption } from '../core/host-groups'
import { uiNotice, uiText } from '../core/ui-text'
import {logFormats,type LogFormat} from '../core/session-log'
import { LOCALES, normalizeLocale, t } from '../core/i18n'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Import, Activity, ArrowDown, ArrowUp, Check, ChevronDown, CircleDot, Columns2, Copy, Ellipsis, FlaskConical, FolderPlus, Fullscreen,
  Grid2x2, HelpCircle, Keyboard, Languages, Maximize, Minimize, Minus, Moon, PanelBottom, PanelLeft, PanelRight, Pencil,
  Pin, Plug, Plus, Power, RefreshCw, Rows2, Search, Settings2, ShieldCheck, Signal, MessageSquare, Square, SquareTerminal,
  Star, Sun, Terminal, Trash2, Unplug, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import { below, appMod, mod, type Anchor, type Workspace } from '../core/workspace'
import { clamp, duration, formatBytes, target } from '../core/shared'
import type { Host } from '../core/types'
import type { Session } from '../core/session'
import { OSIcon, Tool, type UI } from './common'

function hostOptions(ws: Workspace, host: Host, anchor: Anchor) {
  const current = ws.sessions.find(s => s.host.id === host.id && s.state === 'connected')
  ws.openMenu(anchor, [
    {label: current ? uiText('chrome.switchToSession') : uiText('chrome.connectToHost'), icon: SquareTerminal, run:() => ws.open(host)},
    ...(current ? [{label:uiText('chrome.openInNewTab'), icon:Plus, run:() => ws.open(host,true)}] : []),
    {label:ws.isFavorite(host) ? uiText('chrome.removeFromFavorites') : uiText('chrome.addToFavorites'), icon: Star, run:() => ws.favorite(host)},
    {label:uiText('chrome.copyAddress'), icon: Copy, run:() => ws.copy(target(host))},
    ...(!host.demo ? [{label:uiText('chrome.editConnection'), icon:Pencil, run:() => ws.show({type:'host',host})}] : []),
    {label:uiText('chrome.duplicateConnection'), icon: Plus, run:() => ws.show({type:'host', host, duplicate:true})},
    {label:uiText('chrome.removeHost'), separate:true, danger:true, icon: Trash2, run:() => ws.removeHost(host)},
  ])
}
function Group({ws, name, hosts, favorite = false, prefix=''}: UI & {name: string; hosts: Host[]; favorite?: boolean;prefix?:string}) {
  const [collapsed, fold] = useState(false)
  // Match and edit the stored path verbatim. Only the root caption is localized.
  const full=prefix+name
  const displayName = favorite || prefix ? name : groupCaption(name)
  const caption = groupCaption(full)
  const own=favorite?hosts:hosts.filter(h=>h.group===full)
  const children=favorite?[]:[...new Set(hosts.filter(h=>h.group.startsWith(full+'/')).map(h=>h.group.slice(full.length+1).split('/')[0]))]
  const onlineCount = hosts.filter(h => ws.sessions.some(s => s.host.id === h.id && s.state === 'connected')).length
  return <section className={'group' + (collapsed?' folded':'')}>
    <div className="group-title" onDragOver={e=>{if(!favorite&&e.dataTransfer.types.includes('application/x-astra-host'))e.preventDefault()}}
      onDrop={e=>{
        const host=ws.hosts.find(h=>h.id===e.dataTransfer.getData('application/x-astra-host'))
        if(!favorite&&host){e.preventDefault();ws.setHost({...host,group:full})}
      }}>
      <button aria-expanded={!collapsed} onClick={() => fold(!collapsed)}>
        <ChevronDown size={13} strokeWidth={2.25}/>
        {favorite && <Star size={13} fill="currentColor"/>}
        <span title={displayName}>{displayName}</span>
        <small>{onlineCount > 0 ? `${onlineCount}/${hosts.length}` : hosts.length}</small>
      </button>
      {!favorite&&hosts.some(h=>!h.demo)&&<Tool label={uiText('chrome.batchEdit')+caption} className="new-host" icon={Ellipsis} size={15} onClick={e=>{
        const count=hosts.filter(h=>!h.demo).length
        ws.openMenu(below(e.currentTarget),(['group','keepalive','port'] as const).map((field,i)=>{
          const label=[uiText('chrome.moveToGroup'),uiText('chrome.setKeepaliveIntervalSeconds'),uiText('chrome.setSshPort')][i]
          return {label,run:()=>ws.show({type:'prompt',title:label+' · '+count+uiText('chrome.hostsIncludingSubgroups'),initial:'',placeholder:uiText('chrome.appliesToFutureConnectionsOnly'),confirm:uiText('chrome.applyTo')+count+uiText('chrome.hosts'),action:value=>ws.batchHosts(hosts,field,value)})}
        }))
      }}/>}
      {!favorite && <Tool className="new-host" label={uiText('chrome.newConnection') + caption} size={16} icon={Plus} onClick={() => ws.show({type:'host', group:full})} />}
    </div>
    <div className="group-grid" inert={collapsed}><div>
      {children.map(child=><Group key={'group:'+child} ws={ws} prefix={full+'/'} name={child} hosts={hosts.filter(h=>h.group===full+'/'+child||h.group.startsWith(full+'/'+child+'/'))}/>)}
      {own.map(host => {
        const session = ws.sessions.find(s => host.id === s.host.id && s.state !== 'disconnected')
        const active = ws.active?.host.id === host.id
        const status = session?.state === 'connected' ? uiText('chrome.connected') : session ? uiText('chrome.connecting') : uiText('chrome.disconnected')
        return <div key={host.id} draggable={!host.demo} onDragStart={e=>e.dataTransfer.setData('application/x-astra-host',host.id)}
          className={'host' + (host.production?' production-host':'') + (active?' selected':'')}
          onContextMenu={e => {e.preventDefault(); hostOptions(ws,host,{x:e.clientX,y:e.clientY})}}>
          <button className="host-main" onClick={() => ws.open(host)} aria-current={active || undefined}>
            <OSIcon kind={host.os} size={20} />
            <span className="host-description"><strong><span className="host-label" title={host.name}>{host.name}</span>{host.production&&<em className="prod-tag">{t(ws.prefs.locale,'sidebar.prodTag')}</em>}</strong><small title={host.tags?.join(" · ")}>{host.demo && (ws.prefs.locale==='en-US'?'Demo · ':'示例 · ')}{host.address}{host.port !== 22 ? ':' + host.port : ''}</small></span>
            <span className={'led ' + (session?.state ?? '')} role="img" aria-label={status} title={status} />
          </button>
          <Tool className="host-more" label={uiText('chrome.manage') + host.name} icon={Ellipsis} onClick={e => hostOptions(ws,host,below(e.currentTarget))} />
        </div>
      })}
    </div></div>
  </section>
}
const MINI_MON_KEY = 'astrashell.v1.miniMonitorCollapsed'

function readMiniCollapsed(): boolean {
  try { return localStorage.getItem(MINI_MON_KEY) === '1' } catch { return false }
}

function metricTone(pct: number): 'norm' | 'warn' | 'crit' {
  if (pct > 90) return 'crit'
  if (pct >= 75) return 'warn'
  return 'norm'
}

function MiniMonitorCard({ ws }: UI) {
  const [folded, setFolded] = useState<boolean>(readMiniCollapsed)
  const loc = ws.prefs.locale
  const s = ws.active
  const connected = s?.state === 'connected'
  const remote = Boolean(connected && s && !s.isLocal)
  const m = remote ? s?.latest : undefined

  const toggleFold = () => {
    setFolded(prev => {
      const next = !prev
      try { localStorage.setItem(MINI_MON_KEY, next ? '1' : '0') } catch { /* ignore storage errors */ }
      return next
    })
  }

  if (!remote) {
    return (
      <div className="mini-monitor mini-monitor--idle" aria-label={t(loc, 'inspector.monitor')}>
        <Activity size={12} className="mini-mon-ico" />
        <span className="mini-mon-idle-text">
          {connected && s?.isLocal ? t(loc, 'sidebar.miniMonitorLocal') : t(loc, 'sidebar.miniMonitorNoHost')}
        </span>
      </div>
    )
  }

  const cpuPct = m ? clamp(Math.round(m.cpu), 0, 100) : 0
  const memPct = m ? clamp(Math.round((m.memory / Math.max(1, m.memoryTotal)) * 100), 0, 100) : 0
  const diskPct = m ? clamp(Math.round((m.disk / Math.max(1, m.diskTotal)) * 100), 0, 100) : 0
  const rows: { label: string; pct: number }[] = [
    { label: 'CPU', pct: cpuPct },
    { label: loc === 'en-US' ? 'RAM' : '内存', pct: memPct },
    { label: loc === 'en-US' ? 'Disk' : '磁盘', pct: diskPct },
  ]

  return (
    <section className={'mini-monitor' + (folded ? ' folded' : '')} aria-label={t(loc, 'inspector.monitor')}>
      <div className="mini-mon-head">
        <button
          type="button"
          className="mini-mon-title"
          onClick={() => ws.openInspector('monitor')}
          title={t(loc, 'sidebar.miniMonitorOpen')}
        >
          <Activity size={12} className="mini-mon-ico" />
          <span className="mini-mon-host">{s!.host.name}</span>
          {folded && m && <span className="mini-mon-pill">CPU {cpuPct}%</span>}
        </button>
        <button
          type="button"
          className="mini-mon-fold"
          aria-expanded={!folded}
          aria-label={folded ? t(loc, 'sidebar.miniMonitorExpand') : t(loc, 'sidebar.miniMonitorFold')}
          title={folded ? t(loc, 'sidebar.miniMonitorExpand') : t(loc, 'sidebar.miniMonitorFold')}
          onClick={toggleFold}
        >
          <ChevronDown size={13} />
        </button>
      </div>
      {!folded && (
        <button
          type="button"
          className="mini-mon-body"
          onClick={() => ws.openInspector('monitor')}
          title={t(loc, 'sidebar.miniMonitorOpen')}
        >
          {m ? (
            <>
              <div className="mini-mon-bars">
                {rows.map(row => (
                  <div className="mini-mon-row" key={row.label}>
                    <span className="mini-mon-label">{row.label}</span>
                    <span className="mini-bar-track" aria-hidden="true">
                      <span
                        className={'mini-bar-fill ' + metricTone(row.pct)}
                        style={{ width: `${row.pct}%` }}
                      />
                    </span>
                    <span className={'mini-mon-val ' + metricTone(row.pct)}>{row.pct}%</span>
                  </div>
                ))}
              </div>
              <div className="mini-mon-net">
                <span><ArrowUp size={10} />{formatBytes(m.tx, 1, true)}</span>
                <span><ArrowDown size={10} />{formatBytes(m.rx, 1, true)}</span>
              </div>
            </>
          ) : (
            <span className="mini-mon-wait">{t(loc, 'sidebar.miniMonitorSampling')}</span>
          )}
        </button>
      )}
    </section>
  )
}

function McpBridgeStrip({ ws }: UI) {
  const loc = ws.prefs.locale
  const running = ws.aiStatus.running
  const clients = ws.aiStatus.connectedClients
  const pending = ws.sheet?.type === 'ai-approval'
  const tip = `${running ? ws.aiStatus.endpoint : t(loc, 'sidebar.mcpStopped')} · ${t(loc, 'sidebar.privacyTag')}`

  return (
    <div className="side-mcp-strip" title={tip}>
      <button
        type="button"
        className="side-mcp-main"
        onClick={() => ws.show({ type: 'ai-bridge' })}
        title={tip}
      >
        <span className={'side-mcp-dot' + (running ? ' on' : '')} aria-hidden="true" />
        <span className="side-mcp-name">MCP Bridge</span>
        {pending ? (
          <span className="side-mcp-badge warn">· {t(loc, 'sidebar.mcpPending')}</span>
        ) : running && clients > 0 ? (
          <span className="side-mcp-badge">· {t(loc, 'sidebar.mcpConnected', { n: clients })}</span>
        ) : null}
      </button>
      <div className="side-mcp-actions">
        <button
          type="button"
          role="switch"
          aria-checked={running}
          disabled={ws.aiBusy}
          className={'side-mcp-switch' + (running ? ' on' : '')}
          aria-label={running ? t(loc, 'sidebar.mcpToggleOff') : t(loc, 'sidebar.mcpToggleOn')}
          title={running ? t(loc, 'sidebar.mcpToggleOff') : t(loc, 'sidebar.mcpToggleOn')}
          onClick={() => {
            if (window.astra?.aiSetEnabled) void ws.setAiEnabled(!running)
            else ws.show({ type: 'ai-bridge' })
          }}
        />
        <button
          type="button"
          className="side-mcp-gear"
          aria-label={t(loc, 'sidebar.mcpConfig')}
          title={tip}
          onClick={() => ws.show({ type: 'ai-bridge' })}
        >
          <Settings2 size={13} />
        </button>
      </div>
    </div>
  )
}

export function Sidebar({ws, dark, updateAvailable}: UI & {dark:boolean; updateAvailable?: string}) {
  const loc = ws.prefs.locale
  const hosts = ws.allHosts
  const favorite = hosts.filter(h => ws.isFavorite(h))
  const groups = [...new Set(hosts.map(h => h.group.split("/")[0]))]
  const showQuickGuide = hosts.length <= 3 && ws.sheet?.type !== 'palette'
  return <aside className="sidebar" aria-label={t(loc,'sidebar.aria')} inert={!ws.side || ws.focused}>
    <div className="brand drag">
      <img className="brand-icon" src="./mark.svg" alt="" width="16" height="16" draggable={false}/>
      <strong>AstraShell</strong>
      <Tool label={t(loc,'sidebar.collapse')} shortcut={appMod+'B'} icon={PanelLeft} size={16} onClick={() => ws.toggle('side')}/>
    </div>
    <div className="side-controls">
      <button className="host-search" onClick={() => ws.show({type:'palette'})}>
        <Search size={16}/><span>{t(loc,'sidebar.search')}</span><kbd>{mod}K</kbd>
      </button>
    </div>
    <nav className="host-list" aria-label={uiText('chrome.hostGroups')}>
      {favorite.length > 0 && <Group ws={ws} hosts={favorite} name={t(loc,'sidebar.favorites')} favorite/>}
      {groups.map(name => {
        return <Group key={name} ws={ws} hosts={hosts.filter(h => h.group === name||h.group.startsWith(name+"/"))} name={name}/>
      })}
      {!hosts.length && <section className="group">
        <div className="group-title">
          <span className="empty-group-name">{t(loc,'sidebar.myHosts')}</span>
          <Tool className="new-host" label={uiText('chrome.newConnectionMyHosts')} size={16} icon={Plus} onClick={() => ws.show({type:'host'})}/>
        </div>
        <div className="no-hosts">{t(loc,'sidebar.noHosts')}</div>
      </section>}
      {showQuickGuide && <div className="side-quick-guide" aria-label={uiText('chrome.quickActions')}>
        <button type="button" className="side-guide-btn" onClick={() => ws.show({ type: 'import-hosts' })}>
          <Import size={13} />
          <span>{t(loc, 'sidebar.importSshConfig')}</span>
        </button>
        <button type="button" className="side-guide-btn" onClick={() => ws.show({
          type: 'prompt',
          title: t(loc, 'sidebar.newGroupTitle'),
          initial: '',
          placeholder: t(loc, 'sidebar.newGroupPlaceholder'),
          confirm: t(loc, 'sidebar.newGroupConfirm'),
          action: value => {
            const g = value.trim().replace(/^\/+|\/+$/g, '')
            if (g) ws.show({ type: 'host', group: g })
          },
        })}>
          <FolderPlus size={13} />
          <span>{t(loc, 'sidebar.newGroup')}</span>
        </button>
        <button type="button" className="side-guide-btn" onClick={() => ws.show({ type: 'ai-bridge' })}>
          <Plug size={13} />
          <span>{t(loc, 'sidebar.configMcp')}</span>
        </button>
      </div>}
    </nav>
    <div className="side-dock">
      <MiniMonitorCard ws={ws} />
      <McpBridgeStrip ws={ws} />
    </div>
    <footer className="side-footer">
      <button className="settings-button" onClick={() => ws.show({type:'settings',page:updateAvailable?'about':undefined})}>{t(loc,'sidebar.settings')}{updateAvailable && <span className="update-dot" role="img" aria-label={t(loc,'about.updateAvailable',{version:updateAvailable})} title={t(loc,'about.updateAvailable',{version:updateAvailable})}/>}</button>
      <Tool label={t(loc,'sidebar.importHosts')} icon={Import} size={16} onClick={()=>ws.show({type:'import-hosts'})}/>
      <Tool label={t(loc,'sidebar.guide')} icon={HelpCircle} size={16} onClick={() => ws.show({type:'guide'})}/>
      <Tool label={t(loc,'sidebar.shortcuts')} icon={Keyboard} size={16} onClick={() => ws.show({type:'settings',page:'keys'})}/>
      <Tool label={t(loc,'sidebar.switchLang')} icon={Languages} size={16} onClick={() => {
        const next = normalizeLocale(loc) === 'zh-CN' ? 'en-US' : 'zh-CN'
        ws.preference('locale', next)
        ws.notify(t(next, 'notice.localeChanged', { name: LOCALES.find(l => l.value === next)!.label }), 'info')
      }}/>
      <Tool label={dark ? t(loc,'sidebar.toLight') : t(loc,'sidebar.toDark')} icon={dark ? Sun : Moon} size={16} onClick={() => ws.preference('theme',dark?'light':'dark')}/>
    </footer>
  </aside>
}
function sessionOptions(ws: Workspace, session: Session, point: Anchor) {
  ws.openMenu(point, [
    {label:uiText('chrome.duplicateSession'), icon:Plus, run:() => ws.open(session.host,true)},
    {label:session.pinned?uiText('chrome.unpinTab'):uiText('chrome.pinTab'),icon:Pin,run:()=>ws.togglePin(session)},
    {label:uiText('chrome.renameTab'),icon:Pencil,run:()=>ws.show({type:'prompt',title:uiText('chrome.renameTab'),initial:session.label,placeholder:uiText('chrome.tabName'),confirm:uiText('chrome.apply'),action:value=>{session.tabName=value.slice(0,40);ws.update()}})},
    {label:uiText('chrome.tabColor'),run:()=>ws.openMenu(point, [[uiText('chrome.none'),''],[uiText('chrome.blue'),'#5296e5'],[uiText('chrome.green'),'#44ab78'],[uiText('chrome.orange'),'#d88438'],[uiText('chrome.purple'),'#a378cd']].map(([label,color])=>({label,active:session.tabColor===color,run:()=>{session.tabColor=color;ws.update()}})))},
    {label:uiText('chrome.closeTabsToTheRight'),run:()=>ws.closeOthers(session,true)},
    {label:uiText('chrome.closeOtherTabs'),run:()=>ws.closeOthers(session)},
    {label:uiText('chrome.copyConnectionDetails'), icon:Copy, run:() => ws.copy(session.host.user+'@'+target(session.host))},
    {label:uiText('chrome.clearTerminal'), icon:SquareTerminal, run:() => session.terminal.clear()},
    session.state === 'disconnected'
      ? {label:uiText('chrome.reconnect'), icon: RefreshCw, run:() => ws.reconnect(session)}
      : {label:uiText('chrome.disconnect'), icon:Unplug, separate:true, run:() => session.disconnect()},
    {label:uiText('chrome.closeTab'), icon: X, danger:true, run:() => ws.askClose(session)},
  ])
}
function Tabs({ws}: UI) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<Session | null>(null)
  useLayoutEffect(() => {
    ref.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest',inline:'nearest',behavior:ws.prefs.reducedMotion?'instant':'smooth'})
  },[ws,ws.activeId,ws.screen])
  return <div className="tab-scroll" ref={ref} onWheel={e => { if (e.deltaY) e.currentTarget.scrollLeft += e.deltaY }}>
    <div className="tabs" role="tablist" aria-label={uiText('chrome.terminalSessions')}>
      {ws.sessions.map(s => <div className={'tab' + (s.host.production?' production-tab':'') + (ws.activeId === s.id?' active':'') + (ws.panes.includes(s.id)?' paired':'') + (ws.batchSelected.has(s.id)?' batch-selected':'')}
        key={s.id} draggable
        onDragStart={e => {drag.current = s;e.dataTransfer.setData('application/x-astra-tab',s.id)}} onDragEnd={() => {drag.current = null}}
        onDragOver={e => { if (drag.current) e.preventDefault() }}
        onDrop={e => {
          const a = drag.current
          if (!a || a === s || a.pinned!==s.pinned) return
          e.preventDefault()
          const next = ws.sessions.filter(x => x !== a)
          next.splice(ws.sessions.indexOf(s),0,a)
          ws.sessions = next; ws.update()
        }}
        onContextMenu={e => { e.preventDefault(); sessionOptions(ws,s,{x:e.clientX,y:e.clientY}) }}
        onMouseDown={e => { if (e.button === 1) { e.preventDefault(); ws.askClose(s) } }}>
        <button className="tab-main" role="tab" aria-selected={ws.activeId === s.id} aria-label={s.label}
          onClick={e => {
            if (e.ctrlKey || e.metaKey || e.shiftKey) { ws.toggleBatchSelect(s.id, e.shiftKey); return }
            ws.activate(s)
          }}>
           {s.pinned&&<Pin size={12} aria-label={uiText('chrome.pinned')}/>}{s.tabColor&&<i className="tab-color" style={{background:s.tabColor}}/>}
          <span className={'led ' + s.state+(s.unread?' unread':'')} aria-label={s.unread?uiText('chrome.newOutput'):undefined}/><span className="tab-label">{s.label}</span>
          {s.host.production&&<em className="prod-tag">{s.reconnectReview ? uiText('terminal.reviewRequired') : uiText('chrome.prod')}</em>}
        </button>
        <Tool label={uiText('chrome.close') + s.label} icon={X} size={14} onClick={() => ws.askClose(s)} />
      </div>)}
    </div>
    <Tool className="new-tab" label={uiText('chrome.newSession')} shortcut={appMod+'T'} icon={Plus} size={16} onClick={() => ws.show({type:'palette'})}/>
    {window.astra?.localShellOpen && <Tool className="new-tab" label={uiText('chrome.localTerminal')} icon={Terminal} size={15} onClick={async e => {
      const target = e.currentTarget
      const shells = await window.astra?.localShells?.().catch(() => []) ?? []
      if (shells.length <= 1) { void ws.openLocalShell(shells[0]?.id, shells[0]?.name); return }
      ws.openMenu(below(target), shells.map(sh => ({
        label: uiNotice(sh.name),
        icon: Terminal,
        run: () => void ws.openLocalShell(sh.id, uiNotice(sh.name)),
      })))
    }}/>}
  </div>
}
export function TopBar({ws}: UI) {
  const loc = ws.prefs.locale
  const controls = !!window.astra && window.astra.platform !== 'darwin'
  return <header className="topbar drag">
    {(!ws.side || ws.focused || ws.narrow) &&
      <Tool label={t(loc,'sidebar.expand')} shortcut={appMod+'B'} icon={PanelLeft} size={16} onClick={() => ws.toggle('side')}/>}
    <Tabs ws={ws}/>
    <div className="tools">
      <Tool icon={Search} label={t(loc,'topbar.searchTerminal')} shortcut={appMod+'F'} active={!!ws.searchSession} disabled={!ws.active} onClick={() => ws.toggleSearch()} />
      {!ws.mobile && <Tool icon={Columns2} label={ws.split ? t(loc,'topbar.endSplit') : t(loc,'topbar.split')} shortcut={mod+'⇧ D'} active={ws.split} disabled={!ws.active} onClick={() => ws.toggleSplit()} />}
      {!ws.mobile && <Tool icon={Grid2x2} label={t(loc,'topbar.splitLayout')} active={ws.split && ws.splitLayout !== 'horizontal'} disabled={!ws.active} onClick={e => ws.openMenu(below(e.currentTarget, true), [
        { label: uiText('chrome.splitSideBySide'), icon: Columns2, active: ws.splitLayout === 'horizontal', run: () => ws.setSplitLayout('horizontal') },
        { label: uiText('chrome.splitVertically'), icon: Rows2, active: ws.splitLayout === 'vertical', run: () => ws.setSplitLayout('vertical') },
        { label: uiText('chrome.grid22'), icon: Grid2x2, active: ws.splitLayout === 'grid', run: () => ws.setSplitLayout('grid') },
        {label:uiText('chrome.splitPaneRight'),icon:Columns2,separate:true,run:()=>ws.splitPane(ws.activeId,'horizontal')},
        {label:uiText('chrome.splitPaneDown'),icon:Rows2,run:()=>ws.splitPane(ws.activeId,'vertical')},
        ...(ws.split?[{label:ws.broadcastInput?uiText('chrome.stopBroadcastingInput'):uiText('chrome.broadcastToVisiblePanes'),run:()=>ws.broadcastInput?ws.toggleBroadcast():ws.broadcastPanes()}]:[]),
        ...(ws.split ? [{ label: uiText('chrome.exitSplitView'), icon: X, separate: true, run: () => ws.setSplitLayout('none') }] : []),
      ])} />}
      {!ws.mobile && <Tool icon={ws.focused ? Minimize : Maximize} label={ws.focused ? t(loc,'topbar.exitFocus') : t(loc,'topbar.focus')} active={ws.focused} onClick={() => ws.toggle('focused')} />}
      <span className="divider"/>
      <Tool icon={MessageSquare} label={t(loc,'topbar.ai')} className={ws.aiStatus.running || ws.providers.length ? 'ai-live' : ''} active={ws.monitor && ws.inspectorTab === 'ai' && !ws.focused}
        onClick={() => {
          if (ws.monitor && ws.inspectorTab === 'ai' && !ws.focused) { ws.inspectorTab = 'monitor'; ws.update() }
          else ws.openInspector('ai')
        }}/>
      <Tool className="layout-toggle layout-bottom" icon={PanelBottom} label={ws.bottom && !ws.focused?t(loc,'topbar.hideDrawer'):t(loc,'topbar.showDrawer')} shortcut={appMod+'J'} active={ws.bottom && !ws.focused} onClick={() => ws.toggle('bottom')}/>
      <Tool className="layout-toggle layout-right" icon={PanelRight} label={ws.monitor && !ws.focused?t(loc,'topbar.hideMonitor'):t(loc,'topbar.showMonitor')} active={ws.monitor && !ws.focused} onClick={() => ws.toggle('monitor')} />
    </div>
    {controls && <div className="window-actions">
      <Tool icon={Minus} label={uiText('chrome.minimize')} size={15} onClick={() => window.astra!.control('minimize')}/>
      <Tool icon={ws.maximized?Copy:Square} label={ws.maximized?uiText('chrome.restore'):uiText('chrome.maximize')} size={13} onClick={() => window.astra!.control('maximize')}/>
      <Tool icon={X} label={uiText('chrome.closeWindow')} size={16} onClick={() => window.astra!.control('close')}/>
    </div>}
  </header>
}
function Timer({session}: {session: Session}) {
  const [seconds,set] = useState(() => (Date.now()-session.started)/1000)
  useEffect(() => {
    const update = () => set((Date.now() - session.started)/1000)
    update()
    const timer = setInterval(update, 1000)
    return () => clearInterval(timer)
  },[session])
  return <span className="timer" data-tip={uiText('chrome.connectionDuration')}>{duration(Math.max(0, seconds))}</span>
}
export function StatusBar({ws}: UI) {
  const s = ws.active
  const connected = s?.state === 'connected'
  const {fontSize, locale: loc} = ws.prefs
  return <footer className="statusbar">
    {s ? <>
      <button className={'security' + (connected?' good':'')} onClick={e => sessionOptions(ws,s,below(e.currentTarget))}>
        {connected ? <ShieldCheck size={14}/> : <Power size={13}/>}
        {connected ? 'SSH' : s.state === 'connecting' ? t(loc,'status.connecting') : t(loc,'status.disconnected')}
      </button>
      <button className="endpoint" data-tip={uiText('chrome.copyConnectionDetails')} onClick={() => ws.copy(s.host.user+'@'+target(s.host))}>{s.host.user}@{s.host.address}:{s.host.port}</button>
      {connected && s.latest && ws.prefs.monitorSeconds > 0 && !s.monitorError && <span className="latency" data-tip={uiText('chrome.sshChannelLatency')}><Signal size={14}/>{s.latest.latency} ms</span>}
      {connected && <Timer session={s}/>}
    </> : <span><CircleDot size={12}/>{t(loc,'statusbar.disconnected')}</span>}
    <span className="space"/>
    {connected && s && <button className={'rec-pill' + (s.recording||s.diskLog ? ' on' : '')} disabled={s.logBusy} data-tip={s.diskLog?uiText('chrome.writingToDiskClickToStop'):s.recording ? uiText('chrome.recordingSessionClickToStopOrExport') : uiText('chrome.recordSession')} onClick={e => ws.openMenu(below(e.currentTarget, true), [
      ...(!s.demo&&window.astra?.startLog?s.diskLog?
        [{label:uiText('chrome.stopWriting')+s.diskLog,run:()=>ws.run(()=>ws.diskRecord(s))}]:
        (Object.keys(logFormats) as LogFormat[]).map(format=>({label:uiText('chrome.streamTo')+logFormats[format]+' (.'+format+')',run:()=>ws.run(()=>ws.diskRecord(s,format))})):[]),
      { separate:!!window.astra?.startLog&&!s.demo, label: s.recording ? uiText('chrome.pauseInMemoryRecording') : uiText('chrome.recordInMemory'), run: () => { const on = s.toggleRecording(); ws.notify(on ? uiText('chrome.sessionRecordingStarted') : uiText('chrome.recordingPaused'), 'info') } },
      { label: uiText('chrome.exportSessionLogLog'), run: () => ws.run(() => ws.saveSessionLog(s)) },
      ...(s.logLength > 0 ? [{ label: uiText('chrome.clearBufferedOutput'), separate: true, run: () => { s.clearLog(); ws.notify(uiText('chrome.recordingBufferCleared'), 'info') } }] : []),
    ])}><span className="rec-dot"/>{s.diskLog?t(loc,'statusbar.diskLog'):s.recording ? t(loc,'statusbar.recording') : t(loc,'statusbar.log')}</button>}
    {s?.demo && <button className="demo-badge" onClick={() => ws.show({type:'demo'})}><FlaskConical size={13}/>{t(loc,'statusbar.demo')}</button>}
    {ws.inProgress > 0 && <button onClick={() => ws.switchDrawer('transfers')}><Activity size={14}/>{ws.inProgress} {uiText('chrome.transfers')}</button>}
    {s && <>
      <span className="size-info" data-tip={uiText('chrome.terminalColumnsAndRows')}>{s.terminal.cols} × {s.terminal.rows}</span>
      <span className="encoding">{s.host.encoding ? s.host.encoding.toUpperCase() : 'UTF-8'}</span>
      <button className="font-size" onClick={e => ws.openMenu(below(e.currentTarget,true),[
        {label:uiText('chrome.increaseFontSize'),icon:ZoomIn, shortcut:mod+'+',disabled:fontSize>=24,run:() => ws.preference('fontSize',fontSize+1)},
        {label:uiText('chrome.decreaseFontSize'),icon:ZoomOut, shortcut:mod+'−',disabled:fontSize<=11,run:() => ws.preference('fontSize',fontSize-1)},
        {label:uiText('chrome.resetFontSize'),icon:Check,disabled:fontSize===14,run:() => ws.preference('fontSize',14)},
        {label:uiText('chrome.terminalSettings'),icon:Settings2,separate:true,run:() => ws.show({type:'settings',page:'terminal'})},
        {label:uiText('chrome.focusMode'),icon:Fullscreen,active:ws.focused,run:() => ws.toggle('focused')},
      ])}>{fontSize}px<ChevronDown size={11}/></button>
    </>}
  </footer>
}
