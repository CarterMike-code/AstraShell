import { useState } from 'react'
import { Fingerprint, RefreshCw, Server, TriangleAlert } from 'lucide-react'
import { target } from '../core/shared'
import { uiText } from '../core/ui-text'
import type { Session } from '../core/session'
import type { ReconnectReview } from '../core/types'
import { Spinner, type UI } from './common'

function ProductionReview({ request }: { request: ReconnectReview }) {
  const [answered, setAnswered] = useState(false)
  const decide = (approved: boolean) => {
    if (answered) return
    setAnswered(true)
    window.astra?.answerChallenge(request.id, approved)
  }
  return <div className="reconnect-review">
    <div role="alert">
      <strong>{uiText('terminal.reviewProduction')}</strong>
      <p>{uiText('terminal.reviewHint')} {request.runsStartup && uiText('terminal.runsStartup')}</p>
    </div>
    <div className="host-fingerprint">
      <Fingerprint size={15} aria-hidden="true"/>
      <span>{uiText('terminal.hostKey')}</span>
      <code dir="ltr">{request.fingerprint}</code>
    </div>
    <div className="host-review-actions">
      <button type="button" className="secondary" disabled={answered} onClick={() => decide(false)}>{uiText('terminal.cancelReconnect')}</button>
      <button type="button" className="destructive" disabled={answered} onClick={() => decide(true)}>{uiText('terminal.confirmProduction')}</button>
    </div>
  </div>
}

export function HostBanner({ ws, s }: UI & { s: Session }) {
  const review = s.reconnectReview
  const retry = s.reconnectingInfo
  const production = !!review || s.host.production === true
  const temporary = !ws.hosts.some(host => host.id === s.host.id)
  // Use the SSH destination, never a renamed tab, terminal output, or the active pane.
  const name = review?.hostName ?? s.host.name
  const endpoint = review?.target ?? s.host.user + '@' + target(s.host)
  const reconnected = s.state === 'connected' && s.reconnectedAt
  const Badge = production ? TriangleAlert : Server
  return <section className={'host-banner' + (production ? ' is-production' : '')}
    aria-label={uiText('terminal.identity')} onContextMenu={e => e.stopPropagation()}>
    <div className="host-banner-line">
      <span className="host-badge"><Badge size={15} aria-hidden="true"/>{production ? uiText('terminal.production') : 'SSH'}</span>
      <strong className="host-banner-name" title={name}><bdi>{name}</bdi></strong>
      <bdi className="host-endpoint" dir="ltr" title={endpoint}>{endpoint}</bdi>
      {ws.broadcastInput && ws.batchSelected.has(s.id) && <span className="host-broadcast">{uiText('cmd.broadcasting')}</span>}
      <span className={'host-connection-state ' + s.state} role="status">
        {review ? uiText('terminal.reviewRequired') :
          retry ? <><Spinner/>{uiText('terminal.retrying')}</> :
          s.state === 'connecting' ? <><Spinner/>{uiText('terminal.connecting')}</> :
          s.state === 'disconnected' ? uiText('chrome.disconnected') :
          reconnected ? <><RefreshCw size={13}/>{uiText('terminal.reconnected')} <time>{new Date(reconnected).toTimeString().slice(0, 8)}</time></> :
          uiText('chrome.connected')}
      </span>
    </div>
    {review ? <ProductionReview key={review.id} request={review}/> :
      retry ? <div className="host-banner-actions reconnecting">
        <span>{uiText('terminal.connectionLostRetryingIn')}{Math.round(retry.delayMs / 1000)} {uiText('terminal.sAttempt')} {retry.attempt} {uiText('terminal.text2')}</span>
        {retry.hop && <span>{uiText('error.failedHop')}{retry.hop}</span>}
        <button className="link" onClick={() => s.retryNow()}>{uiText('error.retryNow')}</button>
        <button className="link" onClick={() => s.disconnect()}>{uiText('terminal.stopRetrying')}</button>
      </div> :
      s.state === 'connecting' ? <div className="host-banner-actions">
        <button className="link" onClick={() => ws.close(s)}>{uiText('settings.cancel')}</button>
      </div> :
      temporary && s.state === 'connected' && <div className="host-banner-actions">
        <span>{uiText('terminal.temporaryConnection')}</span>
        <button className="link" onClick={() => {ws.setHost(s.host);ws.notify(uiText('terminal.savedAsHost'))}}>{uiText('terminal.saveAsHost')}</button>
      </div>}
  </section>
}
