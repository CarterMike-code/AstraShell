import { uiText } from '../core/ui-text'
import {version as packageVersion} from '../../package.json'
import {RuleSettings} from './RuleSettings'
import {LockSettings} from './ScreenLock'
import {ExtensionsSettings} from './ExtensionsSettings'
import {useEffect, useRef, useState} from 'react'
import type {CSSProperties, ReactNode} from 'react'
import {
  ArrowDownToLine, ArrowUpFromLine, ChevronDown, Keyboard, Laptop, LockKeyhole, Minus, Moon,
  Paintbrush, Plus, Puzzle, Settings, Sun, Terminal, Trash2,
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
const pageMeta: ReadonlyArray<{ value: 'appearance' | 'terminal' | 'privacy' | 'extensions' | 'keys'; labelKey: MessageKey; icon: typeof Paintbrush }> = [
  {value:'appearance',labelKey:'settings.appearance',icon:Paintbrush},
  {value:'terminal',labelKey:'settings.terminal',icon:Terminal},
  {value:'privacy',labelKey:'settings.privacy',icon:LockKeyhole},
  {value:'extensions',labelKey:'settings.extensions',icon:Puzzle},
  {value:'keys',labelKey:'settings.keys',icon:Keyboard},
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
        <Segments label={uiText('界面语言')} value={normalizeLocale(prefs.locale)}
          items={LOCALES.map(item => loc === 'en-US' && item.value === 'zh-CN' ? {...item, label:'Simplified Chinese'} : item)}
          onChange={(nextLoc: Locale) => { ws.preference('locale', nextLoc); ws.notify(t(nextLoc, 'notice.localeChanged', { name: LOCALES.find(l => l.value === nextLoc)!.label }), 'info') }}/>
      </Row>
      <Row name={t(loc,'settings.theme')}>
        <Segments label={uiText('界面主题')} value={prefs.theme}
          items={[{value:'light',label:t(loc,'theme.light'),icon:Sun},{value:'dark',label:t(loc,'theme.dark'),icon:Moon},{value:'system',label:t(loc,'theme.system'),icon:Laptop}] as const}
          onChange={theme => ws.preference('theme',theme)}/>
      </Row>
      <Row name={t(loc,'settings.orb')} hint={t(loc,'settings.orbHint')}>
        <Switch label={uiText('AI 助手形象')} on={prefs.showOrb} toggle={next=>ws.preference('showOrb',next)}/>
      </Row>
      <Row name={t(loc,'settings.reducedMotion')} hint={t(loc,'settings.reducedMotionHint')}>
        <Switch label={uiText('减少动态效果')} on={prefs.reducedMotion} toggle={next => ws.preference('reducedMotion', next)}/>
      </Row>
      {!web && window.astra?.setMinimizeToTray && (
        <Row name={t(loc,'settings.tray')} hint={t(loc,'settings.trayHint')}>
          <Switch label={uiText('最小化到系统托盘')} on={Boolean(prefs.minimizeToTray)} toggle={next => {
            ws.preference('minimizeToTray', next)
            void window.astra?.setMinimizeToTray?.(next)
          }}/>
        </Row>
      )}
      <Row name={t(loc,'settings.quake')} hint={t(loc,'settings.quakeHint')}>
        <Switch label={uiText('全局呼出热键')} on={Boolean(prefs.quakeHotkey)} toggle={next => {
          ws.preference('quakeHotkey', next)
          void window.astra?.setQuakeHotkey?.(next)
        }}/>
      </Row>
      {!web && window.astra?.newWindow && (
        <Row name={t(loc,'settings.newWindow')} hint={t(loc,'settings.newWindowHint')}>
          <button type="button" className="small-button" onClick={() => ws.run(async () => {
            const total = await window.astra!.newWindow!()
            ws.notify(uiText('已打开独立窗口（当前共 {0} 个）', total), 'info')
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
        <label className="range" style={rangeStyle(prefs.wallpaper / 100)}><input aria-label={uiText('山景亮度')} type="range" value={prefs.wallpaper} onChange={e=>ws.preference('wallpaper',+e.target.value)}/>
          <span>{prefs.wallpaper}%</span></label>
      </Row>
    </div>
    <button className="link" onClick={() => {ws.sideWidth=0;ws.drawerHeight=0;ws.monitorWidth=0;ws.splitRatio=.5;ws.saveSizes();ws.notify(uiText('面板尺寸已重置'))}}>{t(loc,'settings.resetLayout')}</button>
    <h3>{t(loc,'settings.themeFontSection')}</h3>
    <div className="pref-box">
      <Row name={t(loc,'settings.terminalTheme')} hint={uiText('内置 {0} 套；支持导入 iTerm2 / Windows Terminal 风格的配色 JSON', TERMINAL_THEMES.length)}>
        <div className="theme-picker">
          <span className="select-wrap"><select aria-label={uiText('终端配色')} value={prefs.terminalTheme} onChange={e => ws.preference('terminalTheme', e.target.value)}>
            {TERMINAL_THEMES.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            {ws.customThemes.map(t => <option key={t.id} value={t.id}>{t.name}{uiText('（自定义）')}</option>)}
          </select><ChevronDown size={13}/></span>
          <label className="secondary small-button file-button">{uiText('导入 JSON')}<input hidden type="file" accept=".json,application/json" onChange={async e => {
            const file = e.target.files?.[0]; e.target.value = ''
            if (!file) return
            if (file.size > 128 * 1024) { ws.notify(uiText('配色文件请控制在 128 KB 以内'), 'error'); return }
            try { const name = ws.importTerminalTheme(await file.text()); ws.notify(uiText('已导入配色：') + name) }
            catch (err) { ws.notify(errorMessage(err), 'error') }
          }}/></label>
          {ws.customThemes.some(t => t.id === prefs.terminalTheme) && <button className="link danger-text" onClick={() => ws.removeTerminalTheme(prefs.terminalTheme)}>{uiText('删除当前配色')}</button>}
        </div>
      </Row>
      <Row name={t(loc,'settings.fontEn')} hint={uiText('留空使用 Cascadia Mono，也可指定本机等宽字体')}>
        <input aria-label={uiText('终端字体')} type="text" list="terminal-font-options" spellCheck={false} placeholder="Cascadia Mono" value={prefs.fontFamily} onChange={e => ws.preference('fontFamily', e.target.value)}/>
        {window.astra?.fonts&&<button className="small-button" onClick={async()=>{
          const names=await window.astra!.fonts!()
          setFonts(names);ws.notify(names.length?uiText('已加载 ')+names.length+uiText(' 种字体，请展开字体输入框'):uiText('无法枚举字体，可直接输入名称'),'info')
        }}>{uiText('读取本机字体')}</button>}
        <datalist id="terminal-font-options">{fonts.map(name=><option key={name} value={name}/>)}<option value="Cascadia Mono Variable"/><option value="JetBrains Mono Variable"/><option value="Consolas"/></datalist>
      </Row>
      <Row name={t(loc,'settings.fontCjk')} hint={uiText('留空沿用默认中文字体；Windows 可填 Microsoft YaHei UI 或 更纱黑体')}>
        <input aria-label={uiText('终端中文字体')} list="terminal-font-options" type="text" spellCheck={false} placeholder="Microsoft YaHei UI" value={prefs.fontCjk} onChange={e => ws.preference('fontCjk', e.target.value)}/>
      </Row>
    </div>
    <h3>{t(loc,'settings.bgImageSection')}</h3>
    <div className="pref-box">
      <Row name={t(loc,'settings.localBg')} hint={uiText('图片只保存在本机（≤ 1.5 MB），不会上传')}>
        <div className="bg-controls">
          <label className="secondary small-button file-button">{uiText('选择图片')}<input hidden type="file" accept="image/*" onChange={async e => {
            const file = e.target.files?.[0]; e.target.value = ''
            if (!file) return
            if (file.size > 1.5 * 1024 * 1024) { ws.notify(uiText('背景图片请控制在 1.5 MB 以内'), 'error'); return }
            const reader = new FileReader()
            reader.onload = () => { ws.preference('bgImage', String(reader.result || '')); ws.notify(uiText('已设置终端背景')) }
            reader.onerror = () => ws.notify(uiText('读取图片失败'), 'error')
            reader.readAsDataURL(file)
          }}/></label>
          {prefs.bgImage && <button className="link" onClick={() => ws.preference('bgImage', '')}>{uiText('移除背景')}</button>}
        </div>
      </Row>
      {prefs.bgImage && <>
        <Row name={uiText('不透明度')}>
          <label className="range" style={rangeStyle((prefs.bgOpacity - .05) / .95)}><input aria-label={uiText('背景不透明度')} type="range" min="5" max="100" value={Math.round(prefs.bgOpacity * 100)} onChange={e => ws.preference('bgOpacity', +e.target.value / 100)}/><span>{Math.round(prefs.bgOpacity * 100)}%</span></label>
        </Row>
        <Row name={uiText('模糊')}>
          <label className="range" style={rangeStyle(prefs.bgBlur / 24)}><input aria-label={uiText('背景模糊')} type="range" min="0" max="24" value={prefs.bgBlur} onChange={e => ws.preference('bgBlur', +e.target.value)}/><span>{prefs.bgBlur}px</span></label>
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
          <Tool icon={Minus} label={uiText('减小字号')} size={14} disabled={prefs.fontSize<=11} onClick={() => ws.preference('fontSize',clamp(prefs.fontSize-1,11,24))}/>
          {prefs.fontSize} px
          <Tool icon={Plus} label={uiText('增大字号')} size={14} disabled={prefs.fontSize>=24} onClick={() => ws.preference('fontSize',clamp(prefs.fontSize+1,11,24))}/>
        </div>
      </Row>
      <Row name={t(loc,'settings.cursorStyle')}>
        <Segments label={uiText('光标样式')} items={[{value:'block',label:uiText('方块')},{value:'bar',label:uiText('竖线')},{value:'underline',label:uiText('下划线')}] as const}
          value={prefs.cursor} onChange={v=>ws.preference('cursor',v)}/>
      </Row>
      <Row name={t(loc,'settings.copySelection')}><Switch label={uiText('选中文本自动复制')} on={prefs.copySelection} toggle={v=>ws.preference('copySelection',v)}/></Row>
      <Row name={t(loc,'settings.rightPaste')} hint={uiText('按住 Shift 右键打开菜单。多行文本仍需确认。')}><Switch label={uiText('右键直接粘贴')} on={prefs.rightPaste} toggle={v=>ws.preference('rightPaste',v)}/></Row>
      <Row name={t(loc,'settings.confirmPaste')} hint={uiText('关闭后，多行内容会直接粘贴到终端。生产主机建议保持开启。')}><Switch label={uiText('多行粘贴前确认')} on={prefs.confirmMultilinePaste !== false} toggle={v=>ws.preference('confirmMultilinePaste',v)}/></Row>
      <Row name={t(loc,'settings.restoreLayout')} hint={uiText('重新打开时恢复上次的标签、分屏和目录。真实主机会保持断开，需手动重连。')}><Switch label={uiText('恢复上次布局')} on={prefs.restoreLayout !== false} toggle={v=>ws.preference('restoreLayout',v)}/></Row>
      <Row name={t(loc,'settings.cursorBlink')}><Switch label={uiText('光标闪烁')} on={prefs.cursorBlink} toggle={v=>ws.preference('cursorBlink',v)}/></Row>
      <Row name={t(loc,'settings.highlightKeywords')} hint={uiText('为 ERROR / WARN / SUCCESS 与 IPv4 自动着色（全屏应用自动跳过）')}><Switch label={uiText('关键字自动高亮')} on={prefs.highlightKeywords !== false} toggle={v=>ws.preference('highlightKeywords',v)}/></Row>
      <Row name={t(loc,'settings.autoRecordLog')} hint={uiText('新会话仅缓存脱敏输出，持续写盘需从状态栏单独开启')}><Switch label={uiText('自动录制会话日志')} on={Boolean(prefs.autoRecordLog)} toggle={v=>ws.preference('autoRecordLog',v)}/></Row>
    </div>
    <RuleSettings ws={ws}/>
    <h3>{t(loc,'settings.renderAndInput')}</h3>
    <div className="pref-box">
      <Row name={t(loc,'settings.webgl')} hint={uiText('不可用时自动回退到 DOM') + (ws.active ? uiText(' · 当前使用 ') + ws.active.renderer : '')}>
        <Switch label={uiText('WebGL 硬件加速')} on={prefs.webgl !== false} toggle={v=>ws.preference('webgl',v)}/>
      </Row>
      <Row name={t(loc,'settings.ligatures')} hint={uiText('默认使用内置 JetBrains Mono，自选字体需支持连字。')}><Switch label={uiText('编程连字')} on={!!prefs.ligatures} toggle={v=>ws.preference('ligatures',v)}/></Row>
      <Row name={t(loc,'settings.scrollback')} hint={uiText('每个终端独立保留。调低后会丢弃较早的行。')}>
        <span className="select-wrap"><select aria-label={uiText('回滚行数')} value={prefs.scrollback ?? 10000} onChange={e=>ws.preference('scrollback',Number(e.target.value))}>
          {[1,5,10,50].map(n=><option key={n} value={n*10000}>{loc === 'en-US' ? (n * 10000).toLocaleString('en-US') + ' lines' : n + ' 万行'}</option>)}
        </select><ChevronDown size={14}/></span>
      </Row>
      <Row name={t(loc,'settings.cursorCompletion')} hint={uiText('点击候选项或按 Alt + 数字插入，Tab 交给终端。')}><Switch label={uiText('光标旁补全')} on={prefs.cursorCompletion !== false} toggle={v=>ws.preference('cursorCompletion',v)}/></Row>
      <Row name={t(loc,'settings.commandBar')}><Switch label={uiText('底部命令栏')} on={prefs.showCommandBar !== false} toggle={v=>ws.preference('showCommandBar',v)}/></Row>
      <Row name={t(loc,'settings.inlineAi')} hint={uiText('Ctrl + I 打开提问框。关闭后将 Ctrl + I 原样发送给终端。')}><Switch label={uiText('终端内 AI')} on={prefs.inlineAi !== false} toggle={v=>ws.preference('inlineAi',v)}/></Row>
    </div>
    <h3>{t(loc,'settings.remoteTools')}</h3>
    <div className="pref-box">
      <Row name={t(loc,'settings.monitorInterval')} hint={uiText('当前标签按设定间隔采样，打开监控墙时额外低频采样后台连接。')}>
        <span className="select-wrap"><select aria-label={uiText('系统监控采样间隔')} value={prefs.monitorSeconds} onChange={e=>ws.preference('monitorSeconds',Number(e.target.value) as 0|2|5|10)}>
          <option value="2">{uiText('每 2 秒')}</option><option value="5">{uiText('每 5 秒')}</option><option value="10">{uiText('每 10 秒')}</option><option value="0">{uiText('停用')}</option>
        </select><ChevronDown size={14}/></span>
      </Row>
      <Row name={t(loc,'settings.showHidden')}><Switch label={uiText('显示隐藏文件')} on={prefs.showHidden} toggle={v=>ws.preference('showHidden',v)}/></Row>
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
      ws.notify(uiText('已生成密钥 {0}（公钥已复制到剪贴板）', created.name))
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
    ws.notify(uiText('已复制 {0}.pub 公钥', name))
  }
  const deployPub = async (name: string) => {
    const s = ws.active
    if (!s || s.state !== 'connected' || s.demo || s.isLocal) {
      ws.notify(uiText('请先连接一台真实 SSH 主机，再一键部署公钥'), 'info')
      return
    }
    if (!window.astra?.readPublicKey) return
    const pub = await window.astra.readPublicKey(name)
    ws.show({
      type: 'confirm',
      title: uiText('部署公钥 {0}.pub 到 {1}？', name, s.host.name),
      message: uiText('将安全追加到远端 {0}@{1} 的 ~/.ssh/authorized_keys 并校准 700/600 权限。', s.host.user, s.host.address),
      confirm: uiText('一键部署'),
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
    if (file.size>2*1024*1024) throw new Error(uiText('配置文件过大'))
    const hosts=importProfiles(await file.text(),ws.hosts)
    if (!hosts.length) { ws.notify(uiText('没有新的主机配置'),'info'); return }
    ws.show({type:'confirm',title:uiText('导入 ')+hosts.length+uiText(' 台主机？'),
      message:uiText('仅添加配置，不会自动连接。请在连接前核对地址、用户名和服务器指纹。'),confirm:uiText('导入'),
      action:()=>{ws.addHosts(hosts);ws.notify(uiText('已导入 ')+hosts.length+uiText(' 台主机'))}})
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
        ws.notify(uiText('检测到 {0} 项三方同步冲突，请在下方选择合入策略', merged.conflicts.length), 'info')
        return
      }
      ws.replaceHostsFromSync(merged.items, merged.tombstones)
      setSyncPending(null)
      finishSyncSnippetsAndMemories(data)
      ws.notify(uiText('三方加密同步已完成：当前共 {0} 台主机', merged.items.length))
      return
    }
    finishSyncSnippetsAndMemories(data)
    ws.notify(uiText('加密同步已合入'))
  }
  const exportEncryptedSync = async () => {
    const env = await encryptSyncBundle(buildSyncPayload(), syncPass.current?.value??'')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(env, null, 2)], { type: 'application/json' }))
    a.download = 'astrashell-sync.astrasync'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 15000)
    ws.notify(uiText('已导出 AES-256-GCM 加密同步包'))
  }
  const importEncryptedSync = async (file: File) => {
    if (file.size > 4 * 1024 * 1024) throw new Error(uiText('同步包过大'))
    const data = await decryptSyncBundle<SyncPayload>(await file.text(), syncPass.current?.value??'')
    applySyncPayload(data)
  }
  const runWebdav = async (dir: 'push' | 'pull') => {
    if (!window.astra?.webdavSync || syncBusy) return
    if (!webdavUrl.trim()) { ws.notify(uiText('请填写 WebDAV 文件地址（https://.../astrashell.astrasync）'), 'error'); return }
    try { localStorage.setItem('astrashell.v1.webdavUrl', webdavUrl.trim()); localStorage.setItem('astrashell.v1.webdavUser', webdavUser.trim()) } catch { /* ignore */ }
    setSyncBusy(true)
    try {
      if (dir === 'push') {
        const env = await encryptSyncBundle(buildSyncPayload(), syncPass.current?.value??'')
        const res = await window.astra.webdavSync({ method: 'PUT', url: webdavUrl.trim(), username: webdavUser.trim(), password: webdavPass.current?.value??'', body: JSON.stringify(env) })
        if (!res.ok) throw new Error(uiText('WebDAV 上传失败 (HTTP {0})', res.status))
        ws.notify(uiText('已端到端加密上传到 WebDAV'))
      } else {
        const res = await window.astra.webdavSync({ method: 'GET', url: webdavUrl.trim(), username: webdavUser.trim(), password: webdavPass.current?.value??'' })
        if (!res.ok) throw new Error(uiText('WebDAV 拉取失败 (HTTP {0})', res.status))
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
      <Row name={uiText('显示示例主机')} hint={uiText('关闭会结束示例会话并清空示例文件')}>
        <Switch label={uiText('显示示例主机')} on={ws.prefs.showDemo} toggle={v=>{
          if (!v && ws.examples.length) {
            ws.show({type:'confirm',title:uiText('隐藏示例主机？'),message:uiText('当前的示例会话会结束，在示例中上传和编辑的文件会被清空。可以随时重新启用。'),confirm:uiText('隐藏示例主机'),action:()=>ws.preference('showDemo',false)})
          } else ws.preference('showDemo',v)
        }}/>
      </Row>
      <Row name={uiText('迁移其他客户端')} hint={uiText('从 OpenSSH、FinalShell、Xshell 或 MobaXterm 导入。')}><button className="small-button" onClick={()=>ws.show({type:'import-hosts'})}>{uiText('导入外部主机')}</button></Row>
      <Row name={uiText('连接配置 · ')+ws.hosts.length+uiText(' 台')} hint={uiText('只导出主机信息，不含凭据、主机指纹和快捷命令。请妥善保管导出文件。')}>
        <div className="button-group">
          <button className="small-button" onClick={()=>input.current?.click()}><ArrowUpFromLine size={14}/>{uiText('导入')}</button>
          <button className="small-button" disabled={!ws.hosts.length} onClick={download}><ArrowDownToLine size={14}/>{uiText('导出')}</button>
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
      <Row stack name={uiText('同步口令与本地同步包')} hint={uiText('使用口令本地派生密钥加密主机、快捷命令与 AI 记忆（不含密码与私钥）。')}>
        <div className="button-group">
          <input aria-label={uiText('同步加密口令')} type="password" style={{ width: 170 }} placeholder={uiText('至少 6 位口令')} ref={syncPass} onChange={e=>setLength(e.target.value.length)}/>
          <button className="small-button" disabled={length < 6} onClick={() => ws.run(exportEncryptedSync)}>{uiText('导出加密包')}</button>
          <button className="small-button" disabled={!length} onClick={() => {
            const el = document.createElement('input')
            el.type = 'file'
            el.accept = '.astrasync,.json'
            el.onchange = () => {
              const file = el.files?.[0]
              if (file) ws.run(() => importEncryptedSync(file))
            }
            el.click()
          }}>{uiText('导入加密包')}</button>
        </div>
      </Row>
      {!web && (
        <Row stack name={uiText('WebDAV 加密漫游')} hint={uiText('支持坚果云 / Nextcloud / Alist 等 HTTPS WebDAV 文件地址；WebDAV 密码仅本次使用不落盘。')}>
          <div className="button-group">
            <input aria-label={uiText('WebDAV 地址')} style={{ flex: '1 1 200px', minWidth: 160 }} spellCheck={false} placeholder="https://.../astra.astrasync" value={webdavUrl} onChange={e => setWebdavUrl(e.target.value)}/>
            <input aria-label={uiText('WebDAV 账号')} style={{ width: 108 }} spellCheck={false} placeholder={uiText('账号')} value={webdavUser} onChange={e => setWebdavUser(e.target.value)}/>
            <input aria-label={uiText('WebDAV 密码')} type="password" style={{ width: 108 }} placeholder={uiText('密码')} ref={webdavPass}/>
            <button className="small-button" disabled={syncBusy || length < 6 || !webdavUrl.trim()} onClick={() => ws.run(() => runWebdav('push'))}>{uiText('加密上传')}</button>
            <button className="small-button" disabled={syncBusy || !length || !webdavUrl.trim()} onClick={() => ws.run(() => runWebdav('pull'))}>{uiText('拉取合入')}</button>
          </div>
        </Row>
      )}
      {syncPending && (
        <div role="region" aria-label={uiText('三方同步冲突解决')} style={{ padding: '10px 14px', borderTop: '1px solid var(--ui-line)' }}>
          <strong className="danger-text">{uiText('检测到')} {syncPending.conflicts.length} {uiText('项三方同步冲突')}</strong>
          <ul style={{ margin: '6px 0 8px', paddingLeft: 18, fontSize: 12 }}>
            {syncPending.conflicts.map(c => (
              <li key={c.id}>
                <code>{c.local?.name || c.remote?.name || c.id}</code> — {c.reason === 'both-modified' ? uiText('本机与远端同时修改') : uiText('一端删除而另一端更新')}
              </li>
            ))}
          </ul>
          <div className="button-group">
            <button type="button" className="small-button" onClick={() => applySyncPayload(syncPending.data, 'prefer-local')}>{uiText('以本机为准合入')}</button>
            <button type="button" className="primary small-button" onClick={() => applySyncPayload(syncPending.data, 'prefer-remote')}>{uiText('以远端为准合入')}</button>
            <button type="button" className="link" onClick={() => setSyncPending(null)}>{uiText('取消')}</button>
          </div>
        </div>
      )}
    </div>
    <h3>{t(loc,'settings.sshKeys')}</h3>
    <div className="pref-box">
      {web ? <p className="privacy-empty">{uiText('密钥生成与 ~/.ssh 公钥部署仅在桌面端可用。')}</p> : <>
        <Row stack name={uiText('生成 SSH 密钥对')} hint={uiText('私钥仅保存在本机 ~/.ssh，渲染层绝不读取私钥内容。')}>
          <div className="button-group">
            <select aria-label={uiText('密钥算法与长度')} value={keyType} onChange={e=>{chooseKeyType(e.target.value);setKeyName('id_'+e.target.value.split('-')[0]+'_astra')}}>
              {['ed25519','rsa-3072','rsa-4096','ecdsa-256','ecdsa-384','ecdsa-521'].map(t=><option key={t} value={t}>{t.toUpperCase()}</option>)}
            </select>
            <input aria-label={uiText('密钥文件名')} style={{ width: 132 }} spellCheck={false} placeholder="id_ed25519_astra" value={keyName} onChange={e => setKeyName(e.target.value)}/>
            <input aria-label={uiText('密钥备注')} style={{ width: 120 }} spellCheck={false} placeholder={uiText('备注')} value={keyComment} onChange={e => setKeyComment(e.target.value)}/>
            <input aria-label={uiText('密钥口令（可选）')} type="password" style={{ width: 108 }} placeholder={uiText('口令（可选）')} ref={keyPass}/>
            <button className="primary small-button" disabled={keyBusy || !keyName.trim()} onClick={() => void generateKey()}>{keyBusy ? uiText('生成中…') : uiText('生成')}</button>
          </div>
        </Row>
        {localKeys.length === 0 ? <p className="privacy-empty">{uiText('~/.ssh 目录下暂未发现密钥文件，可在上方直接生成 Ed25519 密钥。')}</p> : localKeys.map(k => (
          <Row key={k.id} name={k.name} hint={uiText('仅读取对应的 .pub 公钥文件')}>
            <div className="button-group">
              <button className="small-button" onClick={() => ws.run(() => copyPub(k.name))}>{uiText('复制公钥')}</button>
              <button className="small-button" onClick={() => ws.run(() => deployPub(k.name))}>{uiText('部署到当前主机')}</button>
            </div>
          </Row>
        ))}
      </>}
    </div>
    <h3>{t(loc,'settings.knownHosts')}</h3>
    <div className="pref-box">
      {error && <p className="danger-text">{error}</p>}
      {!error && !known.length && <p className="privacy-empty">{web?uiText('浏览器演示版不发起 SSH 连接。桌面端会把你确认过的主机指纹保存在本机。'):uiText('首次连接时请与管理员核对主机指纹，确认后会显示在这里。')}</p>}
      {known.map(k=><Row key={k.target+' '+k.algorithm} name={k.target} hint={k.algorithm+' · '+fileTime(k.date)+'\n'+k.fingerprint}>
        <Tool label={uiText('移除信任')} icon={Trash2} onClick={()=>ws.show({type:'confirm',title:uiText('移除主机指纹？'),
          message:uiText('下次连接 ')+k.target+uiText(' 时需重新核对指纹。请先向管理员确认主机密钥已更换。'),confirm:uiText('移除信任'),danger:true,
          action:async()=>{await window.astra?.forgetHost(k.target,k.algorithm);ws.notify(uiText('已移除主机指纹'))}})}/>
      </Row>)}
    </div>
    <p className="form-note">{uiText('连接信息、偏好与快捷命令保存在此设备上。请勿把密码、私钥或令牌写进快捷命令。')}</p>
  </>
}
const shortcuts = () => [[uiText('搜索主机与操作'),'K'],[uiText('新建连接'),'N'],[uiText('打开会话'),'T'],[uiText('切换到标签页'),'1 – 9'],[uiText('查找终端内容'),'F'],[uiText('左右分屏'),'Shift D'],[uiText('上一条命令'),'Shift ↑'],[uiText('下一条命令'),'Shift ↓'],[uiText('主机栏'),'B'],[uiText('底部面板'),'J'],[uiText('调整字号'),'+ / −'],[uiText('恢复默认字号'),'0'],[uiText('设置'),',']]
export function SettingsDialog({ws,sheet}:UI & {sheet:Extract<Sheet,{type:'settings'}>}) {
  const [page,set]=useState(sheet.page??'appearance')
  const loc = ws.prefs.locale
  const pages = pageMeta.map(p => ({ value: p.value, label: t(loc, p.labelKey), icon: p.icon }))
  return <Frame ws={ws} title={t(loc,'settings.title')} icon={Settings} className="settings-dialog">
    <div className="settings-tabs"><Segments label={uiText('设置分类')} items={pages} value={page} onChange={set}/></div>
    <div className="pref-scroll" key={page}>
      {page==='appearance' && <Appearance ws={ws}/>}
      {page==='terminal' && <TerminalSettings ws={ws}/>}
      {page==='privacy' && <Privacy ws={ws}/>}
      {page==='extensions' && <ExtensionsSettings ws={ws}/>}
      {page==='keys' && <>
        <div className="pref-box keys">
          {shortcuts().map(([k,v])=><Row key={k} name={k}><kbd>{(/^[A-Z]$/.test(v)?appMod:mod)+v}</kbd></Row>)}
          <Row name={uiText('终端输入')} hint={uiText('聚焦终端时，Ctrl 加字母直接传给前台程序。')}><kbd>Ctrl A – Z</kbd></Row>
          <Row name={uiText('切换分屏焦点')}><kbd>{appMod} Alt ← ↑ → ↓</kbd></Row>
          <Row name={uiText('关闭浮层或退出专注')}><kbd>Esc</kbd></Row>
        </div>
        {web && <p className="form-note">{uiText('浏览器可能保留部分组合键，桌面端支持完整快捷键。')}</p>}
      </>}
    </div>
    <footer className="dialog-actions">
      <small>AstraShell {packageVersion} · {web?t(loc,'settings.webEdition'):t(loc,'settings.desktopEdition')}</small><span className="space"/>
      <button className="secondary" onClick={()=>{ws.dismiss();ws.show({type:'guide'})}}>{t(loc,'settings.guide')}</button>
      <button className="primary" onClick={()=>ws.dismiss()}>{t(loc,'settings.done')}</button>
    </footer>
  </Frame>
}
