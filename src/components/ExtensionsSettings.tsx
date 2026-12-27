import { uiText } from '../core/ui-text'
import {version as packageVersion} from '../../package.json'
import { useState } from 'react'
import { CheckCircle2, Play, Plus, Puzzle, ShieldAlert, Trash2, Upload } from 'lucide-react'
import { PROTOCOL_CAPABILITIES, validateProtocolEndpoint, type ProtocolKind } from '../core/protocols'
import type { ExtensionManifest } from '../core/extensions'
import { t } from '../core/i18n'
import { errorMessage } from '../core/shared'
import { Switch, Tool, type UI } from './common'

const SAMPLE_SKILL: ExtensionManifest = {
  id: 'astra.sample-nginx-check',
  get name() { return uiText('Nginx 快速巡检 Skill') },
  version: '1.0.0',
  kind: 'runbook-skill',
  get description() { return uiText('声明式只读巡检剧本示例（零代码执行、零外链）') },
  enabled: true,
  runbook: {
    id: 'nginx-readonly-check',
    get name() { return uiText('Nginx 配置与进程巡检') },
    canaryCount: 1,
    stopOnCanaryFailure: true,
    steps: [
      { id: 'n1', get title() { return uiText('检查主进程') }, command: 'ps aux', timeoutMs: 10000 },
      { id: 'n2', get title() { return uiText('查看磁盘剩余') }, command: 'df -h /', timeoutMs: 10000 },
    ],
  },
}

export function ExtensionsSettings({ ws }: UI) {
  const [proto, setProto] = useState<ProtocolKind>('ssh')
  const [addr, setAddr] = useState('127.0.0.1')
  const [port, setPort] = useState('22')
  const [serialDev, setSerialDev] = useState('COM3')
  const [baud, setBaud] = useState('115200')
  const [viaTunnel, setViaTunnel] = useState(true)
  const [checkMsg, setCheckMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [updateMsg, setUpdateMsg] = useState('')

  const list = ws.extensionList
  const loc = ws.prefs.locale

  const importExt = () => {
    const el = document.createElement('input')
    el.type = 'file'
    el.accept = '.json,application/json'
    el.onchange = async () => {
      const file = el.files?.[0]
      if (!file) return
      try {
        const installed = ws.installExtension(await file.text())
        ws.notify(uiText('已安装声明式扩展：') + installed.name)
      } catch (e) { ws.notify(errorMessage(e), 'error') }
    }
    el.click()
  }

  const installSample = () => {
    try {
      const installed = ws.installExtension(SAMPLE_SKILL)
      ws.notify(uiText('已安装示例 Skill：') + installed.name)
    } catch (e) { ws.notify(errorMessage(e), 'error') }
  }

  const validateProto = () => {
    const res = proto === 'serial'
      ? validateProtocolEndpoint({ protocol: 'serial', serial: { device: serialDev.trim(), baudRate: Number(baud), dataBits: 8, parity: 'none', stopBits: 1 } })
      : validateProtocolEndpoint({ protocol: proto, address: addr.trim(), port: Number(port), viaSshTunnel: viaTunnel })
    setCheckMsg({ ok: res.ok, text: res.error || res.warning || uiText('配置合法，可以安全接入') })
  }

  const verifyLocalUpdateManifest = () => {
    const el = document.createElement('input')
    el.type = 'file'
    el.accept = '.json,application/json'
    el.onchange = async () => {
      const file = el.files?.[0]
      if (!file) return
      try {
        if (file.size > 64 * 1024) throw new Error(uiText('更新清单过大'))
        const raw = JSON.parse(await file.text()) as { version?: string; sha256?: string; channel?: string; notes?: string }
        if (!raw.version || !/^\d+\.\d+\.\d+$/.test(raw.version)) throw new Error(uiText('清单缺少合法 semver 版本号'))
        if (!raw.sha256 || !/^[0-9a-f]{64}$/i.test(raw.sha256)) throw new Error(uiText('清单缺少 64 位 SHA-256 校验值'))
        setUpdateMsg(uiText('清单校验通过：目标版本 v{0}（当前 {1}）· SHA-256 {2}… · 零后台自动联网，请核验签名后手动升级', raw.version, packageVersion, raw.sha256.slice(0, 16)))
      } catch (e) { setUpdateMsg(uiText('清单校验失败：') + errorMessage(e)) }
    }
    el.click()
  }

  return <>
    <h3>{t(loc, 'ext.sandboxTitle')}</h3>
    <div className="pref-box">
      <div className="pref-row">
        <div>
          <strong>{t(loc, 'ext.localManage')}（{list.length}/32）</strong>
          <p>{t(loc, 'ext.localHint')}</p>
        </div>
        <div className="button-group">
          <button type="button" className="small-button" onClick={installSample}><Plus size={14}/>{t(loc, 'ext.installSample')}</button>
          <button type="button" className="small-button" onClick={importExt}><Upload size={14}/>{t(loc, 'ext.importJson')}</button>
        </div>
      </div>
      {list.length === 0 ? <p className="privacy-empty">{t(loc, 'ext.empty')}</p> : list.map(ext => (
        <div className="pref-row" key={ext.id}>
          <div>
            <strong><Puzzle size={13} style={{ verticalAlign: '-2px', marginRight: 4 }}/>{ext.name} <small style={{ opacity: 0.7 }}>v{ext.version} · {ext.kind}</small></strong>
            {ext.description && <p>{ext.description}</p>}
          </div>
          <div className="button-group">
            {ext.kind === 'runbook-skill' && ext.runbook && (
              <button type="button" className="small-button" onClick={() => ws.show({ type: 'runbook', initial: ext.runbook })}>
                <Play size={13}/>{t(loc, 'ext.runSkill')}
              </button>
            )}
            <Switch label={uiText('启用 ') + ext.name} on={ext.enabled !== false} toggle={v => ws.toggleExtension(ext.id, v)}/>
            <Tool label={uiText('移除 ') + ext.name} icon={Trash2} onClick={() => ws.removeExtension(ext.id)}/>
          </div>
        </div>
      ))}
    </div>

    <h3>{t(loc, 'ext.protoTitle')}</h3>
    <div className="pref-box">
      {Object.values(PROTOCOL_CAPABILITIES).map(cap => {
        const noteKey = `ext.note.${cap.kind}` as const
        const badge = cap.runtimeAvailable
          ? <><CheckCircle2 size={13} style={{ verticalAlign: '-2px', marginRight: 3 }}/>{t(loc, 'ext.builtin')}</>
          : (cap.kind === 'telnet' || cap.kind === 'vnc') ? t(loc, 'ext.useTunnelBadge') : t(loc, 'ext.needNative')
        return <div className="pref-row" key={cap.kind}>
          <div>
            <strong>{cap.label} {cap.defaultPort ? `(:${cap.defaultPort})` : ''}</strong>
            <p>{t(loc, noteKey)}</p>
          </div>
          <span style={{ fontSize: 12, whiteSpace: 'nowrap', opacity: cap.runtimeAvailable ? 1 : 0.72 }}>
            {badge}
          </span>
        </div>
      })}
      <div className="pref-row pref-row-stack">
        <div>
          <strong>{t(loc, 'ext.endpointTitle')}</strong>
          <p>{t(loc, 'ext.endpointHint')}</p>
        </div>
        <div className="button-group">
          <select aria-label={uiText('协议类型')} value={proto} onChange={e => {
            const k = e.target.value as ProtocolKind
            setProto(k)
            const dp = PROTOCOL_CAPABILITIES[k].defaultPort
            if (dp) setPort(String(dp))
            setCheckMsg(null)
          }}>
            {Object.values(PROTOCOL_CAPABILITIES).map(c => <option key={c.kind} value={c.kind}>{c.label}</option>)}
          </select>
          {proto === 'serial' ? <>
            <input aria-label={uiText('串口设备')} style={{ width: 96 }} value={serialDev} onChange={e => setSerialDev(e.target.value)}/>
            <input aria-label={uiText('波特率')} style={{ width: 84 }} value={baud} onChange={e => setBaud(e.target.value)}/>
          </> : <>
            <input aria-label={uiText('协议主机地址')} style={{ width: 132 }} value={addr} onChange={e => setAddr(e.target.value)}/>
            <input aria-label={uiText('协议端口')} style={{ width: 68 }} value={port} onChange={e => setPort(e.target.value)}/>
            <label className="check-inline"><input type="checkbox" checked={viaTunnel} onChange={e => setViaTunnel(e.target.checked)}/><span>{t(loc, 'ext.viaTunnel')}</span></label>
          </>}
          <button type="button" className="small-button" onClick={validateProto}>{t(loc, 'ext.validate')}</button>
        </div>
      </div>
      {checkMsg && <p role="status" className={checkMsg.ok ? 'privacy-empty' : 'danger-text'} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {!checkMsg.ok && <ShieldAlert size={14}/>}{checkMsg.text}
      </p>}
    </div>

    <h3>{t(loc, 'ext.updateTitle')}</h3>
    <div className="pref-box">
      <div className="pref-row">
        <div>
          <strong>{t(loc, 'ext.updateRow')}</strong>
          <p>{t(loc, 'ext.updateHint')}</p>
        </div>
        <button type="button" className="small-button" onClick={verifyLocalUpdateManifest}>{t(loc, 'ext.verifyManifest')}</button>
      </div>
      {updateMsg && <p role="status" className="privacy-empty">{updateMsg}</p>}
    </div>
  </>
}
