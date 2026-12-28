import { uiText } from './ui-text'
import { removalAction, removalPreview } from './file-removal'
import type { RiskLevel } from './beginner'
import type { AgentToolCall, AgentToolDef } from './llm-types'

export const APP_CONTROL_TOOLS: AgentToolDef[] = [
  {
    name: 'control_ui',
    description: '直接操控 AstraShell 桌面界面与偏好设置：切换底部抽屉面板（文件/传输/快捷命令/隧道/服务/进程/网络）、开关侧栏/监控栏/左右分屏/专注模式、调整分屏比例、切换深浅主题、终端配色、字号、监控采样间隔、控制 SFTP 跳转目录、打开设置弹窗或管理快捷命令。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'switch_drawer', 'toggle_drawer', 'toggle_sidebar', 'toggle_monitor', 'toggle_split',
            'set_split_layout', 'toggle_focus', 'set_split_ratio', 'set_theme', 'set_terminal_theme', 'set_font_size',
            'set_monitor_interval', 'set_pref', 'navigate_sftp', 'open_dialog', 'open_local_shell',
            'toggle_log_recording', 'list_snippets', 'save_snippet', 'notify',
          ],
          description: '要执行的界面操作类型',
        },
        drawer: {
          type: 'string',
          enum: ['files', 'transfers', 'snippets', 'tunnels', 'services', 'processes', 'network'],
          description: 'action=switch_drawer 时的目标面板',
        },
        open: { type: 'boolean', description: '可选：toggle_* 时显式指定打开(true)或关闭(false)' },
        ratio: { type: 'number', description: 'action=set_split_ratio 时的分屏比例（0.25~0.75）' },
        splitLayout: { type: 'string', enum: ['none', 'horizontal', 'vertical', 'grid'], description: 'action=set_split_layout 时的分屏布局（左右/上下/四宫格）' },
        shellId: { type: 'string', enum: ['powershell', 'cmd', 'wsl', 'bash', 'zsh', 'sh'], description: 'action=open_local_shell 时的本机终端类型' },
        theme: { type: 'string', enum: ['dark', 'light', 'system'], description: 'action=set_theme 时的外观主题' },
        terminalTheme: { type: 'string', description: 'action=set_terminal_theme 时的终端配色名称或 id' },
        fontSize: { type: 'number', description: 'action=set_font_size 时的终端字号（11~24）' },
        monitorSeconds: { type: 'number', enum: [0, 2, 5, 10], description: 'action=set_monitor_interval 时的采样间隔（0=暂停）' },
        prefKey: {
          type: 'string',
          enum: ['followTerminal', 'showHidden', 'cursorBlink', 'reducedMotion', 'copySelection', 'rightPaste', 'highlightKeywords', 'autoRecordLog'],
          description: 'action=set_pref 时的布尔偏好项',
        },
        prefValue: { type: 'boolean', description: 'action=set_pref 时的目标开关值' },
        path: { type: 'string', description: 'action=navigate_sftp 时的远端目录路径' },
        dialog: {
          type: 'string',
          enum: ['settings', 'host', 'import-hosts', 'ai-bridge', 'snippet', 'palette'],
          description: 'action=open_dialog 时的目标弹窗',
        },
        snippetName: { type: 'string', description: 'action=save_snippet 时的快捷命令名称' },
        snippetCommand: { type: 'string', description: 'action=save_snippet 时的命令内容' },
        snippetGroup: { type: 'string', description: 'action=save_snippet 时的分组名称' },
        message: { type: 'string', description: 'action=notify 时的提示文本' },
      },
      required: ['action'],
    },
  },
  {
    name: 'manage_connections',
    description: '管理 AstraShell 主机与会话标签页：列出主机与标签、切换/关闭标签页、发起连接（缺凭据或首次指纹时自动弹出原生登录/指纹框由用户本人输入确认，严禁索要或传入密码/私钥）、新建或编辑主机元数据（含分组、系统、跳板机与代理配置）、删除主机。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'switch_tab', 'close_tab', 'connect', 'disconnect', 'save_host', 'delete_host'],
          description: '连接与主机管理操作',
        },
        target: { type: 'string', description: '目标主机或会话的 id、名称或 IP 地址' },
        hostId: { type: 'string', description: '编辑或删除已有主机时的 hostId' },
        name: { type: 'string', description: '主机显示名称' },
        address: { type: 'string', description: '主机 IP 或域名' },
        port: { type: 'number', description: 'SSH 端口，默认 22' },
        user: { type: 'string', description: 'SSH 用户名' },
        group: { type: 'string', description: '主机分组名称，如 生产环境' },
        os: { type: 'string', enum: ['linux', 'ubuntu', 'debian', 'centos', 'rocky', 'docker', 'mac', 'windows'] },
        auth: { type: 'string', enum: ['password', 'key', 'agent'], description: '认证方式（绝不在此传入密码或私钥）' },
        jumpHostId: { type: 'string', description: '可选：跳板机主机 id（传空字符串清除）' },
        proxyType: { type: 'string', enum: ['direct', 'socks5', 'http'], description: '代理类型' },
        proxyHost: { type: 'string', description: '代理服务器地址' },
        proxyPort: { type: 'number', description: '代理服务器端口' },
        proxyUsername: { type: 'string', description: '可选：代理用户名（不存密码）' },
      },
      required: ['action'],
    },
  },
  {
    name: 'manage_tunnels',
    description: '管理当前活动 SSH 会话的端口转发隧道（本地 local、远程 remote、SOCKS5 动态 dynamic），并同步刷新底部「隧道」面板。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'start', 'stop'], description: '隧道操作' },
        ruleId: { type: 'string', description: 'action=stop 时的隧道 ruleId' },
        type: { type: 'string', enum: ['local', 'remote', 'dynamic'], description: 'action=start 时的转发类型' },
        name: { type: 'string', description: '隧道名称' },
        bindHost: { type: 'string', description: '监听地址，默认 127.0.0.1' },
        bindPort: { type: 'number', description: '本地/监听端口' },
        targetHost: { type: 'string', description: '目标地址（local/remote 必填，如 127.0.0.1）' },
        targetPort: { type: 'number', description: '目标端口（local/remote 必填）' },
      },
      required: ['action'],
    },
  },
  {
    name: 'manage_ops',
    description: '直接调用 AstraShell 底部运维与文件面板能力（并同步联动界面刷新）：systemd 服务查询/启停/重载/自启/journalctl 日志、进程查询与发信号、监听端口查询、ping/traceroute/DNS 诊断、SFTP 新建目录/重命名/改权限/压缩/解压/删除、传输列表查看与取消。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'list_services', 'service_action', 'service_logs',
            'list_processes', 'signal_process',
            'list_ports', 'net_diag',
            'sftp_action', 'list_transfers', 'cancel_transfer',
          ],
          description: '运维或文件面板操作类型',
        },
        unit: { type: 'string', description: 'systemd 服务单元名，如 nginx.service' },
        serviceOp: { type: 'string', enum: ['start', 'stop', 'restart', 'reload', 'enable', 'disable'] },
        pid: { type: 'number', description: 'action=signal_process 时的目标 PID' },
        processName: { type: 'string', description: 'action=signal_process 时的预期进程名（用于校验防止 PID 复用误杀）' },
        signal: { type: 'string', enum: ['SIGTERM', 'SIGKILL', 'SIGHUP', 'SIGINT', 'SIGSTOP', 'SIGCONT'] },
        diagKind: { type: 'string', enum: ['ping', 'traceroute', 'dns'], description: 'action=net_diag 时的诊断类型' },
        target: { type: 'string', description: 'action=net_diag 时的单个 IP 或域名' },
        sftpOp: { type: 'string', enum: ['mkdir', 'rename', 'chmod', 'compress', 'extract', 'remove'] },
        path: { type: 'string', description: '远端绝对或相对路径' },
        newPath: { type: 'string', description: 'sftpOp=rename 时的目标路径' },
        mode: { type: 'string', description: 'sftpOp=chmod 时的八进制权限，如 755 或 644' },
        directory: { type: 'boolean', description: 'sftpOp=remove 时是否为目录' },
        recursive: { type: 'boolean', default: false, description: 'sftpOp=remove 且 directory=true 时默认为 false，只移入空目录。true 将整个非空目录树移入远程回收站（可恢复）。' },
        transferId: { type: 'string', description: 'action=cancel_transfer 时的传输任务 id' },
      },
      required: ['action'],
    },
  },
]

export const APP_CONTROL_TOOL_NAMES = APP_CONTROL_TOOLS.map(t => t.name)

export interface AppControlController {
  controlUi(args: Record<string, unknown>): Promise<string> | string
  manageConnections(args: Record<string, unknown>): Promise<string> | string
  manageTunnels(args: Record<string, unknown>): Promise<string> | string
  manageOps(args: Record<string, unknown>): Promise<string> | string
  takeLastFsUndo?(): import('./ai-edits').FsUndoEntry | undefined
}

export function describeAppControlCall(call: AgentToolCall): { label: string; detail: string; risk: RiskLevel; reason?: string } | null {
  const args = call.arguments || {}
  const action = String(args.action || '')
  switch (call.name) {
    case 'control_ui': {
      const detail = [
        action,
        args.drawer,
        args.theme,
        args.terminalTheme,
        args.fontSize !== undefined ? uiText('ai.fontSizeP0', args.fontSize) : '',
        args.monitorSeconds !== undefined ? `${args.monitorSeconds}s` : '',
        args.path,
        args.dialog,
        args.snippetName,
        args.prefKey ? `${args.prefKey}=${args.prefValue}` : '',
      ].filter(Boolean).join(' · ')
      return {
        label: uiText('ai.controlUi'),
        detail: detail || action || uiText('ai.uiSettings'),
        risk: action === 'save_snippet' ? 'caution' : 'safe',
      }
    }
    case 'manage_connections': {
      const target = String(args.target || args.name || args.address || args.hostId || '')
      if (action === 'list') return { label: uiText('ai.showHostsAndTabs'), detail: uiText('ai.savedHostsAndOpenSessions'), risk: 'safe' }
      if (action === 'switch_tab') return { label: uiText('palette.switchTabs'), detail: target, risk: 'safe' }
      if (action === 'connect') return { label: uiText('chrome.connectToHost'), detail: target, risk: 'caution' }
      if (action === 'disconnect' || action === 'close_tab') return { label: action === 'close_tab' ? uiText('chrome.closeTab') : uiText('chrome.disconnect'), detail: target || uiText('ai.currentSession'), risk: 'caution' }
      if (action === 'save_host') return { label: uiText('ai.saveHostProfile'), detail: `${args.name || args.address || ''} (${args.user || ''}@${args.address || ''})`, risk: 'caution' }
      if (action === 'delete_host') return { label: uiText('ai.removeHostProfile'), detail: target, risk: 'danger' }
      return { label: uiText('ai.manageConnections'), detail: `${action} ${target}`.trim(), risk: 'caution' }
    }
    case 'manage_tunnels': {
      if (action === 'list') return { label: uiText('ai.listTunnels'), detail: uiText('ai.sessionPortForwarding'), risk: 'safe' }
      if (action === 'start') {
        return {
          label: uiText('ai.startPortForwarding'),
          detail: `${args.type || 'local'} ${args.bindHost || '127.0.0.1'}:${args.bindPort || ''} → ${args.targetHost || ''}:${args.targetPort || ''}`,
          risk: 'caution',
        }
      }
      return { label: uiText('ai.stopTunnel'), detail: String(args.ruleId || ''), risk: 'caution' }
    }
    case 'manage_ops': {
      if (action === 'list_services' || action === 'service_logs' || action === 'list_processes' || action === 'list_ports' || action === 'net_diag' || action === 'list_transfers') {
        const map: Record<string, string> = {
          list_services: uiText('ai.listSystemdServices'),
          service_logs: uiText('ai.readServiceLogs'),
          list_processes: uiText('ai.listProcesses'),
          list_ports: uiText('beginner.listeningPorts'),
          net_diag: uiText('ai.checkNetwork'),
          list_transfers: uiText('ai.listTransfers'),
        }
        return {
          label: map[action] || action,
          detail: String(args.unit || args.target || args.diagKind || uiText('ai.currentSession')),
          risk: 'safe',
        }
      }
      if (action === 'service_action') {
        const op = String(args.serviceOp || '')
        const risk: RiskLevel = op === 'stop' || op === 'restart' || op === 'disable' ? 'danger' : 'caution'
        return { label: uiText('ai.manageSystemdServices'), detail: `systemctl ${op} ${args.unit || ''}`.trim(), risk }
      }
      if (action === 'signal_process') {
        return { label: uiText('ai.signalProcess'), detail: `${args.signal || 'SIGTERM'} → ${args.processName || ''} (PID ${args.pid || ''})`, risk: 'danger' }
      }
      if (action === 'sftp_action') {
        const op = String(args.sftpOp || '')
        if (op === 'remove') {
          const removal = removalAction(String(args.path || '').trim(), args)
          return { label: uiText('ai.sftpOperation'), risk: 'danger', ...removalPreview(removal) }
        }
        return {
          label: uiText('ai.sftpOperation'),
          detail: `${op} ${args.path || ''}${args.newPath ? ' → ' + args.newPath : ''}${args.mode ? ' ' + args.mode : ''}`.trim(),
          risk: 'caution',
        }
      }
      if (action === 'cancel_transfer') {
        return { label: uiText('ai.cancelTransfer'), detail: String(args.transferId || ''), risk: 'caution' }
      }
      return { label: uiText('ai.operationsPanel'), detail: action, risk: 'caution' }
    }
    default:
      return null
  }
}

export async function executeAppControlTool(ctrl: AppControlController, call: AgentToolCall): Promise<string> {
  const args = call.arguments || {}
  switch (call.name) {
    case 'control_ui': return await ctrl.controlUi(args)
    case 'manage_connections': return await ctrl.manageConnections(args)
    case 'manage_tunnels': return await ctrl.manageTunnels(args)
    case 'manage_ops': return await ctrl.manageOps(args)
    default: throw new Error(uiText('ai.unknownApplicationTool') + call.name)
  }
}
