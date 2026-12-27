import { uiText } from '../core/ui-text'
import { AlertTriangle, Copy, Play, ShieldAlert, SquareTerminal } from 'lucide-react'
import type { AiRiskLevel } from '../core/ai-types'

export interface ApprovalCardModel {
  source: 'ai' | 'mcp'
  hostName: string
  hostUser?: string
  hostAddress?: string
  production?: boolean
  action: string
  risk: AiRiskLevel
  reason: string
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
  const riskLabel = model.risk === 'danger' ? uiText('高危') : model.risk === 'caution' ? uiText('需确认') : uiText('只读')
  const sourceLabel = model.source === 'mcp' ? uiText('MCP 客户端') : uiText('内置 AI')
  const target = [model.hostName, model.hostUser && model.hostAddress ? model.hostUser + '@' + model.hostAddress : model.hostAddress]
    .filter(Boolean).join(' · ')
  return (
    <section className={'approval-card ' + model.risk + (model.production ? ' production' : '')} aria-label={uiText('操作审批卡片')}>
      <header className="approval-card-head">
        <ShieldAlert size={15} aria-hidden="true" />
        <strong>{uiText('请确认这项操作')}</strong>
        <span className={'approval-risk ' + model.risk}>{riskLabel}</span>
        {model.production && <em className="prod-tag">{uiText('生产')}</em>}
        <span className="approval-source">{sourceLabel}</span>
      </header>
      <dl className="approval-meta">
        <div><dt>{uiText('目标主机')}</dt><dd>{target}</dd></div>
        <div><dt>{uiText('风险原因')}</dt><dd>{model.reason}</dd></div>
      </dl>
      {model.production && (
        <div className="risk-banner danger">
          <AlertTriangle size={15} />
          <span>{uiText('目标为生产主机，需人工确认')}</span>
        </div>
      )}
      {model.risk !== 'safe' && !model.production && (
        <div className={'risk-banner ' + model.risk}>
          <AlertTriangle size={15} />
          <span>{model.risk === 'danger' ? uiText('高危提醒：') : uiText('操作提示：')}{model.reason}</span>
        </div>
      )}
      <pre className="paste-preview approval-command" tabIndex={0}>{model.action}</pre>
      {model.preview && (
        <pre className="agent-patch" aria-label={uiText('修改预览')} tabIndex={0}>
          {model.preview.split('\n').map((line, i) =>
            <span key={i} className={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : ''}>{line + '\n'}</span>)}
        </pre>
      )}
      <div className="approval-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onReject}>{uiText('拒绝')}</button>
        <button type="button" className="secondary" disabled={busy} onClick={onCopy}><Copy size={13} />{uiText('复制')}</button>
        {model.canFill && onFill && (
          <button type="button" className="secondary" disabled={busy} onClick={onFill}><SquareTerminal size={13} />{uiText('填入终端')}</button>
        )}
        <button type="button" className={model.risk === 'danger' || model.production ? 'destructive' : 'primary'} disabled={busy} onClick={onExecute}>
          <Play size={13} />{uiText('执行')}
        </button>
      </div>
    </section>
  )
}
