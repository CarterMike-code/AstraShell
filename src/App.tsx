import { uiText } from './core/ui-text'
import {useEffect, useState, useSyncExternalStore} from 'react'
import type {CSSProperties} from 'react'
import { Sidebar, TopBar, StatusBar } from './components/Chrome'
import { TerminalStage } from './components/TerminalStage'
import { Drawer } from './components/Drawer'
import { Monitor } from './components/Monitor'
import { ChallengeDialog } from './components/ChallengeDialog'
import { systemFromSample } from './core/terminal-options'
import { Dialogs } from './components/Dialogs'
import { Resizer, panelSize } from './components/Resizer'
import { Definitions, Menu, Toast, Tooltips, type UI } from './components/common'
import { Splash, markSplashSeen, shouldShowSplash } from './components/Splash'
import { isMac } from './core/workspace'
import { clamp, errorMessage } from './core/shared'
import { t } from './core/i18n'
import { installErrorKey, shouldShowNotice, type DownloadedUpdate, type ReleaseNotice, type UpdateDownloadProgress } from './core/update-check'

const UPDATE_DISMISS_KEY = 'astrashell.v1.updateDismissed'

function UpdateNotice({locale, onNotice}:{locale: 'zh-CN' | 'en-US'; onNotice?: (version: string | undefined) => void}) {
  const [notice, setNotice] = useState<ReleaseNotice>()
  const [progress, setProgress] = useState<UpdateDownloadProgress>()
  const [downloaded, setDownloaded] = useState<DownloadedUpdate>()
  const [statusMsg, setStatusMsg] = useState('')
  const [busy, setBusy] = useState<'downloading' | 'installing' | null>(null)
  useEffect(() => {
    let cancelled = false
    const dismissed = localStorage.getItem(UPDATE_DISMISS_KEY)
    void window.astra?.checkUpdate?.().then(result => {
      if (!cancelled && shouldShowNotice(result ?? undefined, dismissed)) { setNotice(result!); onNotice?.(result!.version) }
    }).catch(() => {})
    const onProgress = (event: Event) => {
      const detail = (event as CustomEvent<UpdateDownloadProgress>).detail
      if (!cancelled && detail) setProgress(detail)
    }
    window.addEventListener('astra:update-progress', onProgress)
    return () => { cancelled = true; window.removeEventListener('astra:update-progress', onProgress) }
  }, [])
  if (!notice) return null
  const canDownload = Boolean(
    notice.installer && notice.checksums && window.astra?.downloadUpdate && window.astra?.installUpdate
      && window.astra.platform === 'win32',
  )
  const pct = progress?.totalBytes
    ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100))
    : 0
  const startDownload = async () => {
    if (!window.astra?.downloadUpdate) return
    setBusy('downloading')
    setStatusMsg('')
    try {
      const done = await window.astra.downloadUpdate(notice.version)
      setDownloaded(done)
    } catch (err) {
      setStatusMsg(t(locale, 'update.failed') + errorMessage(err))
    } finally {
      setBusy(null)
    }
  }
  const runInstall = async () => {
    if (!window.astra?.installUpdate || !downloaded) return
    setBusy('installing')
    setStatusMsg('')
    try {
      const result = await window.astra.installUpdate(downloaded.version)
      setStatusMsg(t(locale, result.mode === 'silent' ? 'update.pending' : 'update.launched', { version: downloaded.version }))
    } catch (err) {
      const key = installErrorKey(err)
      if (key === 'update.unverified') setDownloaded(undefined)
      setStatusMsg(t(locale, key))
    } finally {
      setBusy(null)
    }
  }
  return <div className="update-notice" role="status">
    <span>
      {statusMsg
        ? statusMsg
        : busy === 'downloading'
          ? (progress?.phase === 'provenance'
            ? t(locale, 'update.verifyingProvenance', { version: notice.version })
            : progress?.phase === 'verifying'
              ? t(locale, 'update.verifying', { version: notice.version })
              : t(locale, 'update.downloading', { version: notice.version, percent: pct }))
          : downloaded
            ? t(locale, 'update.verified', { version: downloaded.version, sha: downloaded.sha256.slice(0, 16) })
            : t(locale, 'update.available', { version: notice.version })}
    </span>
    {canDownload && !downloaded && busy !== 'downloading' && (
      <button type="button" className="link" onClick={() => void startDownload()}>{t(locale, 'update.download')}</button>
    )}
    {busy === 'downloading' && (
      <button type="button" className="link" onClick={() => void window.astra?.cancelUpdateDownload?.()}>{t(locale, 'update.cancel')}</button>
    )}
    {downloaded && (
      <>
        <button type="button" className="link" disabled={busy === 'installing'} onClick={() => void runInstall()}>
          {busy === 'installing' ? t(locale, 'update.installing') : t(locale, 'update.install')}
        </button>
        <button type="button" className="link" onClick={() => void window.astra?.revealUpdate?.(downloaded.version)
          .catch(() => setStatusMsg(t(locale, 'update.revealFailed')))}>
          {t(locale, 'update.reveal')}
        </button>
      </>
    )}
    <button type="button" className="link" onClick={() => void window.astra?.openHttp(notice.url)}>{t(locale, 'update.open')}</button>
    <button type="button" className="link" onClick={() => {
      localStorage.setItem(UPDATE_DISMISS_KEY, notice.version)
      setNotice(undefined)
      onNotice?.(undefined)
    }}>{t(locale, 'update.dismiss')}</button>
  </div>
}

export function App({ws}:UI) {
  useSyncExternalStore(ws.subscribe,ws.snapshot)
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const [splashPhase, setSplashPhase] = useState<'active' | 'exiting' | 'done'>(() => {
    const show = shouldShowSplash(ws.prefs.reducedMotion)
    if (show) markSplashSeen()
    return show ? 'active' : 'done'
  })
  const [splashRun, setSplashRun] = useState(0)
  const [updateAvailable, setUpdateAvailable] = useState<string>()
  useEffect(() => {
    const protectEditor = (event: BeforeUnloadEvent) => {
      if (ws.sheet?.type !== 'editor') return
      event.preventDefault()
      event.returnValue = false
      ws.notify(uiText('workspace.saveOrCloseTheEditorBeforeQuitting'), 'info')
    }
    window.addEventListener('beforeunload', protectEditor)
    return () => window.removeEventListener('beforeunload', protectEditor)
  }, [ws])
  useEffect(() => {
    const onAvailable = (event: Event) => {
      const version = (event as CustomEvent<{version?: string}>).detail?.version
      if (version) setUpdateAvailable(version)
    }
    window.addEventListener('astra:update-available', onAvailable)
    return () => window.removeEventListener('astra:update-available', onAvailable)
  }, [])
  const dark = ws.prefs.theme === 'dark' || (ws.prefs.theme === 'system' && systemDark)
  const active = ws.active
  const sampling = ws.prefs.monitorSeconds
  const wall=ws.sheet?.type==='fleet'
  const side = ws.side && !ws.focused
  const monitor = ws.monitor && !ws.focused
  const bottom = ws.bottom && !ws.focused
  const nativeMac = window.astra?.platform === 'darwin'
  const overlay = ws.narrow && side || ws.overlayMonitor && monitor
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const change = () => setSystemDark(media.matches)
    const resize = () => ws.resize()
    const replay = () => { setSplashRun(n => n + 1); setSplashPhase('active') }
    window.addEventListener('resize',resize)
    window.addEventListener('astra:replay-splash',replay)
    media.addEventListener('change',change)
    return () => {
      window.removeEventListener('resize',resize)
      window.removeEventListener('astra:replay-splash',replay)
      media.removeEventListener('change',change)
    }
  },[ws])
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.classList.toggle('reduce-motion', ws.prefs.reducedMotion)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',dark?'#21201E':'#F9F8F6')
  },[dark,ws.prefs.reducedMotion])
  useEffect(() => {
    if (!active || active.state !== 'connected' || !sampling) return
    let timer: number
    let stopped=false, errors=0
    const tick = async () => {
      if(stopped)return
      if(document.hidden||document.querySelector('.screen-lock')){timer=window.setTimeout(tick,5000);return}
      await active.sample()
      if(stopped)return
      errors=active.monitorError?Math.min(errors+1,6):0
      timer=window.setTimeout(tick,Math.min(60000,sampling*1000*2**errors))
      if(!active.demo && active.latest && active.host.os==='linux'){
        const os=systemFromSample(active.latest.os)
        if(os!=='linux'){
          active.host.os=os
          const saved=ws.hosts.find(h=>h.id===active.host.id&&h.address===active.host.address&&h.os==='linux')
          if(saved)ws.setHost({...saved,os})
          else ws.update()
        }
      }
    }
    void tick()
    return () => {stopped=true;clearTimeout(timer)}
  },[active,active?.state,sampling])
  useEffect(()=>{
    if(!wall||!sampling)return
    let stop=false
    const collect=async()=>{
      if(document.hidden||document.querySelector('.screen-lock'))return
      const sessions=ws.connected.filter(s=>s!==ws.active&&!s.isLocal)
      for(let i=0;i<sessions.length&&!stop;i+=4)await Promise.all(sessions.slice(i,i+4).map(s=>s.sample()))
    }
    void collect()
    const timer=setInterval(()=>void collect(),Math.max(10,sampling)*1000)
    return ()=>{stop=true;clearInterval(timer)}
  },[wall,sampling,ws])
  useEffect(() => {
    const listener = (e:KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('.screen-lock')) return
      const key = e.key.toLowerCase()
      if (ws.menu) {
        if (key === 'escape') { ws.dismissMenu(); ws.refocus(); e.preventDefault() }
        return
      }
      if (ws.sheet || ws.challenges.length) return
      const target = e.target as HTMLElement
      const terminal = target.classList.contains('xterm-helper-textarea')
      if (!terminal && (target.matches('input,textarea') || target.isContentEditable)) return
      // Leave readline, vim and tmux control codes to the focused PTY.
      if (terminal && !isMac && e.ctrlKey && !e.shiftKey && /^[a-z]$/.test(key)) return
      if (key === 'escape') {
        if (ws.searchSession) ws.toggleSearch()
        else if (ws.focused) ws.toggle('focused')
        else if (ws.narrow && ws.side) ws.toggle('side')
        else if (ws.overlayMonitor && ws.monitor) ws.toggle('monitor')
        else if (ws.mobile && ws.bottom) ws.toggle('bottom')
        else return
        e.preventDefault()
        return
      }
      if (ws.split && e.altKey && (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey) {
        const dir = e.key === 'ArrowLeft' ? 'left' : e.key === 'ArrowRight' ? 'right' : e.key === 'ArrowUp' ? 'up' : e.key === 'ArrowDown' ? 'down' : ''
        if (dir) { ws.focusPane(dir); e.preventDefault(); e.stopPropagation(); return }
      }
      if (e.shiftKey && (isMac ? e.metaKey : e.ctrlKey) && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        ws.jumpCommand(e.key === 'ArrowUp' ? -1 : 1)
        e.preventDefault(); e.stopPropagation(); return
      }
      if (!(isMac ? e.metaKey : e.ctrlKey) || e.altKey) return
      if (key==='k' || key==='t') ws.show({type:'palette'})
      else if (key==='n') ws.show({type:'host'})
      else if (key===',') ws.show({type:'settings'})
      else if (key==='b') ws.toggle('side')
      else if (key==='j') ws.toggle('bottom')
      else if (key==='f') ws.toggleSearch()
      else if (key==='d' && e.shiftKey) ws.toggleSplit()
      else if (key==='w' && ws.active) ws.askClose(ws.active)
      else if (key==='=' || key==='+' || key==='-' || key==='0') ws.preference('fontSize',key==='0'?14:clamp(ws.prefs.fontSize+(key==='-'?-1:1),11,24))
      else if (/^[1-9]$/.test(key) && ws.sessions[Number(key)-1]) ws.activate(ws.sessions[Number(key)-1])
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown',listener,true)
    return () => window.removeEventListener('keydown',listener,true)
  },[ws])
  const view = [
    'shell', side && 'with-side', bottom && 'with-drawer', monitor && 'with-monitor',
    ws.focused && 'focus-mode', nativeMac && 'native-mac',
    splashPhase === 'active' && 'splash-under',
    splashPhase === 'exiting' && 'splash-reveal',
  ].filter(Boolean).join(' ')
  const sizes = {
    '--side':panelSize(ws,'side')+'px','--monitor':panelSize(ws,'monitor')+'px',
    '--drawer':panelSize(ws,'drawer')+'px',
  } as CSSProperties
  return <>
    <Definitions/>
    <div className={view} style={sizes} inert={!!ws.sheet}>
      <div className="side-slot">
        <Sidebar ws={ws} dark={dark} updateAvailable={updateAvailable}/>
        {side && !ws.narrow && <Resizer ws={ws} kind="side"/>}
      </div>
      <main className="work-area">
        <TopBar ws={ws}/>
        <UpdateNotice locale={ws.prefs.locale === 'en-US' ? 'en-US' : 'zh-CN'} onNotice={setUpdateAvailable}/>
        <div className="panels">
          <div className="main-stack">
            <TerminalStage ws={ws} dark={dark}/>
            <div className="drawer-slot">
              {bottom && <Resizer ws={ws} kind="drawer"/>}
              <Drawer ws={ws}/>
            </div>
          </div>
          <div className="monitor-slot">
            {monitor && !ws.overlayMonitor && <Resizer ws={ws} kind="monitor"/>}
            <Monitor ws={ws}/>
          </div>
        </div>
        <StatusBar ws={ws}/>
      </main>
      {overlay && <button className="scrim" aria-label={uiText('app.collapsePanel')} onClick={() => ws.toggle(ws.narrow && side?'side':'monitor')}/>}
    </div>
    <Dialogs ws={ws}/>
    {ws.challenges[0]&&<ChallengeDialog key={ws.challenges[0].id} ws={ws} request={ws.challenges[0]}/>}
    <Menu ws={ws}/>
    <Toast ws={ws}/>
    <Tooltips/>
    {splashPhase !== 'done' && (
      <Splash
        key={splashRun}
        dark={dark}
        onPhaseChange={setSplashPhase}
        onDone={() => setSplashPhase('done')}
      />
    )}
  </>
}
