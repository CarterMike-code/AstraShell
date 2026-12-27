import { uiLabel, uiText } from '../core/ui-text'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Radio, Send, Terminal, X } from 'lucide-react'
import type { Session } from '../core/session'
import { containsSecretLike } from '../core/ai-memory'
import { paths, shQuote, snippetCaption } from '../core/shared'
import type { RemoteEntry } from '../core/types'
import { t } from '../core/i18n'
import type { UI } from './common'

const HISTORY_KEY = 'astrashell.v1.cmdHistory'
const MAX_HISTORY = 2000
const SENSITIVE = /(passw|passwd|token|secret|api[-_]?key|--password|(^|\s)-p(\s|$))/i

export function readCommandHistory(token=''): string[] {
  try { const data = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); return Array.isArray(data) ? data.filter((x): x is string => typeof x === 'string' && !SENSITIVE.test(x) && !containsSecretLike(x) && !(token && x.includes(token))).slice(-MAX_HISTORY) : [] }
  catch { return [] }
}
export function rememberCommand(command: string,token=''): string[] {
  const text = command.trim()
  const history = readCommandHistory(token)
  if (!text || SENSITIVE.test(text) || containsSecretLike(text) || token&&text.includes(token)) return history
  const next = [...history.filter(item => item !== text), text].slice(-MAX_HISTORY)
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)) } catch { /* storage full: history still works for this session */ }
  return next
}
export { fillTemplate, templateParams } from '../core/templates'

type SendResult = { id: string; name: string; state: string; sent?: boolean }
type Candidate = { value: string; label: string; kind: '历史' | '快捷命令' | '文件' }

export function CommandBar({ ws, s }: UI & { s: Session }) {
  const [value, setValue] = useState('')
  const [history, setHistory] = useState<string[]>(() => readCommandHistory(ws.aiStatus.token))
  const [historyIndex, setHistoryIndex] = useState(-1)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [statuses, setStatuses] = useState<SendResult[]>([])
  const inputRef = useRef<HTMLInputElement>(null)
  const connected = s.state === 'connected'
  const selectedCount = ws.batchSelected.size

  const token=value.slice(value.lastIndexOf(' ')+1)
  const prefix=token.slice(0,token.lastIndexOf('/')+1)
  const folder=prefix && /^[\w./-]+$/u.test(prefix) ? paths.join(s.path,prefix) : s.path
  const [listing,setListing]=useState<{id:string;path:string;files:RemoteEntry[]}>()
  useEffect(()=>{
    if(!open || !prefix || folder===s.path || !connected)return
    let stale=false
    const timer=setTimeout(()=>{void s.completionFiles(folder).then(files=>{
      if(!stale)setListing({id:s.id,path:folder,files})
    }).catch(()=>{})},150)
    return ()=>{stale=true;clearTimeout(timer)}
  },[s,s.path,folder,connected,open,prefix])
  const files=folder===s.path?s.files:listing?.id===s.id&&listing.path===folder?listing.files:[]
  const candidates = useMemo<Candidate[]>(() => {
    if (!value.trim()) return []
    const out: Candidate[] = []
    const seen = new Set<string>()
    const add = (c: Candidate) => { if (!seen.has(c.value + '|' + c.kind)) { seen.add(c.value + '|' + c.kind); out.push(c) } }
    for (const h of [...history].reverse()) if (h.startsWith(value) && h !== value) add({ value: h, label: h, kind: '历史' })
    for (const sn of ws.snippets) if (snippetCaption(sn).toLowerCase().includes(token.toLowerCase()) || sn.command.startsWith(value)) add({ value: sn.command, label: snippetCaption(sn) + ' · ' + sn.command, kind: '快捷命令' })
    if (token && files.length) {
      const base = token.slice(prefix.length)
      for (const f of files) if (f.name.startsWith(base) && f.name !== base) {
        const path=prefix+f.name+(f.type==='dir'?'/':'')
        const escaped=/^[\p{L}\p{N}_./+-]+$/u.test(path)?path:shQuote(path)
        add({ value:value.slice(0,value.length-token.length)+escaped+(f.type==='dir'?'':' '),label:f.name+(f.type==='dir'?'/':''),kind:'文件' })
        if (out.length>=8) break
      }
    }
    return out.slice(0, 8)
  }, [value, history, ws.snippets, ws.prefs.locale, files, token, prefix])

  useEffect(() => { setActive(0); setOpen(true) }, [value])
  useEffect(() => { setValue(''); setHistoryIndex(-1); setStatuses([]) }, [s.id])
  useEffect(() => { setHistory(readCommandHistory(ws.aiStatus.token)) }, [s.id,ws.aiStatus.token])
  const draft=ws.pendingAiCommand
  useEffect(()=>{
    if (!draft || draft.sessionId!==s.id || ws.active!==s) return
    ws.pendingAiCommand=undefined
    setValue(draft.text)
    setHistoryIndex(-1)
    requestAnimationFrame(()=>inputRef.current?.focus())
  },[draft,s,ws])

  const applyCandidate = (c: Candidate) => {
    const insert=(value:string)=>{
      setValue(value)
      setOpen(false)
      requestAnimationFrame(()=>inputRef.current?.focus())
    }
    if (c.kind === '快捷命令') ws.insertSnippet(c.value,insert)
    else insert(c.value)
  }

  const send = () => {
    const text = value.trim()
    if (!text || !connected) return
    try {
      s.sendRaw(text, true)
      s.recordCommand(text,'bar')
      setHistory(rememberCommand(text,ws.aiStatus.token))
      setHistoryIndex(-1)
      setValue('')
      setOpen(false)
    } catch (e) { ws.notify(e instanceof Error ? e.message : String(e), 'error') }
  }
  const sendBatch = () => {
    const text = value.trim()
    if (!text || !selectedCount) return
    const results: SendResult[] = []
    for (const id of ws.batchSelected) {
      const target = ws.sessions.find(item => item.id === id)
      if (!target) continue
      if (target.state !== 'connected') { results.push({ id, name: target.host.name, state: uiText('chrome.disconnected') }); continue }
      try { target.sendRaw(text, true); results.push({ id, name: target.host.name, sent: true, state: uiText('cmd.sentRemoteExecutionHasNotBeenVerified') }) }
      catch (e) { results.push({ id, name: target.host.name, state: uiText('cmd.sendFailed') + (e instanceof Error ? e.message : String(e)) }) }
    }
    setStatuses(results)
    if (results.some(r => r.sent)) setHistory(rememberCommand(text,ws.aiStatus.token))
  }

  return <div className="command-bar">
    <div className="command-input-wrap">
      <Terminal size={15} aria-hidden="true" className="command-prompt"/>
      <input ref={inputRef} className="command-input" aria-label={uiText('cmd.commandBar')} placeholder={t(ws.prefs.locale, 'cmd.placeholder')} title={uiText('cmd.pressTabToCompleteCtrlClickOr')} value={value}
        spellCheck={false} autoComplete="off"
        onChange={e => { setValue(e.target.value); setHistoryIndex(-1) }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown' && open && candidates.length) { e.preventDefault(); setActive(i => Math.min(candidates.length - 1, i + 1)); return }
          if (e.key === 'Tab' && open && candidates.length) { e.preventDefault(); applyCandidate(candidates[active] ?? candidates[0]); return }
          if (e.key === 'ArrowUp') {
            if (open && candidates.length) { e.preventDefault(); setActive(i => Math.max(0, i - 1)); return }
            if (history.length) { e.preventDefault(); const next = historyIndex < 0 ? history.length - 1 : Math.max(0, historyIndex - 1); setHistoryIndex(next); setValue(history[next] ?? ''); setOpen(false) }
            return
          }
          if (e.key === 'ArrowDown' && historyIndex >= 0) { e.preventDefault(); const next = historyIndex + 1; if (next >= history.length) { setHistoryIndex(-1); setValue('') } else { setHistoryIndex(next); setValue(history[next] ?? '') } return }
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (open && candidates.length && active >= 0 && value !== candidates[active]?.value && e.altKey) { applyCandidate(candidates[active]); return } send() }
          if (e.key === 'Escape') { setOpen(false); e.currentTarget.blur() }
        }}/>
      {connected && selectedCount > 0 && <button type="button" className="secondary small-button batch-send" onClick={sendBatch}><Send size={13}/>{uiText('cmd.sendTo')} {selectedCount} {uiText('cmd.sessions')}</button>}
      {connected && selectedCount > 1 && <button type="button" className={'secondary small-button' + (ws.broadcastInput ? ' broadcast-on' : '')} aria-pressed={ws.broadcastInput} title={uiText('cmd.broadcastEveryKeystrokeInTheTerminalTo')} onClick={() => ws.toggleBroadcast()}><Radio size={13}/>{ws.broadcastInput ? uiText('cmd.broadcasting') : uiText('cmd.broadcastKeystrokes')}</button>}
      <button type="button" className="secondary small-button" aria-label={uiText('cmd.sendCommand')} disabled={!connected || !value.trim()} onClick={send}>{t(ws.prefs.locale, 'cmd.send')}</button>
      {selectedCount > 0 && <button type="button" className="link" aria-label={uiText('cmd.clearSelection')} onClick={() => ws.clearBatchSelection()}><X size={13}/>{uiText('cmd.clearSelection')}</button>}
    </div>
    {open && candidates.length > 0 && <div className="command-suggestions" role="listbox" aria-label={uiText('cmd.commandCompletion')}>
      {candidates.map((c, i) => <button key={c.value + c.kind} type="button" role="option" aria-selected={i === active}
        className={(i === active ? 'active ' : '') + 'command-suggestion'} onMouseDown={e => { e.preventDefault(); applyCandidate(c) }}>
        <span className="cs-kind">{uiLabel(c.kind)}</span><span className="cs-value">{c.label}</span>
      </button>)}
    </div>}
    {statuses.length > 0 && <div className="batch-status" role="status">
      {statuses.map(st => <span key={st.id} className={st.sent ? 'ok-text' : 'error-text'}>{st.name} · {st.state}</span>)}
    </div>}
  </div>
}
