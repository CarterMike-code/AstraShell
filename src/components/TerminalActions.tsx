import { uiLabel, uiText } from '../core/ui-text'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, ChevronDown, Copy, History, Sparkles, X } from 'lucide-react'
import type { Session } from '../core/session'
import { cursorCandidates, publicCommand } from '../core/terminal-shell'
import { redactForChat } from '../core/privacy'
import { Tool, type UI } from './common'

type Props=UI & {s:Session}
type Choices={prefix:string; items:ReturnType<typeof cursorCandidates>}
function cursorAnchor(s:Session, requestedWidth:number, requestedHeight:number):CSSProperties {
  const screen=s.terminal.element?.querySelector('.xterm-screen')
  const pane=screen?.closest('.terminal-pane')
  if (!screen || !pane) return {display:'none'}
  const box=pane.getBoundingClientRect()
  const bounds=screen.getBoundingClientRect()
  const buffer=s.terminal.buffer.active
  const width=Math.min(requestedWidth,box.width-16)
  const x=bounds.left-box.left+Math.min(s.terminal.cols,buffer.cursorX)*bounds.width/s.terminal.cols
  const line=bounds.height/s.terminal.rows
  const y=bounds.top-box.top+line*(buffer.cursorY+buffer.baseY-buffer.viewportY)
  const top=Math.max(8,Math.min(box.height-8,y))
  const freeBelow=box.height-top-line-12
  const above=freeBelow<requestedHeight && freeBelow<top
  return {width,left:Math.max(8,Math.min(x,box.width-width-8)),...(above
    ? {bottom:box.height-top+4,maxHeight:Math.max(32,top-12)}
    : {top:top+line+4,maxHeight:Math.max(32,freeBelow)})}
}

function InlineAi({ws,s,close}: Props & {close:()=>void}) {
  const input=useRef<HTMLInputElement>(null)
  const [explain,mode]=useState(false)
  const [error,fail]=useState('')
  const [answer,show]=useState('')
  const [busy,wait]=useState(false)
  const running=useRef<AbortController | null>(null)
  useEffect(()=>()=>running.current?.abort(),[])
  const ask=async()=>{
    const question=input.current?.value.trim()
    if (!question || running.current) return
    if (!publicCommand(question,ws.aiStatus.token)) {fail(uiText('terminal.removeAnySensitiveInformationBeforeAsking'));return}
    if (!ws.currentProvider || !ws.activeModel) {close(); ws.show({type:'provider',initialMode:'preset'});return}
    const controller=new AbortController()
    running.current=controller
    wait(true);show('');fail('')
    try {
      const response=await ws.requestTerminalAdvice(question,explain,controller.signal)
      if (controller.signal.aborted) return
      if (response) show(response)
      else fail(uiText('terminal.noUsableResponseReceived'))
    } catch {
      if (!controller.signal.aborted) fail(uiText('terminal.generationFailedCheckTheModelSettings'))
    } finally {
      running.current=null
      if (!controller.signal.aborted) wait(false)
    }
  }
  const insertable=!explain && !!answer && answer.length<=2048 && !ws.broadcastInput
    // oxlint-disable-next-line no-control-regex -- Reject terminal escape codes in suggested commands.
    && !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]|已隐藏|^\x60{3}/.test(answer)
    && publicCommand(answer,ws.aiStatus.token)===answer
  return <form className="terminal-inline-ai terminal-float" style={cursorAnchor(s,400,225)}
    aria-label={uiText('settings.inlineAi2')} onSubmit={e=>{e.preventDefault();void ask()}} onKeyDown={e=>{
      if(e.key==='Escape'&&!e.nativeEvent.isComposing){e.preventDefault();close()}
    }}>
    <header><Sparkles size={15}/><strong>{ws.activeModel || uiText('terminal.selectAModel')}</strong>
      <button type="button" disabled={busy} aria-pressed={!explain} onClick={()=>{mode(false);show('')}}>{uiText('settings.generate')}</button>
      <button type="button" disabled={busy} aria-pressed={explain} onClick={()=>{mode(true);show('')}}>{uiText('terminal.explain')}</button>
      <Tool icon={X} label={uiText('terminal.closeInlineAi')} onClick={close}/></header>
    <div className="inline-ai-question">
      <input autoFocus ref={input} autoComplete="off" spellCheck={false} readOnly={busy} maxLength={1024}
        onChange={()=>{fail('');show('')}} aria-label={uiText('terminal.askInTerminal')} placeholder={explain?uiText('terminal.enterACommandToExplain'):uiText('terminal.whatWouldYouLikeToDo')}/>
      <button type="submit" disabled={busy}>{busy?uiText('settings.generating'):uiText('terminal.ask')}</button>
    </div>
    <small>{uiText('terminal.onlyYourQuestionIsSentTerminalContents')}</small>
    {error && <p role="alert">{error}</p>}
    {!!answer && <><pre>{answer}</pre>
      {insertable && <button type="button" onClick={()=>{
        if (ws.active!==s || ws.broadcastInput || s.state!=='connected' || s.terminal.buffer.active.type!=='normal') return
        s.terminal.paste(answer)
        close()
      }}><Check size={13}/> {uiText('terminal.insertIntoTerminalAndPressEnterTo')}</button>}
    </>}
  </form>
}

export function BlockHistory({ws,s}:Props) {
  const [open,toggle]=useState(false)
  const tray=useRef<HTMLDivElement>(null)
  const token=ws.aiStatus.token
  const blocks=s.blocks
  const entries=blocks.entries.filter(item=>!item.command.marker.isDisposed && !item.end.marker.isDisposed)
  const first=entries[0]
  useEffect(()=>{
    if (!open) return
    const outside=(e:PointerEvent)=>{ if (!tray.current?.contains(e.target as Node)) toggle(false) }
    const escape=(e:KeyboardEvent)=>{ if (e.key==='Escape') {toggle(false);s.focus()} }
    window.addEventListener('pointerdown',outside,true)
    window.addEventListener('keydown',escape,true)
    return ()=>{ window.removeEventListener('pointerdown',outside,true);window.removeEventListener('keydown',escape,true) }
  },[open,s])
  if (!first) return null
  const inspect=(block:typeof first)=>{
    const command=blocks.command(block,token)
    if (!command) return
    const output=blocks.outputText(block,token)
    const material = command+'\n'+(output || '').slice(0,4000)
    toggle(false)
    ws.askAi(uiText('terminal.analyzeTheFailedCommandAndItsOutput')+
      block.code+'\n\n'+redactForChat(material,token))
  }
  const status=(block:typeof first)=><span className={block.code?'block-error':'block-status'}>
    {block.code===undefined?uiText('terminal.unknown'):uiText('terminal.exit')+block.code} · {block.elapsed} ms
  </span>
  return <div className="terminal-block-tray" ref={tray}>
    <div className="terminal-block-head">
      <button type="button" aria-label={uiText('terminal.commandBlock')} aria-expanded={open} onClick={()=>toggle(!open)}>
        <History size={14}/>{status(first)}<ChevronDown size={13}/>
      </button>
      {!open && !!first.code && !!blocks.command(first,token) &&
        <button type="button" onClick={()=>inspect(first)}><Sparkles size={13}/>{uiText('terminal.diagnoseWithAi')}</button>}
    </div>
    {open && <div className="terminal-blocks terminal-float" aria-label={uiText('terminal.commandHistory')}>
      {entries.map(item=>{
        const command=blocks.command(item,token)
        return <div className="command-block" key={item.command.marker.id}>
          <code>{command || uiText('terminal.commandHiddenOrUnavailable')}</code>
          <div>{status(item)}
            {command && <>
              <Tool icon={Copy} size={13} label={uiText('ai.copyCommand')} onClick={()=>void ws.copy(command)}/>
              <button type="button" onClick={()=>{
                const text=blocks.outputText(item,token)
                if (text===undefined) ws.notify(uiText('terminal.outputLeftTheScrollbackBufferOrExceeds'),'info')
                else if (!text) ws.notify(uiText('terminal.noOutput'),'info')
                else void ws.copy(text)
              }}>{uiText('terminal.copyOutput')}</button>
              {!!item.code && <button type="button" onClick={()=>inspect(item)}>{uiText('terminal.diagnoseWithAi')}</button>}
            </>}
          </div>
        </div>
      })}
    </div>}
  </div>
}

export function TerminalActions({ws,s}:Props) {
  const [choices,display]=useState<Choices>()
  const [ai,open]=useState(false)
  const menu=useRef<Choices | undefined>(undefined)
  const accept=useRef<(i:number)=>void>(()=>{})
  const term=s.terminal
  useLayoutEffect(()=>{
    const el=term.element
    if (!el) return
    let timer:number | undefined
    let pendingUntil=0
    const hide=()=>{
      clearTimeout(timer)
      pendingUntil=0
      if (menu.current) {menu.current=undefined;display(undefined)}
    }
    const choose=(index:number)=>{
      const selected=menu.current
      const value=selected?.items[index]?.value
      hide()
      if (!value || !selected || ws.active!==s || ws.broadcastInput || s.state!=='connected' ||
          selected.prefix!==s.blocks.prompt(ws.aiStatus.token)) return
      term.input(value.slice(selected.prefix.length),true)
      s.focus()
    }
    accept.current=choose
    const suggest=()=>{
      if (!pendingUntil || Date.now()>pendingUntil || document.activeElement!==term.textarea ||
          ws.active!==s || ws.broadcastInput || s.state!=='connected') return hide()
      const token=ws.aiStatus.token
      const prefix=s.blocks.prompt(token)
      if (!prefix) return hide()
      const history=s.blocks.entries.slice(0,12).map(item=>s.blocks.command(item,token))
      const items=cursorCandidates(prefix,history,s.files,s.path,token)
      if (!items.length) return hide()
      menu.current={prefix,items}
      display(menu.current)
    }
    const keydown=(e:KeyboardEvent)=>{
      if (e.defaultPrevented || e.isComposing || ws.sheet || ws.challenges.length || ws.active!==s) return
      if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase()==='i' &&
          ws.prefs.inlineAi!==false && term.buffer.active.type==='normal') {
        e.preventDefault();e.stopPropagation()
        hide();open(true)
      } else if (menu.current && e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && /^Digit[1-5]$/.test(e.code)) {
        const i=Number(e.code.slice(-1))-1
        if (!menu.current.items[i]) return
        e.preventDefault();e.stopPropagation();choose(i)
      } else if (menu.current && e.key==='Escape') {
        hide();e.preventDefault();e.stopPropagation()
      }
    }
    const data=term.onData(value=>{
      hide()
      if (ws.prefs.cursorCompletion!==false && !ws.broadcastInput && value.length<=64 &&
          (/^[\p{L}\p{N}_. /+-]+$/u.test(value) || value==='\x7f')) {
        pendingUntil=Date.now()+1500
        timer=window.setTimeout(suggest,100)
      }
    })
    const parsed=term.onWriteParsed(()=>{
      if (!pendingUntil) return
      if (Date.now()>pendingUntil) return hide()
      clearTimeout(timer)
      timer=window.setTimeout(suggest,100)
    })
    const scroll=term.onScroll(hide)
    const resize=term.onResize(hide)
    el.addEventListener('keydown',keydown,true)
    el.addEventListener('focusout',hide)
    return ()=>{
      clearTimeout(timer)
      data.dispose();parsed.dispose();scroll.dispose();resize.dispose()
      el.removeEventListener('keydown',keydown,true)
      el.removeEventListener('focusout',hide)
    }
  },[s,term,ws])
  const scope=JSON.stringify([ws.currentProvider?.id,ws.currentProvider?.baseUrl,ws.activeModel])
  if (ai && ws.prefs.inlineAi!==false) return <InlineAi key={scope} s={s} ws={ws} close={()=>{open(false);s.focus()}}/>
  return <>
    {choices && ws.prefs.cursorCompletion!==false && !ws.broadcastInput &&
      <div className="terminal-completions terminal-float" role="listbox" aria-label={uiText('settings.cursorSuggestions')}
        style={cursorAnchor(s,320,34*choices.items.length+8)}>
        {choices.items.map((entry,i)=><button type="button" role="option" key={entry.value} onMouseDown={e=>{
          if (e.button===0) {e.preventDefault();accept.current(i)}
        }}>
          <small>{uiLabel(entry.kind)}</small><code>{entry.value}</code><kbd>Alt {i+1}</kbd>
        </button>)}
      </div>}
  </>
}
