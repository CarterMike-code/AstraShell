import { uiText } from '../core/ui-text'
import { version as packageVersion } from '../../package.json'
import { useEffect, useState } from 'react'
import { Download, ExternalLink, FolderOpen, Play, RefreshCw } from 'lucide-react'
import { t } from '../core/i18n'
import { errorMessage } from '../core/shared'
import { web } from '../core/workspace'
import { installErrorKey, type DownloadedUpdate, type ReleaseNotice, type UpdateDownloadProgress } from '../core/update-check'
import type { UI } from './common'

export function AboutSettings({ ws }: UI) {
  const loc = ws.prefs.locale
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
        window.dispatchEvent(new CustomEvent('astra:update-available', { detail: { version: res.latest.version } }))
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
      const result = await window.astra.installUpdate(downloadedUpdate.version)
      setChannelMsg(t(loc, result.mode === 'silent' ? 'update.pending' : 'update.launched', { version: downloadedUpdate.version }))
    } catch (err) {
      const key = installErrorKey(err)
      if (key === 'update.unverified') setDownloadedUpdate(null)
      setChannelMsg(t(loc, key))
    } finally {
      setUpdateBusy(null)
    }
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
    <h3>{t(loc, 'settings.about')}</h3>
    <div className="pref-box">
      <div className="pref-row">
        <div>
          <strong>AstraShell</strong>
          <p>{t(loc, 'about.currentVersion', { version: packageVersion })} · {web ? t(loc, 'settings.webEdition') : t(loc, 'settings.desktopEdition')}</p>
        </div>
      </div>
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
              <button type="button" className="small-button" onClick={() => void window.astra?.revealUpdate?.(downloadedUpdate.version)
                .catch(() => setChannelMsg(t(loc, 'update.revealFailed')))}>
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
