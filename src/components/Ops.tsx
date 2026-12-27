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
      type: 'confirm', title: uiText('向 {0}（PID {1}）发送 {2}？', row.comm, row.pid, sig),
      message: uiText('将先确认 PID {0} 仍是 {1}，再发送 {2}。强制结束进程可能导致未保存数据丢失。', row.pid, row.comm, sig),
      confirm: uiText('发送 ') + sig, danger: sig === 'SIGKILL' || sig === 'SIGTERM',
      action: async () => {
        const check = await s.execCommand('ps -p ' + row.pid + ' -o comm=', 8000)
        if (check.stdout.trim() !== row.comm) throw new Error(uiText('目标进程已退出或 PID 已被其他进程复用，已取消操作'))
        const res = await s.execCommand('kill -' + sig + ' ' + row.pid, 8000)
        if (res.exitCode !== 0) throw new Error((res.stderr || uiText('发送信号失败')).trim())
        ws.notify(uiText('已发送 ') + sig + uiText(' 到 PID ') + row.pid)
        await refresh()
      },
    })
  }
  const header = (key: SortKey, label: string) => <button type="button" className="proc-sort" onClick={() => { if (sortKey === key) setAsc(!asc); else { setSortKey(key); setAsc(key === 'pid' || key === 'name' || key === 'user') } }}>
    {label}{sortKey === key ? (asc ? <ArrowUp size={11}/> : <ArrowDown size={11}/>) : null}</button>

  if (!s || s.demo) return <Empty icon={SquareTerminal} title={uiText('连接真实主机后查看进程')} detail={uiText('仅对真实 SSH 会话可用，示例主机不提供进程管理。')} />
  if (s.state !== 'connected') return <Empty icon={SquareTerminal} title={uiText('会话未连接')} detail={uiText('重新连接后可查看进程列表。')} />
  return <div className="ops-page">
    <div className="ops-toolbar">
      <input aria-label={uiText('筛选进程')} placeholder={uiText('按名称、命令行或用户筛选')} value={filter} onChange={e => setFilter(e.target.value)}/>
      <span className="ops-count">{visible.length} / {rows.length} {uiText('个进程')}{loading ? uiText(' · 刷新中') : uiText(' · 每 2 秒刷新')}</span>
      <button type="button" className="secondary small-button" onClick={() => void refresh()}><RefreshCw size={13}/>{uiText('刷新')}</button>
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="ops-table-wrap">
      <table className="ops-table" aria-label={uiText('进程列表')}>
        <thead><tr>
          <th>{header('pid', 'PID')}</th><th>{header('user', uiText('用户'))}</th><th>{header('rss', uiText('内存'))}</th>
          <th>{header('cpu', 'CPU%')}</th><th>{header('name', uiText('名称'))}</th><th>{uiText('命令行')}</th><th>{uiText('信号')}</th>
        </tr></thead>
        <tbody>
          {visible.slice(0, 400).map(r => <tr key={r.pid}>
            <td className="num">{r.pid}</td><td>{r.user}</td><td className="num">{(r.rss / 1048576).toFixed(1)} MB</td>
            <td className="num">{r.cpu.toFixed(1)}</td><td>{r.comm}</td><td className="cmd" title={r.command}>{r.command}</td>
            <td className="ops-signals">
              {SIGNALS.map(sig => <button key={sig} type="button" className={sig === 'SIGKILL' ? 'link danger-text' : 'link'} title={uiText('发送 ') + sig} onClick={() => signal(r, sig)}>{sig.replace('SIG', '')}</button>)}
            </td>
          </tr>)}
        </tbody>
      </table>
      {!rows.length && !error && <div className="ops-empty">{loading ? <Spinner/> : uiText('没有匹配的进程')}</div>}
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
    if (!validAddress(t)) { setError(uiText('请填写单个有效的 IP 地址或域名，不能包含空格或 shell 字符')); return }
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
      setOutput((text || uiText('(无输出)')).slice(0, 20000))
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setDiagBusy('') }
  }

  if (!s || s.demo) return <Empty icon={Network} title={uiText('连接真实主机后查看网络')} detail={uiText('监听端口、连接表与 ping / traceroute / DNS 诊断仅对真实 SSH 会话可用。')} />
  if (s.state !== 'connected') return <Empty icon={Network} title={uiText('会话未连接')} />
  return <div className="ops-page">
    <div className="ops-toolbar">
      <div className="ops-subtabs" role="tablist" aria-label={uiText('网络工具')}>
        <button type="button" role="tab" aria-selected={tab === 'ports'} onClick={() => setTab('ports')}>{uiText('端口与连接')}</button>
        <button type="button" role="tab" aria-selected={tab === 'diag'} onClick={() => setTab('diag')}>{uiText('主机检测')}</button>
      </div>
      {tab === 'ports' && <>
        <span className="ops-count">{ports.length} {uiText('条')}{source ? uiText(' · 来源 ') + source : ''}{loading ? uiText(' · 读取中') : ''}</span>
        <button type="button" className="secondary small-button" onClick={() => void loadPorts()}><RefreshCw size={13}/>{uiText('刷新')}</button>
      </>}
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    {tab === 'ports' ? <div className="ops-table-wrap">
      <table className="ops-table" aria-label={uiText('监听端口与连接')}>
        <thead><tr><th>{uiText('协议')}</th><th>{uiText('本地地址')}</th><th>{uiText('对端地址')}</th><th>{uiText('状态')}</th><th>{uiText('进程')}</th></tr></thead>
        <tbody>{ports.map((p, i) => <tr key={i}>
          <td>{p.proto}</td><td className="cmd">{p.local}</td><td className="cmd">{p.peer}</td><td>{p.state}</td><td>{p.process}</td>
        </tr>)}</tbody>
      </table>
      {!ports.length && !error && <div className="ops-empty">{loading ? <Spinner/> : uiText('没有读取到监听端口')}</div>}
    </div> : <div className="ops-diag">
      <div className="ops-toolbar">
        <input aria-label={uiText('检测目标')} placeholder={uiText('单个 IP 或域名，例如 1.1.1.1')} value={target} spellCheck={false} onChange={e => setTarget(e.target.value)}/>
        <label className="ops-inline">{uiText('次数')}<input aria-label={uiText('ping 次数')} inputMode="numeric" maxLength={2} value={count} onChange={e => setCount(e.target.value.replace(/\D/g, ''))}/></label>
        <label className="ops-inline">{uiText('间隔(秒)')}<input aria-label={uiText('ping 间隔')} inputMode="decimal" maxLength={3} value={interval} onChange={e => setIntervalSec(e.target.value.replace(/[^\d.]/g, ''))}/></label>
        <button type="button" className="secondary small-button" disabled={!!diagBusy} onClick={() => void runDiag('ping')}>{diagBusy === 'ping' ? uiText('执行中…') : 'Ping'}</button>
        <button type="button" className="secondary small-button" disabled={!!diagBusy} onClick={() => void runDiag('traceroute')}>{diagBusy === 'traceroute' ? uiText('执行中…') : uiText('路由追踪')}</button>
        <button type="button" className="secondary small-button" disabled={!!diagBusy} onClick={() => void runDiag('dns')}>{diagBusy === 'dns' ? uiText('执行中…') : uiText('DNS 解析')}</button>
      </div>
      <p className="ops-hint"><ShieldAlert size={13}/>{uiText('只接受单个目标，命令参数受限，输出最多 20000 字符。')}</p>
      {output && <pre className="ops-output" aria-label={uiText('诊断输出')}>{output}</pre>}
      {diagBusy && <div className="ops-empty"><Spinner/>{uiText('正在执行')} {diagBusy}…</div>}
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
  get start() { return uiText('启动') },
  get stop() { return uiText('停止') },
  get restart() { return uiText('重启') },
  get reload() { return uiText('重载配置') },
  get enable() { return uiText('开启开机自启') },
  get disable() { return uiText('关闭开机自启') },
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
        throw new Error((units.stderr || uiText('无法读取 systemd 服务列表')).trim())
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
          throw new Error((res.stderr || uiText('执行 systemctl {0} 失败（可能需要 root/sudo 权限）', action)).trim())
        }
        ws.notify(uiText('已{0}：{1}', label, row.name))
        await refresh()
      } finally {
        setBusyUnit('')
      }
    }
    if (s.host.production || action === 'stop' || action === 'restart' || action === 'disable') {
      ws.show({
        type: 'confirm',
        title: uiText('{0}服务 {1}？', label, row.name),
        message: uiText('将在远端执行 systemctl {0} {1}。{2}', action, row.unit, action === 'stop' ? uiText('停止服务可能中断线上业务。') : ''),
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
          setLogText(text.slice(-18000)||uiText('暂无记录，请检查权限'))
        }
      }catch{if(!stale){setLogText(uiText('读取失败，请检查日志权限'));return}}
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
    if(res.exitCode||!/^\/(?:etc|usr\/lib|lib)\/systemd\/system\/[\w.:@-]+\.(?:service|timer|socket|target)$/.test(path)||path.split('/').at(-1)!==logUnit)throw Error(uiText('只允许编辑与单元同名的系统目录普通文件'))
    await ws.openText(s,path)
  }

  if (!s || s.demo) return <Empty icon={Server} title={uiText('连接真实主机后管理服务')} detail={uiText('systemd 服务查看、启停、自启开关与日志排查仅对真实 Linux SSH 会话可用。')} />
  if (s.state !== 'connected') return <Empty icon={Server} title={uiText('会话未连接')} detail={uiText('重新连接后可管理 systemd 服务。')} />
  if (unsupported) return <Empty icon={Server} title={uiText('当前主机未使用 systemd')} detail={uiText('未检测到 systemctl 或该容器/系统未通过 systemd 启动。')} />

  return <div className="ops-page">
    <div className="ops-toolbar">
      <input aria-label={uiText('筛选服务')} placeholder={uiText('按服务名或描述筛选（如 nginx、docker）')} value={filter} onChange={e => setFilter(e.target.value)}/>
      <div className="ops-subtabs" role="tablist" aria-label={uiText('服务状态筛选')}>
        {([
          ['all', uiText('全部 {0}', counts.all)],
          ['active', uiText('运行中 {0}', counts.active)],
          ['failed', uiText('异常 {0}', counts.failed)],
          ['inactive', uiText('已停止 {0}', counts.inactive)],
        ] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={statusFilter === key} onClick={() => setStatusFilter(key)}>{label}</button>
        ))}
      </div>
      <button type="button" className="secondary small-button" disabled={loading} onClick={() => void refresh()}><RefreshCw size={13}/>{uiText('刷新')}</button>
    </div>
    {error && <div className="form-error" role="alert">{error}</div>}
    {logUnit && (
      <div className="svc-log-pane" role="region" aria-label={logUnit + uiText(' 服务日志')}>
        <div className="svc-log-head">
          <strong><FileText size={13}/> {logUnit} {uiText('· 最近 80 行日志')}</strong>
          <div className="svc-log-actions">
            <select aria-label={uiText('日志级别')} value={priority} onChange={e=>level(e.target.value)}>
              <option value="all">{uiText('全部')}</option><option value="err">{uiText('错误以上')}</option><option value="warning">{uiText('警告以上')}</option><option value="info">{uiText('信息以上')}</option>
            </select>
            <button className="link" onClick={()=>auto(!follow)}>{follow?uiText('暂停刷新'):uiText('每 4 秒刷新')}</button>
            <button className="link" onClick={()=>ws.run(editUnit)}>{uiText('编辑 Unit')}</button>
            <button className="link" onClick={()=>ws.show({type:'confirm',title:uiText('重载单元配置？'),message:s.label+' · systemctl daemon-reload',confirm:uiText('确认重载'),danger:true,action:async()=>{
              if(ws.active!==s||s.reconnectingInfo)throw Error(uiText('会话已变化'))
              const res=await s.execCommand('systemctl daemon-reload',15000)
              if(res.exitCode!==0)throw Error(uiText('重载失败，请检查权限'))
              ws.notify(uiText('已重载单元配置'))
            }})}>{uiText('重载配置')}</button>
            {logText && !logLoading && (
              <button type="button" className="link" onClick={() => ws.askAi(uiText('请分析服务 {0} 最近的 journalctl 日志是否有异常：\n```\n{1}\n```', logUnit, logText.slice(-3500)))}>
                <Sparkles size={12}/>{uiText('让 AI 排查日志')}
              </button>
            )}
            <button type="button" className="link" onClick={() => { setLogUnit(''); setLogText('') }}><X size={13}/>{uiText('关闭')}</button>
          </div>
        </div>
        {logLoading ? <div className="ops-empty"><Spinner/>{uiText('正在读取 journalctl…')}</div> : <pre className="ops-output">{logText}</pre>}
      </div>
    )}
    <div className="ops-table-wrap">
      <table className="ops-table" aria-label={uiText('systemd 服务列表')}>
        <thead><tr>
          <th>{uiText('服务')}</th><th>{uiText('状态')}</th><th>{uiText('自启')}</th><th>{uiText('说明')}</th><th>{uiText('操作')}</th>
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
                {!isActive && <button type="button" className="link" disabled={busy} onClick={() => runAction(r, 'start')}>{uiText('启动')}</button>}
                {isActive && <button type="button" className="link" disabled={busy} onClick={() => runAction(r, 'restart')}>{uiText('重启')}</button>}
                {isActive && <button type="button" className="link" disabled={busy} onClick={() => runAction(r, 'reload')}>{uiText('重载')}</button>}
                {isActive && <button type="button" className="link danger-text" disabled={busy} onClick={() => runAction(r, 'stop')}>{uiText('停止')}</button>}
                {canToggleAuto && (
                  <button type="button" className="link" disabled={busy} onClick={() => runAction(r, r.autostart === 'enabled' ? 'disable' : 'enable')}>
                    {r.autostart === 'enabled' ? uiText('禁用自启') : uiText('设为自启')}
                  </button>
                )}
                <button type="button" className="link" onClick={() => void openLogs(r)}>{uiText('日志')}</button>
              </td>
            </tr>
          })}
        </tbody>
      </table>
      {!visible.length && !error && <div className="ops-empty">{loading ? <Spinner/> : uiText('没有匹配的服务')}</div>}
    </div>
  </div>
}
