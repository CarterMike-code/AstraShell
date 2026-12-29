import { uiText } from '../core/ui-text'
import { AlertOctagon, AlertTriangle, Copy, History, Play, ShieldAlert, SquareTerminal, Trash2 } from 'lucide-react'
import type { AiRiskLevel, ApprovalRecoverability } from '../core/ai-types'

export interface ApprovalCardModel {
  source: 'ai' | 'mcp' | 'user'
  clientName?: string
  hostName: string
  hostUser?: string
  hostAddress?: string
  production?: boolean
  action: string
  risk: AiRiskLevel
  reason: string
  recoverability?: ApprovalRecoverability
  preview?: string
  created?: boolean
  canFill?: boolean
}

export function ApprovalCard({
  model, busy, onExecute, onFill, onCopy, onReject,
}: {
  model: ApprovalCardModel
  busy?: boolean
  onExecute: () => void
  onFill?: () => void
  onCopy: () => void
  onReject: () => void
}) {
  const riskLabel = model.risk === 'danger' ? uiText('error.highRisk') : model.risk === 'caution' ? uiText('error.needsReview') : uiText('error.readOnly')
  const sourceLabel = model.source === 'mcp'
    ? (model.clientName ? uiText('approval.sourceMcpNamed', model.clientName) : uiText('error.mcpClient'))
    : model.source === 'user'
      ? uiText('undo.userApprovalSource')
      : uiText('error.builtInAi')
  const recoverability: ApprovalRecoverability = model.recoverability ?? 'irreversible'
  const irreversible = recoverability === 'irreversible'
  const recoverabilityLabel = recoverability === 'snapshot'
    ? uiText('approval.recoverableSnapshot')
    : recoverability === 'trash'
      ? uiText('approval.recoverableTrash')
      : uiText('approval.irreversible')
  const envLabel = model.production ? uiText('approval.hostEnvProduction') : uiText('approval.hostEnvStandard')
  const target = [model.hostName, model.hostUser && model.hostAddress ? model.hostUser + '@' + model.hostAddress : model.hostAddress]
    .filter(Boolean).join(' · ')
  return (
    <section
      className={'approval-card ' + model.risk + (model.production ? ' production' : '') + (irreversible ? ' irreversible' : '')}
      aria-label={uiText('error.actionApprovalCard')}
    >
      <header className="approval-card-head">
        <ShieldAlert size={15} aria-hidden="true" />
        <strong>{uiText('error.reviewThisAction')}</strong>
        <span className={'approval-risk ' + model.risk}>{riskLabel}</span>
        {model.production && <em className="prod-tag">{uiText('chrome.prod')}</em>}
        <span className="approval-source">{sourceLabel}</span>
      </header>
      <dl className="approval-meta">
        <div>
          <dt>{uiText('relay.destinationHost')}</dt>
          <dd className="approval-host-cell">
            <span>{target}</span>
            <span className={'approval-env ' + (model.production ? 'production' : 'standard')}>{envLabel}</span>
          </dd>
        </div>
        <div>
          <dt>{uiText('approval.sourceLabel')}</dt>
          <dd>{sourceLabel}</dd>
        </div>
        <div>
          <dt>{uiText('approval.recoverabilityLabel')}</dt>
          <dd>
            <span className={'approval-recoverability ' + recoverability}>
              {recoverability === 'snapshot' ? <History size={12} aria-hidden="true" /> : recoverability === 'trash' ? <Trash2 size={12} aria-hidden="true" /> : <AlertOctagon size={12} aria-hidden="true" />}
              <span>{recoverabilityLabel}</span>
            </span>
          </dd>
        </div>
        <div><dt>{uiText('error.whyThisWasFlagged')}</dt><dd>{model.reason}</dd></div>
      </dl>
      {model.production && (
        <div className="risk-banner danger">
          <AlertTriangle size={15} />
          <span>{uiText('runbook.productionHostManualApprovalRequired')}</span>
        </div>
      )}
      {irreversible && (
        <div className="risk-banner danger approval-irreversible-banner" role="alert">
          <AlertOctagon size={15} aria-hidden="true" />
          <span>{uiText('approval.irreversibleBanner')}</span>
        </div>
      )}
      {model.risk !== 'safe' && !model.production && !irreversible && (
        <div className={'risk-banner ' + model.risk}>
          <AlertTriangle size={15} />
          <span>{model.risk === 'danger' ? uiText('dialogs.highRisk') : uiText('dialogs.note')}{model.reason}</span>
        </div>
      )}
      <pre className="paste-preview approval-command" tabIndex={0}>{model.action}</pre>
      {model.preview && (
        <pre className="agent-patch" aria-label={uiText('ai.previewChanges')} tabIndex={0}>
          {model.preview.split('\n').map((line, i) =>
            <span key={i} className={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : ''}>{line + '\n'}</span>)}
        </pre>
      )}
      <div className="approval-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onReject}>{uiText('ai.deny')}</button>
        <button type="button" className="secondary" disabled={busy} onClick={onCopy}><Copy size={13} />{uiText('terminal.copy')}</button>
        {model.canFill && onFill && (
          <button type="button" className="secondary" disabled={busy} onClick={onFill}><SquareTerminal size={13} />{uiText('ai.insertIntoTerminal')}</button>
        )}
        <button type="button" className={model.risk === 'danger' || model.production || irreversible ? 'destructive' : 'primary'} disabled={busy} onClick={onExecute}>
          <Play size={13} />{uiText('error.run')}
        </button>
      </div>
    </section>
  )
}
