import { uiText } from '../ui-text'
import { parseLayout, remapTree, serializeLayout, type LayoutTab } from '../workspace-layout'
import { errorMessage } from '../shared'
import { type ExtensionManifest } from '../extensions'
import { Session } from '../session'
import { parseCustomTheme, registerCustomThemes } from '../themes'
import type { Preferences } from '../types'
import type { Workspace } from '../workspace'
import { web, type DrawerPage, type InspectorTab, type Sheet, type Option, type Anchor } from './types'
import { read, resolveMonitorVisibility, store, applyLocale } from './storage'

export const prefMethods = {
  scheduleLayout() {
    if (!this.layoutReady || this.prefs.restoreLayout === false) return
    clearTimeout(this.layoutTimer)
    this.layoutTimer = window.setTimeout(() => this.saveLayout(), 240)
  },

  saveLayout() {
    if (this.prefs.restoreLayout === false) return
    const tabs: LayoutTab[] = this.sessions.map(s => ({ hostId: s.host.id, path: s.path === '.' ? (s.home || '/') : s.path, tabName: s.tabName || undefined, pinned: s.pinned }))
    this.persist('layout', serializeLayout(tabs, this.tree, this.sessions.map(s => s.id), this.activeId))
  },

  restoreSavedLayout() {
    if (this.prefs.restoreLayout === false) return false
    const saved = parseLayout(read('layout', null))
    if (!saved) return false
    const hosts = [...this.hosts, ...this.examples]
    const opened: Session[] = []
    for (const tab of saved.tabs) {
      const host = hosts.find(item => item.id === tab.hostId)
      if (!host) continue
      if (!host.demo && web) continue
      const session = this.create(host)
      session.tabName = tab.tabName || ''
      session.pinned = !!tab.pinned
      session.restorePath = tab.path
      if (!host.demo) session.restored = true
      opened.push(session)
    }
    if (!opened.length) return false
    this.sessions = opened
    this.tree = remapTree(saved.tree, opened.map(s => s.id))
    if (this.tree && typeof this.tree !== 'string') this.splitLayout = this.tree.axis
    else if (!this.tree || opened.length < 2) { this.tree = null; this.splitLayout = 'none' }
    this.activeId = opened[Math.min(saved.active, opened.length - 1)]?.id ?? opened[0].id
    for (const session of opened) {
      if (session.restorePath && session.restorePath !== '.') void session.go(session.restorePath)
    }
    return true
  },

  persist(key: string, data: unknown) {
    if (!store(key, data)) this.notify(uiText('workspace.localStorageUnavailableTheseSettingsApplyTo'), 'error')
  },

  preference<K extends keyof Preferences>(key: K, value: Preferences[K]) {
    this.prefs = {...this.prefs, [key]: value}
    if (key === 'locale') applyLocale(this.prefs.locale)
    this.persist('prefs', this.prefs)
    if (key === 'showDemo') {
      if (!value) {
        for (const s of this.sessions.filter(s => s.demo)) this.close(s)
        this.systems.clear()
      } else {
        this.demoRemoved.clear()
        this.persist('hiddenExamples', [])
        if (!this.active && this.examples[0]) this.connect(this.examples[0])
      }
    }
    this.update()
  },

  syncMonitorOnConnectionChange(initial = false) {
    const hasConnected = this.connected.length > 0
    if (initial) {
      this.monitor = resolveMonitorVisibility({
        wide: !this.overlayMonitor,
        hasConnected,
        preference: this.monitorPreference,
      })
      return
    }
    if (this.monitorPreference !== null || this.split || this.focused || this.overlayMonitor) return
    if (hasConnected) {
      this.monitor = true
    } else if (this.inspectorTab === 'monitor') {
      this.monitor = false
    }
  },

  resize() {
    const width = window.innerWidth
    const breakpoint = this.narrow !== (width < 880) || this.overlayMonitor !== (width < 1120)
    if (this.narrow !== (width < 880)) this.side = width >= 880
    if (this.overlayMonitor !== (width < 1120)) {
      this.monitor = resolveMonitorVisibility({
        wide: width >= 1120,
        hasConnected: this.connected.length > 0,
        preference: this.monitorPreference,
      })
    }
    if (this.mobile !== (width < 650)) this.bottom = width >= 650
    this.height = window.innerHeight
    this.screen = width
    if (this.mobile) this.endSplit()
    else if (this.split && breakpoint) this.fitSplit()
    this.update()
  },

  saveSizes() {
    for (const key of ['monitorWidth', 'sideWidth', 'drawerHeight'] as const) this.persist(key, this[key])
  },

  toggle(which: 'side' | 'bottom' | 'monitor' | 'focused') {
    if (which === 'side' || which === 'monitor') this.autoCollapsed.delete(which)
    if (this.focused && which !== 'focused') {
      this.focused = false
      this[which] = true
    } else this[which] = !this[which]
    if (which === 'monitor') {
      this.monitorPreference = this.monitor ? 'open' : 'closed'
      this.persist('monitorPreference', this.monitorPreference)
    }
    if (which === 'side' && this.side && this.overlayMonitor) this.monitor = false
    if (which === 'monitor' && this.monitor && this.narrow) this.side = false
    this.update()
    this.refocus()
  },

  switchDrawer(page: DrawerPage) {
    this.focused = false
    this.drawer = page
    this.bottom = true
    if (this.narrow) this.side = false
    this.update()
  },

  declinePendingApproval() {
    if(this.sheet?.type==='ai-approval')window.astra?.aiApprove(this.sheet.request.id,false)
  },

  show(sheet: Sheet) { this.declinePendingApproval();this.menu = null; this.sheet = sheet; this.update() },

  dismiss() { this.declinePendingApproval();this.sheet = null; this.update(); this.refocus() },

  openMenu(anchor: Anchor, options: Option[]) { this.menu = {anchor, options}; this.update() },

  dismissMenu() { this.menu = null; this.update() },

  run(action: () => unknown) {
    try { Promise.resolve(action()).catch(err => this.notify(errorMessage(err), 'error')) }
    catch (err) { this.notify(errorMessage(err), 'error') }
  },

  notify(message: string, kind: 'error' | 'success' | 'info' = 'success') {
    clearTimeout(this.timeout)
    this.toast = {message, kind}
    this.timeout = window.setTimeout(() => { this.toast = null; this.update() }, kind === 'error' ? 4400 : 2600)
    this.update()
  },

  refocus() {
    requestAnimationFrame(() => {
      const activeEl = document.activeElement
      if (activeEl && activeEl !== document.body && activeEl.closest('input, textarea, select, [contenteditable]') && !activeEl.classList.contains('xterm-helper-textarea')) return
      if (!this.sheet && !this.challenges.length && !this.menu && !this.searchSession && !this.mobile && !(this.narrow && this.side)) this.active?.focus()
    })
  },

  async copy(text: string) {
    try {
      if (window.astra) await window.astra.writeClipboardText(text)
      else await navigator.clipboard.writeText(text)
      this.notify(uiText('workspace.copiedToClipboard'))
    }
    catch { this.notify(uiText('workspace.clipboardUnavailableCopyManually'), 'error') }
  },

  markGuideSeen() {
    this.guideSeen = true
    this.persist('guideSeen', true)
    this.update()
  },

  openInspector(tab: InspectorTab) {
    this.focused = false
    this.inspectorTab = tab
    this.monitor = true
    this.monitorPreference = 'open'
    this.persist('monitorPreference', 'open')
    if (this.narrow) this.side = false
    this.update()
  },

  importTerminalTheme(text: string) {
    const parsed = parseCustomTheme(text)
    const entry = { ...parsed, id: 'custom-' + Date.now().toString(36), name: parsed.name }
    this.customThemes = [...this.customThemes, entry]
    this.persist('customThemes', this.customThemes)
    registerCustomThemes(this.customThemes)
    for (const item of read<ExtensionManifest[]>('extensions', [])) {
      try { this.extensionRegistry.install(item) } catch { /* skip invalid stored extension */ }
    }
    if (this.extensionRegistry.list().length) this.syncExtensionsToRuntime()
    this.preference('terminalTheme', entry.id)
    return entry.name
  },

  removeTerminalTheme(id: string) {
    this.customThemes = this.customThemes.filter(t => t.id !== id)
    this.persist('customThemes', this.customThemes)
    registerCustomThemes(this.customThemes)
    for (const item of read<ExtensionManifest[]>('extensions', [])) {
      try { this.extensionRegistry.install(item) } catch { /* skip invalid stored extension */ }
    }
    if (this.extensionRegistry.list().length) this.syncExtensionsToRuntime()
    if (this.prefs.terminalTheme === id) this.preference('terminalTheme', 'midnight')
    this.update()
  },

} satisfies ThisType<Workspace>
