import type { RefObject } from 'react'
import { ArrowUp, Check, FileText, Image as ImageIcon, Paperclip, RotateCcw, Shield, ShieldAlert, SlidersHorizontal, Square, X } from 'lucide-react'
import { t } from '../../core/i18n'
import { uiText } from '../../core/ui-text'
import { MAX_ATTACHMENTS_PER_MESSAGE } from '../../core/ai-attachments'
import { AGENT_CONTEXT_OPTIONS, AGENT_TURN_OPTIONS, resolveContextWindow } from '../../core/ai-agent'
import { effortOptions } from '../../core/reasoning'
import type { LlmAttachment, LlmProviderConfig } from '../../core/llm-types'
import { Switch, type UI } from '../common'
import { CommandTimeout, effortText, OptionSelect, OptionSlider, tokenLabel } from './AiControls'

export interface AiDockProps extends UI {
  provider?: LlmProviderConfig
  memoryOpen: boolean
  collapsed: boolean
  permOpen: boolean
  autoNotice: boolean
  draft: string
  attachments: LlmAttachment[]
  suggestions: string[]
  inlineGhost: { suffix: string; full: string } | null
  inputRef: RefObject<HTMLTextAreaElement | null>
  attachInputRef: RefObject<HTMLInputElement | null>
  dialsRef: RefObject<HTMLDivElement | null>
  dialsBtnRef: RefObject<HTMLButtonElement | null>
  permRef: RefObject<HTMLDivElement | null>
  permBtnRef: RefObject<HTMLButtonElement | null>
  onDraft: (next: string) => void
  onSelectSuggestion: (text: string, idx: number) => void
  onPickAttachments: (files: FileList | null) => Promise<void>
  onRemoveAttachment: (id: string) => void
  onToggleDials: () => void
  onTogglePerm: () => void
  onClosePerm: () => void
  onDismissAutoNotice: () => void
  onSend: () => void
}

export function AiDock({
  ws, provider, memoryOpen, collapsed, permOpen, autoNotice, draft, attachments, suggestions, inlineGhost,
  inputRef, attachInputRef, dialsRef, dialsBtnRef, permRef, permBtnRef,
  onDraft, onSelectSuggestion, onPickAttachments, onRemoveAttachment,
  onToggleDials, onTogglePerm, onClosePerm, onDismissAutoNotice, onSend,
}: AiDockProps) {
  const loc = ws.prefs.locale

  return (
    <div className="ai-dock">
      {provider && !memoryOpen && permOpen && (
        <div ref={permRef} className="ai-perm-popover" role="menu" aria-label={uiText('ai.approvalMode')}>
          <div className="ai-perm-head">{t(loc, 'ai.permTitle')}</div>
          {([
            { value: 'ask', title: t(loc, 'ai.permAsk'), desc: t(loc, 'ai.permAskDesc'), warn: false },
            { value: 'guarded', title: t(loc, 'ai.permGuarded'), desc: t(loc, 'ai.permGuardedDesc'), warn: false },
            { value: 'auto', title: t(loc, 'ai.permAuto'), desc: t(loc, 'ai.permAutoDesc'), warn: true },
          ] as const).map(opt => (
            <button
              key={opt.value} type="button" role="menuitemradio" aria-checked={ws.agentPermission === opt.value}
              disabled={ws.chatRunning}
              className={'ai-perm-opt' + (ws.agentPermission === opt.value ? ' active' : '') + (opt.warn ? ' warn' : '')}
              onClick={() => { ws.setAgentPermission(opt.value); onClosePerm() }}
            >
              <div><strong>{opt.title}</strong><span>{opt.desc}</span></div>
              {ws.agentPermission === opt.value && <Check size={14} />}
            </button>
          ))}
        </div>
      )}

      {provider && !memoryOpen && (
        <section className="ai-settings" aria-label={uiText('ai.assistantSettings')}>
          <div ref={dialsRef} className="ai-dials" id="agent-dials" hidden={collapsed} aria-label={uiText('ai.runOptions')}>
            <div className="ai-dials-head">
              <div>
                <strong>{t(loc, 'ai.dialsTitle')}</strong>
                <small style={{ marginLeft: 8 }}>{ws.activeModel}</small>
              </div>
              <button
                type="button" className="ai-dials-reset" disabled={ws.chatRunning}
                aria-label={uiText('ai.resetRunOptions')} title={uiText('ai.restoreDefaultRunOptions')}
                onClick={() => {
                  ws.setReasoningEffort('auto')
                  ws.setAgentMaxTurns(40)
                  ws.setAgentContextTokens(0)
                  ws.setAgentCommandTimeout(45)
                }}
              >
                <RotateCcw size={13} />
              </button>
            </div>
            <OptionSlider
              fullSpan
              name={t(loc, 'ai.effort')}
              title={uiText('ai.savedPerModelAvailableLevelsDependOn')}
              value={ws.reasoningEffort}
              options={effortOptions(provider, ws.activeModel).map(option => ({ value: option.value, label: effortText(option.value, loc) }))}
              disabled={ws.chatRunning}
              onChange={value => ws.setReasoningEffort(value)}
            />
            <OptionSlider
              fullSpan
              name={t(loc, 'ai.turns')}
              title={uiText('ai.aReplyCanCallSeveralToolsIn')}
              value={ws.agentMaxTurns}
              infinityValue={0}
              options={AGENT_TURN_OPTIONS.map(n => ({ value: n as number, label: n === 0 ? t(loc, 'ai.unlimited') : n + t(loc, 'ai.roundsSuffix') }))}
              disabled={ws.chatRunning}
              onChange={value => ws.setAgentMaxTurns(value)}
            />
            <OptionSelect
              name={t(loc, 'ai.context')}
              title={uiText('ai.maximumEstimatedTokensPerRequestOlderMessages')}
              value={ws.agentContextTokens}
              options={AGENT_CONTEXT_OPTIONS.map(option => ({
                value: option.value as number,
                label: (option.value === 0 ? t(loc, 'ai.autoPrefix') : '') + tokenLabel(resolveContextWindow(option.value, ws.activeModel)),
              }))}
              disabled={ws.chatRunning}
              onChange={value => ws.setAgentContextTokens(value)}
            />
            <CommandTimeout ws={ws} />
            <OptionSelect
              name={t(loc, 'ai.permission')}
              title={uiText('ai.permissionsForTheBuiltInAssistantHigh')}
              value={ws.agentPermission}
              options={[
                { value: 'ask', label: t(loc, 'ai.permAsk') },
                { value: 'guarded', label: t(loc, 'ai.permGuarded') },
                { value: 'auto', label: t(loc, 'ai.permAuto') },
              ]}
              disabled={ws.chatRunning}
              onChange={value => ws.setAgentPermission(value)}
            />
            <div className="agent-field agent-switch" title={uiText('ai.allowDelegationOfIndependentTasksSubagentsCan')}>
              <span>{t(loc, 'ai.multiAgent')}</span>
              <div>
                <span>{ws.agentMultiAgent ? t(loc, 'ai.enabled') : t(loc, 'ai.off')}</span>
                <Switch label={uiText('ai.coordinateAgents')} disabled={ws.chatRunning} on={ws.agentMultiAgent} toggle={value => ws.setAgentMultiAgent(value)} />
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
          <button type="button" className="link" aria-label={t(loc, 'action.close')} onClick={onDismissAutoNotice}><X size={12} /></button>
        </div>
      )}

      {provider && !memoryOpen && !ws.chatRunning && ws.chatTurns.length > 0 && suggestions.length > 0 && (
        <div className="ai-followups" aria-label={uiText('ai.suggestedQuestions')}>
          {suggestions.slice(0, 2).map((item, i) => (
            <button
              key={item}
              type="button"
              className="ai-followup-chip"
              title={uiText('ai.clickToInsertOrPressTabTo')}
              onClick={() => onSelectSuggestion(item, i)}
            >
              <span>{item}</span>
              {i === 0 && <kbd>Tab</kbd>}
            </button>
          ))}
        </div>
      )}

      {attachments.length > 0 && (
        <div role="region" aria-label={uiText('ai.selectedAttachments')} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '0 2px' }}>
          {attachments.map(att => (
            <span key={att.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, padding: '3px 8px', border: '1px solid var(--ui-line)', borderRadius: 999, background: 'var(--bg)' }}>
              {att.kind === 'image' ? <ImageIcon size={11} /> : <FileText size={11} />}
              <span>{att.name}</span>
              <button type="button" className="link" aria-label={uiText('ai.removeAttachment') + att.name} onClick={() => onRemoveAttachment(att.id)}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="ai-composer">
        <input
          hidden ref={attachInputRef} type="file" multiple accept="image/png,image/jpeg,image/webp,.log,.txt,.json,.yaml,.yml,.conf,.ini,.toml,.md,.sh,.csv"
          onChange={e => { void onPickAttachments(e.currentTarget.files); e.currentTarget.value = '' }}
        />
        <div className="ai-composer-field">
          {inlineGhost && (
            <div className="ai-ghost-layer" aria-hidden="true">
              <span className="ai-ghost-typed">{draft}</span>
              <span className="ai-ghost-suffix">{inlineGhost.suffix}</span>
              <kbd className="ai-ghost-tab">Tab</kbd>
            </div>
          )}
          <textarea
            rows={2} ref={inputRef}
            aria-label={uiText('ai.askTheAiAssistant')}
            placeholder={provider ? (inlineGhost ? '' : t(loc, 'ai.placeholder')) : t(loc, 'ai.placeholderNoProvider')}
            value={draft}
            onChange={e => onDraft(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Tab' && !e.shiftKey && inlineGhost && !ws.chatRunning) {
                e.preventDefault()
                onDraft(inlineGhost.full)
                return
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                onSend()
              }
            }}
          />
        </div>
        <div className="ai-composer-bar">
          <button
            type="button" className="ai-attach-btn" aria-label={t(loc, 'ai.attach')} title={t(loc, 'ai.attach')}
            disabled={ws.chatRunning || attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE}
            onClick={() => attachInputRef.current?.click()}
          >
            <Paperclip size={13} />
          </button>
          {provider && !memoryOpen && (
            <button
              ref={permBtnRef} type="button" className={'ai-pill-btn' + (permOpen ? ' active' : '') + (ws.agentPermission === 'auto' ? ' warn' : '')}
              aria-haspopup="menu" aria-expanded={permOpen} disabled={ws.chatRunning}
              onClick={onTogglePerm}
            >
              <Shield size={12} />
              <span>{({ ask: t(loc, 'ai.permAsk'), guarded: t(loc, 'ai.permGuarded'), auto: t(loc, 'ai.permAuto') })[ws.agentPermission]}</span>
            </button>
          )}
          {provider && !memoryOpen && (
            <button
              ref={dialsBtnRef} type="button" className="ai-pill-btn dial-toggle" aria-expanded={!collapsed} aria-controls="agent-dials"
              aria-label={uiText('ai.runOptions')} onClick={onToggleDials}
            >
              <SlidersHorizontal size={12} />
              <span>{effortText(ws.reasoningEffort, loc)} · {ws.agentMaxTurns ? ws.agentMaxTurns + t(loc, 'ai.roundsSuffix') : '∞'}</span>
            </button>
          )}
          {ws.chatRunning ? (
            <button type="button" className="ai-send-btn stop" aria-label={uiText('ai.stopGenerating')} onClick={() => ws.stopChat()}>
              <Square size={11} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              className="ai-send-btn"
              aria-label={uiText('ai.sendMessage')}
              disabled={!draft.trim() && !attachments.length}
              onClick={onSend}
            >
              <ArrowUp size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
