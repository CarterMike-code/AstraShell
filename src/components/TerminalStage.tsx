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
        setError(uiText('terminal.enterAValidRegexWith1256'))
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
    <input autoFocus placeholder={uiText('settings.findInTerminal')} aria-label={uiText('settings.findInTerminal')} aria-invalid={!!error} value={term} onChange={e => setTerm(e.target.value)}
      onKeyDown={e => { if (!e.nativeEvent.isComposing) {
        if (e.key==='Escape') { e.preventDefault(); ws.toggleSearch() }
        if (e.key==='Enter') find(e.shiftKey)
      } }}/>
    <small aria-live="polite" title={error}>{error?uiText('terminal.invalidFormat'):term && count}</small>
    <Tool icon={CaseSensitive} label={uiText('rules.caseSensitive')} active={sensitive} onClick={() => setSensitive(!sensitive)} />
    <Tool icon={Regex} label={uiText('terminal.regularExpression')} active={regex} onClick={() => setRegex(!regex)} />
    <Tool icon={WholeWord} label={uiText('terminal.wholeWords')} active={wholeWord} onClick={() => setWholeWord(!wholeWord)} />
    <Tool icon={ChevronUp} label={uiText('terminal.previousMatch')} disabled={!term} onClick={() => find(true)}/>
    <Tool icon={ChevronDown} label={uiText('terminal.nextMatch')} disabled={!term} onClick={() => find()}/>
    <Tool icon={X} label={uiText('terminal.closeSearch')} onClick={() => ws.toggleSearch()}/>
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
    catch{ws.notify(uiText('terminal.press')+mod+uiText('terminal.vToPaste'),'info')}
  }
  useLayoutEffect(()=>{s.apply(ws.prefs,dark)},[s,ws.prefs,dark,mounted])
  useEffect(()=>{ s.setVisible(visible) },[s,visible])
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
        if(text)void (window.astra?window.astra.writeClipboardText(text):navigator.clipboard.writeText(text)).catch(()=>ws.notify(uiText('terminal.copyFailedPressCtrlC'),'error'))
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
        {label:uiText('terminal.copy'), icon: Copy, disabled:!term.hasSelection(), run:() => ws.copy(term.getSelection())},
        {label:uiText('terminal.paste'), icon:Clipboard, disabled:s.state!=='connected', run:clipboardPaste},
        {label:uiText('terminal.askAiToExplainTheSelectionOr'),disabled:!selection,run:()=>ws.askAi(uiText('terminal.explainThisTerminalOutputAndDiagnoseThe')+redactForChat(selection,ws.aiStatus.token).slice(0,6000))},
        {label:uiText('import.selectAll'),icon:Check,run:() => term.selectAll()},
        {label:uiText('terminal.find'), icon:Search, shortcut:appMod+'F',run:() => ws.toggleSearch()},
        {label:uiText('error.previousCommand'), shortcut:'Ctrl Shift ↑', run:() => ws.jumpCommand(-1)},
        {label:uiText('error.nextCommand'), shortcut:'Ctrl Shift ↓', run:() => ws.jumpCommand(1)},
        {label:uiText('error.copyCurrentCommand'), run:() => void ws.copyCurrentCommand()},
        {label:uiText('error.copyCurrentOutput'), run:() => void ws.copyCurrentOutput()},
        {label:uiText('chrome.clearTerminal'), icon:Eraser, run:() => {s.blocks.clear();term.clear();ws.update();s.focus()}},
        {label:ws.prefs.showCommandBar===false?uiText('terminal.showCommandBar'):uiText('terminal.hideCommandBar'),icon:SquareTerminal,run:()=>ws.preference('showCommandBar',ws.prefs.showCommandBar===false)},
        {label: s.recording ? uiText('terminal.stopRecordingTheSessionLog') : uiText('chrome.recordSession'), icon: SquareTerminal, separate:true, run:() => {
          const on = s.toggleRecording()
          ws.notify(on ? uiText('chrome.sessionRecordingStarted') : uiText('terminal.recordingPausedYouCanStillExportThe'), 'info')
        }},
        {label:s.macroRecording?uiText('terminal.stopRecordingMacro'):uiText('terminal.recordMacroOsc133'),run:()=>{
          if(!s.macroRecording){s.macro=[];s.macroSource='blocks'}
          s.macroRecording=!s.macroRecording
          ws.notify(s.macroRecording?uiText('terminal.recordUpTo32NonSensitiveSingle'):uiText('terminal.recorded')+s.macro.length+uiText('terminal.commands'),'info')
        }},
        ...(!s.macroRecording&&ws.prefs.showCommandBar!==false?[{label:uiText('terminal.recordMacroCommandBar'),run:()=>{
          s.macro=[];s.macroSource='bar';s.macroRecording=true
          ws.notify(uiText('terminal.recordUpTo32NonSensitiveCommands'),'info')
        }}]:[]),
        {label:uiText('terminal.replayMacro'),disabled:!s.macro.length||s.macroRecording||s.state!=='connected',run:()=>{
          const text=s.macro.join('\n')
          ws.show({type:'confirm',title:uiText('terminal.replayTheMacroOn')+s.label+uiText('terminal.text'),message:text,danger:true,confirm:uiText('terminal.confirmReplay'),action:()=>{
            if(ws.active!==s||ws.broadcastInput||s.reconnectingInfo)throw Error(uiText('terminal.theSessionChangedOrBroadcastingIsActive'))
            s.sendRaw(text.replaceAll('\n','\r'),true)
          }})
        }},
        {label:uiText('chrome.exportSessionLogLog'), icon: Copy, run:() => ws.run(() => ws.saveSessionLog(s))},
        {label:uiText('palette.snippets'),icon:Keyboard, separate:true, run:() => ws.switchDrawer('snippets')},
        {label:uiText('chrome.terminalSettings'), icon:Settings2,run:() => ws.show({type:'settings',page:'terminal'})},
        ...(s.state === 'connected' ? [{label:uiText('chrome.disconnect'),icon:LogOut,danger:true,separate:true,run:() => s.disconnect()}] : []),
      ])
    }}>
    {ws.split && <div className="pane-caption"><span className={'led ' + s.state}/>{s.host.name}<span className="space"/><span>{s.host.user}@{s.host.address}</span></div>}
    {s.demo&&s.state==='connected'&&<div className="practice-strip"><span>{t(ws.prefs.locale,'welcome.sandboxBanner')}</span><button className="link" onClick={()=>ws.show({type:'host'})}>{t(ws.prefs.locale,'welcome.connectMine')}</button><button className="link" onClick={()=>ws.preference('showDemo',false)}>{t(ws.prefs.locale,'welcome.hideDemo')}</button></div>}
    {!s.demo && s.state==='connected'&&!ws.hosts.some(h=>h.id===s.host.id)&&<div className="practice-strip"><span>{uiText('terminal.temporaryConnection')} {s.host.user}@{s.host.address}</span><button className="link" onClick={()=>{ws.setHost(s.host);ws.notify(uiText('terminal.savedAsHost'))}}>{uiText('terminal.saveAsHost')}</button></div>}
    {ws.prefs.bgImage && <div className="terminal-bg" aria-hidden="true" style={{ backgroundImage: 'url("' + ws.prefs.bgImage.replace(/["\\\n\r]/g, '') + '")', opacity: Math.min(ws.prefs.bgOpacity,dark?.42:.24), filter: ws.prefs.bgBlur ? 'blur(' + ws.prefs.bgBlur + 'px)' : undefined }} />}
    <div className="xterm-mount" data-ligatures={!!ws.prefs.ligatures} ref={element} aria-label={s.host.name+uiText('terminal.terminal')} />
    {active && mounted && s.state==='connected' && !s.reconnectingInfo && ws.searchSession!==s.id &&
      <TerminalActions ws={ws} s={s}/>}
    {ws.searchSession === s.id && mounted && <SearchBar ws={ws} session={s}/>}
    {s.state === 'connecting' && <div className="connection-notice">
      <Spinner/>{uiText('terminal.connecting')} {s.host.address}…
      <button className="link" onClick={() => ws.close(s)}>{uiText('settings.cancel')}</button>
    </div>}
    {s.state === 'connected' && s.reconnectingInfo && <div className="connection-notice reconnecting" role="status">
      <Spinner/>{uiText('terminal.connectionLostRetryingIn')}{Math.round(s.reconnectingInfo.delayMs / 1000)} {uiText('terminal.sAttempt')} {s.reconnectingInfo.attempt} {uiText('terminal.text2')}
      {s.reconnectingInfo.hop && <span>{uiText('error.failedHop')}{s.reconnectingInfo.hop}</span>}
      <button className="link" onClick={() => s.retryNow()}>{uiText('error.retryNow')}</button>
      <button className="link" onClick={() => s.disconnect()}>{uiText('terminal.stopRetrying')}</button>
    </div>}
    {s.state === 'disconnected' && <div className="disconnect">
      <div className="disconnect-main">
        <Unplug size={17}/>
        <span>{uiNotice(parseIpcError(s.reason).message)}{s.failHop && connectionFailureKind(s.reason) === 'jump' ? ' · ' + s.failHop : ''}</span>
        <button className="small-button" onClick={() => void ws.reconnect(s)}><RefreshCw size={14}/>{uiText('chrome.reconnect')}</button>
        {!s.demo&&<button className="small-button" onClick={() => void ws.reconnect(s, true)}>{uiText('chrome.changeLoginCredentials')}</button>}
        {!s.demo&&<button className="small-button" onClick={() => ws.show({type:'host', host:s.host})}>{uiText('chrome.editConnection')}</button>}
        {!s.demo&&<button className="small-button" disabled={probe} onClick={()=>ws.run(async()=>{
          probing(true)
          try{const r=await window.astra!.probeSsh(s.host);ws.notify(uiText('hosts.sshHandshakeComplete')+r.elapsedMs+' ms · '+(r.verified?uiText('hosts.fingerprintMatches'):uiText('terminal.verifyTheHostFingerprintBeforeConnecting')))}finally{probing(false)}
        })}>{probe?uiText('hosts.testing'):uiText('terminal.testHandshake')}</button>}
        <Tool icon={X} label={uiText('terminal.closeSession')} onClick={() => ws.close(s)}/>
      </div>
      {!s.demo && !isCleanDisconnect(s.reason) && <ul className="disconnect-tips">
        {diagnoseConnectionError(s.reason).map(tip => <li key={tip}>{tip}</li>)}
      </ul>}
    </div>}
    {s.trigger&&active&&s.state==='connected'&&<div className="output-action" role="status">
      <span>{uiText('terminal.terminalRuleMatched')}</span>
      {s.trigger==='diagnose'?<button className="link" onClick={()=>{
        s.dismissTrigger()
        ws.askAi(uiText('terminal.aCustomAlertFiredInThisSession'))
      }}>{uiText('terminal.draftADiagnosticRequest')}</button>:<button className="link" disabled={ws.broadcastInput} onClick={()=>{
        const suggested=s.triggerReply??''
        s.dismissTrigger()
        ws.show({type:'prompt',title:uiText('terminal.replayTheMacroOn')+s.label+uiText('terminal.response'),initial:suggested,placeholder:suggested?uiText('terminal.reviewThePromptBeforeReplyingNeverSend'):uiText('terminal.verifyTheCurrentPromptOnlyYesNo'),confirm:uiText('terminal.confirmAndSend'),action:value=>{
          if(ws.active!==s||ws.broadcastInput||s.state!=='connected'||s.reconnectingInfo||s.terminal.buffer.active.type!=='normal')throw Error(uiText('terminal.theSessionChanged'))
          if(suggested)validateExpectReply(value,ws.aiStatus.token)
          else if(!/^(?:yes|no|y|n)$/i.test(value))throw Error(uiText('terminal.onlyYesNoYAndNAre'))
          s.sendRaw(value)
        }})
      }}>{uiText('terminal.reviewResponse')}</button>}
      <button className="link" onClick={()=>s.dismissTrigger()}>{uiText('terminal.dismiss')}</button>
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
        <input aria-label={uiText('terminal.quickConnect')} autoComplete="off" spellCheck={false} placeholder={t(loc,'welcome.placeholder')} value={address} onChange={e=>edit(e.target.value)}/>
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
