import { uiText } from '../ui-text'
import { clamp, formatBytes, id, paths, safeHost, validAddress, validHost } from '../shared'
import { type AppControlController } from '../ai-app-control'
import { isRemoteTrashPath, removalAction } from '../file-removal'
import { containsSecretLike } from '../ai-memory'
import { sessionFsUndos } from '../ai-edits'
import { TERMINAL_THEMES } from '../themes'
import type { Host, Preferences, SystemKind, TunnelRule } from '../types'
import type { Workspace } from '../workspace'
import { type DrawerPage } from './types'

export function buildAppController(ws: Workspace): AppControlController {
  const findSession = (q?: string) => {
    if (!q) return ws.active
    const lower = q.trim().toLowerCase()
    return ws.sessions.find(s =>
      s.id === q || s.host.id === q ||
      s.host.name.toLowerCase() === lower ||
      s.host.address.toLowerCase() === lower ||
      `${s.host.user}@${s.host.address}`.toLowerCase() === lower,
    )
  }
  const findHost = (q?: string) => {
    if (!q) return undefined
    const lower = q.trim().toLowerCase()
    return ws.allHosts.find(h =>
      h.id === q ||
      h.name.toLowerCase() === lower ||
      h.address.toLowerCase() === lower ||
      `${h.user}@${h.address}`.toLowerCase() === lower,
    )
  }
  const requireRealConnected = () => {
    const s = ws.active
    if (!s || s.state !== 'connected') throw new Error(uiText('workspace.noConnectedSshSession'))
    if (s.demo) throw new Error(uiText('workspace.thisOperationRequiresARealHostAnd'))
    return s
  }
  return {
    controlUi: async args => {
      const action = String(args.action || '')
      switch (action) {
        case 'switch_drawer': {
          const page = String(args.drawer || '') as DrawerPage
          if (!['files', 'transfers', 'snippets', 'tunnels', 'services', 'processes', 'network'].includes(page)) {
            throw new Error(uiText('workspace.invalidBottomPanel') + page)
          }
          if (!ws.bottom) ws.toggle('bottom')
          ws.switchDrawer(page)
          return uiText('workspace.switchedToBottomPanelP0', page)
        }
        case 'toggle_drawer': {
          const open = typeof args.open === 'boolean' ? args.open : !ws.bottom
          if (open !== ws.bottom) ws.toggle('bottom')
          return open ? uiText('workspace.bottomPanelExpanded') : uiText('workspace.bottomPanelCollapsed')
        }
        case 'toggle_sidebar': {
          const open = typeof args.open === 'boolean' ? args.open : !ws.side
          if (open !== ws.side) ws.toggle('side')
          return open ? uiText('workspace.hostSidebarExpanded') : uiText('workspace.hostSidebarCollapsed')
        }
        case 'toggle_monitor': {
          const open = typeof args.open === 'boolean' ? args.open : !ws.monitor
          if (open !== ws.monitor) ws.toggle('monitor')
          return open ? uiText('workspace.monitorAndAiPanelExpanded') : uiText('workspace.rightPanelCollapsed')
        }
        case 'toggle_split': {
          const open = typeof args.open === 'boolean' ? args.open : !ws.split
          if (open && !ws.split) {
            if (ws.sessions.length < 2) throw new Error(uiText('workspace.splitViewRequiresAtLeastTwoOpen'))
            ws.toggleSplit()
          } else if (!open && ws.split) {
            ws.toggleSplit()
          }
          return ws.split ? uiText('workspace.sideBySideSplitEnabled') : uiText('workspace.exitedSplitView')
        }
        case 'set_split_layout': {
          const layout = String(args.splitLayout || 'horizontal') as 'none' | 'horizontal' | 'vertical' | 'grid'
          if (!['none', 'horizontal', 'vertical', 'grid'].includes(layout)) throw new Error(uiText('workspace.invalidLayout') + layout)
          ws.setSplitLayout(layout)
          return layout === 'none' ? uiText('workspace.exitedSplitView') : uiText('workspace.switchedLayoutToP0', layout)
        }
        case 'open_local_shell': {
          const shellId = String(args.shellId || 'powershell')
          await ws.openLocalShell(shellId)
          return uiText('workspace.openedLocalTerminalP0', shellId)
        }
        case 'toggle_log_recording': {
          const s = ws.active
          if (!s || s.state !== 'connected') throw new Error(uiText('workspace.noConnectedSession'))
          const on = s.toggleRecording()
          return on ? uiText('workspace.startedRecordingLogForP0', s.host.name) : uiText('workspace.pausedLogRecordingForP0', s.host.name)
        }
        case 'toggle_focus': {
          const open = typeof args.open === 'boolean' ? args.open : !ws.focused
          if (open !== ws.focused) ws.toggle('focused')
          return open ? uiText('workspace.focusModeOn') : uiText('workspace.focusModeOff')
        }
        case 'set_split_ratio': {
          const ratio = clamp(Number(args.ratio), 0.25, 0.75)
          if (!Number.isFinite(ratio)) throw new Error(uiText('workspace.invalidSplitRatio'))
          if (!ws.split && ws.sessions.length >= 2) ws.toggleSplit()
          ws.splitRatio = ratio
          ws.resize()
          ws.update()
          return uiText('workspace.splitRatioSetToP0P1', Math.round(ratio * 100), Math.round((1 - ratio) * 100))
        }
        case 'set_theme': {
          const theme = String(args.theme || '')
          if (theme !== 'dark' && theme !== 'light' && theme !== 'system') throw new Error(uiText('workspace.chooseDarkLightOrSystem'))
          ws.preference('theme', theme)
          return uiText('workspace.themeChangedToP0', theme)
        }
        case 'set_terminal_theme': {
          const query = String(args.terminalTheme || '').trim().toLowerCase()
          const all = [...TERMINAL_THEMES, ...ws.customThemes.map(t => ({ id: t.id, name: t.name }))]
          const match = all.find(t => t.id.toLowerCase() === query || t.name.toLowerCase() === query)
            ?? all.find(t => t.id.toLowerCase().includes(query) || t.name.toLowerCase().includes(query))
          if (!match) throw new Error(uiText('workspace.terminalThemeNotFoundAvailableThemes') + all.slice(0, 12).map(t => t.id).join(', '))
          ws.preference('terminalTheme', match.id)
          return uiText('workspace.terminalThemeChangedToP0P1', match.name, match.id)
        }
        case 'set_font_size': {
          const size = clamp(Math.round(Number(args.fontSize)), 11, 24)
          if (!Number.isFinite(size)) throw new Error(uiText('workspace.fontSizeMustBeBetween11And'))
          ws.preference('fontSize', size)
          return uiText('workspace.terminalFontSizeSetToP0Px', size)
        }
        case 'set_monitor_interval': {
          const sec = Number(args.monitorSeconds)
          if (![0, 2, 5, 10].includes(sec)) throw new Error(uiText('workspace.choose0Paused25Or10'))
          ws.preference('monitorSeconds', sec as 0 | 2 | 5 | 10)
          return sec === 0 ? uiText('workspace.monitoringPaused') : uiText('workspace.sampleEveryP0Seconds', sec)
        }
        case 'set_pref': {
          const key = String(args.prefKey || '')
          const val = Boolean(args.prefValue)
          if (!['followTerminal', 'showHidden', 'cursorBlink', 'reducedMotion', 'copySelection', 'rightPaste', 'highlightKeywords', 'autoRecordLog'].includes(key)) {
            throw new Error(uiText('workspace.unsupportedPreference') + key)
          }
          ws.preference(key as keyof Preferences, val as never)
          return uiText('workspace.setP0ToP1', key, val ? uiText('workspace.on') : uiText('palette.close'))
        }
        case 'navigate_sftp': {
          const s = ws.active
          if (!s || s.state !== 'connected') throw new Error(uiText('workspace.noConnectedSession'))
          const raw = String(args.path || '').trim()
          if (!raw) throw new Error(uiText('workspace.missingDestinationPath'))
          const dest = paths.join(s.path, raw)
          if (!ws.bottom) ws.toggle('bottom')
          ws.switchDrawer('files')
          await s.go(dest)
          return uiText('workspace.sftpDirectoryChangedToP0', s.path)
        }
        case 'open_dialog': {
          const dlg = String(args.dialog || '')
          if (dlg === 'settings') ws.show({ type: 'settings' })
          else if (dlg === 'host') ws.show({ type: 'host' })
          else if (dlg === 'import-hosts') ws.show({ type: 'import-hosts' })
          else if (dlg === 'ai-bridge') ws.show({ type: 'ai-bridge' })
          else if (dlg === 'snippet') ws.show({ type: 'snippet' })
          else if (dlg === 'palette') ws.show({ type: 'palette' })
          else throw new Error(uiText('workspace.invalidDialog') + dlg)
          return uiText('workspace.openedDialogP0', dlg)
        }
        case 'list_snippets': {
          return ws.snippets.length
            ? ws.snippets.map(s => `- ${s.name}: ${s.command}`).join('\n')
            : uiText('workspace.noCustomSnippets')
        }
        case 'save_snippet': {
          const name = String(args.snippetName || '').trim()
          const command = String(args.snippetCommand || '').trim()
          if (!name || !command) throw new Error(uiText('workspace.missingSnippetNameOrCommand'))
          if (containsSecretLike(command)) throw new Error(uiText('workspace.snippetsCannotContainPasswordsOrKeys'))
          ws.saveSnippets([{ id: id(), name, command }, ...ws.snippets])
          return uiText('workspace.savedSnippetP0', name)
        }
        case 'notify': {
          const msg = String(args.message || '').trim().slice(0, 200)
          if (msg) ws.notify(msg, 'info')
          return uiText('workspace.displayedMessageP0', msg)
        }
        default:
          throw new Error(uiText('workspace.unknownUiAction') + action)
      }
    },
    manageConnections: async args => {
      const action = String(args.action || '')
      switch (action) {
        case 'list': {
          const sessLines = ws.sessions.length
            ? ws.sessions.map(s => `- [${s.id === ws.activeId ? uiText('workspace.current') : uiText('workspace.background')}] ${s.host.name} (${s.host.user}@${s.host.address}:${s.host.port}) | state=${s.state} | path=${s.path}${s.demo ? ' | DEMO' : ''} | id=${s.id}`)
            : [uiText('workspace.noOpenTabs')]
          const hostLines = ws.allHosts.length
            ? ws.allHosts.map(h => `- ${h.name} (${h.user}@${h.address}:${h.port}) | group=${h.group} | os=${h.os} | auth=${h.auth}${h.proxy && h.proxy.type !== 'direct' ? ' | proxy=' + h.proxy.type : ''}${h.jumpHostId ? ' | jump=' + h.jumpHostId : ''}${h.demo ? ' | DEMO' : ''} | id=${h.id}`)
            : [uiText('workspace.noSavedHosts')]
          return uiText('workspace.openSessionsP0P1SavedHostsP2', ws.sessions.length, sessLines.join('\n'), ws.allHosts.length, hostLines.join('\n'))
        }
        case 'switch_tab': {
          const targetStr = String(args.target || '').trim()
          const s = findSession(targetStr)
          if (!s) throw new Error(uiText('workspace.noMatchingOpenSession') + targetStr)
          ws.activate(s)
          return uiText('workspace.switchedToP0P1P2', s.host.name, s.host.user, s.host.address)
        }
        case 'close_tab': {
          const s = findSession(typeof args.target === 'string' ? args.target : undefined)
          if (!s) throw new Error(uiText('workspace.sessionToCloseNotFound'))
          const name = s.host.name
          ws.close(s)
          return uiText('workspace.closedSessionTabP0', name)
        }
        case 'disconnect': {
          const s = findSession(typeof args.target === 'string' ? args.target : undefined)
          if (!s) throw new Error(uiText('workspace.sessionToDisconnectNotFound'))
          s.disconnect()
          ws.update()
          return uiText('workspace.disconnectedP0', s.host.name)
        }
        case 'connect': {
          const targetStr = String(args.target || args.hostId || args.address || '').trim()
          let host = findHost(targetStr)
          if (!host && typeof args.address === 'string' && args.address.trim()) {
            const addr = args.address.trim()
            const user = String(args.user || 'root').trim()
            const port = clamp(Number(args.port) || 22, 1, 65535)
            const os = (['linux', 'ubuntu', 'debian', 'centos', 'rocky', 'docker', 'mac', 'windows'].includes(String(args.os))
              ? String(args.os) : 'linux') as SystemKind
            host = {
              id: id(),
              name: String(args.name || addr).trim(),
              address: addr,
              port,
              user,
              group: String(args.group || '默认').trim() || '默认',
              os,
              auth: args.auth === 'key' || args.auth === 'agent' ? args.auth : 'password',
            }
          }
          if (!host || !validHost(host)) throw new Error(uiText('workspace.provideASavedHostNameOrAddress'))
          await ws.open(host)
          const opened = ws.sessions.find(s => s.host.id === host!.id)
          return opened?.state === 'connected'
            ? uiText('workspace.connectedAndSwitchedToP0', host.name)
            : uiText('workspace.startedConnectingToP0IfCredentialsOr', host.name)
        }
        case 'save_host': {
          const existing = typeof args.hostId === 'string' ? ws.hosts.find(h => h.id === args.hostId) : undefined
          const address = String(args.address ?? existing?.address ?? '').trim()
          const user = String(args.user ?? existing?.user ?? 'root').trim()
          const port = clamp(Number(args.port ?? existing?.port ?? 22), 1, 65535)
          const name = String(args.name ?? existing?.name ?? address).trim()
          const group = String(args.group ?? existing?.group ?? '默认').trim() || '默认'
          const os = (['linux', 'ubuntu', 'debian', 'centos', 'rocky', 'docker', 'mac', 'windows'].includes(String(args.os))
            ? String(args.os) : existing?.os ?? 'linux') as SystemKind
          const auth = args.auth === 'key' || args.auth === 'agent' || args.auth === 'password'
            ? args.auth : (existing?.auth ?? 'password')
          const jumpHostId = args.jumpHostId === '' ? undefined
            : typeof args.jumpHostId === 'string' ? args.jumpHostId.trim() || undefined : existing?.jumpHostId
          let proxy = existing?.proxy
          if (typeof args.proxyType === 'string') {
            if (args.proxyType === 'direct') {
              proxy = undefined
            } else if (args.proxyType === 'socks5' || args.proxyType === 'http') {
              const ph = String(args.proxyHost || '').trim()
              const pp = clamp(Number(args.proxyPort) || 0, 1, 65535)
              if (!validAddress(ph) || !pp) throw new Error(uiText('workspace.invalidProxyAddressOrPort'))
              proxy = {
                type: args.proxyType,
                address: ph,
                port: pp,
                username: typeof args.proxyUsername === 'string' && args.proxyUsername.trim() ? args.proxyUsername.trim() : undefined,
              }
            }
          }
          const hostId = existing?.id ?? id()
          if (jumpHostId && (jumpHostId === hostId || !ws.hosts.some(h => h.id === jumpHostId))) {
            throw new Error(uiText('workspace.invalidOrSelfReferencingJumpHostId'))
          }
          const candidate: Host = safeHost({
            ...existing,
            id: hostId, name, address, port, user, group, os, auth, jumpHostId, proxy,
          })
          if (!validHost(candidate)) throw new Error(uiText('workspace.invalidHostSettingsCheckAddressPortAnd'))
          ws.setHost(candidate)
          return uiText('workspace.p0HostP1P2P3P4Id', existing ? uiText('workspace.updated') : uiText('workspace.created'), candidate.name, candidate.user, candidate.address, candidate.port, candidate.id)
        }
        case 'delete_host': {
          const h = findHost(String(args.hostId || args.target || ''))
          if (!h || h.demo) throw new Error(uiText('workspace.noSavedNonDemoHostToRemove'))
          ws.removeHost(h)
          return uiText('workspace.removedHostP0', h.name)
        }
        default:
          throw new Error(uiText('workspace.unknownConnectionAction') + action)
      }
    },
    manageTunnels: async args => {
      const s = requireRealConnected()
      const action = String(args.action || '')
      if (!ws.bottom) ws.toggle('bottom')
      ws.switchDrawer('tunnels')
      if (action === 'list') {
        const rules = s.host.tunnels ?? []
        const live = s.tunnels ?? []
        if (!rules.length && !live.length) return uiText('workspace.noTunnelsInThisSession')
        const byId = new Map(rules.map(r => [r.id, r]))
        const lines: string[] = []
        for (const st of live) {
          const r = byId.get(st.ruleId)
          lines.push(`- [${st.state}] ${r ? `${r.type} ${r.bindAddress}:${r.bindPort}${r.targetAddress ? ' -> ' + r.targetAddress + ':' + r.targetPort : ''}` : (st.listen || st.ruleId)} ruleId=${st.ruleId}${st.error ? ' error=' + st.error : ''}`)
        }
        for (const r of rules) {
          if (live.some(l => l.ruleId === r.id)) continue
          lines.push(uiText('workspace.stoppedP0P1P2P3RuleidP4', r.type, r.bindAddress, r.bindPort, r.targetAddress ? ' -> ' + r.targetAddress + ':' + r.targetPort : '', r.id))
        }
        return lines.join('\n')
      }
      if (action === 'start') {
        const type = args.type === 'remote' || args.type === 'dynamic' ? args.type : 'local'
        const bindAddress = String(args.bindHost || '127.0.0.1').trim()
        const bindPort = clamp(Number(args.bindPort), 1, 65535)
        const targetAddress = type === 'dynamic' ? undefined : String(args.targetHost || '127.0.0.1').trim()
        const targetPort = type === 'dynamic' ? undefined : clamp(Number(args.targetPort), 1, 65535)
        if (!Number.isFinite(bindPort) || !validAddress(bindAddress)) throw new Error(uiText('workspace.invalidListenAddressOrPort'))
        if (type !== 'dynamic' && (!targetAddress || !validAddress(targetAddress) || !Number.isFinite(targetPort))) throw new Error(uiText('workspace.invalidDestinationAddressOrPort'))
        const rule: TunnelRule = {
          id: id(),
          type,
          bindAddress,
          bindPort,
          ...(type === 'dynamic' ? {} : { targetAddress, targetPort }),
        }
        if (ws.hosts.some(h => h.id === s.host.id)) ws.saveTunnel(s.host, rule)
        await ws.startTunnel(s, rule)
        return uiText('workspace.startedTunnelP0P1P2P3Ruleid', rule.type, rule.bindAddress, rule.bindPort, type === 'dynamic' ? '' : ` → ${rule.targetAddress}:${rule.targetPort}`, rule.id)
      }
      if (action === 'stop') {
        const ruleId = String(args.ruleId || '').trim()
        if (!ruleId) throw new Error(uiText('workspace.missingRuleid'))
        await ws.stopTunnel(s, ruleId)
        return uiText('workspace.stoppedTunnelP0', ruleId)
      }
      throw new Error(uiText('workspace.unknownTunnelAction') + action)
    },
    manageOps: async args => {
      const action = String(args.action || '')
      if (action === 'list_transfers') {
        if (!ws.bottom) ws.toggle('bottom')
        ws.switchDrawer('transfers')
        if (!ws.transfers.length) return uiText('workspace.noTransfers')
        return ws.transfers.slice(0, 30).map(t =>
          `- [${t.state}] ${t.direction} ${t.name} (${formatBytes(t.bytes)} / ${formatBytes(t.total)}) id=${t.id}${t.error ? ' err=' + t.error : ''}`,
        ).join('\n')
      }
      if (action === 'cancel_transfer') {
        const tid = String(args.transferId || '').trim()
        if (!tid) throw new Error(uiText('workspace.missingTransferid'))
        window.astra?.cancelTransfer(tid)
        return uiText('workspace.requestedTransferCancellationP0', tid)
      }
      if (action === 'sftp_action') {
        const s = ws.active
        if (!s || s.state !== 'connected') throw new Error(uiText('workspace.noConnectedSession'))
        const op = String(args.sftpOp || '')
        const rawPath = String(args.path || '').trim()
        if (!rawPath) throw new Error(uiText('workspace.missingPath'))
        const full = paths.join(s.path, rawPath)
        if (isRemoteTrashPath(full)) throw new Error('禁止通过常规文件操作修改远程回收站')
        if (!ws.bottom) ws.toggle('bottom')
        ws.switchDrawer('files')
        if (op === 'mkdir') {
          if (!s.demo && window.astra?.aiFileAction) {
            const res = await window.astra.aiFileAction(s.id, { op: 'mkdir', path: full })
            await s.refresh()
            if (res.undoId) ws.lastFsUndo = { key: res.undoId, sessionId: s.id, op: 'mkdir', path: full }
            return uiText('workspace.createdDirectoryP0', full)
          }
          await s.change({ op: 'mkdir', path: full })
          ws.lastFsUndo = sessionFsUndos(s).record({ sessionId: s.id, op: 'mkdir', path: full })
          return uiText('workspace.createdDirectoryP0', full)
        }
        if (op === 'rename') {
          const rawNew = String(args.newPath || '').trim()
          if (!rawNew) throw new Error(uiText('workspace.missingNewpath'))
          const dest = paths.join(s.path, rawNew)
          if (isRemoteTrashPath(dest)) throw new Error('禁止通过重命名操作访问远程回收站')
          if (!s.demo && window.astra?.aiFileAction) {
            const res = await window.astra.aiFileAction(s.id, { op: 'rename', path: full, target: dest })
            await s.refresh()
            if (res.undoId) ws.lastFsUndo = { key: res.undoId, sessionId: s.id, op: 'rename', path: full, target: dest }
            return uiText('workspace.renamedP0P1', full, dest)
          }
          await s.change({ op: 'rename', path: full, target: dest })
          ws.lastFsUndo = sessionFsUndos(s).record({ sessionId: s.id, op: 'rename', path: full, target: dest })
          return uiText('workspace.renamedP0P1', full, dest)
        }
        if (op === 'chmod') {
          const modeStr = String(args.mode || '').trim()
          if (!/^[0-7]{3,4}$/.test(modeStr)) throw new Error(uiText('workspace.enter3Or4OctalDigitsE'))
          const modeNum = parseInt(modeStr, 8)
          if (!s.demo && window.astra?.aiFileAction) {
            const res = await window.astra.aiFileAction(s.id, { op: 'chmod', path: full, mode: modeNum })
            await s.refresh()
            if (res.undoId) ws.lastFsUndo = { key: res.undoId, sessionId: s.id, op: 'chmod', path: full }
            return uiText('workspace.permissionsChangedP0P1', full, modeStr)
          }
          let previousMode = s.files.find(f => paths.join(s.path, f.name) === full)?.mode
          if (previousMode === undefined) {
            try {
              const parentDir = paths.parent(full)
              const base = paths.basename(full)
              const listing = s.demo ? s.demo.list(parentDir) : await window.astra?.list(s.id, parentDir)
              previousMode = listing?.files.find(f => f.name === base)?.mode
            } catch { /* ignore if parent listing fails */ }
          }
          await s.change({ op: 'chmod', path: full, mode: modeNum })
          if (previousMode !== undefined) {
            ws.lastFsUndo = sessionFsUndos(s).record({ sessionId: s.id, op: 'chmod', path: full, previousMode: previousMode & 0o7777 })
          }
          return uiText('workspace.permissionsChangedP0P1', full, modeStr)
        }
        if (op === 'remove') {
          const action = removalAction(full, args)
          if (!s.demo && window.astra?.aiFileAction) {
            await window.astra.aiFileAction(s.id, action)
            await s.refresh()
            return uiText('undo.movedToTrash', full)
          }
          if (s.demo) {
            const moved = s.demo.moveToTrash(full, { directory: action.directory, recursive: action.recursive === true })
            await s.refresh()
            const record = ws.fileBackups.capture({
              kind: 'trash',
              status: 'available',
              sessionId: s.id,
              hostName: s.host.name,
              path: full,
              created: false,
              trashDir: moved.trashDir,
              trashPath: moved.trashPath,
              entryType: moved.entryType,
              recursive: action.recursive === true,
              linkTarget: moved.linkTarget,
              source: 'ai',
            })
            ws.aiBackups = ws.fileBackups.list()
            ws.aiAudit = [
              {
                id: id(), time: Date.now(), method: 'AGENT', path: '/ai/file-action', tool: 'sftp_remove',
                summary: (action.recursive ? 'remove recursive=true ' : 'remove ') + full, status: 'ok' as const,
                source: 'ai' as const, sessionId: s.id, hostId: s.host.id, hostName: s.host.name,
                backupId: record.id, undoKind: 'trash' as const, targetPath: full,
              },
              ...ws.aiAudit,
            ].slice(0, 200)
            ws.update()
            return uiText('undo.movedToTrash', full)
          }
          throw new Error('远程回收站不可用，拒绝执行永久删除')
        }
        if (op === 'compress') {
          await ws.compressEntry(s, paths.parent(full), paths.basename(full))
          return uiText('workspace.compressedP0TarGz', full)
        }
        if (op === 'extract') {
          if (ws.sheet || s.demo) throw Error(uiText('workspace.previewTheArchiveInTheDesktopFile'))
          ws.show({ type: 'archive', session: s, path: full })
          return uiText('workspace.previewRequestedExtractionRequiresConfirmationIn')
        }
        throw new Error(uiText('workspace.unsupportedSftpAction') + op)
      }

      const s = requireRealConnected()
      if (action === 'list_services') {
        if (!ws.bottom) ws.toggle('bottom')
        ws.switchDrawer('services')
        const res = await s.execCommand('systemctl list-units --type=service --all --no-pager --no-legend --plain | head -n 120', 12000)
        if (res.exitCode !== 0 && !res.stdout.trim()) throw new Error((res.stderr || uiText('workspace.failedToReadSystemdServices')).trim())
        return res.stdout.trim() || uiText('workspace.noServiceOutput')
      }
      if (action === 'service_action' || action === 'service_logs') {
        const unit = String(args.unit || '').trim()
        if (!/^[A-Za-z0-9@_.:-]+\.service$/.test(unit) || unit.startsWith('-')) {
          throw new Error(uiText('workspace.invalidSystemdUnitNameExpectedXxxService'))
        }
        if (!ws.bottom) ws.toggle('bottom')
        ws.switchDrawer('services')
        if (action === 'service_logs') {
          const res = await s.execCommand(`journalctl -u ${unit} -n 80 --no-pager`, 12000)
          return ([res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n') || uiText('workspace.noLogOutput')).slice(-12000)
        }
        const op = String(args.serviceOp || '')
        if (!['start', 'stop', 'restart', 'reload', 'enable', 'disable'].includes(op)) {
          throw new Error(uiText('workspace.invalidServiceop') + op)
        }
        const res = await s.execCommand(`systemctl ${op} ${unit}`, 20000)
        if (res.exitCode !== 0) throw new Error((res.stderr || uiText('workspace.systemctlP0P1Failed', op, unit)).trim())
        return uiText('workspace.ranSystemctlP0P1', op, unit)
      }
      if (action === 'list_processes') {
        if (!ws.bottom) ws.toggle('bottom')
        ws.switchDrawer('processes')
        const res = await s.execCommand('ps -eo pid=,user=,rss=,pcpu=,comm= --sort=-pcpu | head -n 60', 12000)
        return res.stdout.trim() || uiText('workspace.noProcessData')
      }
      if (action === 'signal_process') {
        const pid = Number(args.pid)
        const procName = String(args.processName || '').trim()
        const sig = String(args.signal || 'SIGTERM')
        if (!Number.isInteger(pid) || pid <= 1) throw new Error(uiText('workspace.invalidPid'))
        if (!procName) throw new Error(uiText('workspace.supplyProcessnameToVerifyTheProcessBefore'))
        if (!['SIGTERM', 'SIGKILL', 'SIGHUP', 'SIGINT', 'SIGSTOP', 'SIGCONT'].includes(sig)) throw new Error(uiText('workspace.unsupportedSignal') + sig)
        const check = await s.execCommand(`ps -p ${pid} -o comm=`, 8000)
        if (check.stdout.trim() !== procName) throw new Error(uiText('workspace.pidP0BelongsToP1InsteadOf', pid, check.stdout.trim(), procName))
        const res = await s.execCommand(`kill -${sig} ${pid}`, 8000)
        if (res.exitCode !== 0) throw new Error((res.stderr || uiText('ops.failedToSendSignal')).trim())
        return uiText('workspace.sentP2ToP0PidP1', procName, pid, sig)
      }
      if (action === 'list_ports') {
        if (!ws.bottom) ws.toggle('bottom')
        ws.switchDrawer('network')
        const res = await s.execCommand('ss -tulpnH 2>/dev/null || netstat -tulpn 2>/dev/null', 10000)
        return res.stdout.trim() || uiText('workspace.noListeningPortsFound')
      }
      if (action === 'net_diag') {
        const kind = String(args.diagKind || 'ping')
        const host = String(args.target || '').trim()
        if (!validAddress(host)) throw new Error(uiText('workspace.provideASingleValidIpOrDomain'))
        if (!ws.bottom) ws.toggle('bottom')
        ws.switchDrawer('network')
        const cmd = kind === 'ping' ? `ping -c 4 -W 2 ${host}`
          : kind === 'traceroute' ? `traceroute -m 20 -w 2 -q 1 ${host} 2>/dev/null || tracepath -m 20 ${host}`
          : `getent hosts ${host} 2>/dev/null || nslookup ${host}`
        const res = await s.execCommand(cmd, 30000)
        return ([res.stdout.trim(), res.stderr.trim()].filter(Boolean).join('\n') || uiText('ops.noOutput')).slice(0, 12000)
      }
      throw new Error(uiText('workspace.unknownOperationsAction') + action)
    },
    takeLastFsUndo: () => {
      const u = ws.lastFsUndo
      ws.lastFsUndo = undefined
      return u
    },
  }
}
