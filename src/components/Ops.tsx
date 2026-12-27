import { uiText } from '../core/ui-text'
import {redactForChat} from '../core/privacy'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, FileText, Network, RefreshCw, Server, ShieldAlert, Sparkles, SquareTerminal, X } from 'lucide-react'
import { validAddress } from '../core/shared'
import type { Session } from '../core/session'
import { Empty, Spinner, type UI } from './common'

export interface ProcessRow {
  pid: number
  user: string
  rss: number
  cpu: number
  comm: string
  command: string
}
type SortKey = 'cpu' | 'rss' | 'pid' | 'name' | 'user'

const SIGNALS = ['SIGTERM', 'SIGKILL', 'SIGHUP', 'SIGINT', 'SIGSTOP', 'SIGCONT'] as const
const PS_PRIMARY = 'ps -eo pid=,user=,rss=,pcpu=,comm=,args= --sort=-pcpu'
const PS_FALLBACK = 'ps -eo pid=,user=,rss=,pcpu=,comm=,args='

export function parseProcessList(output: string): ProcessRow[] {
  const rows: ProcessRow[] = []
  for (const line of output.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\S+)\s+(\d+)\s+([\d.]+)\s+(\S+)(?:\s+(.*))?$/.exec(line)
    if (!m) continue
    rows.push({ pid: Number(m[1]), user: m[2], rss: Number(m[3]) * 1024, cpu: Number(m[4]), comm: m[5], command: m[6] || m[5] })
  }
  return rows
}

export function ProcessesPage({ ws, s }: UI & { s?: Session }) {
  const [rows, setRows] = useState<ProcessRow[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [filter, setFilter] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('cpu')
  const [asc, setAsc] = useState(false)
  const connected = !!s && !s.demo && s.state === 'connected'

  const refresh = useCallback(async () => {
    if (!s || !connected) return
    setLoading(true)
    try {
      let res = await s.execCommand(PS_PRIMARY, 12000).catch(() => s.execCommand(PS_FALLBACK, 12000))
      setRows(parseProcessList(res.stdout))
      setError('')
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setLoading(false) }
  }, [s, connected])

  useEffect(() => {
    if (!connected) return
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 2000)
    return () => window.clearInterval(timer)
  }, [connected, refresh])

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const list = q ? rows.filter(r => r.comm.toLowerCase().includes(q) || r.command.toLowerCase().includes(q) || r.user.toLowerCase().includes(q)) : rows
    const dir = asc ? 1 : -1
    return [...list].sort((a, b) => {
      if (sortKey === 'name') return a.comm.localeCompare(b.comm) * dir
      if (sortKey === 'user') return a.user.localeCompare(b.user) * dir
      return (a[sortKey] - b[sortKey]) * dir
    })
  }, [rows, filter, sortKey, asc])

  const signal = (row: ProcessRow, sig: typeof SIGNALS[number]) => {
    if (!s) return
    ws.show({
      type: 'confirm', title: uiText('ops.sendP2ToP0PidP1', row.comm, row.pid, sig),
      message: uiText('ops.astrashellWillCheckThatPidP0Still', row.pid, row.comm, sig),
      confirm: uiText('ops.send') + sig, danger: sig === 'SIGKILL' || sig === 'SIGTERM',
      action: async () => {
        const check = await s.execCommand('ps -p ' + row.pid + ' -o comm=', 8000)
        if (check.stdout.trim() !== row.comm) throw new Error(uiText('ops.processExitedOrPidReusedActionCanceled'))
        const res = await s.execCommand('kill -' + sig + ' ' + row.pid, 8000)
        if (res.exitCode !== 0) throw new Error((res.stderr || uiText('ops.failedToSendSignal')).trim())
        ws.notify(uiText('ops.sent') + sig + uiText('ops.toPid') + row.pid)
        await refresh()
      },
    })
  }
  const header = (key: SortKey, label: string) => <button type="button" className="proc-sort" onClick={() => { if (sortKey === key) setAsc(!asc); else { setSortKey(key); setAsc(key === 'pid' || key === 'name' || key === 'user') } }}>
    {label}{sortKey === key ? (asc ? <ArrowUp size={11}/> : <ArrowDown size={11}/>) : null}</button>

  if (!s || s.demo) return <Empty icon={SquareTerminal} title={uiText('ops.connectToAnSshHostToView')} detail={uiText('ops.processManagementRequiresANonDemoSsh')} />
  if (s.state !== 'connected') return <Empty icon={SquareTerminal} title={uiText('ops.sessionDisconnected')} detail={uiText('ops.reconnectToViewProcesses')} />
  return <div className="ops-page">
    <div className="ops-toolbar">
      <input aria-label={uiText('ops.filterProcesses')} placeholder={uiText('ops.filterByNameCommandLineOrUser')} value={filter} onChange={e => setFilter(e.target.value)}/>
      <span className="ops-count">{visible.length} / {rows.length} {uiText('ops.processes')}{loading ? uiText('ops.refreshing') : uiText('ops.refreshEvery2S')}</span>
      <button type="button" className="secondary small-button" onClick={() => void refresh()}><RefreshCw size={13}/>{uiText('sftp.refresh')}</button>
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="ops-table-wrap">
      <table className="ops-table" aria-label={uiText('ops.processes2')}>
        <thead><tr>
          <th>{header('pid', 'PID')}</th><th>{header('user', uiText('ops.users'))}</th><th>{header('rss', uiText('fleet.memory'))}</th>
          <th>{header('cpu', 'CPU%')}</th><th>{header('name', uiText('dialogs.name'))}</th><th>{uiText('ops.commandLine')}</th><th>{uiText('ops.signal')}</th>
        </tr></thead>
        <tbody>
          {visible.slice(0, 400).map(r => <tr key={r.pid}>
            <td className="num">{r.pid}</td><td>{r.user}</td><td className="num">{(r.rss / 1048576).toFixed(1)} MB</td>
            <td className="num">{r.cpu.toFixed(1)}</td><td>{r.comm}</td><td className="cmd" title={r.command}>{r.command}</td>
            <td className="ops-signals">
              {SIGNALS.map(sig => <button key={sig} type="button" className={sig === 'SIGKILL' ? 'link danger-text' : 'link'} title={uiText('ops.send') + sig} onClick={() => signal(r, sig)}>{sig.replace('SIG', '')}</button>)}
            </td>
          </tr>)}
        </tbody>
      </table>
      {!rows.length && !error && <div className="ops-empty">{loading ? <Spinner/> : uiText('ops.noMatchingProcesses')}</div>}
    </div>
  </div>
}

export interface PortRow { proto: string; local: string; peer: string; state: string; process: string }

export function parseSockets(output: string, fallback = false): PortRow[] {
  const rows: PortRow[] = []
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (!fallback) {
      const m = /^(\S+)\s+(\S+)\s+\d+\s+\d+\s+(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(line)
      if (!m) continue
      rows.push({ proto: m[1], state: m[2], local: m[3], peer: m[4], process: (m[5] || '').replace(/users:\(\("([^"]+)".*/, '$1') || '—' })
    } else {
      const m = /^(\S+)\s+\d+\s+\d+\s+(\S+)\s+\d+\s+\S+\s+(\S+)(?:\s+(.*))?$/.exec(line)
      if (!m) continue
      rows.push({ proto: m[1], local: m[2], peer: m[3], state: 'LISTEN', process: m[4] || '—' })
    }
  }
  return rows
}

export function NetworkPage({ s }: UI & { s?: Session }) {
  const [tab, setTab] = useState<'ports' | 'diag'>('ports')
  const [ports, setPorts] = useState<PortRow[]>([])
  const [source, setSource] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [target, setTarget] = useState('')
  const [count, setCount] = useState('4')
  const [interval, setIntervalSec] = useState('1')
  const [output, setOutput] = useState('')
  const [diagBusy, setDiagBusy] = useState('')
  const connected = !!s && !s.demo && s.state === 'connected'

  const loadPorts = useCallback(async () => {
    if (!s || !connected) return
    setLoading(true)
    try {
      let res = await s.execCommand('ss -tulpnH', 10000)
      if (res.exitCode !== 0 || !res.stdout.trim()) {
        res = await s.execCommand('netstat -tulpn', 10000)
        setPorts(parseSockets(res.stdout, true)); setSource('netstat')
      } else { setPorts(parseSockets(res.stdout)); setSource('ss') }
      setError('')
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setLoading(false) }
  }, [s, connected])
  useEffect(() => { if (tab === 'ports') void loadPorts() }, [tab, loadPorts])

  const runDiag = async (kind: 'ping' | 'traceroute' | 'dns') => {
    if (!s || diagBusy) return
    const t = target.trim()
    if (!validAddress(t)) { setError(uiText('ops.enterOneValidIpAddressOrDomain')); return }
    setError(''); setDiagBusy(kind); setOutput('')
    try {
      let command: string
      if (kind === 'ping') {
        const n = Math.min(10, Math.max(1, Number(count) || 4))
        const i = Math.min(5, Math.max(0.2, Number(interval) || 1))
        command = `ping -c ${n} -i ${i} -W 2 ${t}`
      } else if (kind === 'traceroute') {
        command = `traceroute -m 20 -w 2 -q 1 ${t} 2>/dev/null || tracepath -m 20 ${t}`
      } else {
        command = `getent hosts ${t} 2>/dev/null || nslookup ${t}`
      }
      const res = await s.execCommand(command, 30000)
      const text = [res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n')
      setOutput((text || uiText('ops.noOutput')).slice(0, 20000))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setDiagBusy('') }
  }

  if (!s || s.demo) return <Empty icon={Network} title={uiText('ops.connectToAnSshHostToView2')} detail={uiText('ops.portsConnectionsPingTracerouteAndDnsChecks')} />
  if (s.state !== 'connected') return <Empty icon={Network} title={uiText('ops.sessionDisconnected')} />
  return <div className="ops-page">
    <div className="ops-toolbar">
      <div className="ops-subtabs" role="tablist" aria-label={uiText('ops.networkTools')}>
        <button type="button" role="tab" aria-selected={tab === 'ports'} onClick={() => setTab('ports')}>{uiText('ops.portsAndConnections')}</button>
        <button type="button" role="tab" aria-selected={tab === 'diag'} onClick={() => setTab('diag')}>{uiText('ops.hostDiagnostics')}</button>
      </div>
      {tab === 'ports' && <>
        <span className="ops-count">{ports.length} {uiText('ops.entries')}{source ? uiText('ops.source') + source : ''}{loading ? uiText('ops.reading2') : ''}</span>
        <button type="button" className="secondary small-button" onClick={() => void loadPorts()}><RefreshCw size={13}/>{uiText('sftp.refresh')}</button>
      </>}
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    {tab === 'ports' ? <div className="ops-table-wrap">
      <table className="ops-table" aria-label={uiText('ops.listeningPortsAndConnections')}>
        <thead><tr><th>{uiText('ops.protocol')}</th><th>{uiText('ops.localAddress')}</th><th>{uiText('ops.peerAddress')}</th><th>{uiText('ops.state')}</th><th>{uiText('ops.process')}</th></tr></thead>
        <tbody>{ports.map((p, i) => <tr key={i}>
          <td>{p.proto}</td><td className="cmd">{p.local}</td><td className="cmd">{p.peer}</td><td>{p.state}</td><td>{p.process}</td>
        </tr>)}</tbody>
      </table>
      {!ports.length && !error && <div className="ops-empty">{loading ? <Spinner/> : uiText('ops.noListeningPortsFound')}</div>}
    </div> : <div className="ops-diag">
      <div className="ops-toolbar">
        <input aria-label={uiText('ops.target')} placeholder={uiText('ops.oneIpOrDomainEG1')} value={target} spellCheck={false} onChange={e => setTarget(e.target.value)}/>
        <label className="ops-inline">{uiText('ops.count')}<input aria-label={uiText('ops.pingCount')} inputMode="numeric" maxLength={2} value={count} onChange={e => setCount(e.target.value.replace(/\D/g, ''))}/></label>
        <label className="ops-inline">{uiText('ops.intervalS')}<input aria-label={uiText('ops.pingInterval')} inputMode="decimal" maxLength={3} value={interval} onChange={e => setIntervalSec(e.target.value.replace(/[^\d.]/g, ''))}/></label>
        <button type="button" className="secondary small-button" disabled={!!diagBusy} onClick={() => void runDiag('ping')}>{diagBusy === 'ping' ? uiText('ops.running') : 'Ping'}</button>
        <button type="button" className="secondary small-button" disabled={!!diagBusy} onClick={() => void runDiag('traceroute')}>{diagBusy === 'traceroute' ? uiText('ops.running') : uiText('ops.traceroute')}</button>
        <button type="button" className="secondary small-button" disabled={!!diagBusy} onClick={() => void runDiag('dns')}>{diagBusy === 'dns' ? uiText('ops.running') : uiText('ops.dnsLookup')}</button>
      </div>
      <p className="ops-hint"><ShieldAlert size={13}/>{uiText('ops.oneTargetOnlyCommandOptionsAreRestricted')}</p>
      {output && <pre className="ops-output" aria-label={uiText('ops.diagnosticOutput')}>{output}</pre>}
      {diagBusy && <div className="ops-empty"><Spinner/>{uiText('ops.running2')} {diagBusy}…</div>}
    </div>}
  </div>
}

export interface ServiceRow {
  unit: string
  name: string
  load: string
  active: string
  sub: string
  description: string
  autostart: string
}

export function validUnitName(unit: string): boolean {
  return /^[A-Za-z0-9@_.:-]+\.(?:service|timer|socket|target)$/.test(unit) && !unit.startsWith('-')
}

export function parseSystemdServices(unitsOutput: string, unitFilesOutput = ''): ServiceRow[] {
  const autostartMap = new Map<string, string>()
  for (const raw of unitFilesOutput.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const parts = line.split(/\s+/)
    if (parts.length >= 2 && validUnitName(parts[0])) {
      autostartMap.set(parts[0], parts[1])
    }
  }
  const rows: ServiceRow[] = []
  const seen = new Set<string>()
  for (const raw of unitsOutput.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const m = /^(\S+\.(?:service|timer|socket|target))\s+(\S+)\s+(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(line)
    if (!m || !validUnitName(m[1]) || seen.has(m[1])) continue
    seen.add(m[1])
    rows.push({
      unit: m[1],
      name: m[1].replace(/\.service$/, ''),
      load: m[2],
      active: m[3],
      sub: m[4],
      description: (m[5] || '').trim() || '—',
      autostart: autostartMap.get(m[1]) || '—',
    })
  }
  // Surface failed first, then active running, then alphabetical.
  const rank = (r: ServiceRow) => (r.active === 'failed' ? 0 : r.active === 'active' ? 1 : 2)
  return rows.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

type ServiceFilter = 'all' | 'active' | 'failed' | 'inactive'
type ServiceAction = 'start' | 'stop' | 'restart' | 'reload' | 'enable' | 'disable'

const SERVICE_ACTION_LABEL: Record<ServiceAction, string> = {
  get start() { return uiText('sftp.start') },
  get stop() { return uiText('sftp.stop') },
  get restart() { return uiText('ops.restart') },
  get reload() { return uiText('ops.reloadConfiguration') },
  get enable() { return uiText('ops.enableAtBoot') },
  get disable() { return uiText('ops.disableAtBoot') },
}

export function ServicesPage({ ws, s }: UI & { s?: Session }) {
  const [rows, setRows] = useState<ServiceRow[]>([])
  const [statusFilter, setStatusFilter] = useState<ServiceFilter>('all')
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [unsupported, setUnsupported] = useState(false)
  const [busyUnit, setBusyUnit] = useState('')
  const [logUnit, setLogUnit] = useState('')
  const [logText, setLogText] = useState('')
  const [logLoading, setLogLoading] = useState(false)
  const connected = !!s && !s.demo && s.state === 'connected'

  const refresh = useCallback(async () => {
    if (!s || !connected) return
    setLoading(true)
    try {
      const units = await s.execCommand('systemctl list-units --type=service,timer,socket,target --all --no-pager --no-legend --plain', 12000)
      const combinedErr = (units.stderr || '').toLowerCase()
      if (units.exitCode !== 0 && (combinedErr.includes('not found') || combinedErr.includes('not been booted with systemd') || combinedErr.includes('system has not been booted'))) {
        setUnsupported(true)
        setRows([])
        setError('')
        return
      }
      if (units.exitCode !== 0 && !units.stdout.trim()) {
        throw new Error((units.stderr || uiText('ops.cannotListSystemdServices')).trim())
      }
      const files = await s.execCommand('systemctl list-unit-files --type=service,timer,socket,target --no-pager --no-legend', 12000).catch(() => ({ stdout: '', stderr: '', exitCode: 1 }))
      setUnsupported(false)
      setRows(parseSystemdServices(units.stdout, files.stdout))
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [s, connected])

  useEffect(() => {
    if (!connected) return
    setLogUnit('')
    setLogText('')
    void refresh()
  }, [connected, refresh])

  const counts = useMemo(() => {
    let active = 0, failed = 0, inactive = 0
    for (const r of rows) {
      if (r.active === 'active') active++
      else if (r.active === 'failed') failed++
      else inactive++
    }
    return { all: rows.length, active, failed, inactive }
  }, [rows])

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return rows.filter(r => {
      if (statusFilter === 'active' && r.active !== 'active') return false
      if (statusFilter === 'failed' && r.active !== 'failed') return false
      if (statusFilter === 'inactive' && (r.active === 'active' || r.active === 'failed')) return false
      if (!q) return true
      return r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q) || r.sub.toLowerCase().includes(q)
    })
  }, [rows, filter, statusFilter])

  const runAction = (row: ServiceRow, action: ServiceAction) => {
    if (!s || !validUnitName(row.unit) || busyUnit) return
    const label = SERVICE_ACTION_LABEL[action]
    const execute = async () => {
      setBusyUnit(row.unit)
      try {
        const res = await s.execCommand(`systemctl ${action} ${row.unit}`, 20000)
        if (res.exitCode !== 0) {
          throw new Error((res.stderr || uiText('ops.systemctlP0FailedYouMayNeedRoot', action)).trim())
        }
        ws.notify(uiText('ops.p0CompleteP1', label, row.name))
        await refresh()
      } finally {
        setBusyUnit('')
      }
    }
    if (s.host.production || action === 'stop' || action === 'restart' || action === 'disable') {
      ws.show({
        type: 'confirm',
        title: uiText('ops.p0ServiceP1', label, row.name),
        message: uiText('ops.thisRunsSystemctlP0P1OnThe', action, row.unit, action === 'stop' ? uiText('ops.stoppingAServiceMayInterruptProductionTraffic') : ''),
        confirm: label,
        danger: action === 'stop',
        action: execute,
      })
    } else {
      void ws.run(execute)
    }
  }

  const [follow,auto]=useState(false)
  const [priority,level]=useState('all')
  const openLogs=(row:ServiceRow)=>{if(validUnitName(row.unit)){setLogUnit(row.unit);auto(false);level('all')}}
  useEffect(()=>{
    if(!connected||!logUnit||!s||!validUnitName(logUnit))return
    let stale=false,timer:number|undefined
    setLogText('');setLogLoading(true)
    const refreshLog=async()=>{
      try{
        const option=['err','warning','info'].includes(priority)?' -p '+priority:''
        const res=await s.execCommand('journalctl -u '+logUnit+' -n 80 --no-pager'+option,12000)
        if(!stale){
          const text=redactForChat((res.stdout+'\n'+res.stderr).trim(),ws.aiStatus.token)
          setLogText(text.slice(-18000)||uiText('ops.noRecordsCheckPermissions'))
        }
      }catch{if(!stale){setLogText(uiText('ops.cannotReadLogsCheckPermissions'));return}}
      finally{if(!stale)setLogLoading(false)}
      if(!stale&&follow)timer=window.setTimeout(()=>void refreshLog(),4000)
    }
    void refreshLog()
    return ()=>{stale=true;clearTimeout(timer)}
  },[connected,logUnit,s,follow,priority,ws])
  const editUnit=async()=>{
    if(!s||!validUnitName(logUnit))return
    const res=await s.execCommand('systemctl show '+logUnit+' -p FragmentPath --value',8000)
    const path=res.stdout.trim()
    if(res.exitCode||!/^\/(?:etc|usr\/lib|lib)\/systemd\/system\/[\w.:@-]+\.(?:service|timer|socket|target)$/.test(path)||path.split('/').at(-1)!==logUnit)throw Error(uiText('ops.onlyARegularFileInASystem'))
    await ws.openText(s,path)
  }

  if (!s || s.demo) return <Empty icon={Server} title={uiText('ops.connectToAnSshHostToManage')} detail={uiText('ops.systemdControlsStartupSettingsAndLogsRequire')} />
  if (s.state !== 'connected') return <Empty icon={Server} title={uiText('ops.sessionDisconnected')} detail={uiText('ops.reconnectToManageSystemdServices')} />
  if (unsupported) return <Empty icon={Server} title={uiText('ops.thisHostDoesNotUseSystemd')} detail={uiText('ops.systemctlWasNotFoundOrSystemdDid')} />

  return <div className="ops-page">
    <div className="ops-toolbar">
      <input aria-label={uiText('ops.filterServices')} placeholder={uiText('ops.filterByNameOrDescriptionEG')} value={filter} onChange={e => setFilter(e.target.value)}/>
      <div className="ops-subtabs" role="tablist" aria-label={uiText('ops.filterByServiceState')}>
        {([
          ['all', uiText('ops.allP0', counts.all)],
          ['active', uiText('ops.runningP0', counts.active)],
          ['failed', uiText('ops.failedP0', counts.failed)],
          ['inactive', uiText('ops.stoppedP0', counts.inactive)],
        ] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={statusFilter === key} onClick={() => setStatusFilter(key)}>{label}</button>
        ))}
      </div>
      <button type="button" className="secondary small-button" disabled={loading} onClick={() => void refresh()}><RefreshCw size={13}/>{uiText('sftp.refresh')}</button>
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    {logUnit && (
      <div className="svc-log-pane" role="region" aria-label={logUnit + uiText('ops.serviceLogs')}>
        <div className="svc-log-head">
          <strong><FileText size={13}/> {logUnit} {uiText('ops.last80LogLines')}</strong>
          <div className="svc-log-actions">
            <select aria-label={uiText('ops.logLevel')} value={priority} onChange={e=>level(e.target.value)}>
              <option value="all">{uiText('sftp.all')}</option><option value="err">{uiText('ops.errorAndHigher')}</option><option value="warning">{uiText('ops.warningAndHigher')}</option><option value="info">{uiText('ops.infoAndHigher')}</option>
            </select>
            <button className="link" onClick={()=>auto(!follow)}>{follow?uiText('ops.pauseRefresh'):uiText('ops.refreshEvery4S')}</button>
            <button className="link" onClick={()=>ws.run(editUnit)}>{uiText('ops.editUnit')}</button>
            <button className="link" onClick={()=>ws.show({type:'confirm',title:uiText('ops.reloadUnitConfiguration'),message:s.label+' · systemctl daemon-reload',confirm:uiText('ops.confirmReload'),danger:true,action:async()=>{
              if(ws.active!==s||s.reconnectingInfo)throw Error(uiText('ops.sessionChanged'))
              const res=await s.execCommand('systemctl daemon-reload',15000)
              if(res.exitCode!==0)throw Error(uiText('ops.reloadFailedCheckPermissions'))
              ws.notify(uiText('ops.unitConfigurationReloaded'))
            }})}>{uiText('ops.reloadConfiguration')}</button>
            {logText && !logLoading && (
              <button type="button" className="link" onClick={() => ws.askAi(uiText('ops.checkRecentJournalctlLogsForServiceP0', logUnit, logText.slice(-3500)))}>
                <Sparkles size={12}/>{uiText('ops.diagnoseLogsWithAi')}
              </button>
            )}
            <button type="button" className="link" onClick={() => { setLogUnit(''); setLogText('') }}><X size={13}/>{uiText('palette.close')}</button>
          </div>
        </div>
        {logLoading ? <div className="ops-empty"><Spinner/>{uiText('ops.readingJournalctl')}</div> : <pre className="ops-output">{logText}</pre>}
      </div>
    )}
    <div className="ops-table-wrap">
      <table className="ops-table" aria-label={uiText('ops.systemdServices')}>
        <thead><tr>
          <th>{uiText('ops.service')}</th><th>{uiText('ops.state')}</th><th>{uiText('ops.atBoot')}</th><th>{uiText('ops.description')}</th><th>{uiText('palette.actions')}</th>
        </tr></thead>
        <tbody>
          {visible.slice(0, 300).map(r => {
            const busy = busyUnit === r.unit
            const isActive = r.active === 'active'
            const isFailed = r.active === 'failed'
            const canToggleAuto = r.autostart === 'enabled' || r.autostart === 'disabled'
            return <tr key={r.unit}>
              <td className="cmd" title={r.unit}>{r.name}</td>
              <td>
                <span className={`svc-state ${isFailed ? 'failed' : isActive ? 'active' : 'inactive'}`}>
                  {r.active}/{r.sub}
                </span>
              </td>
              <td className="svc-auto">{r.autostart}</td>
              <td className="cmd" title={r.description}>{r.description}</td>
              <td className="ops-signals">
                {!isActive && <button type="button" className="link" disabled={busy} onClick={() => runAction(r, 'start')}>{uiText('sftp.start')}</button>}
                {isActive && <button type="button" className="link" disabled={busy} onClick={() => runAction(r, 'restart')}>{uiText('ops.restart')}</button>}
                {isActive && <button type="button" className="link" disabled={busy} onClick={() => runAction(r, 'reload')}>{uiText('ops.reload')}</button>}
                {isActive && <button type="button" className="link danger-text" disabled={busy} onClick={() => runAction(r, 'stop')}>{uiText('sftp.stop')}</button>}
                {canToggleAuto && (
                  <button type="button" className="link" disabled={busy} onClick={() => runAction(r, r.autostart === 'enabled' ? 'disable' : 'enable')}>
                    {r.autostart === 'enabled' ? uiText('ops.disableAtBoot2') : uiText('ops.enableAtBoot2')}
                  </button>
                )}
                <button type="button" className="link" onClick={() => void openLogs(r)}>{uiText('ops.logs')}</button>
              </td>
            </tr>
          })}
        </tbody>
      </table>
      {!visible.length && !error && <div className="ops-empty">{loading ? <Spinner/> : uiText('ops.noMatchingServices')}</div>}
    </div>
  </div>
}
