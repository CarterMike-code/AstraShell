import { uiLabel, uiText } from './ui-text'
import { connectionFailureKind } from './connection-errors'
import { validAddress } from './shared'
import type { AuthMode, Metrics, SystemKind } from './types'

export type RiskLevel = 'safe' | 'caution' | 'danger'

export interface ParsedSshInput {
  address: string
  user?: string
  port?: string
  auth?: AuthMode
  matched?: boolean
  summary?: string
}

/**
 * Parses common SSH connection strings pasted by beginners:
 * - "ssh -p 2222 root@1.2.3.4"
 * - "ssh -i ~/.ssh/key.pem ubuntu@example.com"
 * - "ssh://admin@host:2222"
 * - "root@192.168.1.10:22"
 * - "[2001:db8::1]:2222"
 */
export function parseSshInput(raw: string): ParsedSshInput {
  const input = raw.trim()
  if (!input) return { address: '' }

  // Full ssh CLI command: ssh [flags...] [user@]host
  if (/^ssh\s+/i.test(input)) {
    let port: string | undefined
    let auth: AuthMode | undefined
    let userFlag: string | undefined
    const tokens = input.split(/\s+/).slice(1)
    let targetToken = ''
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]
      if (tok === '-p' && tokens[i + 1] && /^\d{1,5}$/.test(tokens[i + 1])) {
        port = tokens[++i]
      } else if (/^-p\d{1,5}$/.test(tok)) {
        port = tok.slice(2)
      } else if (tok === '-i' && tokens[i + 1]) {
        auth = 'key'
        i++
      } else if (tok.startsWith('-i') && tok.length > 2) {
        auth = 'key'
      } else if (tok === '-l' && tokens[i + 1]) {
        userFlag = tokens[++i]
      } else if (tok.startsWith('-')) {
        // Skip common value-taking flags
        if (/^-[bcDEeFIJKLlmOopQRSw]$/.test(tok) && tokens[i + 1]) i++
      } else if (!targetToken) {
        targetToken = tok
      }
    }
    if (targetToken) {
      const inner = parseHostPort(targetToken)
      const finalUser = inner.user || userFlag
      const finalPort = port || inner.port
      const parts: string[] = []
      if (finalUser) parts.push(uiText('beginner.user') + finalUser)
      if (inner.address) parts.push(uiText('beginner.host') + inner.address)
      if (finalPort) parts.push(uiText('hosts.port') + finalPort)
      if (auth === 'key') parts.push(uiText('beginner.privateKeyAuthentication'))
      return {
        address: inner.address,
        ...(finalUser ? { user: finalUser } : {}),
        ...(finalPort ? { port: finalPort } : {}),
        ...(auth ? { auth } : {}),
        matched: Boolean(inner.address && (finalUser || finalPort || auth)),
        summary: parts.join(' · '),
      }
    }
  }

  const parsed = parseHostPort(input)
  if (parsed.user || parsed.port) {
    const parts: string[] = []
    if (parsed.user) parts.push(uiText('beginner.user') + parsed.user)
    if (parsed.port) parts.push(uiText('hosts.port') + parsed.port)
    return { ...parsed, matched: true, summary: parts.join(' · ') }
  }
  return parsed
}

// Palette and the welcome form share this check so host:port, IPv6 and ssh CLI
// strings offer the same Quick Connect action.
export function looksLikeQuickConnect(raw: string): boolean {
  const input = raw.trim()
  if (!input || /^(?:ssh:\/\/)?[^@/\s]+:[^@/\s]*@/i.test(input)) return false
  if (/\s/.test(input) && !/^ssh\s+/i.test(input)) return false
  const parsed = parseSshInput(input)
  if (!parsed.address || !validAddress(parsed.address)) return false
  if (parsed.port && (!/^\d{1,5}$/.test(parsed.port) || Number(parsed.port) < 1 || Number(parsed.port) > 65535)) return false
  if (parsed.user && (parsed.user.includes(':') || parsed.user.length > 100)) return false
  const addressLike = Boolean(parsed.user || parsed.port || /^ssh\s+/i.test(input) || /^ssh:\/\//i.test(input)
    || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(input) || input.includes('.') || input.includes(':') || input.includes('@'))
  return addressLike
}

function parseHostPort(input: string): ParsedSshInput {
  const match = input
    .trim()
    .match(/^(?:ssh:\/\/)?(?:([^@:\s/]+)@)?(?:\[([0-9a-f:]+)\]|([^@:/\s]+))(?::(\d+))?\/?$/i)
  if (!match) return { address: input.trim() }
  return {
    address: match[2] || match[3],
    ...(match[1] ? { user: match[1] } : {}),
    ...(match[4] ? { port: match[4] } : {}),
  }
}

export interface HostPreset {
  id: string
  label: string
  desc: string
  os: SystemKind
  user: string
  port: number
  auth: AuthMode
}

export const HOST_PRESETS: HostPreset[] = [
  { id: 'ubuntu-cloud', get label() { return uiText('beginner.ubuntuCloudHost') }, get desc() { return uiText('beginner.awsTencentCloudLighthouse') }, os: 'ubuntu', user: 'ubuntu', port: 22, auth: 'password' },
  { id: 'root-linux', get label() { return uiText('beginner.rootLogin') }, get desc() { return uiText('beginner.alibabaCloudBandwagonhostVps') }, os: 'linux', user: 'root', port: 22, auth: 'password' },
  { id: 'debian-key', get label() { return uiText('beginner.debianWithSshKey') }, get desc() { return uiText('beginner.useAPemOrIdEd25519Private') }, os: 'debian', user: 'root', port: 22, auth: 'key' },
  { id: 'docker-node', get label() { return uiText('beginner.dockerNode') }, get desc() { return uiText('beginner.containerHostTestEnvironment') }, os: 'docker', user: 'root', port: 22, auth: 'key' },
]

export const COMMON_DIRS = [
  { get label() { return uiText('sftp.homeDirectory') }, path: '~', get hint() { return uiText('beginner.personalFilesAndSettings') } },
  { get label() { return uiText('sftp.rootDirectory') }, path: '/', get hint() { return uiText('beginner.filesystemRoot') } },
  { get label() { return uiText('beginner.systemSettings') }, path: '/etc', get hint() { return uiText('beginner.serviceConfigurationFiles') } },
  { get label() { return uiText('beginner.nginxConfiguration') }, path: '/etc/nginx', get hint() { return uiText('beginner.reverseProxiesAndDomains') } },
  { get label() { return uiText('beginner.systemLogs') }, path: '/var/log', get hint() { return uiText('beginner.errorsAndAccessLogs') } },
  { get label() { return uiText('beginner.webRoot') }, path: '/var/www', get hint() { return uiText('beginner.staticWebsiteFiles') } },
  { get label() { return uiText('beginner.temporaryDirectory') }, path: '/tmp', get hint() { return uiText('beginner.stagingAndCache') } },
]

const SYSTEM_PATH = String.raw`['"]?\/(?:etc|boot|usr|bin|sbin|lib|lib64|dev|sys|proc|root)(?:\/|\b)`

const DANGER_PATTERNS: Array<[RegExp, string]> = [
  [/\brm\s+(-[a-zA-Z]*[rf][a-zA-Z]*\s+|--recursive\b|--force\b).*(\/\s*$|\/\*|\s~\/?\s*$|\s\.\s*$)/, '可能递归删除系统或主目录文件'],
  [/\brm\s+-[a-zA-Z]*r[a-zA-Z]*f|\brm\s+-[a-zA-Z]*f[a-zA-Z]*r/, '包含强制递归删除（rm -rf），删掉无法从回收站找回'],
  [/\bmkfs(\.[a-z0-9]+)?\b/, '可能格式化磁盘分区并清空全部数据'],
  [/\bdd\b[\s\S]*\bof=/, 'dd 会按块覆写目标，路径写错会造成不可逆数据丢失'],
  [/\b(shutdown|poweroff|halt|reboot)\b|\binit\s+[06]\b/, '会导致服务器关机或重启，当前连接将断开'],
  [/\bchmod\s+(-R\s+)?777\s+\//, '将系统目录改为所有人可写，存在严重安全风险'],
  [/\bchmod\b(?:\s+-[a-zA-Z]*R[a-zA-Z]*|\s+[0-7]*777\b|\s+a\+rwx\b)/, '将大幅放开或递归修改权限，可能导致未授权写入'],
  [/\bchown\b(?:\s+-[a-zA-Z]*R[a-zA-Z]*|\s+\S+\s+\/(?:\s|$))/, '将递归或对根路径修改所有者，可能破坏系统服务'],
  [/:\(\)\s*\{\s*:\|:&\s*\}\s*;:/, '检测到 Fork 炸弹命令，会导致系统卡死'],
  [/>\s*\/dev\/sd[a-z]/, '直接覆写硬盘设备，会造成不可逆数据丢失'],
  [/\b(?:iptables|ip6tables)\b.*(?:-[FXP]|--flush|--delete-chain)|\bnft\s+flush\b|\bufw\s+(disable|reset)\b/, '将更改网络访问策略，可能导致连接中断'],
  [/\b(?:userdel|groupdel|deluser|delgroup|wipefs|shred)\b/, '可能删除账户或不可逆地清除数据'],
  [new RegExp(String.raw`(?:>{1,2}\|?\s*|\btee\b(?:\s+-\w+)*)\s*` + SYSTEM_PATH), '将写入系统路径，请核对目标和备份'],
  [/\bsed\b[\s\S]*(?:^|\s)(?:-[a-zA-Z]*i[a-zA-Z]*|--in-place)\b/, 'sed -i 会直接改写文件，请先核对路径与备份'],
  [/\btee\b/, 'tee 会把输出写入文件，可能覆盖现有内容'],
  [/\b(?:ba|z|k|da)?sh\b(?:\s+-[^\s]+)*\s+-[a-zA-Z]*c[a-zA-Z]*\b/, '通过 shell -c 执行字符串，内部命令可能被隐藏'],
  [/\bpython(?:\d+(?:\.\d+)?)?\s+(?:-[^\s]+\s+)*-c\b/, 'python -c 可执行任意代码，请核对完整脚本'],
  [/\b(?:perl|ruby|node|php)\s+(?:-[^\s]+\s+)*-(?:e|r)\b/, '解释器内联脚本可执行任意代码，请核对完整内容'],
  [/\beval\b/, 'eval 会把字符串当作命令执行，存在注入风险'],
  [/\bfind\b[\s\S]*\s-delete\b/, 'find -delete 会直接删除匹配文件'],
  [/\bdrop\s+(database|table)\b/i, '包含数据库删除操作，请确认已备份数据'],
]

// Only simple read-only invocations are eligible for unattended execution.
// A shell string with substitutions, control characters or unfamiliar flags needs review.
function readOnlyPipeline(text: string): boolean {
  if (text.length > 2048 || !/^[a-zA-Z0-9_./:=,@%+ |&-]+$/.test(text)) return false
  const stages = text.split(/&&|\|/)
  if (stages.length > 12) return false
  return stages.every(stage => {
    const [name, ...args] = stage.trim().split(/ +/)
    switch (name) {
      case 'pwd': case 'uptime': case 'whoami': case 'hostname': case 'date': case 'id':
        return args.length === 0
      case 'echo': return args.every(a => /^[\w.:,@%/+=-]+$/.test(a))
      case 'uname': return args.every(a => /^-[asnrvmpio]+$/.test(a))
      case 'ls': case 'df': case 'du': case 'free': case 'cat': case 'wc':
        return args.every(a => /^(?:-[a-zA-Z0-9]+|[\w./][\w./-]*)$/.test(a))
      case 'ps': return args.every(a => /^(?:aux|ax|-[efaux]+|--sort=[+-]?%?(cpu|mem|pid|rss))$/.test(a))
      case 'head': case 'tail':
        return /^(?:(?:-n )?\d{1,5} ?|-\d{1,5} ?)?(?:[\w./][\w./-]*)?$/.test(args.join(' '))
      case 'systemctl':
        return ['status','is-active','is-enabled','list-units','list-unit-files'].includes(args[0]) &&
          args.slice(1).every(a => /^(?:--no-pager|[\w@][\w@.-]*)$/.test(a))
      default: return false
    }
  })
}

const CAUTION_PATTERNS: Array<[RegExp, string]> = [
  [/\bsudo\b/, '使用管理员权限执行，请确认命令来源可信'],
  [/\b(systemctl|service)\s+(restart|stop|reload)\b/, '会重启或停止系统服务，可能短暂影响线上访问'],
  [/\bkill\s+-9\b|\bpkill\b|\bkillall\b/, '会强制结束进程，可能导致未保存数据丢失'],
  [/\b(apt|yum|dnf)\s+(remove|purge|autoremove)\b/, '将卸载软件包'],
  [/\bdocker\s+(rm|rmi|system\s+prune|compose\s+down)\b/, '将移除容器、镜像或停止编排服务'],
  [/\bchmod\b|\bchown\b/, '会修改文件权限或所有者'],
  [/\bcurl\b.*\|\s*(sh|bash)\b|\bwget\b.*\|\s*(sh|bash)\b/, '从网络下载并直接执行脚本，请确保地址可信'],
  [/\bmv\b|\brm\b/, '会移动或删除文件，操作前请核对路径'],
]

export function detectRisk(command: string): { level: RiskLevel; reason?: string } {
  const text = command.trim()
  if (!text) return { level: 'safe' }
  for (const [pattern, reason] of DANGER_PATTERNS) {
    if (pattern.test(text)) return { level: 'danger', reason: uiLabel(reason) }
  }
  for (const [pattern, reason] of CAUTION_PATTERNS) {
    if (pattern.test(text)) return { level: 'caution', reason: uiLabel(reason) }
  }
  // oxlint-disable-next-line no-control-regex -- Control bytes disqualify a command from read-only classification.
  if (readOnlyPipeline(text) && !/[\x00-\x1f\x7f]/.test(command)) return { level: 'safe' }
  return { level: 'caution', reason: uiText('beginner.cannotVerifyASimpleReadOnlyOperation') }
}

export type ApprovalPermission = 'ask' | 'guarded' | 'auto'

/** Local policy decides whether a human must confirm. The model never grades its own risk. */
export function actionNeedsApproval(opts: {
  risk: RiskLevel
  editing?: boolean
  production?: boolean
  permission?: ApprovalPermission
  interactive?: boolean
  source?: 'ai' | 'mcp'
  requireConfirmDangerous?: boolean
}): boolean {
  if (opts.editing || opts.risk === 'danger') return true
  if (opts.production && opts.risk !== 'safe') return true
  if (opts.source === 'mcp') {
    if (opts.interactive && opts.risk !== 'safe') return Boolean(opts.requireConfirmDangerous) || Boolean(opts.production)
    return Boolean(opts.requireConfirmDangerous) && opts.risk === 'caution'
  }
  const permission = opts.permission ?? 'ask'
  if (opts.risk === 'safe') return false
  if (permission === 'ask') return true
  if (permission === 'guarded' && opts.interactive) return true
  return false
}

export function productionApprovalReason(production: boolean | undefined, reason?: string) {
  if (!production) return reason
  const prod = uiText('runbook.productionHostManualApprovalRequired')
  return reason ? prod + ' · ' + reason : prod
}

export interface SnippetTemplate {
  id: string
  category: string
  name: string
  command: string
  desc: string
  risk: RiskLevel
}

export const SNIPPET_CATEGORIES = ['全部', '系统体检', '日志排查', '网络端口', 'Docker', 'Web 服务', '磁盘与文件'] as const

export const SNIPPET_LIBRARY: SnippetTemplate[] = [
  { id: 'lib-sys', category: '系统体检', get name() { return uiText('beginner.osAndKernel') }, command: 'uname -a && cat /etc/os-release | head -n 5', get desc() { return uiText('beginner.checkTheLinuxDistributionAndKernelVersion') }, risk: 'safe' },
  { id: 'lib-top-cpu', category: '系统体检', get name() { return uiText('beginner.top10CpuConsumers') }, command: 'ps aux --sort=-%cpu | head -n 11', get desc() { return uiText('beginner.identifyCpuIntensiveProcessesWhenAServer') }, risk: 'safe' },
  { id: 'lib-top-mem', category: '系统体检', get name() { return uiText('beginner.top10MemoryConsumers') }, command: 'ps aux --sort=-%mem | head -n 11', get desc() { return uiText('beginner.findTheProcessesUsingTheMostMemory') }, risk: 'safe' },
  { id: 'lib-free', category: '系统体检', get name() { return uiText('beginner.availableMemory') }, command: 'free -h', get desc() { return uiText('beginner.showTotalAndAvailableMemoryInGb') }, risk: 'safe' },
  { id: 'lib-uptime', category: '系统体检', get name() { return uiText('beginner.uptimeAndLoad') }, command: 'uptime', get desc() { return uiText('beginner.checkUptimeAndLoadAveragesOver1') }, risk: 'safe' },

  { id: 'lib-journal', category: '日志排查', get name() { return uiText('beginner.recentSystemErrors') }, command: 'journalctl -p err -n 30 --no-pager', get desc() { return uiText('beginner.readTheLast30ErrorLevelEntries') }, risk: 'safe' },
  { id: 'lib-nginx-err', category: '日志排查', get name() { return uiText('beginner.nginxErrorLog') }, command: 'tail -n 50 /var/log/nginx/error.log', get desc() { return uiText('beginner.startHereForHttp502500Or') }, risk: 'safe' },
  { id: 'lib-auth-log', category: '日志排查', get name() { return uiText('beginner.sshLoginHistory') }, command: 'last -n 15', get desc() { return uiText('beginner.checkIpAddressesForRecentLogins') }, risk: 'safe' },

  { id: 'lib-ports', category: '网络端口', get name() { return uiText('beginner.listeningPorts') }, command: 'ss -tulnp', get desc() { return uiText('beginner.listExternalAndLocalListeningPortsAnd') }, risk: 'safe' },
  { id: 'lib-ip', category: '网络端口', get name() { return uiText('beginner.hostIpAddresses') }, command: 'ip addr show | grep "inet "', get desc() { return uiText('beginner.showPrivateAndPublicIpv4AddressesBy') }, risk: 'safe' },
  { id: 'lib-ping', category: '网络端口', get name() { return uiText('beginner.internetConnectivity') }, command: 'curl -I -m 5 https://www.baidu.com', get desc() { return uiText('beginner.checkOutboundConnectivityFromTheServer') }, risk: 'safe' },

  { id: 'lib-docker-ps', category: 'Docker', get name() { return uiText('beginner.runningContainers') }, command: 'docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"', get desc() { return uiText('beginner.viewContainerStatusAndPortMappings') }, risk: 'safe' },
  { id: 'lib-docker-stats', category: 'Docker', get name() { return uiText('beginner.containerResourceUsage') }, command: 'docker stats --no-stream', get desc() { return uiText('beginner.snapshotCpuAndMemoryUsagePerContainer') }, risk: 'safe' },
  { id: 'lib-docker-prune', category: 'Docker', get name() { return uiText('beginner.pruneUnusedImages') }, command: 'docker system prune -f', get desc() { return uiText('beginner.removeUnusedContainersAndDanglingImagesVerify') }, risk: 'caution' },

  { id: 'lib-nginx-test', category: 'Web 服务', get name() { return uiText('beginner.validateNginxConfiguration') }, command: 'nginx -t', get desc() { return uiText('beginner.checkSyntaxBeforeApplyingConfigurationChanges') }, risk: 'safe' },
  { id: 'lib-nginx-reload', category: 'Web 服务', get name() { return uiText('beginner.reloadNginxGracefully') }, command: 'systemctl reload nginx', get desc() { return uiText('beginner.applyTheNewConfigurationWhileKeepingExisting') }, risk: 'caution' },

  { id: 'lib-df', category: '磁盘与文件', get name() { return uiText('beginner.diskSpace') }, command: 'df -h', get desc() { return uiText('beginner.checkAvailableSpacePerPartition') }, risk: 'safe' },
  { id: 'lib-du-top', category: '磁盘与文件', get name() { return uiText('beginner.findLargeDirectories') }, command: 'du -h --max-depth=1 . 2>/dev/null | sort -hr | head -n 12', get desc() { return uiText('beginner.sortImmediateSubdirectoriesBySize') }, risk: 'safe' },
  { id: 'lib-ls', category: '磁盘与文件', get name() { return uiText('beginner.fileDetails') }, command: 'ls -lah', get desc() { return uiText('beginner.includeHiddenFilesReadableSizesAndPermissions') }, risk: 'safe' },
]

export interface HealthAssessment {
  level: 'healthy' | 'warn' | 'critical'
  label: string
  summary: string
  action?: { label: string; command: string }
}

export function assessHealth(m: Metrics): HealthAssessment {
  const memPct = (m.memory / Math.max(1, m.memoryTotal)) * 100
  const diskPct = (m.disk / Math.max(1, m.diskTotal)) * 100
  if (diskPct >= 90) {
    return {
      level: 'critical',
      label: uiText('beginner.lowDiskSpace'),
      summary: uiText('beginner.rootPartitionUsageIs') + diskPct.toFixed(0) + uiText('beginner.checkForLargeFilesBeforeWritesStart'),
      action: { label: uiText('beginner.findLargeDirectories'), command: 'du -h --max-depth=1 /var 2>/dev/null | sort -hr | head -n 10' },
    }
  }
  if (memPct >= 90) {
    return {
      level: 'critical',
      label: uiText('beginner.lowMemory'),
      summary: uiText('beginner.memoryUsageIs') + memPct.toFixed(0) + uiText('beginner.theOsMayStartKillingProcesses'),
      action: { label: uiText('beginner.topMemoryConsumers'), command: 'ps aux --sort=-%mem | head -n 10' },
    }
  }
  if (m.cpu >= 88) {
    return {
      level: 'critical',
      label: uiText('beginner.cpuOverloaded'),
      summary: uiText('beginner.cpuUsageIs') + m.cpu.toFixed(0) + uiText('beginner.theTerminalAndWebPagesMaySlow'),
      action: { label: uiText('beginner.topCpuConsumers'), command: 'ps aux --sort=-%cpu | head -n 10' },
    }
  }
  if (m.cpu >= 72 || memPct >= 78 || diskPct >= 78) {
    const culprit = m.cpu >= 72 ? 'CPU' : memPct >= 78 ? uiText('fleet.memory') : uiText('fleet.disk')
    return {
      level: 'warn',
      label: uiText('beginner.highP0Usage', culprit),
      summary: uiText('beginner.p0UsageIsElevatedTheHostIs', culprit),
      action:
        m.cpu < 72 && memPct < 78
          ? { label: uiText('beginner.checkDiskSpace'), command: 'df -h' }
          : { label: uiText('beginner.viewProcesses'), command: culprit === 'CPU' ? 'ps aux --sort=-%cpu | head -n 10' : 'ps aux --sort=-%mem | head -n 10' },
    }
  }
  return {
    level: 'healthy',
    label: uiText('beginner.healthy'),
    summary: uiText('beginner.cpuMemoryAndDiskUsageAreWithin'),
  }
}

export function diagnoseConnectionError(reason: string): string[] {
  switch (connectionFailureKind(reason)) {
    case 'proxy':
      return [
        uiText('beginner.checkTheProxyTypeAddressAndPort'),
        uiText('beginner.useTestConnectionToCheckTheSsh'),
      ]
    case 'auth':
      return [
        uiText('beginner.verifyYourUsernameManyUbuntuImagesUse'),
        uiText('beginner.checkForExtraSpacesInThePassword'),
        uiText('beginner.checkWhetherPasswordLoginIsDisabledIn'),
      ]
    case 'refused':
      return [
        uiText('beginner.verifyPort22OrTheSshPort'),
        uiText('beginner.checkThatTheServerIsOnAnd'),
        uiText('beginner.checkWhetherTheCloudSecurityGroupAnd'),
      ]
    case 'timeout':
      return [
        uiText('beginner.verifyThePublicIpAddress'),
        uiText('beginner.checkInboundSshRulesInYourCloud'),
        uiText('beginner.ifADirectConnectionIsUnstableChoose'),
      ]
    case 'dns':
      return [
        uiText('beginner.checkTheDomainSpellingAndDnsRecords'),
        uiText('beginner.tryTheServerSPublicIpv4Address'),
      ]
    case 'fingerprint':
      return [
        uiText('beginner.aReinstallOrKeyRotationCanChange'),
        uiText('beginner.onceVerifiedRemoveTheOldFingerprintIn'),
      ]
    case 'jump':
      return [
        uiText('error.thisHopFailedAtTheJumpHost'),
        uiText('error.ifTheJumpHostIsReachableCheck'),
      ]
    default:
      return [
        uiText('beginner.clickReconnectIfTheIssuePersistsCheck'),
      ]
  }
}
