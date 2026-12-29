import { ChevronRight, FileText, Image as ImageIcon, LoaderCircle, MessageSquare } from 'lucide-react'
import { t } from '../../core/i18n'
import { uiText } from '../../core/ui-text'
import type { LlmProviderConfig } from '../../core/llm-types'
import { sessionFsUndos } from '../../core/ai-edits'
import { MarkdownReply } from '../MarkdownReply'
import type { UI } from '../common'
import { effortText, QUICK_PROMPTS, QUICK_PROMPTS_EN, tokenLabel } from './AiControls'
import { StepCard } from './AiStepCard'

export function AiThreadView({
  ws, provider, getFsUndos = sessionFsUndos,
}: UI & { provider?: LlmProviderConfig; getFsUndos?: typeof sessionFsUndos }) {
  const loc = ws.prefs.locale
  const en = loc === 'en-US'
  const lastTurn = ws.chatTurns.at(-1)

  if (!provider) {
    return (
      <div className="ai-onboarding agent-intro">
        <MessageSquare size={24} aria-hidden="true" />
        <h3>{t(loc, 'ai.onboardingTitle')}</h3>
        <div className="agent-path">
          <button onClick={() => ws.show({ type: 'ai-bridge' })}>{t(loc, 'ai.onboardingMcp')} <span>{t(loc, 'ai.onboardingMcpTag')}</span><ChevronRight size={14} /></button>
          <p>{t(loc, 'ai.onboardingMcpDesc')}</p>
        </div>
        <div className="agent-path">
          <button onClick={() => ws.show({ type: 'provider', initialMode: 'preset' })}>{t(loc, 'ai.onboardingDirect')} <ChevronRight size={14} /></button>
          <p>{t(loc, 'ai.onboardingDirectDesc')}</p>
          <button className="link" onClick={() => ws.show({ type: 'provider', initialMode: 'custom' })}>{t(loc, 'ai.onboardingCustom')}</button>
        </div>
      </div>
    )
  }

  if (ws.chatTurns.length === 0) {
    return (
      <div className="ai-starters">
        <div className="starter-heading">
          <strong>{t(loc, 'ai.quickTitle')}</strong>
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
    )
  }

  return (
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
                    {att.kind === 'image' ? <ImageIcon size={11} /> : <FileText size={11} />}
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
                  <path d="M28 92 62 33 96 92" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M57 92H73" stroke="currentColor" strokeWidth="14" strokeLinecap="round" />
                </svg>
              </span>
              <strong>{en ? 'Astra Copilot' : 'AI 助手'}</strong>
              <span className="ai-effort" title={uiText('ai.reasoningEffortForThisRequest')}>{t(loc, 'ai.effortPrefix')} · {effortText(turn.effort, loc)}</span>
            </div>
            {Boolean(turn.rounds) || turn.context ? (
              <div className="ai-turn-progress">
                {Boolean(turn.rounds) && <span>{uiText('ai.used')} {turn.rounds}{turn.maxTurns ? '/' + turn.maxTurns : ''} {uiText('ai.turns2')}{turn.maxTurns ? '' : uiText('ai.unlimited2')} · {turn.steps?.length ?? 0} {uiText('ai.toolCalls')}</span>}
                {Boolean(turn.rounds) && ((turn.maxTurns ?? 0) > 0) && <progress value={turn.rounds} max={turn.maxTurns} aria-label={uiText('ai.toolTurnsUsed')} />}
                {turn.usage && <span title={uiText('ai.usageReportedByTheProviderFor') + turn.usage.requests + uiText('ai.requests')}>
                  {uiText('ai.input')} {turn.usage.inputTokens ?? '—'} {uiText('ai.output')} {turn.usage.outputTokens ?? '—'} tokens
                </span>}
                {turn.context && (
                  <span className="ai-context-usage" title={uiText('ai.estimateIncludesTheSystemPromptMessageHistory')}>
                    {uiText('ai.context2')} {tokenLabel(turn.context.used)}/{tokenLabel(turn.context.limit)}
                    {turn.context.dropped > 0 ? uiText('ai.skipped') + turn.context.dropped + uiText('ai.earlierMessages') : ''}
                  </span>
                )}
                {ws.lastAiContext && (
                  <button type="button" className="link" onClick={() => ws.openAiContext()}>{uiText('error.reviewWhatWillBeSent')}</button>
                )}
              </div>
            ) : null}
            {turn.steps && turn.steps.length > 0 && (
              <div className="agent-steps">
                {turn.steps.map(step => (
                  <StepCard key={step.id} ws={ws} step={step} getFsUndos={getFsUndos} />
                ))}
              </div>
            )}
            {turn.reasoning && <details className="ai-reasoning"><summary>{uiText('ai.reasoningSummaryFromTheModelShownOnce')}</summary><div>{turn.reasoning}</div></details>}
            {turn.content && (turn === lastTurn && ws.chatRunning
              ? <div className="ai-msg-text" aria-busy="true" style={{ whiteSpace: 'pre-wrap' }}>{turn.content}</div>
              : <MarkdownReply locale={ws.prefs.locale} text={turn.content} ws={ws} available={turn.scope === ws.chatScope && !ws.chatRunning && ws.active?.state === 'connected'} sessionId={ws.activeId} />)}
            {turn.error && <div className="ai-msg-error">{turn.error}</div>}
            {turn.pausedAtLimit && turn === lastTurn && !ws.chatRunning && (
              <div className="ai-resume">
                <span>{ws.canContinueChat
                  ? uiText('ai.toolTurnLimitReachedYouCanContinue')
                  : uiText('ai.switchBackToTheOriginalModelAnd')}</span>
                <button
                  type="button" className="small-button primary" disabled={!ws.canContinueChat}
                  onClick={() => void ws.continueChat()}
                >{uiText('ai.continue')}</button>
              </div>
            )}
            {turn === lastTurn && !turn.content && !turn.error && ws.chatRunning && (
              <div className="ai-thinking">
                <LoaderCircle size={13} className="spin" />
                <span>{turn.summarizing ? uiText('ai.summarizingResults')
                  : turn.steps?.at(-1)?.state === 'awaiting' ? uiText('ai.waitingForApproval') : uiText('ai.thinkingAndChecking')}</span>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
