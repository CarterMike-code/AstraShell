import { useEffect, useMemo, useRef, useState } from 'react'
import { BarChart3, Brain, ChevronDown, History, ListChecks, Pencil, Plug, Plus, SquarePen, Trash2 } from 'lucide-react'
import { t } from '../core/i18n'
import { uiText } from '../core/ui-text'
import { sessionFsUndos } from '../core/ai-edits'
import { MAX_ATTACHMENTS_PER_MESSAGE, prepareImageAttachment, prepareTextAttachment } from '../core/ai-attachments'
import { below } from '../core/workspace'
import type { LlmAttachment } from '../core/llm-types'
import type { AiMemoryKind } from '../core/ai-memory'
import { buildContextualSuggestions, resolveInlineGhost } from '../core/ai-suggestions'
import { GorkOrb, type GorkMood } from './GorkOrb'
import { Tool, type UI } from './common'
import { AiDock } from './ai/AiDock'
import { AiMemoryPanel, AiUsagePanel } from './ai/AiPanels'
import { AiThreadView } from './ai/AiThreadView'

export function AiAssistant({ ws }: UI) {
  const [draft, setDraft] = useState('')
  const [attachments, setAttachments] = useState<LlmAttachment[]>([])
  const attachInput = useRef<HTMLInputElement>(null)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [usageOpen, setUsageOpen] = useState(false)
  const [memorySearch, queryMemory] = useState('')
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
  const scrollRef = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  const editMemory = (item?: { id: string; text: string; kind: string }) => {
    const session = ws.active, model = ws.activeModel, provider = ws.currentProvider
    ws.show({
      type: 'prompt',
      title: item ? uiText('ai.editMemoryInThisScope') : uiText('ai.addMemoryToThisScope'),
      initial: item?.text ?? '',
      placeholder: uiText('ai.nonSensitiveNotesUpTo600Characters'),
      confirm: uiText('ai.saveMemory'),
      action: text => {
        if (ws.active !== session || ws.currentProvider !== provider || ws.activeModel !== model) throw Error(uiText('ai.theMemoryScopeChanged'))
        if (!text.trim() || text.length > 600) throw Error(uiText('ai.enter1600Characters'))
        queryMemory('')
        ws.saveMemory({ id: item?.id, kind: item?.kind ?? 'lesson', text })
      },
    })
  }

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
      if (!collapsed && !dialsRef.current?.contains(target) && !dialsBtnRef.current?.contains(target)) setCollapsed(true)
      if (permOpen && !permRef.current?.contains(target) && !permBtnRef.current?.contains(target)) setPermOpen(false)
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

  const question = ws.pendingQuestion
  useEffect(() => {
    if (!question) return
    ws.pendingQuestion = ''
    setMemoryOpen(false)
    setDraft(question)
    ws.update()
    requestAnimationFrame(() => input.current?.focus())
  }, [question, ws])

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
        ws.notify(uiText('ai.attachUpToP0FilesPerMessage', MAX_ATTACHMENTS_PER_MESSAGE), 'info')
        break
      }
      try {
        if (/^image\/(png|jpeg|webp)$/i.test(file.type)) {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result || ''))
            reader.onerror = () => reject(new Error(uiText('settings.couldNotReadTheImage')))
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
        ? [{ label: uiText('ai.editP0', provider.name), icon: Pencil, separate: items.length > 0, run: () => ws.show({ type: 'provider', provider }) }]
        : []),
      { label: uiText('ai.addAModelProvider'), icon: Plus, separate: !provider && items.length > 0, run: () => ws.show({ type: 'provider', initialMode: 'preset' }) },
      { label: uiText('ai.externalMcpHttpApi'), icon: Plug, run: () => ws.show({ type: 'ai-bridge' }) },
    ])
  }

  const openThreadMenu = (target: Element) => {
    const active = ws.activeThread
    const items = ws.aiThreads.map(thread => ({
      label: `${thread.title === '新对话' ? uiText('workspace.newChat') : thread.title}${thread.hostName ? ' · ' + thread.hostName : ''}${thread.turns.length ? ` (${Math.ceil(thread.turns.length / 2)})` : ''}`,
      active: thread.id === active.id,
      run: () => { setMemoryOpen(false); ws.selectChatThread(thread.id) },
    }))
    ws.openMenu(below(target), [
      { label: uiText('ai.newChat2'), icon: SquarePen, run: () => { setMemoryOpen(false); ws.newChatThread() } },
      ...(items.length ? [{ ...items[0], separate: true }, ...items.slice(1)] : []),
      ...(ws.aiThreads.length > 1
        ? [{ label: uiText('ai.deleteCurrentChat'), icon: Trash2, danger: true, separate: true, run: () => ws.deleteChatThread(active.id) }]
        : []),
    ])
  }

  return (
    <div className="ai-copilot">
      <div className="ai-copilot-bar">
        <button
          type="button"
          className="model-selector"
          aria-label={uiText('ai.chooseAModel')}
          title={provider ? provider.name + ' · ' + ws.activeModel : uiText('palette.connectAModelApi')}
          disabled={ws.chatRunning}
          onClick={e => openModelMenu(e.currentTarget)}
        >
          <span className="model-selector-label">
            {provider ? <><small>{provider.name}<span aria-hidden="true"> · </span></small><strong>{ws.activeModel}</strong></> : t(loc, 'ai.noProvider')}
          </span>
          <ChevronDown size={13} />
        </button>

        <Tool icon={SquarePen} size={14} label={t(loc, 'ai.newChat')} disabled={ws.chatRunning} onClick={() => { setMemoryOpen(false); setUsageOpen(false); ws.newChatThread() }} />
        <Tool icon={Plus} size={15} label={t(loc, 'ai.addProvider')} disabled={ws.chatRunning} onClick={() => ws.show({ type: 'provider', initialMode: 'preset' })} />
        <Tool icon={Plug} size={14} label={t(loc, 'ai.mcpBridge')} active={ws.aiStatus.running} onClick={() => ws.show({ type: 'ai-bridge' })} />
        <Tool icon={Brain} size={14} label={t(loc, 'ai.memory')} active={memoryOpen} onClick={() => { setUsageOpen(false); setMemoryOpen(open => !open) }} />
        <Tool icon={BarChart3} size={14} label={t(loc, 'ai.usage')} active={usageOpen} onClick={() => { setMemoryOpen(false); setUsageOpen(open => !open) }} />
        <Tool icon={ListChecks} size={14} label={t(loc, 'ai.runbook')} onClick={() => ws.show({ type: 'runbook' })} />
        {ws.chatTurns.length > 0 && (
          <Tool icon={Trash2} size={14} label={t(loc, 'ai.clearChat')} onClick={() => ws.clearChat()} />
        )}
      </div>

      <div className="ai-context-strip">
        <div className="ai-context-row">
          <button
            type="button"
            className="ai-thread-btn"
            aria-label={uiText('ai.switchChats')}
            disabled={ws.chatRunning}
            onClick={e => openThreadMenu(e.currentTarget)}
            title={uiText('ai.startAChatOrOpenAPrevious')}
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
        {usageOpen ? (
          <AiUsagePanel ws={ws} onClose={() => setUsageOpen(false)} />
        ) : memoryOpen ? (
          <AiMemoryPanel
            ws={ws}
            memorySearch={memorySearch}
            memoryFilter={memoryFilter}
            onSearch={queryMemory}
            onFilter={setMemoryFilter}
            onEdit={editMemory}
            onClose={() => setMemoryOpen(false)}
          />
        ) : (
          <AiThreadView ws={ws} provider={provider} getFsUndos={sessionFsUndos} />
        )}
      </div>

      {(!memoryOpen || ws.chatRunning) && (
        <AiDock
          ws={ws}
          provider={provider}
          memoryOpen={memoryOpen}
          collapsed={collapsed}
          permOpen={permOpen}
          autoNotice={autoNotice}
          draft={draft}
          attachments={attachments}
          suggestions={suggestions}
          inlineGhost={inlineGhost}
          inputRef={input}
          attachInputRef={attachInput}
          dialsRef={dialsRef}
          dialsBtnRef={dialsBtnRef}
          permRef={permRef}
          permBtnRef={permBtnRef}
          onDraft={setDraft}
          onSelectSuggestion={(text, idx) => { setDraft(text); setSuggestIdx(idx); input.current?.focus() }}
          onPickAttachments={pickAttachments}
          onRemoveAttachment={id => setAttachments(cur => cur.filter(x => x.id !== id))}
          onToggleDials={() => { setPermOpen(false); setCollapsed(c => !c) }}
          onTogglePerm={() => { if (!collapsed) setCollapsed(true); setPermOpen(o => !o) }}
          onClosePerm={() => setPermOpen(false)}
          onDismissAutoNotice={() => setAutoNotice(false)}
          onSend={send}
        />
      )}
    </div>
  )
}
