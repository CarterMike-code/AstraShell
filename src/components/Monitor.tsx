import { uiText } from '../core/ui-text'
import { lazy, Suspense, memo, useState } from 'react'
import type { CSSProperties, MouseEvent } from 'react'
import {
  Activity, ArrowDown, ArrowLeftRight, ArrowUp, ChevronDown, Copy, Cpu, HardDrive, Layers, LayoutDashboard, ListOrdered, MemoryStick,
  Network, Pause, Play, RefreshCw, Settings2, ShieldAlert, ShieldCheck, Terminal, X,
} from 'lucide-react'
import { assessHealth } from '../core/beginner'
import { CHART_SAMPLES, type Session } from '../core/session'
import { below } from '../core/workspace'
import { clamp, formatBytes, two, uptime } from '../core/shared'
import type { Metrics } from '../core/types'
const AiAssistant=lazy(async()=>({default:(await import('./AiAssistant')).AiAssistant}))
import { t } from '../core/i18n'
import { Empty, Spinner, Tool, type UI } from './common'

const W = 252, H = 62
type Series = 'cpu' | 'memory' | 'rx' | 'tx' | 'diskRead' | 'diskWrite'
type ChartKind = 'cpu' | 'memory' | 'network' | 'diskio'

const graphValue = (m: Metrics, key: Series, iface = ''): number => {
  if (key === 'memory') return (m.memory / m.memoryTotal) * 100
  if (key === 'diskRead') return m.diskRead ?? 0
  if (key === 'diskWrite') return m.diskWrite ?? 0
  if (iface && (key === 'rx' || key === 'tx')) return m.interfaces?.[iface]?.[key] ?? 0
  return m[key]
}

const seriesColor = (key: Series) =>
  key === 'diskRead' ? 'var(--rx)' : key === 'diskWrite' ? 'var(--tx)' : 'var(--' + key + ')'

function sampleX(index: number, total: number, span: number) {
  const step = W / Math.max(1, span - 1)
  return W - (total - 1 - index) * step
}
function sampleY(val: number, max: number) {
  return H - clamp(val / max, 0, 1) * (H - 5) - 1
}

function line(data: Metrics[], key: Series, max: number, span: number, iface = '') {
  let result = ''
  let previous = 0
  let firstX = W
  let lastX = W
  const step = W / Math.max(1, span - 1)
  data.forEach((d, i) => {
    const x = sampleX(i, data.length, span)
    const y = sampleY(graphValue(d, key, iface), max)
    if (i === 0) firstX = x
    lastX = x
    result += i === 0 ? 'M' + x + ',' + y : 'C' + (x - step * .5) + ',' + previous + ' ' + (x - step * .5) + ',' + y + ' ' + x + ',' + y
    previous = y
  })
  const area = data.length > 1 ? `${result} L${lastX},${H} L${firstX},${H} Z` : ''
  return { path: result, area, y: previous }
}

function clockTime(ts: number): string {
  const d = new Date(ts)
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

const Chart = memo(function Chart({ history, kind, span = CHART_SAMPLES, iface = '' }: { history: Metrics[]; kind: ChartKind; span?: number; iface?: string }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const keys: Series[] =
    kind === 'network' ? ['tx', 'rx'] :
    kind === 'diskio' ? ['diskWrite', 'diskRead'] :
    [kind]
  const isRate = kind === 'network' || kind === 'diskio'
  const measuredPeak = Math.max(0, ...history.flatMap(m => keys.map(key => graphValue(m, key, iface))))
  const max = isRate ? Math.max(1024, measuredPeak) * 1.12 : Math.max(kind === 'cpu' ? 62 : 80, measuredPeak)

  const handleMove = (e: MouseEvent<SVGSVGElement>) => {
    if (!history.length) return
    const rect = e.currentTarget.getBoundingClientRect()
    const svgX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W
    let best = history.length - 1
    let bestDist = Infinity
    for (let i = 0; i < history.length; i++) {
      const dist = Math.abs(sampleX(i, history.length, span) - svgX)
      if (dist < bestDist) { bestDist = dist; best = i }
    }
    setHoverIdx(best)
  }

  const hovered = hoverIdx !== null && history[hoverIdx] ? history[hoverIdx] : null
  const hx = hovered && hoverIdx !== null ? sampleX(hoverIdx, history.length, span) : 0

  // A padded chart domain is not an observed peak (including a real 0 B/s).
  const scaleLabel = isRate
    ? (history.length ? uiText('monitor.peakP0', formatBytes(measuredPeak, 1, true)) : '—')
    : uiText('monitor.scaleMax', Math.round(max) + '%')

  const hoverLabel = hovered ? (() => {
    const t = clockTime(hovered.time)
    if (kind === 'cpu') return `${t} · ${hovered.cpu.toFixed(1)}%`
    if (kind === 'memory') return `${t} · ${graphValue(hovered, 'memory').toFixed(1)}% (${formatBytes(hovered.memory, 1)})`
    if (kind === 'network') return `${t} · ↓ ${formatBytes(graphValue(hovered, 'rx', iface), 1, true)}  ↑ ${formatBytes(graphValue(hovered, 'tx', iface), 1, true)}`
    return uiText('monitor.p0ReadP1WriteP2', t, formatBytes(hovered.diskRead ?? 0, 1, true), formatBytes(hovered.diskWrite ?? 0, 1, true))
  })() : ''

  return <div className="chart-wrap">
    <div className="chart-meta">
      <span className={hovered ? 'chart-readout active' : 'chart-scale'}>{hovered ? hoverLabel : scaleLabel}</span>
    </div>
    <svg
      viewBox={'0 0 ' + W + ' ' + H}
      preserveAspectRatio="none"
      className="chart"
      aria-hidden="true"
      onMouseMove={handleMove}
      onMouseLeave={() => setHoverIdx(null)}
    >
      {[.16, .55, .97].map(y => <path key={y} d={'M0 ' + H * y + 'H' + W} stroke="var(--grid)" strokeDasharray="2 4"/>)}
      <g className="series" key={history.at(-1)?.time}>
        {keys.map((k, idx) => {
          const { path, area, y } = line(history, k, max, span, iface)
          const color = seriesColor(k)
          const dashed = k === 'tx' || k === 'diskWrite'
          const primary = idx === keys.length - 1
          return <g key={k}>
            {primary && area && <path fill={color} fillOpacity="0.08" stroke="none" d={area}/>}
            <path
              stroke={color}
              strokeWidth="1.5"
              strokeDasharray={dashed ? '4 3' : undefined}
              fill="none"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              d={path}
            />
            {history.length === 1 && <circle cx={W - 2} cy={y} r="2.5" fill={color}/>}
          </g>
        })}
      </g>
      {hovered && (
        <g className="chart-hover">
          <line x1={hx} y1={0} x2={hx} y2={H} stroke="var(--muted)" strokeWidth="1" strokeDasharray="2 2" vectorEffect="non-scaling-stroke"/>
          {keys.map(k => (
            <circle
              key={k}
              cx={hx}
              cy={sampleY(graphValue(hovered, k, iface), max)}
              r="2.6"
              fill={seriesColor(k)}
              stroke="var(--inspector)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>
      )}
    </svg>
  </div>
})

function tone(pct: number) {
  return pct >= 90 ? 'crit' : pct >= 75 ? 'warn' : ''
}

function MetricsContent({ ws, s, m, span }: UI & { s: Session; m: Metrics; span: number }) {
  const [iface, setIface] = useState('')
  const loc = ws.prefs.locale
  const memPct = (m.memory / m.memoryTotal) * 100
  const percent = (m.disk / m.diskTotal) * 100
  const health = assessHealth(m)
  const HealthIcon = health.level === 'healthy' ? ShieldCheck : ShieldAlert
  const hasDiskIo = m.diskRead !== undefined || m.diskWrite !== undefined
  const history = s.metrics.slice(-span)
  const ifaces = m.interfaces ? Object.keys(m.interfaces) : []
  const activeIface = iface && m.interfaces?.[iface] ? iface : ''
  const netRx = activeIface ? (m.interfaces?.[activeIface]?.rx ?? 0) : m.rx
  const netTx = activeIface ? (m.interfaces?.[activeIface]?.tx ?? 0) : m.tx
  const netRxTotal = activeIface ? m.interfaces?.[activeIface]?.rxTotal : m.rxTotal
  const netTxTotal = activeIface ? m.interfaces?.[activeIface]?.txTotal : m.txTotal

  function copyFact(label: string, value: string) {
    return <div><dt>{label}</dt><dd><button type="button" className="copyable"
      aria-label={uiText('monitor.copyFact', label, value)} title={uiText('monitor.clickToCopy')} onClick={() => void ws.copy(value)}>
      <Copy size={12} aria-hidden="true"/><span>{value}</span>
    </button></dd></div>
  }

  return <div className="metric-list">
    <section className={'health-banner ' + health.level} title={health.summary}>
      <div className="health-head">
        <HealthIcon size={14}/>
        <strong>{health.label}</strong>
        {health.level === 'healthy' && <span className="health-inline">{uiText('monitor.cpuRamAndDiskOk')}</span>}
        <span className="space"/>
        {health.action && <button type="button" className="health-cta"
          onClick={() => ws.paste(health.action!.command, s)}><Terminal size={12}/>{health.action.label}</button>}
      </div>
      {health.level !== 'healthy' && <><p>{health.summary}</p><button className="link" onClick={() => ws.askAi(uiText('monitor.investigateTheAlertUsingTheCurrentHost') + health.summary)}>{uiText('monitor.askAiToInvestigate')}</button></>}
    </section>
    <section className={'metric processor ' + tone(m.cpu)}>
      <div className="metric-heading"><Cpu size={16}/><h3>{t(loc, 'monitor.cpu')}</h3><small>{m.cpuScope?uiText('monitor.quota'):''}{Number(m.cores.toFixed(3))}{loc === 'en-US' ? (Number(m.cores.toFixed(3)) === 1 ? ' core' : ' cores') : ' 核'}</small>
        <strong>{m.cpu.toFixed(1)}<span>%</span></strong>
      </div>
      <Chart history={history} kind="cpu" span={span}/>
    </section>
    <section className={'metric memory ' + tone(memPct)}>
      <div className="metric-heading"><MemoryStick size={17}/><h3>{t(loc, 'monitor.memory')}</h3>
        <strong>{memPct.toFixed(1)}<span>%</span></strong>
      </div>
      <Chart history={history} kind="memory" span={span}/>
      <div className="metric-caption"><span>{t(loc, 'monitor.used')} {formatBytes(m.memory, 2)}</span><span>{t(loc, 'monitor.total')} {formatBytes(m.memoryTotal)}</span></div>
    </section>
    <section className={'metric storage ' + tone(percent)}>
      <div className="metric-heading"><HardDrive size={16}/><h3>{t(loc, 'monitor.disk')}</h3><small>/</small><strong>{percent.toFixed(1)}<span>%</span></strong></div>
      <div className="disk-bar" role="meter" aria-label={uiText('monitor.diskUsage')} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
        <div style={{ width: clamp(percent, 0, 100) + '%' }}/>
      </div>
      <div className="metric-caption"><span>{t(loc, 'monitor.used')} {formatBytes(m.disk)}</span><span>{t(loc, 'monitor.total')} {formatBytes(m.diskTotal)}</span></div>
    </section>
    {hasDiskIo && <section className="metric disk-io">
      <div className="metric-heading"><ArrowLeftRight size={16}/><h3>{t(loc, 'monitor.diskIo')}</h3></div>
      <div className="network-values">
        <span data-tip={uiText('monitor.currentReadRate')}><ArrowDown size={14}/>{uiText('monitor.read')} {formatBytes(m.diskRead ?? 0, 2, true)}</span>
        <span data-tip={uiText('monitor.currentWriteRate')}><ArrowUp size={14}/>{uiText('monitor.write')} {formatBytes(m.diskWrite ?? 0, 1, true)}</span>
      </div>
      <Chart history={history} kind="diskio" span={span}/>
      {(m.diskReadTotal !== undefined || m.diskWriteTotal !== undefined) && (
        <div className="metric-caption metric-totals">
          <span>{uiText('monitor.totalRead')} {formatBytes(m.diskReadTotal ?? 0, 1)}</span>
          <span>{uiText('monitor.totalWritten')} {formatBytes(m.diskWriteTotal ?? 0, 1)}</span>
        </div>
      )}
    </section>}
    <section className="metric traffic">
      <div className="metric-heading">
        <Network size={16}/><h3>{t(loc, 'monitor.network')}</h3>
        {ifaces.length > 0 && (
          <button type="button" className="nic-pick" onClick={e => ws.openMenu(below(e.currentTarget, true), [
            { label: uiText('monitor.allInterfaces'), active: !activeIface, run: () => setIface('') },
            ...ifaces.map(name => ({ label: name, active: activeIface === name, run: () => setIface(name) })),
          ])}>{activeIface || uiText('monitor.allInterfaces')}<ChevronDown size={11}/></button>
        )}
      </div>
      <div className="network-values">
        <span data-tip={uiText('monitor.downloadRate')}><ArrowDown size={14}/>{formatBytes(netRx, 2, true)}</span>
        <span data-tip={uiText('monitor.uploadRate')}><ArrowUp size={14}/>{formatBytes(netTx, 1, true)}</span>
      </div>
      <Chart history={history} kind="network" span={span} iface={activeIface}/>
      {(netRxTotal !== undefined || netTxTotal !== undefined) && (
        <div className="metric-caption metric-totals">
          <span>{uiText('monitor.received')} {formatBytes(netRxTotal ?? 0, 1)}</span>
          <span>{uiText('monitor.sent')} {formatBytes(netTxTotal ?? 0, 1)}</span>
        </div>
      )}
    </section>
    {m.disks && m.disks.length > 0 && <section className="metric partitions">
      <div className="metric-heading"><Layers size={16}/><h3>{t(loc, 'monitor.partitions')}</h3><small>{m.disks.length}{loc === 'en-US' ? (m.disks.length===1?' mount':' mounts') : ' 个挂载点'}</small></div>
      <ul className="partition-list">
        {m.disks.slice(0, 8).map(d => {
          const pct = d.total > 0 ? d.used / d.total * 100 : 0
          return <li key={d.mount + d.filesystem} className={tone(pct)}>
            <span className="partition-mount" title={d.filesystem}>{d.mount}</span>
            <span className="partition-bar" aria-hidden="true"><i style={{ width: clamp(pct, 0, 100) + '%' }}/></span>
            <span className="partition-value">{pct.toFixed(0)}% · {formatBytes(d.used)} / {formatBytes(d.total)}</span>
          </li>
        })}
      </ul>
    </section>}
    {m.topMemory && m.topMemory.length > 0 && <section className="metric top-memory">
      <div className="metric-heading"><ListOrdered size={16}/><h3>{t(loc, 'monitor.topMemory')}</h3></div>
      <ol className="top-memory-list">
        {m.topMemory.map(p => <li key={p.pid}>
          <span className="top-memory-name" title={p.comm}>{p.comm}</span>
          <span className="top-memory-user">{p.user}</span>
          <span className="top-memory-pid">{p.pid}</span>
          <strong>{formatBytes(p.rss)}</strong>
        </li>)}
      </ol>
    </section>}
    <section className="host-facts">
      <h3>{t(loc, 'monitor.systemInfo')}</h3>
      <dl>
        {copyFact(t(loc, 'monitor.os'), m.os)}
        {copyFact(t(loc, 'monitor.kernel'), m.kernel)}
        <div><dt>{t(loc, 'monitor.uptime')}</dt><dd>{uptime(m.uptime)}</dd></div>
        {copyFact(t(loc, 'monitor.load'), m.load)}
      </dl>
    </section>
  </div>
}

export function Monitor({ ws }: UI) {
  const [span, setSpan] = useState<52 | 150 | 360>(52)
  const s = ws.active
  const m = s?.latest
  const paused = !ws.prefs.monitorSeconds
  const tab = ws.inspectorTab
  const loc = ws.prefs.locale
  return <aside className="monitor" aria-label={t(loc,'inspector.monitor')} inert={!ws.monitor || ws.focused} style={{ '--rate': ws.prefs.monitorSeconds + 's' } as CSSProperties}>
    <header className="inspector-header">
      <div className="inspector-tabs" role="tablist" aria-label={uiText('monitor.inspector')}>
        <button type="button" role="tab" aria-selected={tab === 'monitor'} onClick={() => { ws.inspectorTab = 'monitor'; ws.update() }}>
          {t(loc,'inspector.monitor')}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'ai'} onClick={() => { ws.inspectorTab = 'ai'; ws.update() }}>
          {t(loc,'inspector.ai')}
        </button>
      </div>
      <span className="space"/>
      {tab==='monitor'&&<Tool label={t(loc,'monitor.fleet')} icon={LayoutDashboard} size={15} onClick={()=>ws.show({type:'fleet'})}/>}
      {tab === 'monitor' && <button className="rate" data-tip={uiText('monitor.samplingIntervalAndHistory')} onClick={e => ws.openMenu(below(e.currentTarget, true), [
        ...([2, 5, 10] as const).map(rate => ({ label: uiText('monitor.refreshEvery') + rate + uiText('monitor.seconds'), active: ws.prefs.monitorSeconds === rate, run: () => ws.preference('monitorSeconds', rate) })),
        { label: uiText('monitor.recentHistory52Samples'), separate: true, active: span === 52, run: () => setSpan(52) },
        { label: uiText('monitor.mediumHistory150Samples'), active: span === 150, run: () => setSpan(150) },
        { label: uiText('monitor.longHistory360Samples'), active: span === 360, run: () => setSpan(360) },
        { label: paused ? uiText('monitor.resumeMonitoring') : uiText('monitor.pauseMonitoring'), separate: true, icon: paused ? Play : Pause, run: () => ws.preference('monitorSeconds', paused ? 2 : 0) },
        { label: uiText('monitor.monitorSettings'), icon: Settings2, run: () => ws.show({ type: 'settings', page: 'terminal' }) },
      ])}>{paused ? uiText('monitor.paused2') : ws.prefs.monitorSeconds + 's'}<ChevronDown size={12}/></button>}
      {ws.overlayMonitor && <Tool icon={X} label={uiText('monitor.closeMonitor')} onClick={() => ws.toggle('monitor')}/>}
    </header>
    {tab === 'ai' ? <Suspense fallback={<Spinner/>}><AiAssistant ws={ws}/></Suspense> :
      !s || s.state !== 'connected' ? <Empty icon={Activity} title={t(loc,'monitor.waiting')}/> :
      paused ? <Empty icon={Pause} title={t(loc,'monitor.paused')}><button className="link" onClick={() => ws.preference('monitorSeconds', 2)}>{t(loc,'monitor.resume')}</button></Empty> :
      s.monitorError ? <Empty icon={Activity} title={uiText('monitor.metricsUnavailable')} detail={s.monitorError}>
        <button className="link" onClick={() => void s.sample()}><RefreshCw size={14}/>{uiText('monitor.retry')}</button>
      </Empty> : m ? <MetricsContent ws={ws} s={s} m={m} span={span}/> : <div className="center"><Spinner/>{uiText('monitor.sampling')}</div>}
  </aside>
}
