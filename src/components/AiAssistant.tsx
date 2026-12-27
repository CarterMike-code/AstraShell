import { uiText } from '../core/ui-text'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp, BarChart3, ChevronUp, Download, FileText, Image as ImageIcon, ListChecks, MessageSquare, Paperclip, RotateCcw, Shield, SlidersHorizontal, Upload,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  History,
  LoaderCircle,
  Pencil,
  Plug,
  Plus,
  ShieldAlert,
  Sparkles,
  Square,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react'
import { t } from '../core/i18n'
import { sessionFsUndos } from '../core/ai-edits'
import { MAX_ATTACHMENTS_PER_MESSAGE, prepareImageAttachment, prepareTextAttachment } from '../core/ai-attachments'
import { below } from '../core/workspace'
import { effortLabel, type AgentStepRecord, type LlmAttachment } from '../core/llm-types'
import { AGENT_COMMAND_TIMEOUT_OPTIONS, AGENT_CONTEXT_OPTIONS, AGENT_TURN_OPTIONS, resolveContextWindow } from '../core/ai-agent'
import { MEMORY_KINDS, type AiMemoryKind } from '../core/ai-memory'
import { effortOptions } from '../core/reasoning'
import { buildContextualSuggestions, resolveInlineGhost } from '../core/ai-suggestions'
import { GorkOrb, type GorkMood } from './GorkOrb'
import { MarkdownReply } from './MarkdownReply'
import { ApprovalCard } from './ApprovalCard'
import { Switch, Tool, type UI } from './common'

const tokenLabel = (tokens: number) => tokens >= 1000000 ? +(tokens / 1000000).toFixed(2) + 'M' : tokens >= 1000 ? +(tokens / 1000).toFixed(1) + 'K' : String(tokens)

const QUICK_PROMPTS = [
  { label: '检查负载与磁盘', text: '帮我检查这台服务器当前的 CPU、内存、磁盘使用率，并给出简明结论。' },
  { label: '查看监听端口与服务', text: '帮我查看当前服务器正在监听哪些端口和对应进程。' },
  { label: '分析当前目录文件', text: '列出并解读当前目录下的主要配置文件和作用。' },
  { label: '排查最近报错日志', text: '帮我排查最近的系统或 Web 服务报错日志，看看有没有异常。' },
]

const QUICK_PROMPTS_EN = [
  { label: 'Check CPU, Memory & Disk', text: 'Check CPU, memory, and disk usage on this server and give a concise summary.' },
  { label: 'Inspect Listening Ports', text: 'List all listening network ports and their corresponding processes.' },
  { label: 'Analyze Current Directory', text: 'List and explain the key configuration files in the current directory.' },
  { label: 'Diagnose Recent Error Logs', text: 'Check recent system or web service error logs for anomalies.' },
]

const EFFORT_EN: Record<string, string> = {
  auto: 'Default', off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max',
}
const effortText = (effort: string | undefined, loc?: import('../core/i18n').Locale) =>
  loc === 'en-US' ? (EFFORT_EN[effort ?? 'auto'] ?? 'Default') : effortLabel(effort as import('../core/llm-types').ReasoningEffort)

function InfinityMark() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 12c-2-2.7-4-4-6-4a4 4 0 0 0 0 8c2 0 4-1.3 6-4zm0 0c2 2.7 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.3-6 4z"/>
  </svg>
}

function OptionSlider<T extends string|number>({name,value,options,disabled,title,fullSpan,infinityValue,onChange}:{
  name:string;value:T;options:readonly {value:T;label:string}[];disabled:boolean;title:string;fullSpan?:boolean;infinityValue?:T;onChange:(next:T)=>void
}){
  const index=Math.max(0,options.findIndex(o=>o.value===value))
  const last=Math.max(1,options.length-1)
  const percent=index/last*100+'%'
  const isInf=value===0
  const isMaxed=isInf || (options.length>2 && index===last)
  const isHot=isMaxed || (options.length>3 && index>=last-1)
  return <label className={'agent-field agent-range'+(fullSpan?' full-span':'')+(isHot?' hot':'')} title={title}>
    <span>{name}<strong>{options[index]?.label}</strong></span>
    <span className="effort-row">
      <span className={'effort-track'+(isMaxed?' maxed':'')}>
        <span aria-hidden="true" className="effort-rail">
          <i className="effort-fill" style={{width:percent}}/>
          {options.map((option,i)=><i className={'effort-tick'+(i<=index?' filled':'')} key={option.value} style={{left:i/last*100+'%'}}/>)}
          <i className="effort-thumb" style={{left:percent}}>
            {isInf ? <><span className="sr-only">∞</span><InfinityMark/></> : null}
          </i>
        </span>
        <input type="range" min={0} max={last} step={1} aria-label={name} aria-valuetext={options[index]?.label}
          value={index} disabled={disabled||options.length<=1} onChange={e=>{const next=options[+e.target.value];if(next)onChange(next.value)}}/>
      </span>
      {infinityValue !== undefined && (
        <button type="button" className={'effort-inf-btn'+(isInf?' on':'')} disabled={disabled}
          aria-label={isInf ? uiText('关闭无限轮次') : uiText('切换为无限轮次')} aria-pressed={isInf}
          title={isInf ? uiText('当前：不限轮次（点击切回 40 轮）') : uiText('一键切换为不限轮次')}
          onClick={e => { e.preventDefault(); onChange(isInf ? (options.find(o => o.value === 40)?.value ?? options[Math.min(4, last)].value) : infinityValue) }}>
          <InfinityMark/>
        </button>
      )}
    </span>
  </label>
}

function OptionSelect<T extends string | number>({name, value, options, disabled, title, onChange}: {
  name: string
  value: T
  options: readonly {value: T; label: string}[]
  disabled: boolean
  title: string
  onChange: (value: T) => void
}) {
  return <label className="agent-field" title={title}>
    <span>{name}</span>
    <span className="agent-select">
      <select aria-label={name} value={value} disabled={disabled} onChange={e => {
        const option = options[e.currentTarget.selectedIndex]
        if (option) onChange(option.value)
      }}>
        {options.map(o => <option value={o.value} key={o.value}>{o.label}</option>)}
      </select>
      <ChevronDown size={13} aria-hidden="true"/>
    </span>
  </label>
}

function CommandTimeout({ ws }: UI) {
  const options: readonly number[] = AGENT_COMMAND_TIMEOUT_OPTIONS
  const value = ws.agentCommandTimeout
  const loc = ws.prefs.locale
  const [draft, setDraft] = useState<string | null>(null)
  const title = uiText('单条命令的等待时间，可选 ') + options.join('、') + uiText(' 秒。超时后远端命令可能仍在执行。')
  const apply = (n: number) => {
    if (options.includes(n) && !ws.chatRunning) ws.setAgentCommandTimeout(n)
    setDraft(null)
  }
  const step = (offset: number) => apply(options[options.indexOf(value) + offset] ?? value)
  return <div className="agent-field" title={title}>
    <label htmlFor="command-timeout">{t(loc, 'ai.timeout')}</label>
    <div className="timeout-field">
      <input id="command-timeout" type="number" aria-label={uiText('命令超时')} disabled={ws.chatRunning}
        min={options[0]} max={options.at(-1)} value={draft ?? value}
        aria-invalid={draft !== null && !options.includes(Number(draft))}
        onChange={e => {
          const next = e.currentTarget.value
          setDraft(next)
          if (options.includes(Number(next))) ws.setAgentCommandTimeout(Number(next))
        }}
        onBlur={() => {
          if (draft !== null && !options.includes(Number(draft))) ws.notify(uiText('命令超时可选 ') + options.join('、') + uiText(' 秒，已保留原值'))
          setDraft(null)
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            step(e.key === 'ArrowUp' ? 1 : -1)
          }
        }}/>
      <span>{t(loc, 'ai.seconds')}</span>
      <div className="timeout-steps">
        <button type="button" aria-label={uiText('增加超时')} disabled={ws.chatRunning || value === options.at(-1)} onClick={()=>step(1)}><ChevronUp size={12}/></button>
        <button type="button" aria-label={uiText('减少超时')} disabled={ws.chatRunning || value === options[0]} onClick={()=>step(-1)}><ChevronDown size={12}/></button>
      </div>
    </div>
  </div>
}

function StepCard({ ws, step }: UI & { step: AgentStepRecord }) {
  const [open, setOpen] = useState(false)
  const hasOutput = Boolean(step.output?.trim())
  const undo=step.undo
  const fsUndo=step.fsUndo
  const [restoring,setRestoring]=useState(false)
  const restoreFs=()=>{
    const s=ws.active
    if (!s || s.id!==fsUndo?.sessionId || !fsUndo || ws.chatRunning || restoring) return
    const desc = fsUndo.op === 'mkdir'
      ? uiText('删除空目录 {0}', fsUndo.path)
      : fsUndo.op === 'rename'
        ? uiText('将 {0} 改回 {1}', fsUndo.target, fsUndo.path)
        : uiText('将 {0} 权限恢复为 {1}', fsUndo.path, fsUndo.previousMode?.toString(8).padStart(3, '0'))
    ws.show({
      type: 'confirm', title: uiText('撤销 SFTP 变更？'), danger: true, confirm: uiText('确认撤销'),
      message: uiText('{0} · {1}。若目标已被其他操作修改，将中止撤销。', s.host.name, desc),
      action: async () => {
        if (ws.active !== s || s.state !== 'connected' || ws.chatRunning || step.fsUndo !== fsUndo) throw new Error(uiText('会话或任务已变化'))
        setRestoring(true)
        try {
          const msg = await sessionFsUndos(s).undo(fsUndo.key, a => s.change(a))
          delete step.fsUndo
          step.output = msg
          ws.update()
          ws.notify(msg)
        } finally { setRestoring(false) }
      },
    })
  }
  const restore=()=>{
    const s=ws.active
    if (!s || s.id!==undo?.sessionId || !undo || ws.chatRunning || restoring) return
    ws.show({type:'confirm',title:uiText('还原修改前的文件？'),danger:true,confirm:uiText('一键还原'),
      message:s.host.name+' · '+(undo.created?uiText('删除本次新建的文件 '):uiText('恢复修改前的版本 '))+undo.path+uiText('。如有其他修改，将停止撤销。'),
      action:async()=>{
        if (ws.active!==s || s.state!=='connected' || ws.chatRunning || step.undo!==undo) throw new Error(uiText('会话或任务已变化'))
        setRestoring(true)
        try {
          await ws.restoreAiBackup(undo.key)
          delete step.undo
          step.output=uiText('已由用户撤销 ')+undo.path
          ws.update()
        } finally {setRestoring(false)}
      }})
  }
  return (
    <div className={'agent-step ' + step.state}>
      <div className="agent-step-head">
        <span className="agent-step-icon">
          {step.state === 'running' ? (
            <LoaderCircle size={13} className="spin" />
          ) : step.state === 'awaiting' ? (
            <ShieldAlert size={13} />
          ) : step.state === 'done' ? (
            <Check size={13} />
          ) : (
            <X size={13} />
          )}
        </span>
        <button
          type="button"
          className="agent-step-toggle"
          disabled={!hasOutput}
          onClick={() => hasOutput && setOpen(!open)}
        >
          <strong>{step.label}</strong>
          <code>{step.detail}</code>
          {step.durationMs !== undefined && <small>{step.durationMs}ms</small>}
          {hasOutput && (open ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}
        </button>
      </div>

      {step.state === 'awaiting' && (
        <div className="agent-step-confirm">
          <ApprovalCard
            model={{
              source: 'ai',
              hostName: step.hostName || ws.active?.host.name || '',
              hostUser: ws.active?.host.user,
              hostAddress: ws.active?.host.address,
              production: step.production || ws.active?.host.production,
              action: step.detail,
              risk: step.risk,
              reason: step.reason || uiText('该操作可能更改状态或具有一定风险，是否允许执行？'),
              preview: step.preview?.patch,
              created: step.preview?.created,
              canFill: step.call.name === 'run_command' || step.call.name === 'send_terminal_input',
            }}
            onReject={() => ws.resolveStepConfirm(step.id, false)}
            onCopy={() => void ws.copy(step.detail)}
            onFill={() => ws.fillStepCommand(step)}
            onExecute={() => ws.resolveStepConfirm(step.id, true)}
          />
          {step.preview && <span>{uiText('仅保留本次连接最近 8 次修改的内存快照。')}</span>}
        </div>
      )}

      {undo && <button className="link agent-undo" type="button" onClick={restore}
        disabled={ws.chatRunning || restoring || ws.activeId!==undo.sessionId || ws.active?.state!=='connected'}
        title={uiText('仅原连接最近 8 次文件修改可撤销')}>{restoring?uiText('正在撤销…'):uiText('一键还原')}</button>}
      {fsUndo && <button className="link agent-undo" type="button" onClick={restoreFs}
        disabled={ws.chatRunning || restoring || ws.activeId!==fsUndo.sessionId || ws.active?.state!=='connected'}
        title={uiText('仅原连接最近 8 次 SFTP 目录/重命名/权限变更可撤销')}>{restoring?uiText('正在撤销…'):t(ws.prefs.locale,'ai.undoFs')}</button>}
      {open && hasOutput && <pre className="agent-step-out">{step.output}</pre>}
    </div>
  )
}

export function AiAssistant({ ws }: UI) {
  const [draft, setDraft] = useState('')
  const [attachments, setAttachments] = useState<LlmAttachment[]>([])
  const attachInput = useRef<HTMLInputElement>(null)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [usageOpen, setUsageOpen] = useState(false)
  const [memorySearch,queryMemory]=useState('')
  const editMemory=(item?:{id:string;text:string;kind:string})=>{
    const session=ws.active,model=ws.activeModel,provider=ws.currentProvider
    ws.show({type:'prompt',title:item?uiText('编辑当前范围记忆'):uiText('新增当前范围记忆'),initial:item?.text??'',placeholder:uiText('非敏感经验，最多 600 字'),confirm:uiText('保存记忆'),action:text=>{
      if(ws.active!==session||ws.currentProvider!==provider||ws.activeModel!==model)throw Error(uiText('记忆范围已变化'))
      if(!text.trim()||text.length>600)throw Error(uiText('请输入 1 到 600 字'))
      queryMemory('')
      ws.saveMemory({id:item?.id,kind:item?.kind??'lesson',text})
    }})
  }
  const [memoryFilter, setMemoryFilter] = useState<'all' | AiMemoryKind>('all')
  const [suggestIdx, setSuggestIdx] = useState(0)
  const [justFinished, setJustFinished] = useState(false)
  const wasRunningRef = useRef(false)
  const [collapsed, setCollapsed] = useState(true)
  const [permOpen, setPermOpen] = useState(false)
  const [autoNotice, setAutoNotice] = useState(false)
  const prevPermRef = useRef(ws.agentPermission)
  const dialsRef = useRef<HTMLDivElement>(null)
  const dialsBtnRef = useRef<HTMLButtonElement>(null)
  const permRef = useRef<HTMLDivElement>(null)
  const permBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (ws.agentPermission === 'auto' && prevPermRef.current !== 'auto') {
      setAutoNotice(true)
      const timer = window.setTimeout(() => setAutoNotice(false), 8000)
      prevPermRef.current = ws.agentPermission
      return () => window.clearTimeout(timer)
    }
    if (ws.agentPermission !== 'auto') setAutoNotice(false)
    prevPermRef.current = ws.agentPermission
  }, [ws.agentPermission])

  useEffect(() => {
    if (collapsed && !permOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (!collapsed && !dialsRef.current?.contains(target) && !dialsBtnRef.current?.contains(target)) {
        setCollapsed(true)
      }
      if (permOpen && !permRef.current?.contains(target) && !permBtnRef.current?.contains(target)) {
        setPermOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCollapsed(true)
        setPermOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [collapsed, permOpen])

  const toggleDials = () => {
    setPermOpen(false)
    setCollapsed(c => !c)
  }
  const scrollRef = useRef<HTMLDivElement>(null)
  const provider = ws.currentProvider
  const activeSession = ws.active
  const loc = ws.prefs.locale
  const en = loc === 'en-US'
  const lastTurn = ws.chatTurns.at(-1)
  const lastBotText = [...ws.chatTurns].reverse().find(t => t.role === 'assistant' && t.content)?.content
  const lastUserText = [...ws.chatTurns].reverse().find(t => t.role === 'user')?.content
  const awaitingStep = Boolean(lastTurn?.steps?.some(step => step.state === 'awaiting'))
  const suggestions = useMemo(
    () => buildContextualSuggestions({
      connected: Boolean(activeSession && activeSession.state === 'connected'),
      hostName: activeSession?.host.name,
      path: activeSession?.path,
      lastUserText,
      lastBotText,
      locale: loc,
    }),
    [activeSession, activeSession?.state, activeSession?.path, lastUserText, lastBotText, loc],
  )
  const inlineGhost = useMemo(
    () => (provider && !ws.chatRunning ? resolveInlineGhost(draft, suggestions, suggestIdx) : null),
    [provider, ws.chatRunning, draft, suggestions, suggestIdx],
  )
  useEffect(() => {
    if (wasRunningRef.current && !ws.chatRunning && lastTurn?.role === 'assistant' && !lastTurn.error) {
      setJustFinished(true)
      const timer = window.setTimeout(() => setJustFinished(false), 1500)
      wasRunningRef.current = ws.chatRunning
      return () => window.clearTimeout(timer)
    }
    wasRunningRef.current = ws.chatRunning
  }, [ws.chatRunning, lastTurn])
  const orbMood: GorkMood = ws.chatRunning
    ? (awaitingStep ? 'awaiting' : 'thinking')
    : lastTurn?.error ? 'error'
    : justFinished ? 'happy'
    : draft.trim().length > 0 ? 'typing'
    : 'idle'
  const question=ws.pendingQuestion
  const input=useRef<HTMLTextAreaElement>(null)
  useEffect(()=>{
    if(!question)return
    ws.pendingQuestion=''
    setMemoryOpen(false)
    setDraft(question)
    ws.update()
    requestAnimationFrame(()=>input.current?.focus())
  },[question,ws])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = memoryOpen ? 0 : el.scrollHeight
  }, [ws.chatTurns, ws.chatRunning, memoryOpen])

  useEffect(() => {
    const el = scrollRef.current
    if (el && !memoryOpen && !collapsed && ws.chatRunning) el.scrollTop = el.scrollHeight
  }, [collapsed, memoryOpen, ws.chatRunning])

  const send = () => {
    const text = draft.trim()
    if ((!text && !attachments.length) || ws.chatRunning) return
    if (!provider) {
      ws.show({ type: 'provider', initialMode: 'preset' })
      return
    }
    setCollapsed(true)
    setPermOpen(false)
    const nextAttach = attachments.length ? [...attachments] : undefined
    setDraft('')
    setAttachments([])
    void ws.sendChatMessage(text, nextAttach)
  }

  const pickAttachments = async (files: FileList | null) => {
    if (!files?.length) return
    const next: LlmAttachment[] = []
    for (const file of Array.from(files)) {
      if (attachments.length + next.length >= MAX_ATTACHMENTS_PER_MESSAGE) {
        ws.notify(uiText('单条消息最多附加 {0} 个文件', MAX_ATTACHMENTS_PER_MESSAGE), 'info')
        break
      }
      try {
        if (/^image\/(png|jpeg|webp)$/i.test(file.type)) {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result || ''))
            reader.onerror = () => reject(new Error(uiText('读取图片失败')))
            reader.readAsDataURL(file)
          })
          next.push(prepareImageAttachment({ name: file.name, mimeType: file.type.toLowerCase(), size: file.size, dataUrl }))
        } else {
          const text = await file.text()
          next.push(prepareTextAttachment({ name: file.name, mimeType: file.type || 'text/plain', size: file.size, text }, ws.aiStatus.token))
        }
      } catch (e) {
        ws.notify(e instanceof Error ? e.message : String(e), 'error')
      }
    }
    if (next.length) setAttachments(cur => [...cur, ...next].slice(0, MAX_ATTACHMENTS_PER_MESSAGE))
  }

  const openModelMenu = (target: Element) => {
    const items = ws.providers.flatMap((p, idx) =>
      p.models.map((m, mIdx) => ({
        label: `${p.name} · ${m}`,
        active: p.id === provider?.id && m === ws.activeModel,
        separate: idx > 0 && mIdx === 0,
        run: () => ws.selectModel(p.id, m),
      })),
    )
    ws.openMenu(below(target), [
      ...items,
      ...(provider
        ? [
            {
              label: uiText('编辑 {0}', provider.name),
              icon: Pencil,
              separate: items.length > 0,
              run: () => ws.show({ type: 'provider', provider }),
            },
          ]
        : []),
      {
        label: uiText('添加模型提供商…'),
        icon: Plus,
        separate: !provider && items.length > 0,
        run: () => ws.show({ type: 'provider', initialMode: 'preset' }),
      },
      {
        label: uiText('外部 MCP / HTTP 接口…'),
        icon: Plug,
        run: () => ws.show({ type: 'ai-bridge' }),
      },
    ])
  }

  const openThreadMenu = (target: Element) => {
    const active = ws.activeThread
    const items = ws.aiThreads.map(thread => ({
      label: `${thread.title === '新对话' ? uiText('新对话') : thread.title}${thread.hostName ? ' · ' + thread.hostName : ''}${thread.turns.length ? ` (${Math.ceil(thread.turns.length / 2)})` : ''}`,
      active: thread.id === active.id,
      run: () => { setMemoryOpen(false); ws.selectChatThread(thread.id) },
    }))
    ws.openMenu(below(target), [
      {
        label: uiText('新建对话'),
        icon: SquarePen,
        run: () => { setMemoryOpen(false); ws.newChatThread() },
      },
      ...(items.length ? [{ ...items[0], separate: true }, ...items.slice(1)] : []),
      ...(ws.aiThreads.length > 1
        ? [{
            label: uiText('删除当前对话'),
            icon: Trash2,
            danger: true,
            separate: true,
            run: () => ws.deleteChatThread(active.id),
          }]
        : []),
    ])
  }

  const visibleMemories = [...ws.aiMemories].filter(m=>m.text.toLowerCase().includes(memorySearch.toLowerCase()))
    .filter(m => memoryFilter === 'all' || m.kind === memoryFilter)
    .sort((a, b) => b.updatedAt - a.updatedAt)

  return (
    <div className="ai-copilot">
      <div className="ai-copilot-bar">
        <button
          type="button"
          className="model-selector"
          aria-label={uiText('选择大模型')}
          title={provider ? provider.name + ' · ' + ws.activeModel : uiText('接入大模型 API')}
          disabled={ws.chatRunning}
          onClick={e => openModelMenu(e.currentTarget)}
        >
          <span className="model-selector-label">
            {provider ? <><small>{provider.name}<span aria-hidden="true"> · </span></small><strong>{ws.activeModel}</strong></> : t(loc, 'ai.noProvider')}
          </span>
          <ChevronDown size={13} />
        </button>

        <Tool
          icon={SquarePen}
          size={14}
          label={t(ws.prefs.locale,'ai.newChat')}
          disabled={ws.chatRunning}
          onClick={() => { setMemoryOpen(false); setUsageOpen(false); ws.newChatThread() }}
        />
        <Tool
          icon={Plus}
          size={15}
          label={t(ws.prefs.locale,'ai.addProvider')}
          disabled={ws.chatRunning}
          onClick={() => ws.show({ type: 'provider', initialMode: 'preset' })}
        />
        <Tool
          icon={Plug}
          size={14}
          label={t(ws.prefs.locale,'ai.mcpBridge')}
          active={ws.aiStatus.running}
          onClick={() => ws.show({ type: 'ai-bridge' })}
        />
        <Tool
          icon={Brain}
          size={14}
          label={t(ws.prefs.locale,'ai.memory')}
          active={memoryOpen}
          onClick={() => { setUsageOpen(false); setMemoryOpen(open => !open) }}
        />
        <Tool
          icon={BarChart3}
          size={14}
          label={t(ws.prefs.locale,'ai.usage')}
          active={usageOpen}
          onClick={() => { setMemoryOpen(false); setUsageOpen(open => !open) }}
        />
        <Tool
          icon={ListChecks}
          size={14}
          label={t(ws.prefs.locale,'ai.runbook')}
          onClick={() => ws.show({ type: 'runbook' })}
        />
        {ws.chatTurns.length > 0 && (
          <Tool icon={Trash2} size={14} label={t(ws.prefs.locale,'ai.clearChat')} onClick={() => ws.clearChat()} />
        )}
      </div>

      <div className="ai-context-strip">
        <div className="ai-context-row">
          <button
            type="button"
            className="ai-thread-btn"
            aria-label={uiText('切换对话')}
            disabled={ws.chatRunning}
            onClick={e => openThreadMenu(e.currentTarget)}
            title={uiText('新建或切换历史对话')}
          >
            <History size={12} />
            <span>{en && ws.activeThread.title === '新对话' ? 'New Chat' : ws.activeThread.title}</span>
            {ws.aiThreads.length > 1 && <small>{ws.aiThreads.length}</small>}
            <ChevronDown size={11} />
          </button>
          <span className="ai-host-meta">
            {activeSession && activeSession.state === 'connected' ? (
              <>{t(loc, 'ai.linked')} <strong>{activeSession.host.name}</strong> · {activeSession.path}</>
            ) : (
              t(loc, 'ai.noHost')
            )}
          </span>
        </div>
      </div>

      {!memoryOpen && !usageOpen && ws.prefs.showOrb && (
        <GorkOrb
          mood={orbMood}
          reducedMotion={ws.prefs.reducedMotion}
          locale={loc}
          onPoke={() => {
            setSuggestIdx(i => i + 1)
            input.current?.focus()
          }}
        />
      )}

      {!memoryOpen && !usageOpen && ws.chatScopeChanged && <div className="ai-scope-note" role="status">{t(loc, 'ai.scopeChanged')}</div>}
      <div className="ai-chat-scroll" ref={scrollRef}>
        {usageOpen ? (() => {
          const summary = ws.aiUsageSummary
          const models = Object.entries(summary.byModel)
          const loc = ws.prefs.locale
          return <div className="ai-memory-panel" role="region" aria-label={uiText('AI 用量与成本统计')}>
            <div className="ai-memory-head">
              <strong>{t(loc,'ai.usage')}</strong>
              <div className="ai-memory-actions">
                {summary.requests > 0 && <button type="button" className="link" onClick={() => ws.clearAiUsage()}>{t(loc,'ai.usageReset')}</button>}
                <button type="button" className="link" onClick={() => setUsageOpen(false)}>{t(loc,'ai.backToChat')}</button>
              </div>
            </div>
            <p className="ai-memory-lead">{t(loc,'ai.usageLead')}</p>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, margin: '8px 0', fontSize: 12 }}>
              <div style={{ padding: 8, border: '1px solid var(--ui-line)', borderRadius: 8 }}>{t(loc,'ai.usageRequests')}：<strong>{summary.requests}</strong></div>
              <div style={{ padding: 8, border: '1px solid var(--ui-line)', borderRadius: 8 }}>{t(loc,'ai.usageCost')}：<strong>${summary.estimatedUsd.toFixed(4)}</strong></div>
              <div style={{ padding: 8, border: '1px solid var(--ui-line)', borderRadius: 8 }}>{t(loc,'ai.usageInput')}：<strong>{tokenLabel(summary.promptTokens)}</strong></div>
              <div style={{ padding: 8, border: '1px solid var(--ui-line)', borderRadius: 8 }}>{t(loc,'ai.usageOutput')}：<strong>{tokenLabel(summary.completionTokens)}</strong></div>
            </div>
            {models.length === 0 ? <p className="ai-memory-lead">{t(loc,'ai.usageEmpty')}</p> : models.map(([mName, m]) => (
              <div key={mName} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '6px 0', borderBottom: '1px solid var(--ui-line)' }}>
                <span><strong>{mName}</strong> ({m.requests})</span>
                <span>{tokenLabel(m.promptTokens + m.completionTokens)} · ${m.estimatedUsd.toFixed(4)}</span>
              </div>
            ))}
          </div>
        })() : memoryOpen ? (
          <div className="ai-memory-panel" role="region" aria-label={uiText('长期记忆')}>
            <div className="ai-memory-head">
              <strong>{t(ws.prefs.locale,'ai.memory')}{ws.aiMemories.length ? ` (${ws.aiMemories.length})` : ''}</strong>
              <div className="ai-memory-actions">
                {ws.aiMemories.length > 0 && (
                  <button
                    type="button"
                    className="link ai-memory-consolidate"
                    disabled={ws.memoryConsolidating || ws.chatRunning}
                    onClick={() => void ws.consolidateMemories()}
                    title={uiText('合并重复项并剔除无用闲聊记录')}
                  >
                    {ws.memoryConsolidating ? <LoaderCircle size={12} className="spin" /> : <Sparkles size={12} />}
                    <span>{ws.memoryConsolidating ? uiText('整理中…') : t(ws.prefs.locale,'ai.memoryConsolidate')}</span>
                  </button>
                )}
                <button type="button" className="link" onClick={() => setMemoryOpen(false)}>{t(ws.prefs.locale,'ai.backToChat')}</button>
              </div>
            </div>
            <p className="ai-memory-lead">{t(ws.prefs.locale,'ai.memoryLead')}</p>
            <div style={{ display: 'flex', gap: 10, marginBottom: 8 }}>
              <button type="button" className="link" onClick={() => {
                const text = ws.exportMemoriesText()
                const a = document.createElement('a')
                a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
                a.download = 'astrashell-memories.json'
                a.click()
                window.setTimeout(() => URL.revokeObjectURL(a.href), 15000)
                ws.notify(uiText('已导出当前作用域脱敏记忆 JSON'))
              }}><Download size={12}/> <span>{t(ws.prefs.locale,'ai.exportMemory')}</span></button>
              <button type="button" className="link" onClick={() => {
                const el = document.createElement('input')
                el.type = 'file'; el.accept = '.json,application/json'
                el.onchange = async () => {
                  const file = el.files?.[0]; if (!file) return
                  try { const n = ws.importMemoriesText(await file.text()); ws.notify(uiText('已导入 {0} 条记忆到当前作用域', n)) }
                  catch (e) { ws.notify(e instanceof Error ? e.message : String(e), 'error') }
                }
                el.click()
              }}><Upload size={12}/> <span>{t(ws.prefs.locale,'ai.importMemory')}</span></button>
            </div>
            {!!ws.unboundMemories.length && <details className="ai-reasoning">
              <summary>{uiText('待归属的旧记忆 ·')} {ws.unboundMemories.length} {uiText('条，仅本地可见')}</summary>
              {ws.unboundMemories.map(item=><p key={item.id}>{item.text} <button type="button" className="link" onClick={()=>ws.assignMemory(item.id)}>{uiText('用于当前主机和模型')}</button></p>)}
            </details>}
            {ws.aiMemories.length > 0 && (
              <div className="ai-memory-filters" role="group" aria-label={uiText('记忆分类筛选')}>
                <button
                  type="button"
                  className={memoryFilter === 'all' ? 'active' : ''}
                  onClick={() => setMemoryFilter('all')}
                >
                  {t(ws.prefs.locale,'ai.memoryAll')}
                </button>
                {MEMORY_KINDS.map(k => (
                  <button
                    key={k.value}
                    type="button"
                    className={memoryFilter === k.value ? 'active' : ''}
                    onClick={() => setMemoryFilter(k.value)}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
            )}
            <div className="ops-edit">
              {ws.aiMemories.length>0&&<input aria-label={uiText('搜索当前记忆')} value={memorySearch} placeholder={uiText('搜索当前记忆')} onChange={e=>queryMemory(e.target.value)}/>}
              <button className="small-button" onClick={()=>editMemory()}>{t(ws.prefs.locale,'ai.memoryAdd')}</button>
            </div>
            {ws.aiMemories.length === 0 ? (
              <p className="ai-memory-empty">{uiText('还没有长期记忆。仅在出现用户偏好、主机信息或运维经验时自动提炼保存。')}</p>
            ) : visibleMemories.length === 0 ? (
              <p className="ai-memory-empty">{uiText('当前分类下暂无记忆。')}</p>
            ) : (
              <ul className="ai-memory-list">
                {visibleMemories.map(m => (
                  <li key={m.id}>
                    <span className="ai-memory-kind">{MEMORY_KINDS.find(k => k.value === m.kind)?.label ?? uiText('记录')}</span>
                    <p>{m.text}</p>
                    <button className="link" onClick={()=>editMemory(m)}>{uiText('编辑')}</button>
                    <button type="button" className="ai-memory-del" aria-label={uiText('删除记忆：') + m.text} title={uiText('删除这条记忆')} onClick={() => ws.forgetMemory(m.id)}>
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : !provider ? (
          <div className="ai-onboarding agent-intro">
            <MessageSquare size={24} aria-hidden="true"/>
            <h3>{t(loc, 'ai.onboardingTitle')}</h3>
            <div className="agent-path">
              <button onClick={()=>ws.show({type:'ai-bridge'})}>{t(loc, 'ai.onboardingMcp')} <span>{t(loc, 'ai.onboardingMcpTag')}</span><ChevronRight size={14}/></button>
              <p>{t(loc, 'ai.onboardingMcpDesc')}</p>
            </div>
            <div className="agent-path">
              <button onClick={()=>ws.show({type:'provider',initialMode:'preset'})}>{t(loc, 'ai.onboardingDirect')} <ChevronRight size={14}/></button>
              <p>{t(loc, 'ai.onboardingDirectDesc')}</p>
              <button className="link" onClick={()=>ws.show({type:'provider',initialMode:'custom'})}>{t(loc, 'ai.onboardingCustom')}</button>
            </div>
          </div>
        ) : ws.chatTurns.length === 0 ? (
          <div className="ai-starters">
            <div className="starter-heading"><strong>{t(loc, 'ai.quickTitle')}</strong>
              <span>{ws.agentPermission === 'auto' ? t(loc, 'ai.permAuto') : ws.agentPermission === 'guarded' ? t(loc, 'ai.permGuarded') : t(loc, 'ai.permAsk')}</span>
            </div>
            <div className="ai-starter-list">
              {(en ? QUICK_PROMPTS_EN : QUICK_PROMPTS).map(item => (
                <button
                  key={item.label}
                  type="button"
                  className="ai-starter-btn"
                  onClick={() => void ws.sendChatMessage(item.text)}
                >
                  <span>{item.label}</span>
                  <ChevronRight size={13} />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="ai-turns">
            {ws.chatTurns.map(turn => {
              const dt = new Date(turn.time)
              const hhmm = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
              return turn.role === 'user' ? (
                <div key={turn.id} className="ai-msg ai-msg--user">
                  <div className="ai-msg-user-meta">
                    <strong>{ws.prefs.locale === 'en-US' ? 'You' : '你'}</strong>
                    <span>{hhmm}</span>
                  </div>
                  {turn.attachments && turn.attachments.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                      {turn.attachments.map(att => (
                        <span key={att.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, padding: '2px 7px', borderRadius: 6, background: 'var(--over)' }}>
                          {att.kind === 'image' ? <ImageIcon size={11}/> : <FileText size={11}/>}
                          <span>{att.name}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  {turn.content}
                </div>
              ) : (
                <div key={turn.id} className="ai-msg ai-msg--bot">
                  <div className="ai-msg-head">
                    <span className="ai-bot-badge" aria-hidden="true">
                      <svg width="11" height="11" viewBox="0 0 128 128" fill="none">
                        <path d="M28 92 62 33 96 92" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round"/>
                        <path d="M57 92H73" stroke="currentColor" strokeWidth="14" strokeLinecap="round"/>
                      </svg>
                    </span>
                    <strong>{en ? 'Astra Copilot' : 'AI 助手'}</strong>
                    <span className="ai-effort" title={uiText('本次请求的思考强度')}>{t(loc, 'ai.effortPrefix')} · {effortText(turn.effort, loc)}</span>
                  </div>
                  {Boolean(turn.rounds) || turn.context ? (
                    <div className="ai-turn-progress">
                      {Boolean(turn.rounds) && <span>{uiText('已用')} {turn.rounds}{turn.maxTurns ? '/' + turn.maxTurns : ''} {uiText('轮')}{turn.maxTurns ? '' : uiText(' · 不限')} · {turn.steps?.length ?? 0} {uiText('次工具调用')}</span>}
                      {Boolean(turn.rounds) && ((turn.maxTurns ?? 0) > 0) && <progress value={turn.rounds} max={turn.maxTurns} aria-label={uiText('已用工具轮数')} />}
                      {turn.usage && <span title={uiText('供应商返回用量的 ') + turn.usage.requests + uiText(' 次请求合计')}>
                        {uiText('输入')} {turn.usage.inputTokens ?? '—'} {uiText('· 输出')} {turn.usage.outputTokens ?? '—'} tokens
                      </span>}
                      {turn.context && (
                        <span className="ai-context-usage" title={uiText('估算值：系统提示 + 历史消息 + 工具定义 + 工具输出')}>
                          {uiText('上下文')} {tokenLabel(turn.context.used)}/{tokenLabel(turn.context.limit)}
                          {turn.context.dropped > 0 ? uiText(' · 省略较早 ') + turn.context.dropped + uiText(' 条') : ''}
                        </span>
                      )}
                      {ws.lastAiContext && (
                        <button type="button" className="link" onClick={() => ws.openAiContext()}>{uiText('查看本次发送内容')}</button>
                      )}
                    </div>
                  ) : null}
                  {turn.steps && turn.steps.length > 0 && (
                    <div className="agent-steps">
                      {turn.steps.map(step => (
                        <StepCard key={step.id} ws={ws} step={step} />
                      ))}
                    </div>
                  )}
                  {turn.reasoning && <details className="ai-reasoning"><summary>{uiText('模型返回的思考摘要 · 仅本次显示')}</summary><div>{turn.reasoning}</div></details>}
                  {turn.content && (turn === lastTurn && ws.chatRunning
                    ? <div className="ai-msg-text" aria-busy="true" style={{whiteSpace:'pre-wrap'}}>{turn.content}</div>
                    : <MarkdownReply locale={ws.prefs.locale} text={turn.content} ws={ws} available={turn.scope===ws.chatScope && !ws.chatRunning && ws.active?.state==='connected'} sessionId={ws.activeId}/>)}
                  {turn.error && <div className="ai-msg-error">{turn.error}</div>}
                  {turn.pausedAtLimit && turn === lastTurn && !ws.chatRunning && (
                    <div className="ai-resume">
                      <span>{ws.canContinueChat
                        ? uiText('已达本次工具轮数上限。需要更多操作时，可保留结果继续。')
                        : uiText('请切回原模型和已连接的原会话后继续。')}</span>
                      <button type="button" className="small-button primary" disabled={!ws.canContinueChat}
                        onClick={() => void ws.continueChat()}>{uiText('继续执行')}</button>
                    </div>
                  )}
                  {turn === lastTurn && !turn.content && !turn.error && ws.chatRunning && (
                    <div className="ai-thinking">
                      <LoaderCircle size={13} className="spin" />
                      <span>{turn.summarizing ? uiText('正在汇总已有结果…')
                        : turn.steps?.at(-1)?.state === 'awaiting' ? uiText('等待你确认操作…') : uiText('正在思考与检查…')}</span>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {(!memoryOpen || ws.chatRunning) && <div className="ai-dock">
        {provider && !memoryOpen && permOpen && (
          <div ref={permRef} className="ai-perm-popover" role="menu" aria-label={uiText('批准模式')}>
            <div className="ai-perm-head">{t(loc, 'ai.permTitle')}</div>
            {([
              { value: 'ask', title: t(loc, 'ai.permAsk'), desc: t(loc, 'ai.permAskDesc'), warn: false },
              { value: 'guarded', title: t(loc, 'ai.permGuarded'), desc: t(loc, 'ai.permGuardedDesc'), warn: false },
              { value: 'auto', title: t(loc, 'ai.permAuto'), desc: t(loc, 'ai.permAutoDesc'), warn: true },
            ] as const).map(opt => (
              <button key={opt.value} type="button" role="menuitemradio" aria-checked={ws.agentPermission === opt.value}
                disabled={ws.chatRunning}
                className={'ai-perm-opt' + (ws.agentPermission === opt.value ? ' active' : '') + (opt.warn ? ' warn' : '')}
                onClick={() => { ws.setAgentPermission(opt.value); setPermOpen(false) }}>
                <div><strong>{opt.title}</strong><span>{opt.desc}</span></div>
                {ws.agentPermission === opt.value && <Check size={14}/>}
              </button>
            ))}
          </div>
        )}

        {provider && !memoryOpen && (
          <section className="ai-settings" aria-label={uiText('助手设置')}>
            <div ref={dialsRef} className="ai-dials" id="agent-dials" hidden={collapsed} aria-label={uiText('运行选项')}>
              <div className="ai-dials-head">
                <div>
                  <strong>{t(loc, 'ai.dialsTitle')}</strong>
                  <small style={{ marginLeft: 8 }}>{ws.activeModel}</small>
                </div>
                <button type="button" className="ai-dials-reset" disabled={ws.chatRunning}
                  aria-label={uiText('重置运行选项')} title={uiText('恢复默认运行选项')}
                  onClick={() => {
                    ws.setReasoningEffort('auto')
                    ws.setAgentMaxTurns(40)
                    ws.setAgentContextTokens(0)
                    ws.setAgentCommandTimeout(45)
                  }}>
                  <RotateCcw size={13}/>
                </button>
              </div>
              <OptionSlider
                fullSpan
                name={t(loc, 'ai.effort')}
                title={uiText('按模型保存选择，可用档位取决于模型和网关。')}
                value={ws.reasoningEffort}
                options={effortOptions(provider, ws.activeModel).map(option => ({ value: option.value, label: effortText(option.value, loc) }))}
                disabled={ws.chatRunning}
                onChange={value => ws.setReasoningEffort(value)}
              />
              <OptionSlider
                fullSpan
                name={t(loc, 'ai.turns')}
                title={uiText('模型一次回复可调用多个工具，计作一轮。右侧 ∞ 可一键切换不限轮次。')}
                value={ws.agentMaxTurns}
                infinityValue={0}
                options={AGENT_TURN_OPTIONS.map(n => ({ value: n as number, label: n === 0 ? t(loc, 'ai.unlimited') : n + t(loc, 'ai.roundsSuffix') }))}
                disabled={ws.chatRunning}
                onChange={value => ws.setAgentMaxTurns(value)}
              />
              <OptionSelect
                name={t(loc, 'ai.context')}
                title={uiText('每次请求最多携带的上下文长度（估算 token）。超出时优先省略较早的对话，最近一轮不会丢。')}
                value={ws.agentContextTokens}
                options={AGENT_CONTEXT_OPTIONS.map(option => ({
                  value: option.value as number,
                  label: (option.value === 0 ? t(loc, 'ai.autoPrefix') : '') + tokenLabel(resolveContextWindow(option.value, ws.activeModel)),
                }))}
                disabled={ws.chatRunning}
                onChange={value => ws.setAgentContextTokens(value)}
              />
              <CommandTimeout ws={ws}/>
              <OptionSelect
                name={t(loc, 'ai.permission')}
                title={uiText('内置 AI 的全局执行权限。高危命令和写入仍会请求确认。')}
                value={ws.agentPermission}
                options={[
                  { value: 'ask', label: t(loc, 'ai.permAsk') },
                  { value: 'guarded', label: t(loc, 'ai.permGuarded') },
                  { value: 'auto', label: t(loc, 'ai.permAuto') },
                ]}
                disabled={ws.chatRunning}
                onChange={value => ws.setAgentPermission(value)}
              />
              <div className="agent-field agent-switch" title={uiText('开启后可委派独立任务。仅自动执行模式下子智能体可执行命令与写入。')}>
                <span>{t(loc, 'ai.multiAgent')}</span>
                <div><span>{ws.agentMultiAgent ? t(loc, 'ai.enabled') : t(loc, 'ai.off')}</span>
                  <Switch label={uiText('多智能体协调')} disabled={ws.chatRunning} on={ws.agentMultiAgent} toggle={value => ws.setAgentMultiAgent(value)}/>
                </div>
              </div>
            </div>
          </section>
        )}

        {provider && ws.agentPermission === 'auto' && autoNotice && (!memoryOpen || ws.chatRunning) && (
          <div className="ai-guard-banner" role="status">
            <ShieldAlert size={13} aria-hidden="true" />
            <span>{t(loc, 'ai.autoBanner')}</span>
            <button type="button" className="link" disabled={ws.chatRunning} onClick={() => ws.setAgentPermission('ask')}>{t(loc, 'ai.backToAsk')}</button>
            <button type="button" className="link" aria-label={t(loc, 'action.close')} onClick={() => setAutoNotice(false)}><X size={12}/></button>
          </div>
        )}

        {provider && !memoryOpen && !ws.chatRunning && ws.chatTurns.length > 0 && suggestions.length > 0 && (
          <div className="ai-followups" aria-label={uiText('建议提问')}>
            {suggestions.slice(0, 2).map((item, i) => (
              <button
                key={item}
                type="button"
                className="ai-followup-chip"
                title={uiText('点击填入输入框（或直接按 Tab 采纳首条建议）')}
                onClick={() => { setDraft(item); setSuggestIdx(i); input.current?.focus() }}
              >
                <span>{item}</span>
                {i === 0 && <kbd>Tab</kbd>}
              </button>
            ))}
          </div>
        )}

        {attachments.length > 0 && (
          <div role="region" aria-label={uiText('已选附件')} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '0 2px' }}>
            {attachments.map(att => (
              <span key={att.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, padding: '3px 8px', border: '1px solid var(--ui-line)', borderRadius: 999, background: 'var(--bg)' }}>
                {att.kind === 'image' ? <ImageIcon size={11}/> : <FileText size={11}/>}
                <span>{att.name}</span>
                <button type="button" className="link" aria-label={uiText('移除附件 ') + att.name} onClick={() => setAttachments(cur => cur.filter(x => x.id !== att.id))}>
                  <X size={11}/>
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="ai-composer">
          <input hidden ref={attachInput} type="file" multiple accept="image/png,image/jpeg,image/webp,.log,.txt,.json,.yaml,.yml,.conf,.ini,.toml,.md,.sh,.csv"
            onChange={e => { void pickAttachments(e.currentTarget.files); e.currentTarget.value = '' }}/>
          <div className="ai-composer-field">
            {inlineGhost && (
              <div className="ai-ghost-layer" aria-hidden="true">
                <span className="ai-ghost-typed">{draft}</span>
                <span className="ai-ghost-suffix">{inlineGhost.suffix}</span>
                <kbd className="ai-ghost-tab">Tab</kbd>
              </div>
            )}
            <textarea
              rows={2} ref={input}
              aria-label={uiText('向 AI 助手提问')}
              placeholder={provider ? (inlineGhost ? '' : t(loc, 'ai.placeholder')) : t(loc, 'ai.placeholderNoProvider')}
              value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Tab' && !e.shiftKey && inlineGhost && !ws.chatRunning) {
                  e.preventDefault()
                  setDraft(inlineGhost.full)
                  return
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send()
                }
              }}
            />
          </div>
          <div className="ai-composer-bar">
            <button type="button" className="ai-attach-btn" aria-label={t(loc, 'ai.attach')} title={t(loc, 'ai.attach')}
              disabled={ws.chatRunning || attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE}
              onClick={() => attachInput.current?.click()}>
              <Paperclip size={13}/>
            </button>
            {provider && !memoryOpen && (
              <button ref={permBtnRef} type="button" className={'ai-pill-btn' + (permOpen ? ' active' : '') + (ws.agentPermission === 'auto' ? ' warn' : '')}
                aria-haspopup="menu" aria-expanded={permOpen} disabled={ws.chatRunning}
                onClick={() => { if (!collapsed) setCollapsed(true); setPermOpen(o => !o) }}>
                <Shield size={12}/>
                <span>{({ ask: t(loc, 'ai.permAsk'), guarded: t(loc, 'ai.permGuarded'), auto: t(loc, 'ai.permAuto') })[ws.agentPermission]}</span>
              </button>
            )}
            {provider && !memoryOpen && (
              <button ref={dialsBtnRef} type="button" className="ai-pill-btn dial-toggle" aria-expanded={!collapsed} aria-controls="agent-dials"
                aria-label={uiText('运行选项')} onClick={toggleDials}>
                <SlidersHorizontal size={12}/>
                <span>{effortText(ws.reasoningEffort, loc)} · {ws.agentMaxTurns ? ws.agentMaxTurns + t(loc, 'ai.roundsSuffix') : '∞'}</span>
              </button>
            )}
            {ws.chatRunning ? (
              <button type="button" className="ai-send-btn stop" aria-label={uiText('停止生成')} onClick={() => ws.stopChat()}>
                <Square size={11} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                className="ai-send-btn"
                aria-label={uiText('发送消息')}
                disabled={!draft.trim() && !attachments.length}
                onClick={send}
              >
                <ArrowUp size={15} />
              </button>
            )}
          </div>
        </div>
      </div>}
    </div>
  )
}
