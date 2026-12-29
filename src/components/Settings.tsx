import { uiText } from '../core/ui-text'
import {version as packageVersion} from '../../package.json'
import {RuleSettings} from './RuleSettings'
import {LockSettings} from './ScreenLock'
import {ExtensionsSettings} from './ExtensionsSettings'
import {AboutSettings} from './AboutSettings'
import {useEffect, useRef, useState} from 'react'
import type {CSSProperties, ReactNode} from 'react'
import {
  ArrowDownToLine, ArrowUpFromLine, ChevronDown, Keyboard, Laptop, LockKeyhole, Minus, Moon,
  Info, Paintbrush, Plus, Puzzle, Settings, Sun, Terminal, Trash2,
} from 'lucide-react'
import { appMod, mod, web, type Sheet } from '../core/workspace'
import { clamp, errorMessage, fileTime } from '../core/shared'
import { exportProfiles, importProfiles } from '../core/config'
import { decryptSyncBundle, encryptSyncBundle, mergeSyncDatasets, type SyncConflict, type SyncRecord } from '../core/sync-crypto'
import { TERMINAL_THEMES } from '../core/themes'
import { LOCALES, normalizeLocale, t, type Locale, type MessageKey } from '../core/i18n'
import type { Host, KnownHost } from '../core/types'
import { Switch, Tool, type UI } from './common'
import { Frame, Segments } from './DialogFrame'

function Row({name,hint,stack,children}:{name:string;hint?:string;stack?:boolean;children:ReactNode}) {
  return <div className={stack ? 'pref-row pref-row-stack' : 'pref-row'}><div><strong>{name}</strong>{hint && <p>{hint}</p>}</div>{children}</div>
}
const pageMeta: ReadonlyArray<{ value: 'appearance' | 'terminal' | 'privacy' | 'extensions' | 'keys' | 'about'; labelKey: MessageKey; icon: typeof Paintbrush }> = [
  {value:'appearance',labelKey:'settings.appearance',icon:Paintbrush},
  {value:'terminal',labelKey:'settings.terminal',icon:Terminal},
  {value:'privacy',labelKey:'settings.privacy',icon:LockKeyhole},
  {value:'extensions',labelKey:'settings.extensions',icon:Puzzle},
  {value:'keys',labelKey:'settings.keys',icon:Keyboard},
  {value:'about',labelKey:'settings.about',icon:Info},
]
function rangeStyle(value: number): CSSProperties {
  const fraction = clamp(value, 0, 1)
  return { '--range-fill': 100 * fraction + '%', '--range-hue': 24 + 54 * fraction + '%' } as CSSProperties
}
function Appearance({ws}:UI) {
  const [fonts,setFonts]=useState<string[]>([])
  const {prefs} = ws
  const loc = prefs.locale
  return <>
    <h3>{t(loc,'settings.interface')}</h3>
    <div className="pref-box">
      <Row name={t(loc,'settings.language')} hint={t(loc,'settings.languageHint')}>
        <Segments label={uiText('settings.language2')} value={normalizeLocale(prefs.locale)}
          items={LOCALES.map(item => loc === 'en-US' && item.value === 'zh-CN' ? {...item, label:'Simplified Chinese'} : item)}
          onChange={(nextLoc: Locale) => { ws.preference('locale', nextLoc); ws.notify(t(nextLoc, 'notice.localeChanged', { name: LOCALES.find(l => l.value === nextLoc)!.label }), 'info') }}/>
      </Row>
      <Row name={t(loc,'settings.theme')}>
        <Segments label={uiText('settings.appearance2')} value={prefs.theme}
          items={[{value:'light',label:t(loc,'theme.light'),icon:Sun},{value:'dark',label:t(loc,'theme.dark'),icon:Moon},{value:'system',label:t(loc,'theme.system'),icon:Laptop}] as const}
          onChange={theme => ws.preference('theme',theme)}/>
      </Row>
      <Row name={t(loc,'settings.orb')} hint={t(loc,'settings.orbHint')}>
        <Switch label={uiText('settings.aiAvatar')} on={prefs.showOrb} toggle={next=>ws.preference('showOrb',next)}/>
      </Row>
      <Row name={t(loc,'settings.reducedMotion')} hint={t(loc,'settings.reducedMotionHint')}>
        <Switch label={uiText('settings.reduceMotion')} on={prefs.reducedMotion} toggle={next => ws.preference('reducedMotion', next)}/>
      </Row>
      {!web && window.astra?.setMinimizeToTray && (
        <Row name={t(loc,'settings.tray')} hint={t(loc,'settings.trayHint')}>
          <Switch label={uiText('settings.minimizeToSystemTray')} on={Boolean(prefs.minimizeToTray)} toggle={next => {
            ws.preference('minimizeToTray', next)
            void window.astra?.setMinimizeToTray?.(next)
          }}/>
        </Row>
      )}
      <Row name={t(loc,'settings.quake')} hint={t(loc,'settings.quakeHint')}>
        <Switch label={uiText('settings.globalHotkey')} on={Boolean(prefs.quakeHotkey)} toggle={next => {
          ws.preference('quakeHotkey', next)
          void window.astra?.setQuakeHotkey?.(next)
        }}/>
      </Row>
      {!web && window.astra?.newWindow && (
        <Row name={t(loc,'settings.newWindow')} hint={t(loc,'settings.newWindowHint')}>
          <button type="button" className="small-button" onClick={() => ws.run(async () => {
            const total = await window.astra!.newWindow!()
            ws.notify(uiText('settings.openedANewWindowP0Total', total), 'info')
          })}>{t(loc,'topbar.newWindow')}</button>
        </Row>
      )}
    </div>
    <h3>{t(loc,'settings.bgSection')}</h3>
    <div className="pref-box">
      <div className="wallpaper-sample">
        <div style={{opacity:prefs.wallpaper/100}}/>
        <code><span>user@host</span>:~$ pwd<br/>/home/user</code>
      </div>
      <Row name={t(loc,'settings.wallpaper')} hint={t(loc,'settings.wallpaperHint')}>
        <label className="range" style={rangeStyle(prefs.wallpaper / 100)}><input aria-label={uiText('settings.mountainWallpaperBrightness')} type="range" value={prefs.wallpaper} onChange={e=>ws.preference('wallpaper',+e.target.value)}/>
          <span>{prefs.wallpaper}%</span></label>
      </Row>
    </div>
    <button className="link" onClick={() => {ws.sideWidth=0;ws.drawerHeight=0;ws.monitorWidth=0;ws.splitRatio=.5;ws.saveSizes();ws.notify(uiText('settings.panelSizesReset'))}}>{t(loc,'settings.resetLayout')}</button>
    <h3>{t(loc,'settings.themeFontSection')}</h3>
    <div className="pref-box">
      <Row name={t(loc,'settings.terminalTheme')} hint={uiText('settings.p0BuiltInThemesImportAnIterm2', TERMINAL_THEMES.length)}>
        <div className="theme-picker">
          <span className="select-wrap"><select aria-label={uiText('settings.terminalTheme2')} value={prefs.terminalTheme} onChange={e => ws.preference('terminalTheme', e.target.value)}>
            {TERMINAL_THEMES.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            {ws.customThemes.map(t => <option key={t.id} value={t.id}>{t.name}{uiText('settings.custom')}</option>)}
          </select><ChevronDown size={13}/></span>
          <label className="secondary small-button file-button">{uiText('settings.importJson')}<input hidden type="file" accept=".json,application/json" onChange={async e => {
            const file = e.target.files?.[0]; e.target.value = ''
            if (!file) return
            if (file.size > 128 * 1024) { ws.notify(uiText('settings.themeFilesMustBe128KbOr'), 'error'); return }
            try { const name = ws.importTerminalTheme(await file.text()); ws.notify(uiText('settings.themeImported') + name) }
            catch (err) { ws.notify(errorMessage(err), 'error') }
          }}/></label>
          {ws.customThemes.some(t => t.id === prefs.terminalTheme) && <button className="link danger-text" onClick={() => ws.removeTerminalTheme(prefs.terminalTheme)}>{uiText('settings.deleteThisTheme')}</button>}
        </div>
      </Row>
      <Row name={t(loc,'settings.fontEn')} hint={uiText('settings.leaveBlankForCascadiaMonoOrEnter')}>
        <input aria-label={uiText('settings.terminalFont')} type="text" list="terminal-font-options" spellCheck={false} placeholder="Cascadia Mono" value={prefs.fontFamily} onChange={e => ws.preference('fontFamily', e.target.value)}/>
        {window.astra?.fonts&&<button className="small-button" onClick={async()=>{
          const names=await window.astra!.fonts!()
          setFonts(names);ws.notify(names.length?uiText('settings.loaded')+names.length+uiText('settings.fontsOpenTheFontMenuToChoose'):uiText('settings.couldNotListFontsEnterAFont'),'info')
        }}>{uiText('settings.loadSystemFonts')}</button>}
        <datalist id="terminal-font-options">{fonts.map(name=><option key={name} value={name}/>)}<option value="Cascadia Mono Variable"/><option value="JetBrains Mono Variable"/><option value="Consolas"/></datalist>
      </Row>
      <Row name={t(loc,'settings.fontCjk')} hint={uiText('settings.useTheDefaultCjkFontOrEnter')}>
        <input aria-label={uiText('settings.cjkFont')} list="terminal-font-options" type="text" spellCheck={false} placeholder="Microsoft YaHei UI" value={prefs.fontCjk} onChange={e => ws.preference('fontCjk', e.target.value)}/>
      </Row>
    </div>
    <h3>{t(loc,'settings.bgImageSection')}</h3>
    <div className="pref-box">
      <Row name={t(loc,'settings.localBg')} hint={uiText('settings.storedOnThisDeviceOnlyMaximum1')}>
        <div className="bg-controls">
          <label className="secondary small-button file-button">{uiText('settings.chooseImage')}<input hidden type="file" accept="image/*" onChange={async e => {
            const file = e.target.files?.[0]; e.target.value = ''
            if (!file) return
            if (file.size > 1.5 * 1024 * 1024) { ws.notify(uiText('settings.chooseAnImageNoLargerThan1'), 'error'); return }
            const reader = new FileReader()
            reader.onload = () => { ws.preference('bgImage', String(reader.result || '')); ws.notify(uiText('settings.terminalBackgroundUpdated')) }
            reader.onerror = () => ws.notify(uiText('settings.couldNotReadTheImage'), 'error')
            reader.readAsDataURL(file)
          }}/></label>
          {prefs.bgImage && <button className="link" onClick={() => ws.preference('bgImage', '')}>{uiText('settings.removeBackground')}</button>}
        </div>
      </Row>
      {prefs.bgImage && <>
        <Row name={uiText('settings.opacity')}>
          <label className="range" style={rangeStyle((prefs.bgOpacity - .05) / .95)}><input aria-label={uiText('settings.backgroundOpacity')} type="range" min="5" max="100" value={Math.round(prefs.bgOpacity * 100)} onChange={e => ws.preference('bgOpacity', +e.target.value / 100)}/><span>{Math.round(prefs.bgOpacity * 100)}%</span></label>
        </Row>
        <Row name={uiText('settings.blur')}>
          <label className="range" style={rangeStyle(prefs.bgBlur / 24)}><input aria-label={uiText('settings.backgroundBlur')} type="range" min="0" max="24" value={prefs.bgBlur} onChange={e => ws.preference('bgBlur', +e.target.value)}/><span>{prefs.bgBlur}px</span></label>
        </Row>
      </>}
    </div>
  </>
}
function TerminalSettings({ws}:UI) {
  const {prefs} = ws
  const loc = prefs.locale
  return <>
    <h3>{t(loc,'settings.terminal')}</h3>
    <div className="pref-box">
      <Row name={t(loc,'settings.fontSize')} hint={prefs.fontFamily || "Cascadia Mono"}>
        <div className="font-stepper">
          <Tool icon={Minus} label={uiText('settings.decreaseFontSize')} size={14} disabled={prefs.fontSize<=11} onClick={() => ws.preference('fontSize',clamp(prefs.fontSize-1,11,24))}/>
          {prefs.fontSize} px
          <Tool icon={Plus} label={uiText('settings.increaseFontSize')} size={14} disabled={prefs.fontSize>=24} onClick={() => ws.preference('fontSize',clamp(prefs.fontSize+1,11,24))}/>
        </div>
      </Row>
      <Row name={t(loc,'settings.cursorStyle')}>
        <Segments label={uiText('settings.cursorStyle2')} items={[{value:'block',label:uiText('settings.block')},{value:'bar',label:uiText('settings.bar')},{value:'underline',label:uiText('settings.underline')}] as const}
          value={prefs.cursor} onChange={v=>ws.preference('cursor',v)}/>
      </Row>
      <Row name={t(loc,'settings.copySelection')}><Switch label={uiText('settings.copySelectionAutomatically')} on={prefs.copySelection} toggle={v=>ws.preference('copySelection',v)}/></Row>
      <Row name={t(loc,'settings.rightPaste')} hint={uiText('settings.shiftRightClickOpensTheMenuMultiline')}><Switch label={uiText('settings.rightClickToPaste')} on={prefs.rightPaste} toggle={v=>ws.preference('rightPaste',v)}/></Row>
      <Row name={t(loc,'settings.confirmPaste')} hint={uiText('error.whenOffMultilineTextIsPastedImmediately')}><Switch label={uiText('error.confirmBeforeMultilinePaste')} on={prefs.confirmMultilinePaste !== false} toggle={v=>ws.preference('confirmMultilinePaste',v)}/></Row>
      <Row name={t(loc,'settings.restoreLayout')} hint={uiText('error.restoreTabsSplitsAndDirectoriesOnReopen')}><Switch label={uiText('error.restorePreviousLayout')} on={prefs.restoreLayout !== false} toggle={v=>ws.preference('restoreLayout',v)}/></Row>
      <Row name={t(loc,'settings.cursorBlink')}><Switch label={uiText('settings.blinkCursor')} on={prefs.cursorBlink} toggle={v=>ws.preference('cursorBlink',v)}/></Row>
      <Row name={t(loc,'settings.highlightKeywords')} hint={uiText('settings.colorErrorWarnSuccessAndIpv4Addresses')}><Switch label={uiText('settings.highlightKeywords2')} on={prefs.highlightKeywords !== false} toggle={v=>ws.preference('highlightKeywords',v)}/></Row>
      <Row name={t(loc,'settings.autoRecordLog')} hint={uiText('settings.newSessionsBufferRedactedOutputInMemory')}><Switch label={uiText('settings.recordSessionLogsAutomatically')} on={Boolean(prefs.autoRecordLog)} toggle={v=>ws.preference('autoRecordLog',v)}/></Row>
    </div>
    <RuleSettings ws={ws}/>
    <h3>{t(loc,'settings.renderAndInput')}</h3>
    <div className="pref-box">
      <Row name={t(loc,'settings.webgl')} hint={uiText('settings.fallsBackToTheDomRendererWhen') + (ws.active ? uiText('settings.inUse') + ws.active.renderer : '')}>
        <Switch label={uiText('settings.webglAcceleration')} on={prefs.webgl !== false} toggle={v=>ws.preference('webgl',v)}/>
      </Row>
      <Row name={t(loc,'settings.ligatures')} hint={uiText('settings.usesTheBundledJetbrainsMonoCustomFonts')}><Switch label={uiText('settings.fontLigatures')} on={!!prefs.ligatures} toggle={v=>ws.preference('ligatures',v)}/></Row>
      <Row name={t(loc,'settings.scrollback')} hint={uiText('settings.eachTerminalHasItsOwnBufferReducing')}>
        <span className="select-wrap"><select aria-label={uiText('settings.scrollbackLines')} value={prefs.scrollback ?? 10000} onChange={e=>ws.preference('scrollback',Number(e.target.value))}>
          {[1,5,10,50].map(n=><option key={n} value={n*10000}>{loc === 'en-US' ? (n * 10000).toLocaleString('en-US') + ' lines' : n + ' 万行'}</option>)}
        </select><ChevronDown size={14}/></span>
      </Row>
      <Row name={t(loc,'settings.cursorCompletion')} hint={uiText('settings.clickASuggestionOrPressAltA')}><Switch label={uiText('settings.cursorSuggestions')} on={prefs.cursorCompletion !== false} toggle={v=>ws.preference('cursorCompletion',v)}/></Row>
      <Row name={t(loc,'settings.commandBar')}><Switch label={uiText('settings.bottomCommandBar')} on={prefs.showCommandBar !== false} toggle={v=>ws.preference('showCommandBar',v)}/></Row>
      <Row name={t(loc,'settings.inlineAi')} hint={uiText('settings.ctrlIOpensAPromptTurnThis')}><Switch label={uiText('settings.inlineAi2')} on={prefs.inlineAi !== false} toggle={v=>ws.preference('inlineAi',v)}/></Row>
    </div>
    <h3>{t(loc,'settings.remoteTools')}</h3>
    <div className="pref-box">
      <Row name={t(loc,'settings.monitorInterval')} hint={uiText('settings.samplesTheActiveTabFleetViewAlso')}>
        <span className="select-wrap"><select aria-label={uiText('settings.samplingInterval')} value={prefs.monitorSeconds} onChange={e=>ws.preference('monitorSeconds',Number(e.target.value) as 0|2|5|10)}>
          <option value="2">{uiText('settings.n2Sec')}</option><option value="5">{uiText('settings.n5Sec')}</option><option value="10">{uiText('settings.n10Sec')}</option><option value="0">{uiText('settings.off')}</option>
        </select><ChevronDown size={14}/></span>
      </Row>
      <Row name={t(loc,'settings.showHidden')}><Switch label={uiText('settings.showHiddenFiles')} on={prefs.showHidden} toggle={v=>ws.preference('showHidden',v)}/></Row>
    </div>
  </>
}
function Privacy({ws}:UI) {
  const input=useRef<HTMLInputElement>(null)
  const [known,list]=useState<KnownHost[]>([])
  const [localKeys, setLocalKeys] = useState<{ id: string; name: string }[]>([])
  const [keyName, setKeyName] = useState('id_ed25519_astra')
  const [keyComment, setKeyComment] = useState('astrashell@local')
  const keyPass=useRef<HTMLInputElement>(null)
  const [keyType,chooseKeyType]=useState('ed25519')
  const [keyBusy, setKeyBusy] = useState(false)
  const syncPass=useRef<HTMLInputElement>(null)
  const [length,setLength]=useState(0)
  const [webdavUrl, setWebdavUrl] = useState(() => { try { return localStorage.getItem('astrashell.v1.webdavUrl') || '' } catch { return '' } })
  const [webdavUser, setWebdavUser] = useState(() => { try { return localStorage.getItem('astrashell.v1.webdavUser') || '' } catch { return '' } })
  const webdavPass=useRef<HTMLInputElement>(null)
  const [syncBusy, setSyncBusy] = useState(false)
  const [error,setError]=useState('')
  const refreshKeys = () => {
    if (window.astra?.listKeys) void window.astra.listKeys().then(setLocalKeys, () => {})
  }
  useEffect(() => {
    if (window.astra) {
      window.astra.knownHosts().then(list,e=>setError(errorMessage(e)))
      refreshKeys()
    }
  },[])
  const generateKey = async () => {
    if (!window.astra?.generateKey || keyBusy) return
    setKeyBusy(true)
    try {
      const created = await window.astra.generateKey({ name: keyName, comment: keyComment, passphrase: keyPass.current?.value, algorithm:keyType.split('-')[0] as 'ed25519'|'rsa'|'ecdsa',bits:Number(keyType.split('-')[1])||undefined })
      if(keyPass.current)keyPass.current.value=''
      refreshKeys()
      await ws.copy(created.publicKey)
      ws.notify(uiText('settings.generatedP0AndCopiedItsPublicKey', created.name))
    } catch (e) {
      ws.notify(errorMessage(e), 'error')
    } finally {
      setKeyBusy(false)
    }
  }
  const copyPub = async (name: string) => {
    if (!window.astra?.readPublicKey) return
    const pub = await window.astra.readPublicKey(name)
    await ws.copy(pub)
    ws.notify(uiText('settings.copiedP0Pub', name))
  }
  const deployPub = async (name: string) => {
    const s = ws.active
    if (!s || s.state !== 'connected' || s.demo || s.isLocal) {
      ws.notify(uiText('settings.connectToAnSshHostBeforeDeploying'), 'info')
      return
    }
    if (!window.astra?.readPublicKey) return
    const pub = await window.astra.readPublicKey(name)
    ws.show({
      type: 'confirm',
      title: uiText('settings.deployP0PubToP1', name, s.host.name),
      message: uiText('settings.appendTheKeyToSshAuthorizedKeys', s.host.user, s.host.address),
      confirm: uiText('settings.deployKey'),
      action: () => ws.deployPublicKey(s, pub),
    })
  }
  const download=() => {
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([exportProfiles(ws.hosts)],{type:'application/json'}))
    a.download='astrashell-hosts.json'
    a.click()
    window.setTimeout(()=>URL.revokeObjectURL(a.href),15000)
  }
  const load=async (file:File) => {
    if (file.size>2*1024*1024) throw new Error(uiText('settings.configurationFileTooLarge'))
    const hosts=importProfiles(await file.text(),ws.hosts)
    if (!hosts.length) { ws.notify(uiText('settings.noNewHostProfiles'),'info'); return }
    ws.show({type:'confirm',title:uiText('settings.import')+hosts.length+uiText('settings.hosts'),
      message:uiText('settings.thisAddsProfilesWithoutConnectingCheckThe'),confirm:uiText('settings.import2'),
      action:()=>{ws.addHosts(hosts);ws.notify(uiText('settings.imported')+hosts.length+uiText('settings.hosts2'))}})
  }
  const buildSyncPayload = () => ({
    hosts: JSON.parse(exportProfiles(ws.hosts)).hosts,
    tombstones: ws.hostTombstones,
    updatedAt: Date.now(),
    snippets: ws.snippets,
    memories: ws.memoryArchive,
  })
  type SyncHost = Host & SyncRecord
  type SyncPayload = { hosts?: SyncHost[]; tombstones?: Record<string, number>; updatedAt?: number; snippets?: { id: string; name: string; command: string }[]; memories?: unknown[] }
  const [syncPending, setSyncPending] = useState<{ data: SyncPayload; conflicts: SyncConflict<SyncHost>[] } | null>(null)
  const finishSyncSnippetsAndMemories = (data: SyncPayload) => {
    if (Array.isArray(data.snippets)) {
      const existing = new Set(ws.snippets.map(s => s.name + '\0' + s.command))
      const extra = data.snippets.filter(s => s && typeof s.name === 'string' && typeof s.command === 'string' && !existing.has(s.name + '\0' + s.command))
      if (extra.length) ws.saveSnippets([...ws.snippets, ...extra])
    }
    if (Array.isArray(data.memories)) ws.importMemories(data.memories)
  }
  const applySyncPayload = (data: SyncPayload, strategy: 'manual' | 'prefer-local' | 'prefer-remote' = 'manual') => {
    if (Array.isArray(data.hosts)) {
      const merged = mergeSyncDatasets<SyncHost>(
        { items: ws.hosts as SyncHost[], tombstones: ws.hostTombstones, updatedAt: Date.now() },
        { items: data.hosts, tombstones: data.tombstones ?? {}, updatedAt: data.updatedAt ?? Date.now() },
        ws.syncBaseHosts.length ? { items: ws.syncBaseHosts as SyncHost[], updatedAt: 0 } : undefined,
        strategy,
      )
      if (merged.conflicts.length > 0 && strategy === 'manual') {
        setSyncPending({ data, conflicts: merged.conflicts })
        ws.notify(uiText('settings.p0SyncConflictsChooseHowToMerge', merged.conflicts.length), 'info')
        return
      }
      ws.replaceHostsFromSync(merged.items, merged.tombstones)
      setSyncPending(null)
      finishSyncSnippetsAndMemories(data)
      ws.notify(uiText('settings.threeWaySyncCompleteP0Hosts', merged.items.length))
      return
    }
    finishSyncSnippetsAndMemories(data)
    ws.notify(uiText('settings.encryptedChangesMerged'))
  }
  const exportEncryptedSync = async () => {
    const env = await encryptSyncBundle(buildSyncPayload(), syncPass.current?.value??'')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(env, null, 2)], { type: 'application/json' }))
    a.download = 'astrashell-sync.astrasync'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 15000)
    ws.notify(uiText('settings.exportedAnAes256GcmSyncBundle'))
  }
  const importEncryptedSync = async (file: File) => {
    if (file.size > 4 * 1024 * 1024) throw new Error(uiText('settings.syncBundleTooLarge'))
    const data = await decryptSyncBundle<SyncPayload>(await file.text(), syncPass.current?.value??'')
    applySyncPayload(data)
  }
  const runWebdav = async (dir: 'push' | 'pull') => {
    if (!window.astra?.webdavSync || syncBusy) return
    if (!webdavUrl.trim()) { ws.notify(uiText('settings.enterAnHttpsWebdavFileUrlEnding'), 'error'); return }
    try { localStorage.setItem('astrashell.v1.webdavUrl', webdavUrl.trim()); localStorage.setItem('astrashell.v1.webdavUser', webdavUser.trim()) } catch { /* ignore */ }
    setSyncBusy(true)
    try {
      if (dir === 'push') {
        const env = await encryptSyncBundle(buildSyncPayload(), syncPass.current?.value??'')
        const res = await window.astra.webdavSync({ method: 'PUT', url: webdavUrl.trim(), username: webdavUser.trim(), password: webdavPass.current?.value??'', body: JSON.stringify(env) })
        if (!res.ok) throw new Error(uiText('settings.webdavUploadFailedHttpP0', res.status))
        ws.notify(uiText('settings.encryptedBundleUploadedToWebdav'))
      } else {
        const res = await window.astra.webdavSync({ method: 'GET', url: webdavUrl.trim(), username: webdavUser.trim(), password: webdavPass.current?.value??'' })
        if (!res.ok) throw new Error(uiText('settings.webdavDownloadFailedHttpP0', res.status))
        const data = await decryptSyncBundle<SyncPayload>(res.text, syncPass.current?.value??'')
        applySyncPayload(data)
      }
    } finally {
      setSyncBusy(false)
    }
  }
  const loc = ws.prefs.locale
  return <>
    <LockSettings/>
    <h3>{t(loc,'settings.localData')}</h3>
    <div className="pref-box">
      <Row name={uiText('settings.showDemoHosts')} hint={uiText('settings.turningThisOffEndsDemoSessionsAnd')}>
        <Switch label={uiText('settings.showDemoHosts')} on={ws.prefs.showDemo} toggle={v=>{
          if (!v && ws.examples.length) {
            ws.show({type:'confirm',title:uiText('settings.hideDemoHosts'),message:uiText('settings.demoSessionsWillEndFilesUploadedOr'),confirm:uiText('settings.hideDemoHosts2'),action:()=>ws.preference('showDemo',false)})
          } else ws.preference('showDemo',v)
        }}/>
      </Row>
      <Row name={uiText('settings.importFromOtherClients')} hint={uiText('settings.importOpensshFinalshellXshellOrMobaxtermProfiles')}><button className="small-button" onClick={()=>ws.show({type:'import-hosts'})}>{uiText('settings.importHosts')}</button></Row>
      <Row name={uiText('settings.hostProfiles')+ws.hosts.length+uiText('chrome.hosts')} hint={uiText('settings.excludesCredentialsFingerprintsAndSnippetsKeepTh')}>
        <div className="button-group">
          <button className="small-button" onClick={()=>input.current?.click()}><ArrowUpFromLine size={14}/>{uiText('settings.import2')}</button>
          <button className="small-button" disabled={!ws.hosts.length} onClick={download}><ArrowDownToLine size={14}/>{uiText('settings.export')}</button>
          <input hidden ref={input} type="file" accept="application/json,.json" onChange={e=>{
            const file=e.target.files?.[0]
            if (file) ws.run(()=>load(file))
            e.target.value=''
          }}/>
        </div>
      </Row>
    </div>
    <h3>{t(loc,'settings.encryptedSync')}</h3>
    <div className="pref-box">
      <Row stack name={uiText('settings.encryptedSyncBundles')} hint={uiText('settings.aKeyDerivedLocallyFromYourPassphrase')}>
        <div className="button-group">
          <input aria-label={uiText('settings.syncPassphrase')} type="password" style={{ width: 170 }} placeholder={uiText('settings.atLeast6Characters')} ref={syncPass} onChange={e=>setLength(e.target.value.length)}/>
          <button className="small-button" disabled={length < 6} onClick={() => ws.run(exportEncryptedSync)}>{uiText('settings.exportBundle')}</button>
          <button className="small-button" disabled={!length} onClick={() => {
            const el = document.createElement('input')
            el.type = 'file'
            el.accept = '.astrasync,.json'
            el.onchange = () => {
              const file = el.files?.[0]
              if (file) ws.run(() => importEncryptedSync(file))
            }
            el.click()
          }}>{uiText('settings.importBundle')}</button>
        </div>
      </Row>
      {!web && (
        <Row stack name={uiText('settings.encryptedWebdavSync')} hint={uiText('settings.useAnHttpsWebdavFileUrlYour')}>
          <div className="button-group">
            <input aria-label={uiText('settings.webdavUrl')} style={{ flex: '1 1 200px', minWidth: 160 }} spellCheck={false} placeholder="https://.../astra.astrasync" value={webdavUrl} onChange={e => setWebdavUrl(e.target.value)}/>
            <input aria-label={uiText('settings.webdavUsername')} style={{ width: 108 }} spellCheck={false} placeholder={uiText('settings.username')} value={webdavUser} onChange={e => setWebdavUser(e.target.value)}/>
            <input aria-label={uiText('settings.webdavPassword')} type="password" style={{ width: 108 }} placeholder={uiText('settings.password')} ref={webdavPass}/>
            <button className="small-button" disabled={syncBusy || length < 6 || !webdavUrl.trim()} onClick={() => ws.run(() => runWebdav('push'))}>{uiText('settings.encryptAndUpload')}</button>
            <button className="small-button" disabled={syncBusy || !length || !webdavUrl.trim()} onClick={() => ws.run(() => runWebdav('pull'))}>{uiText('settings.fetchAndMerge')}</button>
          </div>
        </Row>
      )}
      {syncPending && (
        <div role="region" aria-label={uiText('settings.resolveSyncConflicts')} style={{ padding: '10px 14px', borderTop: '1px solid var(--ui-line)' }}>
          <strong className="danger-text">{uiText('settings.found')} {syncPending.conflicts.length} {uiText('settings.syncConflicts')}</strong>
          <ul style={{ margin: '6px 0 8px', paddingLeft: 18, fontSize: 12 }}>
            {syncPending.conflicts.map(c => (
              <li key={c.id}>
                <code>{c.local?.name || c.remote?.name || c.id}</code> — {c.reason === 'both-modified' ? uiText('settings.changedOnBothDevices') : uiText('settings.deletedOnOneSideAndChangedOn')}
              </li>
            ))}
          </ul>
          <div className="button-group">
            <button type="button" className="small-button" onClick={() => applySyncPayload(syncPending.data, 'prefer-local')}>{uiText('settings.keepLocalChanges')}</button>
            <button type="button" className="primary small-button" onClick={() => applySyncPayload(syncPending.data, 'prefer-remote')}>{uiText('settings.keepRemoteChanges')}</button>
            <button type="button" className="link" onClick={() => setSyncPending(null)}>{uiText('settings.cancel')}</button>
          </div>
        </div>
      )}
    </div>
    <h3>{t(loc,'settings.sshKeys')}</h3>
    <div className="pref-box">
      {web ? <p className="privacy-empty">{uiText('settings.sshKeyGenerationAndPublicKeyDeployment')}</p> : <>
        <Row stack name={uiText('settings.generateSshKeyPair')} hint={uiText('settings.privateKeysStayInSshTheRenderer')}>
          <div className="button-group">
            <select aria-label={uiText('settings.keyTypeAndLength')} value={keyType} onChange={e=>{chooseKeyType(e.target.value);setKeyName('id_'+e.target.value.split('-')[0]+'_astra')}}>
              {['ed25519','rsa-3072','rsa-4096','ecdsa-256','ecdsa-384','ecdsa-521'].map(t=><option key={t} value={t}>{t.toUpperCase()}</option>)}
            </select>
            <input aria-label={uiText('settings.keyFilename')} style={{ width: 132 }} spellCheck={false} placeholder="id_ed25519_astra" value={keyName} onChange={e => setKeyName(e.target.value)}/>
            <input aria-label={uiText('settings.keyComment')} style={{ width: 120 }} spellCheck={false} placeholder={uiText('settings.comment')} value={keyComment} onChange={e => setKeyComment(e.target.value)}/>
            <input aria-label={uiText('settings.keyPassphraseOptional')} type="password" style={{ width: 108 }} placeholder={uiText('settings.passphraseOptional')} ref={keyPass}/>
            <button className="primary small-button" disabled={keyBusy || !keyName.trim()} onClick={() => void generateKey()}>{keyBusy ? uiText('settings.generating') : uiText('settings.generate')}</button>
          </div>
        </Row>
        {localKeys.length === 0 ? <p className="privacy-empty">{uiText('settings.noKeysFoundInSshGenerateAn')}</p> : localKeys.map(k => (
          <Row key={k.id} name={k.name} hint={uiText('settings.onlyTheMatchingPubFileIsRead')}>
            <div className="button-group">
              <button className="small-button" onClick={() => ws.run(() => copyPub(k.name))}>{uiText('settings.copyPublicKey')}</button>
              <button className="small-button" onClick={() => ws.run(() => deployPub(k.name))}>{uiText('settings.deployToActiveHost')}</button>
            </div>
          </Row>
        ))}
      </>}
    </div>
    <h3>{t(loc,'settings.knownHosts')}</h3>
    <div className="pref-box">
      {error && <p className="danger-text">{error}</p>}
      {!error && !known.length && <p className="privacy-empty">{web?uiText('settings.browserPreviewsDoNotConnectOverSsh'):uiText('settings.verifiedHostFingerprintsWillAppearHereCheck')}</p>}
      {known.map(k=><Row key={k.target+' '+k.algorithm} name={k.target} hint={k.algorithm+' · '+fileTime(k.date)+'\n'+k.fingerprint}>
        <Tool label={uiText('settings.removeTrust')} icon={Trash2} onClick={()=>ws.show({type:'confirm',title:uiText('settings.removeHostFingerprint'),
          message:uiText('settings.verifyTheFingerprintAgainWhenConnectingTo')+k.target+uiText('settings.confirmTheHostKeyRotationWithYour'),confirm:uiText('settings.removeTrust'),danger:true,
          action:async()=>{await window.astra?.forgetHost(k.target,k.algorithm);ws.notify(uiText('settings.hostFingerprintRemoved'))}})}/>
      </Row>)}
    </div>
    <p className="form-note">{uiText('settings.profilesPreferencesAndSnippetsAreStoredOn')}</p>
  </>
}
const shortcuts = () => [[uiText('settings.searchHostsAndActions'),'K'],[uiText('settings.newConnection'),'N'],[uiText('settings.openSession'),'T'],[uiText('settings.switchToTab'),'1 – 9'],[uiText('settings.findInTerminal'),'F'],[uiText('chrome.splitSideBySide'),'Shift D'],[uiText('error.previousCommand'),'Shift ↑'],[uiText('error.nextCommand'),'Shift ↓'],[uiText('settings.hostSidebar'),'B'],[uiText('settings.bottomPanel'),'J'],[uiText('settings.adjustFontSize'),'+ / −'],[uiText('settings.resetFontSize'),'0'],[uiText('settings.settings'),',']]
export function SettingsDialog({ws,sheet}:UI & {sheet:Extract<Sheet,{type:'settings'}>}) {
  const [page,set]=useState(sheet.page??'appearance')
  const loc = ws.prefs.locale
  const pages = pageMeta.map(p => ({ value: p.value, label: t(loc, p.labelKey), icon: p.icon }))
  return <Frame ws={ws} title={t(loc,'settings.title')} icon={Settings} className="settings-dialog">
    <div className="settings-tabs"><Segments label={uiText('settings.settingsCategories')} items={pages} value={page} onChange={set}/></div>
    <div className="pref-scroll" key={page}>
      {page==='appearance' && <Appearance ws={ws}/>}
      {page==='terminal' && <TerminalSettings ws={ws}/>}
      {page==='privacy' && <Privacy ws={ws}/>}
      {page==='extensions' && <ExtensionsSettings ws={ws}/>}
      {page==='about' && <AboutSettings ws={ws}/>}
      {page==='keys' && <>
        <div className="pref-box keys">
          {shortcuts().map(([k,v])=><Row key={k} name={k}><kbd>{(/^[A-Z]$/.test(v)?appMod:mod)+v}</kbd></Row>)}
          <Row name={uiText('settings.terminalInput')} hint={uiText('settings.whenTheTerminalHasFocusCtrlA')}><kbd>Ctrl A – Z</kbd></Row>
          <Row name={uiText('error.moveSplitFocus')}><kbd>{appMod} Alt ← ↑ → ↓</kbd></Row>
          <Row name={uiText('settings.dismissOverlayOrExitFocusMode')}><kbd>Esc</kbd></Row>
        </div>
        {web && <p className="form-note">{uiText('settings.browsersMayReserveSomeShortcutsTheDesktop')}</p>}
      </>}
    </div>
    <footer className="dialog-actions">
      <small>AstraShell {packageVersion} · {web?t(loc,'settings.webEdition'):t(loc,'settings.desktopEdition')}</small><span className="space"/>
      <button className="secondary" onClick={()=>{ws.dismiss();ws.show({type:'guide'})}}>{t(loc,'settings.guide')}</button>
      <button className="primary" onClick={()=>ws.dismiss()}>{t(loc,'settings.done')}</button>
    </footer>
  </Frame>
}
