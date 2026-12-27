import { uiText } from '../core/ui-text'
import { useState } from 'react'
import { Download, ListChecks, Play, Plus, ShieldAlert, Trash2, Upload } from 'lucide-react'
import {
  parseRunbookJson, serializeRunbook, validateRunbook,
  type FleetRunReport, type OpsRunbook, type RunbookStep,
} from '../core/ai-runbook'
import { t } from '../core/i18n'
import { errorMessage, id } from '../core/shared'
import type { Sheet } from '../core/workspace'
import { Frame } from './DialogFrame'
import { Spinner, type UI } from './common'

const DEFAULT_RUNBOOK: OpsRunbook = {
  id: 'health-check',
  get name() { return uiText('runbook.fleetHealthCheckReadOnly') },
  get description() { return uiText('runbook.checkUptimeLoadAndRootDiskUsage') },
  canaryCount: 1,
  stopOnCanaryFailure: true,
  steps: [
    { id: 's1', get title() { return uiText('runbook.checkUptimeAndLoad') }, command: 'uptime', timeoutMs: 10000 },
    { id: 's2', get title() { return uiText('runbook.checkDiskUsage') }, command: 'df -h /', timeoutMs: 10000 },
  ],
}

interface PendingApproval {
  hostName: string
  production?: boolean
  stepTitle: string
  command: string
  risk: string
  reason: string
  resolve: (approved: boolean) => void
}

export function RunbookDialog({ ws, sheet }: UI & { sheet: Extract<Sheet, { type: 'runbook' }> }) {
  const sessions = ws.connected.filter(s => !s.isLocal)
  const initial = sheet.initial ?? DEFAULT_RUNBOOK
  const [name, setName] = useState(initial.name)
  const [canaryCount, setCanaryCount] = useState(initial.canaryCount ?? 1)
  const [stopOnFail, setStopOnFail] = useState(initial.stopOnCanaryFailure !== false)
  const [steps, setSteps] = useState<RunbookStep[]>(initial.steps)
  const [selectedIds, setSelectedIds] = useState<string[]>(() => sessions.map(s => s.id))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [report, setReport] = useState<FleetRunReport | null>(null)
  const [approval, setApproval] = useState<PendingApproval | null>(null)

  const toggleHost = (sid: string) => {
    setSelectedIds(cur => cur.includes(sid) ? cur.filter(x => x !== sid) : [...cur, sid])
  }

  const updateStep = (index: number, patch: Partial<RunbookStep>) => {
    setSteps(cur => cur.map((s, i) => i === index ? { ...s, ...patch } : s))
  }

  const buildRunbook = (): OpsRunbook => validateRunbook({
    id: initial.id || id(),
    name: name.trim(),
    canaryCount,
    stopOnCanaryFailure: stopOnFail,
    steps,
  }, ws.aiStatus.token)

  const handleExport = () => {
    try {
      const json = serializeRunbook(buildRunbook(), ws.aiStatus.token)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      a.download = 'astrashell-runbook.json'
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 15000)
      ws.notify(uiText('runbook.runbookExportedAsJson'))
    } catch (e) { setError(errorMessage(e)) }
  }

  const handleImport = () => {
    const el = document.createElement('input')
    el.type = 'file'
    el.accept = '.json,application/json'
    el.onchange = async () => {
      const file = el.files?.[0]
      if (!file) return
      try {
        const parsed = parseRunbookJson(await file.text(), ws.aiStatus.token)
        setName(parsed.name)
        setCanaryCount(parsed.canaryCount ?? 1)
        setStopOnFail(parsed.stopOnCanaryFailure !== false)
        setSteps(parsed.steps)
        setError('')
        ws.notify(uiText('runbook.loadedRunbook') + parsed.name)
      } catch (e) { setError(errorMessage(e)) }
    }
    el.click()
  }

  const run = async () => {
    if (busy) return
    setError(''); setReport(null)
    let clean: OpsRunbook
    try { clean = buildRunbook() } catch (e) { setError(errorMessage(e)); return }
    if (!selectedIds.length) { setError(uiText('runbook.selectAtLeastOneConnectedHost')); return }
    setBusy(true)
    try {
      const result = await ws.runFleetRunbook(clean, selectedIds, req => new Promise<boolean>(resolve => {
        setApproval({
          hostName: req.target.hostName,
          production: req.target.production,
          stepTitle: req.step.title,
          command: req.step.command,
          risk: req.risk,
          reason: req.reason,
          resolve: ok => { setApproval(null); resolve(ok) },
        })
      }))
      setReport(result)
    } catch (e) { setError(errorMessage(e)) }
    finally { setBusy(false); setApproval(null) }
  }

  const installedSkills = ws.activeExtensionRunbooks
  const loc = ws.prefs.locale

  return <Frame ws={ws} title={t(loc, 'runbook.title')} icon={ListChecks} className="fleet" busy={busy}>
    <div className="form-body" style={{ display: 'flex', flexDirection: 'column', gap: 12, maxHeight: '72vh', overflow: 'auto' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input aria-label={uiText('runbook.runbookName')} style={{ flex: '1 1 200px' }} value={name} disabled={busy} onChange={e => setName(e.target.value)} placeholder={uiText('runbook.runbookName')}/>
        <label style={{ fontSize: 12 }}>{t(loc, 'runbook.canary')} <input aria-label={uiText('runbook.canaryHosts')} type="number" min={0} max={10} style={{ width: 54 }} value={canaryCount} disabled={busy} onChange={e => setCanaryCount(Number(e.target.value))}/></label>
        <label style={{ fontSize: 12 }}><input type="checkbox" checked={stopOnFail} disabled={busy} onChange={e => setStopOnFail(e.target.checked)}/> {t(loc, 'runbook.stopOnFail')}</label>
        <button type="button" className="small-button" disabled={busy} onClick={handleImport}><Upload size={13}/>{t(loc, 'runbook.import')}</button>
        <button type="button" className="small-button" disabled={busy} onClick={handleExport}><Download size={13}/>{t(loc, 'runbook.export')}</button>
      </div>

      {installedSkills.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
        <span>Skill：</span>
        {installedSkills.map(rb => <button key={rb.id} type="button" className="small-button" disabled={busy} onClick={() => {
          setName(rb.name); setSteps(rb.steps); setCanaryCount(rb.canaryCount ?? 1); setStopOnFail(rb.stopOnCanaryFailure !== false)
        }}>{rb.name}</button>)}
      </div>}

      <div>
        <strong style={{ fontSize: 12 }}>{t(loc, 'runbook.targets')} ({selectedIds.length}/{sessions.length})</strong>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
          {!sessions.length && <span style={{ fontSize: 12, opacity: 0.7 }}>{t(loc, 'runbook.noTargets')}</span>}
          {sessions.map(s => <label key={s.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, padding: '3px 8px', border: '1px solid var(--ui-line)', borderRadius: 6 }}>
            <input type="checkbox" disabled={busy} checked={selectedIds.includes(s.id)} onChange={() => toggleHost(s.id)}/>
            <span>{s.host.name}</span>
            {s.host.production && <em className="prod-tag">{t(loc, 'sidebar.prodTag')}</em>}
          </label>)}
        </div>
      </div>

      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <strong style={{ fontSize: 12 }}>{t(loc, 'runbook.stepsTitle')}</strong>
          <button type="button" className="small-button" disabled={busy || steps.length >= 20} onClick={() => setSteps(cur => [...cur, { id: id(), title: uiText('runbook.newStep'), command: 'uname -a', timeoutMs: 10000 }])}>
            <Plus size={13}/>{t(loc, 'runbook.addStep')}
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {steps.map((step, i) => <div key={step.id} style={{ display: 'grid', gridTemplateColumns: '140px 1fr auto', gap: 6, alignItems: 'center' }}>
            <input aria-label={uiText('runbook.stepP0Title', i + 1)} value={step.title} disabled={busy} onChange={e => updateStep(i, { title: e.target.value })} placeholder={uiText('runbook.stepName')}/>
            <input aria-label={uiText('runbook.stepP0Command', i + 1)} value={step.command} disabled={busy} spellCheck={false} onChange={e => updateStep(i, { command: e.target.value })} placeholder={uiText('runbook.enterACommandEGUptime')}/>
            <button type="button" className="link danger-text" aria-label={uiText('runbook.deleteStepP0', i + 1)} disabled={busy || steps.length <= 1} onClick={() => setSteps(cur => cur.filter((_, idx) => idx !== i))}>
              <Trash2 size={14}/>
            </button>
          </div>)}
        </div>
      </div>

      {approval && <div role="alert" style={{ padding: 10, border: '1px solid var(--warn)', borderRadius: 8, background: 'color-mix(in srgb, var(--warn) 10%, transparent)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
          <ShieldAlert size={15}/> {approval.hostName} · {approval.stepTitle}
        </div>
        <p style={{ margin: '4px 0', fontSize: 12 }}>{approval.reason}</p>
        <pre style={{ margin: '4px 0 8px', fontSize: 12, whiteSpace: 'pre-wrap' }}>{approval.command}</pre>
        <div className="button-group">
          <button type="button" className="secondary small-button" onClick={() => approval.resolve(false)}>{t(loc, 'runbook.reject')}</button>
          <button type="button" className="primary small-button" onClick={() => approval.resolve(true)}>{t(loc, 'runbook.approve')}</button>
        </div>
      </div>}

      {error && <p className="danger-text" role="alert" style={{ margin: 0 }}>{error}</p>}

      {report && <div role="region" aria-label={uiText('runbook.batchReport')} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <strong style={{ fontSize: 12 }}>
          {report.hosts.length} · {report.abortedAfterCanary ? t(loc, 'runbook.aborted') : t(loc, 'runbook.completed')} ({report.finishedAt - report.startedAt} ms)
        </strong>
        {report.hosts.map(h => <div key={h.target.sessionId} style={{ padding: 8, border: '1px solid var(--ui-line)', borderRadius: 8, fontSize: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
            <strong>{h.target.hostName} <small style={{ opacity: 0.7 }}>[{h.batch}]</small></strong>
            <span>{h.status}</span>
          </div>
          {h.steps.map(st => <div key={st.stepId} style={{ marginTop: 4 }}>
            <code>{st.command}</code> — <span>{st.status}</span>
            {st.output && <pre style={{ margin: '3px 0 0', maxHeight: 90, overflow: 'auto', opacity: 0.85 }}>{st.output}</pre>}
          </div>)}
        </div>)}
      </div>}
    </div>
    <footer className="dialog-actions">
      <button type="button" className="secondary" disabled={busy} onClick={() => ws.dismiss()}>{t(loc, 'action.close')}</button>
      <button type="button" className="primary" disabled={busy || !selectedIds.length} onClick={() => void run()}>
        {busy ? <Spinner/> : <Play size={14}/>} {t(loc, 'runbook.run')}
      </button>
    </footer>
  </Frame>
}
