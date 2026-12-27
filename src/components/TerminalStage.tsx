import { uiNotice, uiText } from '../core/ui-text'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { CaseSensitive, Check, ChevronDown, ChevronUp, Clipboard, Copy, Eraser, Keyboard,
  LogOut, RefreshCw, Regex, Search, Settings2, SquareTerminal, Unplug, WholeWord, X } from 'lucide-react'
import { diagnoseConnectionError } from '../core/beginner'
import { connectionFailureKind, isCleanDisconnect } from '../core/connection-errors'
import { parseIpcError } from '../core/ipc-errors'
import { validateExpectReply } from '../core/output-rules'
import { font, type Session } from '../core/session'
import { t } from '../core/i18n'
import { themeById } from '../core/themes'
import { appMod, mod, redactForChat } from '../core/workspace'
import { Empty, Spinner, Tool, type UI } from './common'
import { CommandBar } from './CommandBar'
import { BlockHistory, TerminalActions } from './TerminalActions'
import { PaneHandles } from './PaneHandles'

const highlight = {
  matchBackground: '#7b662e', matchOverviewRuler: '#ffc752',
  activeMatchBackground: '#4a65ac', activeMatchColorOverviewRuler: '#85adff',
}
function SearchBar({ws, session}: UI & {session: Session}) {
  const search = session.search
  const [term, setTerm] = useState('')
  const [sensitive, setSensitive] = useState(false)
  const [regex, setRegex] = useState(false)
  const [wholeWord, setWholeWord] = useState(false)
  const [count, setCount] = useState('')
  const [error,setError]=useState('')
  const find = (back = false, incremental = false) => {
    setError('')
    if (!term) { search.clearDecorations(); session.terminal.clearSelection(); setCount(''); return }
    if (regex) {
      try {
        if (term.length>256 || new RegExp(term,sensitive?'':'i').test('') || /\([^)]*[+*][^)]*\)[+*{]/.test(term)) throw new Error()
      } catch {
        search.clearDecorations()
        session.terminal.clearSelection()
        setError(uiText('请输入有效、非空且长度不超过 256 的正则表达式，避免嵌套重复。'))
        return
      }
    }
    const args = { caseSensitive:sensitive, regex, wholeWord, decorations:highlight, incremental }
    const found = back ? search.findPrevious(term,args) : search.findNext(term,args)
    if (!found) setCount('0 / 0')
  }
  useEffect(() => {
    const listener = search.onDidChangeResults(r => setCount(r.resultIndex < 0 ? '—' : (r.resultIndex+1) + ' / ' + r.resultCount))
    return () => { listener.dispose(); search.clearDecorations(); session.terminal.clearSelection() }
  },[search,session])
  useEffect(() => {
    if (regex) {
      const timer=window.setTimeout(()=>find(false,true),130)
      return ()=>clearTimeout(timer)
    }
    find(false, true)
  }, [term,sensitive,regex,wholeWord])
  return <div className="terminal-search glass" onPointerDown={e => e.stopPropagation()}>
    <Search size={15}/>
    <input autoFocus placeholder={uiText('查找终端内容')} aria-label={uiText('查找终端内容')} aria-invalid={!!error} value={term} onChange={e => setTerm(e.target.value)}
      onKeyDown={e => { if (!e.nativeEvent.isComposing) {
        if (e.key==='Escape') { e.preventDefault(); ws.toggleSearch() }
        if (e.key==='Enter') find(e.shiftKey)
      } }}/>
    <small aria-live="polite" title={error}>{error?uiText('格式错误'):term && count}</small>
    <Tool icon={CaseSensitive} label={uiText('区分大小写')} active={sensitive} onClick={() => setSensitive(!sensitive)} />
    <Tool icon={Regex} label={uiText('正则表达式')} active={regex} onClick={() => setRegex(!regex)} />
    <Tool icon={WholeWord} label={uiText('全词匹配')} active={wholeWord} onClick={() => setWholeWord(!wholeWord)} />
    <Tool icon={ChevronUp} label={uiText('上一处')} disabled={!term} onClick={() => find(true)}/>
    <Tool icon={ChevronDown} label={uiText('下一处')} disabled={!term} onClick={() => find()}/>
    <Tool icon={X} label={uiText('关闭查找')} onClick={() => ws.toggleSearch()}/>
  </div>
}
function TerminalPane({ws,session:s,dark}: UI & {session:Session;dark:boolean}) {
  const element = useRef<HTMLDivElement>(null)
  const active = ws.active === s
  const visible = active || ws.panes.includes(s.id)
  const {fontSize,cursor,cursorBlink,reducedMotion} = ws.prefs
  const term = s.terminal
  const [mounted, setMounted] = useState(false)
  const [probe,probing]=useState(false)
  const clipboardPaste=async()=>{
    try{ws.paste(window.astra?.readClipboardText?await window.astra.readClipboardText():await navigator.clipboard.readText(),s)}
    catch{ws.notify(uiText('请使用 ')+mod+uiText('V 粘贴'),'info')}
  }
  useLayoutEffect(()=>{s.apply(ws.prefs,dark)},[s,ws.prefs,dark,mounted])
  useEffect(()=>{
    if (!visible || !mounted || ws.prefs.webgl===false) return
    void s.graphics.enable()
    return ()=>s.graphics.dispose()
  },[s,visible,mounted,ws.prefs.webgl])
  useEffect(()=>{
    s.onFileLink=(path,location)=>{
      if (ws.active===s && !ws.sheet) void ws.run(()=>ws.openText(s,path,location))
    }
    return ()=>{s.onFileLink=undefined}
  },[s,ws])
  useEffect(()=>{
    if(!ws.prefs.copySelection||!visible)return
    let timer:number
    const change=term.onSelectionChange(()=>{
      clearTimeout(timer)
      timer=window.setTimeout(()=>{
        const text=term.getSelection()
        if(text)void (window.astra?window.astra.writeClipboardText(text):navigator.clipboard.writeText(text)).catch(()=>ws.notify(uiText('复制失败，请使用 Ctrl+C'),'error'))
      },180)
    })
    return ()=>{change.dispose();clearTimeout(timer)}
  },[ws,term,ws.prefs.copySelection,visible])
  useLayoutEffect(() => {
    if (!visible || !element.current) return
    const el = element.current
    const fit = () => {
      if (el.offsetWidth < 40 || el.offsetHeight < 40) return
      s.fitAddon.fit()
    }
    if (!term.element) {
      term.open(el)
      term.attachCustomKeyEventHandler(e => {
        if (e.type !== 'keydown') return true
        if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'c' && term.hasSelection()) {
          e.preventDefault()
          void ws.copy(term.getSelection())
          return false
        }
        return !e.defaultPrevented
      })
      const paste = (e: ClipboardEvent) => {
        if (!e.clipboardData) return
        e.preventDefault()
        e.stopPropagation()
        ws.paste(e.clipboardData.getData('text/plain'),s)
      }
      el.addEventListener('paste', paste, true)
    }
    let frame = 0
    let ignore = false
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fit)
    })
    observer.observe(el)
    const ready = () => {
      if (ignore) return
      fit()
      void s.start()
      setMounted(true)
      if (ws.active === s) ws.refocus()
    }
    const afterFonts = () => {
      // When opening the second example, measure after the outgoing panel slides away.
      const panelEffects = !mounted && ws.split && s.demo
        ? [...document.querySelectorAll('.side-slot,.monitor-slot')].flatMap(panel => panel.getAnimations())
        : []
      if (panelEffects.length) void Promise.allSettled(panelEffects.map(animation => animation.finished)).then(ready)
      else ready()
    }
    const descriptor=fontSize+'px '+(term.options.fontFamily || font)
    if (document.fonts.check(descriptor)) afterFonts()
    else void document.fonts.load(descriptor).then(afterFonts,afterFonts)
    return () => { ignore = true; cancelAnimationFrame(frame); observer.disconnect() }
  }, [s,ws,term,visible,fontSize,cursor,cursorBlink,reducedMotion,ws.prefs.fontFamily,ws.prefs.fontCjk,ws.prefs.ligatures])
  useEffect(() => { if (active && mounted && s.state === 'connected') ws.refocus() },[active,ws,mounted,s.state])
  const box=ws.paneLayout.boxes.get(s.id)
  const style:CSSProperties=box?{inset:'auto',left:box.x+'%',top:box.y+'%',width:box.w+'%',height:box.h+'%'}:{}
  // Keep the terminal margins and the xterm text area on the same palette.
  const theme=s.host.terminalPalette||ws.prefs.terminalTheme
  const palette=themeById(theme)
  if(palette && theme!=='midnight')style.backgroundColor=palette.background
  const className = 'terminal-pane' + (visible?' visible':'') + (active?' active':'') + (mounted?' ready':'') + (ws.broadcastInput&&ws.batchSelected.has(s.id)?' broadcast-target':'') + (s.host.production?' production-pane':'')
  return <div className={className} style={style} aria-hidden={!visible} inert={!visible}
    onPointerDown={() => { if (!active) ws.activate(s) }}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')||e.dataTransfer.types.includes('application/x-astra-tab')) e.preventDefault() }}
    onDrop={e => {
      const tab=e.dataTransfer.getData('application/x-astra-tab')
      if(tab){e.preventDefault();const rect=e.currentTarget.getBoundingClientRect()
        ws.splitPane(s.id,(e.clientY-rect.top)/rect.height>.72?'vertical':'horizontal',tab);return}
      if (e.dataTransfer.files?.length) { e.preventDefault(); void ws.dropUpload(s, e.dataTransfer.files) } }}
    onContextMenu={e => {
      e.preventDefault()
      if(ws.prefs.rightPaste&&!e.shiftKey&&s.state==='connected'){void clipboardPaste();return}
      const selection=term.getSelection()
      ws.openMenu({x:e.clientX,y:e.clientY},[
        {label:uiText('复制'), icon: Copy, disabled:!term.hasSelection(), run:() => ws.copy(term.getSelection())},
        {label:uiText('粘贴'), icon:Clipboard, disabled:s.state!=='connected', run:clipboardPaste},
        {label:uiText('问 AI · 解释选中内容或排查报错'),disabled:!selection,run:()=>ws.askAi(uiText('请解释这段终端输出并排查报错，只做分析。\n\n')+redactForChat(selection,ws.aiStatus.token).slice(0,6000))},
        {label:uiText('全选'),icon:Check,run:() => term.selectAll()},
        {label:uiText('查找'), icon:Search, shortcut:appMod+'F',run:() => ws.toggleSearch()},
        {label:uiText('上一条命令'), shortcut:'Ctrl Shift ↑', run:() => ws.jumpCommand(-1)},
        {label:uiText('下一条命令'), shortcut:'Ctrl Shift ↓', run:() => ws.jumpCommand(1)},
        {label:uiText('复制当前命令'), run:() => void ws.copyCurrentCommand()},
        {label:uiText('复制当前输出'), run:() => void ws.copyCurrentOutput()},
        {label:uiText('清空终端'), icon:Eraser, run:() => {s.blocks.clear();term.clear();ws.update();s.focus()}},
        {label:ws.prefs.showCommandBar===false?uiText('显示底部命令栏'):uiText('隐藏底部命令栏'),icon:SquareTerminal,run:()=>ws.preference('showCommandBar',ws.prefs.showCommandBar===false)},
        {label: s.recording ? uiText('停止录制会话日志') : uiText('开始录制会话日志'), icon: SquareTerminal, separate:true, run:() => {
          const on = s.toggleRecording()
          ws.notify(on ? uiText('已开始录制会话日志') : uiText('已暂停录制，可随时导出日志'), 'info')
        }},
        {label:s.macroRecording?uiText('停止录制命令宏'):uiText('录制命令宏 · OSC 133'),run:()=>{
          if(!s.macroRecording){s.macro=[];s.macroSource='blocks'}
          s.macroRecording=!s.macroRecording
          ws.notify(s.macroRecording?uiText('只录制 OSC 133 已回显的非敏感单行命令，最多 32 条'):uiText('已录制 ')+s.macro.length+uiText(' 条命令'),'info')
        }},
        ...(!s.macroRecording&&ws.prefs.showCommandBar!==false?[{label:uiText('录制命令宏 · 命令栏'),run:()=>{
          s.macro=[];s.macroSource='bar';s.macroRecording=true
          ws.notify(uiText('仅录制从命令栏单独发送的非敏感命令，最多 32 条'),'info')
        }}]:[]),
        {label:uiText('回放命令宏'),disabled:!s.macro.length||s.macroRecording||s.state!=='connected',run:()=>{
          const text=s.macro.join('\n')
          ws.show({type:'confirm',title:uiText('在 ')+s.label+uiText(' 回放命令宏？'),message:text,danger:true,confirm:uiText('确认回放'),action:()=>{
            if(ws.active!==s||ws.broadcastInput||s.reconnectingInfo)throw Error(uiText('会话已改变或处于广播状态'))
            s.sendRaw(text.replaceAll('\n','\r'),true)
          }})
        }},
        {label:uiText('导出会话日志 (.log)'), icon: Copy, run:() => ws.run(() => ws.saveSessionLog(s))},
        {label:uiText('快捷命令'),icon:Keyboard, separate:true, run:() => ws.switchDrawer('snippets')},
        {label:uiText('终端设置'), icon:Settings2,run:() => ws.show({type:'settings',page:'terminal'})},
        ...(s.state === 'connected' ? [{label:uiText('断开连接'),icon:LogOut,danger:true,separate:true,run:() => s.disconnect()}] : []),
      ])
    }}>
    {ws.split && <div className="pane-caption"><span className={'led ' + s.state}/>{s.host.name}<span className="space"/><span>{s.host.user}@{s.host.address}</span></div>}
    {s.demo&&s.state==='connected'&&<div className="practice-strip"><span>{t(ws.prefs.locale,'welcome.sandboxBanner')}</span><button className="link" onClick={()=>ws.show({type:'host'})}>{t(ws.prefs.locale,'welcome.connectMine')}</button><button className="link" onClick={()=>ws.preference('showDemo',false)}>{t(ws.prefs.locale,'welcome.hideDemo')}</button></div>}
    {!s.demo && s.state==='connected'&&!ws.hosts.some(h=>h.id===s.host.id)&&<div className="practice-strip"><span>{uiText('临时连接 ·')} {s.host.user}@{s.host.address}</span><button className="link" onClick={()=>{ws.setHost(s.host);ws.notify(uiText('已保存为主机'))}}>{uiText('保存为主机')}</button></div>}
    {ws.prefs.bgImage && <div className="terminal-bg" aria-hidden="true" style={{ backgroundImage: 'url("' + ws.prefs.bgImage.replace(/["\\\n\r]/g, '') + '")', opacity: Math.min(ws.prefs.bgOpacity,dark?.42:.24), filter: ws.prefs.bgBlur ? 'blur(' + ws.prefs.bgBlur + 'px)' : undefined }} />}
    <div className="xterm-mount" data-ligatures={!!ws.prefs.ligatures} ref={element} aria-label={s.host.name+uiText(' 终端')} />
    {active && mounted && s.state==='connected' && !s.reconnectingInfo && ws.searchSession!==s.id &&
      <TerminalActions ws={ws} s={s}/>}
    {ws.searchSession === s.id && mounted && <SearchBar ws={ws} session={s}/>}
    {s.state === 'connecting' && <div className="connection-notice">
      <Spinner/>{uiText('正在连接')} {s.host.address}…
      <button className="link" onClick={() => ws.close(s)}>{uiText('取消')}</button>
    </div>}
    {s.state === 'connected' && s.reconnectingInfo && <div className="connection-notice reconnecting" role="status">
      <Spinner/>{uiText('连接中断，')}{Math.round(s.reconnectingInfo.delayMs / 1000)} {uiText('秒后重连（第')} {s.reconnectingInfo.attempt} {uiText('次）')}
      {s.reconnectingInfo.hop && <span>{uiText('失败位置：')}{s.reconnectingInfo.hop}</span>}
      <button className="link" onClick={() => s.retryNow()}>{uiText('立即重试')}</button>
      <button className="link" onClick={() => s.disconnect()}>{uiText('停止重连')}</button>
    </div>}
    {s.state === 'disconnected' && <div className="disconnect">
      <div className="disconnect-main">
        <Unplug size={17}/>
        <span>{uiNotice(parseIpcError(s.reason).message)}{s.failHop && connectionFailureKind(s.reason) === 'jump' ? ' · ' + s.failHop : ''}</span>
        <button className="small-button" onClick={() => void ws.reconnect(s)}><RefreshCw size={14}/>{uiText('重新连接')}</button>
        {!s.demo&&<button className="small-button" onClick={() => void ws.reconnect(s, true)}>{uiText('更换登录凭据')}</button>}
        {!s.demo&&<button className="small-button" onClick={() => ws.show({type:'host', host:s.host})}>{uiText('编辑连接')}</button>}
        {!s.demo&&<button className="small-button" disabled={probe} onClick={()=>ws.run(async()=>{
          probing(true)
          try{const r=await window.astra!.probeSsh(s.host);ws.notify(uiText('SSH 握手成功 · ')+r.elapsedMs+' ms · '+(r.verified?uiText('指纹匹配'):uiText('请核对首次指纹')))}finally{probing(false)}
        })}>{probe?uiText('测试中…'):uiText('一键测试握手')}</button>}
        <Tool icon={X} label={uiText('关闭会话')} onClick={() => ws.close(s)}/>
      </div>
      {!s.demo && !isCleanDisconnect(s.reason) && <ul className="disconnect-tips">
        {diagnoseConnectionError(s.reason).map(tip => <li key={tip}>{tip}</li>)}
      </ul>}
    </div>}
    {s.trigger&&active&&s.state==='connected'&&<div className="output-action" role="status">
      <span>{uiText('命中终端规则')}</span>
      {s.trigger==='diagnose'?<button className="link" onClick={()=>{
        s.dismissTrigger()
        ws.askAi(uiText('当前会话命中自定义提醒。请提供只读排查建议。请勿主动读取屏幕或敏感文件。'))
      }}>{uiText('准备排查草稿')}</button>:<button className="link" disabled={ws.broadcastInput} onClick={()=>{
        const suggested=s.triggerReply??''
        s.dismissTrigger()
        ws.show({type:'prompt',title:uiText('在 ')+s.label+uiText(' 应答'),initial:suggested,placeholder:suggested?uiText('请核对后发送受控应答，禁止凭据'):uiText('仅限 yes、no、y、n，请先核实当前提示'),confirm:uiText('确认发送'),action:value=>{
          if(ws.active!==s||ws.broadcastInput||s.state!=='connected'||s.reconnectingInfo||s.terminal.buffer.active.type!=='normal')throw Error(uiText('会话已改变'))
          if(suggested)validateExpectReply(value,ws.aiStatus.token)
          else if(!/^(?:yes|no|y|n)$/i.test(value))throw Error(uiText('仅允许 yes、no、y、n'))
          s.sendRaw(value)
        }})
      }}>{uiText('核对应答')}</button>}
      <button className="link" onClick={()=>s.dismissTrigger()}>{uiText('忽略')}</button>
    </div>}
    {s.state === 'connected' && active && <div className="terminal-bottom-row">
      {(ws.prefs.showCommandBar!==false || ws.batchSelected.size>0) && <CommandBar ws={ws} s={s}/>}
      {!!s.blocks.entries.length && <BlockHistory ws={ws} s={s}/>}
    </div>}
  </div>
}
export function TerminalStage({ws,dark}: UI & {dark:boolean}) {
  const [address,edit]=useState('')
  const current = ws.active
  const loc = ws.prefs.locale
  const splitClass = ws.split ? ' split split-tree' : ''
  return <div className={'stage' + splitClass + (!current ? ' welcome-stage' : '')} style={{'--wallpaper':current ? ws.prefs.wallpaper / 100 * (current.demo ? 1 : .68) : 0} as CSSProperties}>
    {current && ws.prefs.wallpaper > 0 && <div className="alpine" aria-hidden="true"/>}
    {ws.sessions.map(session => <TerminalPane ws={ws} dark={dark} key={session.id} session={session}/>)}
    {ws.split && <PaneHandles ws={ws}/>}
    {!current&&<Empty icon={SquareTerminal} title={t(loc,'welcome.title')} detail={t(loc,'welcome.detail')}>
      <form className="quick-connect" onSubmit={e=>{e.preventDefault();ws.run(()=>ws.quickConnect(address))}}>
        <input aria-label={uiText('一行极速连接')} autoComplete="off" spellCheck={false} placeholder={t(loc,'welcome.placeholder')} value={address} onChange={e=>edit(e.target.value)}/>
        <button className="primary" type="submit" disabled={!address.trim()}>{t(loc,'welcome.quickConnect')}</button>
      </form>
      <div className="button-group">
        <button className="secondary" onClick={()=>ws.show({type:'host'})}>{t(loc,'welcome.newConn')}</button>
        <button className="secondary" onClick={()=>ws.show({type:'import-hosts'})}>{t(loc,'welcome.importHosts')}</button>
        <button className="secondary" onClick={()=>ws.show({type:'palette'})}>{t(loc,'welcome.findHost')}</button>
        <button className="secondary" onClick={()=>ws.show({type:'guide'})}>{t(loc,'welcome.guide')}</button>
      </div>
      {!!ws.examples.length && <div className="welcome-demo">
        <button className="link" onClick={()=>void ws.open(ws.examples[0])}>{t(loc,'welcome.trySandbox')}</button>
        <span aria-hidden="true">·</span>
        <button className="link" onClick={()=>ws.preference('showDemo',false)}>{t(loc,'welcome.hideDemo')}</button>
      </div>}
    </Empty>}
  </div>
}
