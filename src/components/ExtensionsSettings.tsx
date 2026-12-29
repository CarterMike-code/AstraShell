import { uiText } from '../core/ui-text'
import {version as packageVersion} from '../../package.json'
import { useEffect, useState } from 'react'
import { CheckCircle2, Download, ExternalLink, FolderOpen, Play, Plus, Puzzle, RefreshCw, ShieldAlert, Trash2, Upload } from 'lucide-react'
import { PROTOCOL_CAPABILITIES, validateProtocolEndpoint, type ProtocolKind } from '../core/protocols'
import type { ExtensionManifest } from '../core/extensions'
import { t } from '../core/i18n'
import { errorMessage } from '../core/shared'
import type { DownloadedUpdate, ReleaseNotice, UpdateDownloadProgress } from '../core/update-check'
import { Switch, Tool, type UI } from './common'

const SAMPLE_SKILL: ExtensionManifest = {
  id: 'astra.sample-nginx-check',
  get name() { return uiText('ext.nginxHealthCheck') },
  version: '1.0.0',
  kind: 'runbook-skill',
  get description() { return uiText('ext.readOnlyExampleRunbookWithNoEmbedded') },
  enabled: true,
  runbook: {
    id: 'nginx-readonly-check',
    get name() { return uiText('ext.nginxConfigurationAndProcesses') },
    canaryCount: 1,
    stopOnCanaryFailure: true,
    steps: [
      { id: 'n1', get title() { return uiText('ext.checkTheMainProcess') }, command: 'ps aux', timeoutMs: 10000 },
      { id: 'n2', get title() { return uiText('ext.checkFreeDiskSpace') }, command: 'df -h /', timeoutMs: 10000 },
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
  const [updateBusy, setUpdateBusy] = useState<'checking' | 'downloading' | 'installing' | null>(null)
  const [releaseNotice, setReleaseNotice] = useState<ReleaseNotice | null>(null)
  const [downloadProgress, setDownloadProgress] = useState<UpdateDownloadProgress | null>(null)
  const [downloadedUpdate, setDownloadedUpdate] = useState<DownloadedUpdate | null>(null)
  const [channelMsg, setChannelMsg] = useState('')

  useEffect(() => {
    const onProgress = (event: Event) => {
      const detail = (event as CustomEvent<UpdateDownloadProgress>).detail
      if (detail) setDownloadProgress(detail)
    }
    window.addEventListener('astra:update-progress', onProgress)
    return () => { window.removeEventListener('astra:update-progress', onProgress) }
  }, [])

  const list = ws.extensionList
  const loc = ws.prefs.locale

  const checkUpdatesManual = async () => {
    if (!window.astra?.checkUpdateNow) {
      setChannelMsg(t(loc, 'update.desktopOnly'))
      return
    }
    setUpdateBusy('checking')
    setChannelMsg('')
    setDownloadedUpdate(null)
    try {
      const res = await window.astra.checkUpdateNow()
      if (res.error) {
        setReleaseNotice(null)
        setChannelMsg(t(loc, 'update.failed') + res.error)
      } else if (res.latest) {
        setReleaseNotice(res.latest)
        setChannelMsg(t(loc, 'update.available', { version: res.latest.version }))
      } else {
        setReleaseNotice(null)
        setChannelMsg(t(loc, 'update.upToDate', { version: res.currentVersion }))
      }
    } catch (err) {
      setChannelMsg(t(loc, 'update.failed') + errorMessage(err))
    } finally {
      setUpdateBusy(null)
    }
  }

  const downloadReleaseManual = async () => {
    if (!releaseNotice || !window.astra?.downloadUpdate) return
    setUpdateBusy('downloading')
    setChannelMsg('')
    try {
      const done = await window.astra.downloadUpdate(releaseNotice.version)
      setDownloadedUpdate(done)
      setChannelMsg(t(loc, 'update.verified', { version: done.version, sha: done.sha256.slice(0, 16) }))
    } catch (err) {
      setChannelMsg(t(loc, 'update.failed') + errorMessage(err))
    } finally {
      setUpdateBusy(null)
    }
  }

  const installReleaseManual = async () => {
    if (!downloadedUpdate || !window.astra?.installUpdate) return
    setUpdateBusy('installing')
    try {
      await window.astra.installUpdate(downloadedUpdate.version)
      setChannelMsg(t(loc, 'update.launched', { version: downloadedUpdate.version }))
    } catch (err) {
      setChannelMsg(t(loc, 'update.failed') + errorMessage(err))
    } finally {
      setUpdateBusy(null)
    }
  }

  const importExt = () => {
    const el = document.createElement('input')
    el.type = 'file'
    el.accept = '.json,application/json'
    el.onchange = async () => {
      const file = el.files?.[0]
      if (!file) return
      try {
        const installed = ws.installExtension(await file.text())
        ws.notify(uiText('ext.installedExtension') + installed.name)
      } catch (e) { ws.notify(errorMessage(e), 'error') }
    }
    el.click()
  }

  const installSample = () => {
    try {
      const installed = ws.installExtension(SAMPLE_SKILL)
      ws.notify(uiText('ext.installedSampleSkill') + installed.name)
    } catch (e) { ws.notify(errorMessage(e), 'error') }
  }

  const validateProto = () => {
    const res = proto === 'serial'
      ? validateProtocolEndpoint({ protocol: 'serial', serial: { device: serialDev.trim(), baudRate: Number(baud), dataBits: 8, parity: 'none', stopBits: 1 } })
      : validateProtocolEndpoint({ protocol: proto, address: addr.trim(), port: Number(port), viaSshTunnel: viaTunnel })
    setCheckMsg({ ok: res.ok, text: res.error || res.warning || uiText('ext.configurationIsValid') })
  }

  const verifyLocalUpdateManifest = () => {
    const el = document.createElement('input')
    el.type = 'file'
    el.accept = '.json,application/json'
    el.onchange = async () => {
      const file = el.files?.[0]
      if (!file) return
      try {
        if (file.size > 64 * 1024) throw new Error(uiText('ext.updateManifestTooLarge'))
        const raw = JSON.parse(await file.text()) as { version?: string; sha256?: string; channel?: string; notes?: string }
        if (!raw.version || !/^\d+\.\d+\.\d+$/.test(raw.version)) throw new Error(uiText('ext.expectedAValidSemanticVersion'))
        if (!raw.sha256 || !/^[0-9a-f]{64}$/i.test(raw.sha256)) throw new Error(uiText('ext.expectedA64DigitSha256Hash'))
        setUpdateMsg(uiText('ext.manifestValidVP0InstalledP1Sha', raw.version, packageVersion, raw.sha256.slice(0, 16)))
      } catch (e) { setUpdateMsg(uiText('ext.manifestVerificationFailed') + errorMessage(e)) }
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
            <Switch label={uiText('ext.enable') + ext.name} on={ext.enabled !== false} toggle={v => ws.toggleExtension(ext.id, v)}/>
            <Tool label={uiText('ext.remove') + ext.name} icon={Trash2} onClick={() => ws.removeExtension(ext.id)}/>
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
          <select aria-label={uiText('ext.protocol')} value={proto} onChange={e => {
            const k = e.target.value as ProtocolKind
            setProto(k)
            const dp = PROTOCOL_CAPABILITIES[k].defaultPort
            if (dp) setPort(String(dp))
            setCheckMsg(null)
          }}>
            {Object.values(PROTOCOL_CAPABILITIES).map(c => <option key={c.kind} value={c.kind}>{c.label}</option>)}
          </select>
          {proto === 'serial' ? <>
            <input aria-label={uiText('ext.serialDevice')} style={{ width: 96 }} value={serialDev} onChange={e => setSerialDev(e.target.value)}/>
            <input aria-label={uiText('ext.baudRate')} style={{ width: 84 }} value={baud} onChange={e => setBaud(e.target.value)}/>
          </> : <>
            <input aria-label={uiText('ext.hostAddress')} style={{ width: 132 }} value={addr} onChange={e => setAddr(e.target.value)}/>
            <input aria-label={uiText('ext.port')} style={{ width: 68 }} value={port} onChange={e => setPort(e.target.value)}/>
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
      <div className="pref-row pref-row-stack">
        <div>
          <strong>{t(loc, 'ext.updateManualRow', { version: packageVersion })}</strong>
          <p>{t(loc, 'ext.updateManualHint')}</p>
        </div>
        <div className="button-group">
          <button type="button" className="small-button" disabled={updateBusy !== null} onClick={() => void checkUpdatesManual()}>
            <RefreshCw size={13}/>{updateBusy === 'checking' ? t(loc, 'update.checking') : t(loc, 'update.checkNow')}
          </button>
          {releaseNotice && releaseNotice.installer && releaseNotice.checksums && !downloadedUpdate && updateBusy !== 'downloading' && (
            <button type="button" className="small-button" disabled={updateBusy !== null} onClick={() => void downloadReleaseManual()}>
              <Download size={13}/>{t(loc, 'update.download')}
            </button>
          )}
          {updateBusy === 'downloading' && (
            <button type="button" className="small-button" onClick={() => void window.astra?.cancelUpdateDownload?.()}>
              {t(loc, 'update.cancel')}
            </button>
          )}
          {downloadedUpdate && (
            <>
              <button type="button" className="small-button" disabled={updateBusy === 'installing'} onClick={() => void installReleaseManual()}>
                <Play size={13}/>{updateBusy === 'installing' ? t(loc, 'update.installing') : t(loc, 'update.install')}
              </button>
              <button type="button" className="small-button" onClick={() => void window.astra?.revealUpdate?.(downloadedUpdate.version)}>
                <FolderOpen size={13}/>{t(loc, 'update.reveal')}
              </button>
            </>
          )}
          {releaseNotice && (
            <button type="button" className="small-button" onClick={() => void window.astra?.openHttp(releaseNotice.url)}>
              <ExternalLink size={13}/>{t(loc, 'update.open')}
            </button>
          )}
        </div>
      </div>
      {updateBusy === 'downloading' && downloadProgress && (
        <p role="status" className="privacy-empty">
          {downloadProgress.phase === 'provenance'
            ? t(loc, 'update.verifyingProvenance', { version: downloadProgress.version })
            : downloadProgress.phase === 'verifying'
              ? t(loc, 'update.verifying', { version: downloadProgress.version })
              : t(loc, 'update.downloading', {
                version: downloadProgress.version,
                percent: downloadProgress.totalBytes
                  ? Math.min(100, Math.round((downloadProgress.downloadedBytes / downloadProgress.totalBytes) * 100))
                  : 0,
              })}
        </p>
      )}
      {channelMsg && <p role="status" className="privacy-empty">{channelMsg}</p>}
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
