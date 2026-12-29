import { uiText } from '../ui-text'
import { errorMessage, id, safeHost } from '../shared'
import { type AiAuditEntry, type AiPolicy, type AiSessionSummary, type AiUiAction } from '../ai-types'
import { exportAuditLog, filterAudit } from '../audit-log'
import type { UndoRetentionPolicy } from '../file-backups'
import { sessionEdits } from '../ai-edits'
import type { AgentStepRecord } from '../llm-types'
import type { AiBridgeRequest } from '../types'
import type { Workspace } from '../workspace'
import { type DrawerPage } from './types'

export const aiBridgeMethods = {
  sessionSummaries(): AiSessionSummary[] {
    return this.sessions.map(s => ({
      id: s.id,
      hostId: s.host.id,
      hostName: s.host.name,
      address: s.host.address,
      port: s.host.port,
      user: s.host.user,
      os: s.host.os,
      state: s.state,
      path: s.path,
      active: s.id === this.activeId,
      demo: Boolean(s.demo),
      production: s.host.production === true,
      cols: s.terminal.cols,
      rows: s.terminal.rows,
      latency: s.latest?.latency,
      cpu: s.latest ? Number(s.latest.cpu.toFixed(1)) : undefined,
      memoryPercent: s.latest ? Number((s.latest.memory / Math.max(1, s.latest.memoryTotal) * 100).toFixed(1)) : undefined,
    }))
  },

  executeUiAction(action: AiUiAction) {
    if ((this.sheet || this.challenges.length) && !['notify', 'set_theme'].includes(action.action)) throw new Error(uiText('workspace.finishTheCurrentActionInTheDesktop'))
    switch (action.action) {
      case 'activate_session': {
        const s = this.sessions.find(item => item.id === action.sessionId)
        if (!s) throw new Error(uiText('workspace.sessionNotFound'))
        this.activate(s)
        return { activeSessionId: s.id }
      }
      case 'switch_drawer': {
        if (action.drawer === 'ai') {
          this.openInspector('ai')
          return { inspector: 'ai' }
        }
        const page = (action.drawer || 'files') as DrawerPage
        if (!['files', 'transfers', 'snippets', 'tunnels', 'services', 'processes', 'network'].includes(page)) throw new Error(uiText('workspace.invalidBottomPanelTab'))
        this.switchDrawer(page)
        return { drawer: page }
      }
      case 'toggle_split':
        this.toggleSplit()
        return { split: this.split }
      case 'toggle_monitor':
        this.toggle('monitor')
        return { monitor: this.monitor }
      case 'set_theme': {
        if (!action.theme || !['dark', 'light', 'system'].includes(action.theme)) throw new Error(uiText('workspace.invalidThemeName'))
        this.preference('theme', action.theme)
        return { theme: action.theme }
      }
      case 'navigate_dir': {
        const s = action.sessionId ? this.sessions.find(item => item.id === action.sessionId && item.state === 'connected') : this.active
        if (!s || !action.path) throw new Error(uiText('workspace.missingSessionOrTargetPath'))
        void s.openDir(action.path)
        return { path: action.path }
      }
      case 'notify':
        if (action.message) this.notify('AI：' + action.message.slice(0, 140), 'info')
        return { notified: true }
      default:
        throw new Error(uiText('workspace.unsupportedUiAction'))
    }
  },

  handleBridgeRequest(req: AiBridgeRequest) {
    const reply = (ok: boolean, data?: unknown, error?: string) => {
      window.astra?.aiReplyBridge(req.requestId, { ok, data, error })
    }
    try {
      if (req.kind === 'hosts') reply(true, this.hosts.map(safeHost))
      else if (req.kind === 'sessions') reply(true, this.sessionSummaries())
      else if (req.kind === 'connect_host') {
        const host = this.hosts.find(h => h.id === req.hostId)
        if (!host) throw new Error(uiText('workspace.hostNotFound'))
        if (this.sheet || this.challenges.length) { reply(true, { waiting: true, message: uiText('workspace.completeTheCurrentActionInTheDesktop') }); return }
        void this.open(host).then(async session => {
          if (!session) { reply(true, { waiting: true, message: uiText('workspace.signInOnTheDesktopAppBefore') }); return }
          const until = Date.now() + 4500
          while (session.state === 'connecting' && !this.challenges.length && Date.now() < until) await new Promise(r => setTimeout(r, 80))
          if (session.state === 'disconnected') { reply(false, undefined, uiText('workspace.connectionFailedCheckTheDesktopAppFor')); return }
          reply(true, { sessionId: session.id, state: session.state, waiting: session.state !== 'connected', message: session.state === 'connected' ? uiText('chrome.connected') : uiText('workspace.waitForTheConnectionAndConfirmAny') })
        }).catch(e => reply(false, undefined, errorMessage(e)))
      }
      else if (req.kind === 'screen') {
        const s = this.sessions.find(item => item.id === req.sessionId)
        if (!s) throw new Error(uiText('workspace.sessionDoesNotExist'))
        reply(true, s.readScreen(req.lines))
      } else if (req.kind === 'ui_action') {
        reply(true, this.executeUiAction(req.action))
      } else reply(false, undefined, uiText('workspace.unknownBridgeRequest'))
    } catch (e) {
      reply(false, undefined, errorMessage(e))
    }
  },

  async setAiEnabled(enabled: boolean, port?: number) {
    if (this.aiBusy) return
    this.aiBusy = true
    this.update()
    try {
      if (window.astra) {
        this.aiStatus = await window.astra.aiSetEnabled(enabled, port)
        this.notify(enabled ? uiText('workspace.localAiApiEnabled') + this.aiStatus.endpoint : uiText('workspace.localAiApiDisabled'), enabled ? 'success' : 'info')
      } else {
        this.aiStatus = { ...this.aiStatus, enabled, running: enabled }
        this.notify(enabled ? uiText('workspace.demoAiConsoleEnabled') : uiText('workspace.demoAiConsoleDisabled'), 'info')
      }
    } catch (e) {
      this.notify(errorMessage(e), 'error')
    } finally {
      this.aiBusy = false
      this.update()
    }
  },

  async setAiPolicy(patch: Partial<AiPolicy>) {
    if (window.astra) {
      this.aiStatus = await window.astra.aiUpdatePolicy(patch)
    } else {
      this.aiStatus = { ...this.aiStatus, policy: { ...this.aiStatus.policy, ...patch } }
    }
    this.update()
  },

  async rotateAiToken() {
    if (window.astra) {
      this.aiStatus = await window.astra.aiRotateToken()
      this.notify(uiText('workspace.accessTokenRotatedTheOldTokenIs'))
    } else {
      this.aiStatus = { ...this.aiStatus, token: 'demo-' + id().slice(0, 16) }
      this.notify(uiText('workspace.demoTokenRotated'), 'info')
    }
    this.update()
  },

  async clearAiAudit() {
    if (window.astra) await window.astra.aiClearAudit()
    this.aiAudit = []
    this.update()
  },

  respondAiApproval(requestId: string, approved: boolean, fill = false) {
    if (this.sheet?.type !== 'ai-approval' || this.sheet.request.id !== requestId) return
    const request = this.sheet.request
    if (fill) {
      const session = this.sessions.find(item => item.id === request.sessionId) ?? this.active
      if (session?.state === 'connected') session.sendRaw(request.command, false)
      window.astra?.aiApprove(requestId, false)
      this.sheet = null
      this.dismiss()
      this.notify(uiText('error.insertedIntoTheTerminalWithoutRunning'), 'info')
      return
    }
    window.astra?.aiApprove(requestId, approved)
    this.sheet = null
    this.dismiss()
    this.notify(approved ? uiText('workspace.aiCommandApproved') : uiText('workspace.highRiskCommandDenied'), approved ? 'info' : 'success')
  },

  fillStepCommand(step: AgentStepRecord) {
    const session = this.active
    const text = String(step.call.arguments?.command || step.call.arguments?.text || step.detail || '')
    if (!session || session.state !== 'connected' || !text) return
    session.sendRaw(text, false)
    this.resolveStepConfirm(step.id, false)
    this.notify(uiText('error.insertedIntoTheTerminalWithoutRunning'), 'info')
  },

  openAiContext() {
    this.show({ type: 'ai-context' })
  },

  filteredAudit(host = '', source: 'all' | 'user' | 'ai' | 'mcp' = 'all') {
    return filterAudit(this.aiAudit, { host, source })
  },

  exportAiAudit(host = '', source: 'all' | 'user' | 'ai' | 'mcp' = 'all') {
    const payload = exportAuditLog(this.filteredAudit(host, source), this.aiStatus.token)
    const blob = new Blob([payload], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'astrashell-audit.json'
    link.click()
    URL.revokeObjectURL(url)
    this.notify(uiText('error.auditLogExported'))
    return payload
  },

  async restoreAiBackup(backupId: string) {
    if (window.astra?.aiRestoreBackup) {
      await window.astra.aiRestoreBackup(backupId, this.activeId || undefined)
      await Promise.allSettled([
        ...this.connected.map(s => s.refresh()),
        window.astra.aiBackups?.().then(items => { this.aiBackups = items }),
        window.astra.aiUndoSummary?.().then(summary => { this.undoSummary = summary }),
      ])
      this.notify(uiText('undo.restoredNotice'))
      this.update()
      return
    }
    const backup = this.fileBackups.get(backupId)
    const session = this.sessions.find(item => item.id === (backup?.sessionId ?? this.activeId))
    if (!session || session.state !== 'connected') throw new Error(uiText('ops.sessionDisconnected'))
    if (!backup) {
      await sessionEdits(session).undo(backupId)
    } else if (backup.kind === 'trash' && session.demo && backup.trashDir && backup.trashPath) {
      session.demo.restoreFromTrash(backup.path, backup.trashDir, backup.trashPath)
      await session.refresh()
    } else if (backup.source === 'ai') {
      await sessionEdits(session).undo(backup.id)
    } else if (backup.created && session.demo) {
      session.demo.moveToTrash(backup.path, { directory: false, recursive: false })
      await session.refresh()
    } else if (backup.created) {
      throw new Error('远程回收站不可用，拒绝直接删除新建文件')
    } else {
      await session.change({ op: 'write', path: backup.path, text: backup.beforeText ?? '' })
    }
    if (backup) {
      this.fileBackups.update(backupId, { status: 'restored' })
      this.aiBackups = this.fileBackups.list()
      this.aiAudit = [
        {
          id: id(), time: Date.now(), method: 'LOCAL', path: '/undo/restore', tool: 'undo_restore',
          summary: uiText('undo.restore') + ' ' + backup.path, status: 'ok' as const, source: 'user' as const,
          sessionId: session.id, hostId: session.host.id, hostName: session.host.name,
          backupId: backup.id, undoKind: backup.kind, targetPath: backup.path,
        },
        ...this.aiAudit,
      ].slice(0, 200)
    }
    this.notify(uiText('error.restoredTheFileToItsPreviousSnapshot'))
    this.update()
  },

  async verifyAiUndo(backupId: string) {
    if (!window.astra?.aiVerifyUndo) return
    await window.astra.aiVerifyUndo(backupId, this.activeId || undefined)
    const items = await window.astra.aiBackups?.()
    if (items) this.aiBackups = items
    this.notify(uiText('undo.verifiedNotice'), 'info')
    this.update()
  },

  async purgeAiTrash(backupId: string) {
    if (window.astra?.aiPurgeTrash) {
      await window.astra.aiPurgeTrash(backupId, this.activeId || undefined)
      const [items, summary] = await Promise.all([
        window.astra.aiBackups?.(),
        window.astra.aiUndoSummary?.(),
      ])
      if (items) this.aiBackups = items
      if (summary) this.undoSummary = summary
      this.notify(uiText('undo.purgedNotice'))
      this.update()
      return
    }
    const backup = this.fileBackups.get(backupId)
    const session = this.sessions.find(item => item.id === (backup?.sessionId ?? this.activeId))
    if (!backup || backup.kind !== 'trash' || !backup.trashDir || !backup.trashPath || !session?.demo) {
      throw new Error('找不到对应的回收站条目')
    }
    session.demo.purgeFromTrash(backup.trashDir, backup.trashPath)
    await session.refresh()
    this.fileBackups.update(backupId, { status: 'purged' })
    this.aiBackups = this.fileBackups.list()
    this.aiAudit = [
      {
        id: id(), time: Date.now(), method: 'LOCAL', path: '/trash/purge', tool: 'trash_purge',
        summary: uiText('undo.purge') + ' ' + backup.path, status: 'ok' as const, source: 'user' as const,
        sessionId: session.id, hostId: session.host.id, hostName: session.host.name,
        backupId: backup.id, undoKind: 'trash' as const, targetPath: backup.path,
      },
      ...this.aiAudit,
    ].slice(0, 200)
    this.notify(uiText('undo.purgedNotice'))
    this.update()
  },

  async previewUndoRetention(patch: Partial<UndoRetentionPolicy>) {
    if (!window.astra?.aiUndoRetentionPreview) return { wouldPrune: 0, byAge: 0, byLimit: 0 }
    return window.astra.aiUndoRetentionPreview(patch)
  },

  async updateUndoRetention(patch: Partial<UndoRetentionPolicy>) {
    if (!window.astra?.aiUndoRetention) return
    const res = await window.astra.aiUndoRetention(patch)
    this.undoSummary = res.summary
    const items = await window.astra.aiBackups?.()
    if (items) this.aiBackups = items
    this.notify(uiText('undo.retentionSaved'))
    this.update()
  },

  async runUndoCleanup() {
    if (!window.astra?.aiUndoCleanup) return
    const res = await window.astra.aiUndoCleanup()
    this.undoSummary = res.summary
    const items = await window.astra.aiBackups?.()
    if (items) this.aiBackups = items
    this.notify(uiText('undo.cleanupSummary', res.cleanup.prunedCount, res.cleanup.prunedByAge, res.cleanup.prunedByLimit), 'info')
    this.update()
  },

  runAiDemoCheck() {
    const target = this.active
    if (!target?.demo || target.state !== 'connected') {
      this.notify(uiText('workspace.connectALocalSandboxSessionFirst'), 'info')
      return
    }
    const pushAudit = (entry: Omit<AiAuditEntry, 'id' | 'time'>) => {
      this.aiAudit = [{ id: id(), time: Date.now(), ...entry }, ...this.aiAudit].slice(0, 200)
      this.update()
    }
    const screen = target.readScreen(20)
    pushAudit({
      method: 'GET', path: `/v1/sessions/${target.id.slice(0, 8)}/screen`,
      tool: 'get_screen', sessionId: target.id,
      summary: uiText('workspace.simulatedReadP0ScreenP1Lines', target.host.name, screen.lines.length), status: 'ok',
      source: 'user', hostId: target.host.id, hostName: target.host.name,
    })
    target.sendRaw('uptime', true)
    pushAudit({
      method: 'LOCAL', path: '/sandbox/exec', tool: 'exec_command', sessionId: target.id,
      summary: uiText('workspace.simulatedEnterUptimeInTheLocalSandbox'), status: 'ok',
      source: 'user', hostId: target.host.id, hostName: target.host.name,
    })
    this.notify(uiText('workspace.simulatedInspectionInTheLocalSandbox'))
  },
} satisfies ThisType<Workspace>
