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
      if (finalUser) parts.push(uiText('用户 ') + finalUser)
      if (inner.address) parts.push(uiText('地址 ') + inner.address)
      if (finalPort) parts.push(uiText('端口 ') + finalPort)
      if (auth === 'key') parts.push(uiText('私钥认证'))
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
    if (parsed.user) parts.push(uiText('用户 ') + parsed.user)
    if (parsed.port) parts.push(uiText('端口 ') + parsed.port)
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
  { id: 'ubuntu-cloud', get label() { return uiText('Ubuntu 云主机') }, get desc() { return uiText('AWS / 腾讯云 / 轻量服务器') }, os: 'ubuntu', user: 'ubuntu', port: 22, auth: 'password' },
  { id: 'root-linux', get label() { return uiText('Root 通用主机') }, get desc() { return uiText('阿里云 / 搬瓦工 / VPS') }, os: 'linux', user: 'root', port: 22, auth: 'password' },
  { id: 'debian-key', get label() { return uiText('Debian 私钥登录') }, get desc() { return uiText('高安全推荐，使用 .pem / id_ed25519') }, os: 'debian', user: 'root', port: 22, auth: 'key' },
  { id: 'docker-node', get label() { return uiText('Docker 节点') }, get desc() { return uiText('容器宿主机 / 测试环境') }, os: 'docker', user: 'root', port: 22, auth: 'key' },
]

export const COMMON_DIRS = [
  { get label() { return uiText('主目录') }, path: '~', get hint() { return uiText('个人文件与配置') } },
  { get label() { return uiText('根目录') }, path: '/', get hint() { return uiText('系统顶层') } },
  { get label() { return uiText('系统配置') }, path: '/etc', get hint() { return uiText('服务配置文件') } },
  { get label() { return uiText('Nginx 配置') }, path: '/etc/nginx', get hint() { return uiText('网站反代与域名') } },
  { get label() { return uiText('系统日志') }, path: '/var/log', get hint() { return uiText('报错与访问记录') } },
  { get label() { return uiText('网站目录') }, path: '/var/www', get hint() { return uiText('网页静态文件') } },
  { get label() { return uiText('临时目录') }, path: '/tmp', get hint() { return uiText('中转与缓存') } },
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
  if (readOnlyPipeline(text) && !/[\x00-\x1f\x7f]/.test(command)) return { level: 'safe' }
  return { level: 'caution', reason: uiText('无法确认为简单只读操作，执行前请核对完整命令和目标主机') }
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
  const prod = uiText('目标为生产主机，需人工确认')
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
  { id: 'lib-sys', category: '系统体检', get name() { return uiText('查看系统与内核') }, command: 'uname -a && cat /etc/os-release | head -n 5', get desc() { return uiText('快速确认 Linux 发行版版本和内核信息') }, risk: 'safe' },
  { id: 'lib-top-cpu', category: '系统体检', get name() { return uiText('CPU 占用前 10 进程') }, command: 'ps aux --sort=-%cpu | head -n 11', get desc() { return uiText('找出谁在吃 CPU，适合服务器卡顿时排查') }, risk: 'safe' },
  { id: 'lib-top-mem', category: '系统体检', get name() { return uiText('内存占用前 10 进程') }, command: 'ps aux --sort=-%mem | head -n 11', get desc() { return uiText('找出占用内存最多的程序') }, risk: 'safe' },
  { id: 'lib-free', category: '系统体检', get name() { return uiText('查看内存剩余') }, command: 'free -h', get desc() { return uiText('以 GB/MB 直观显示总内存与可用内存') }, risk: 'safe' },
  { id: 'lib-uptime', category: '系统体检', get name() { return uiText('运行时间与负载') }, command: 'uptime', get desc() { return uiText('看服务器连续运行多久以及 1/5/15 分钟平均负载') }, risk: 'safe' },

  { id: 'lib-journal', category: '日志排查', get name() { return uiText('最近系统报错') }, command: 'journalctl -p err -n 30 --no-pager', get desc() { return uiText('只看最近 30 条错误级别日志') }, risk: 'safe' },
  { id: 'lib-nginx-err', category: '日志排查', get name() { return uiText('查看 Nginx 错误日志') }, command: 'tail -n 50 /var/log/nginx/error.log', get desc() { return uiText('网站报 502/500/403 时优先看这里') }, risk: 'safe' },
  { id: 'lib-auth-log', category: '日志排查', get name() { return uiText('查看 SSH 登录记录') }, command: 'last -n 15', get desc() { return uiText('检查最近有哪些 IP 登录过服务器') }, risk: 'safe' },

  { id: 'lib-ports', category: '网络端口', get name() { return uiText('查看监听端口') }, command: 'ss -tulnp', get desc() { return uiText('列出当前正在对外或本机监听的所有端口与程序') }, risk: 'safe' },
  { id: 'lib-ip', category: '网络端口', get name() { return uiText('查看本机 IP') }, command: 'ip addr show | grep "inet "', get desc() { return uiText('查看网卡分配的内网 / 公网 IPv4 地址') }, risk: 'safe' },
  { id: 'lib-ping', category: '网络端口', get name() { return uiText('测试公网连通') }, command: 'curl -I -m 5 https://www.baidu.com', get desc() { return uiText('确认服务器是否可以正常访问外网') }, risk: 'safe' },

  { id: 'lib-docker-ps', category: 'Docker', get name() { return uiText('运行中的容器') }, command: 'docker ps --format "table {{.Names}}\\t{{.Status}}\\t{{.Ports}}"', get desc() { return uiText('清晰查看每个容器的状态与映射端口') }, risk: 'safe' },
  { id: 'lib-docker-stats', category: 'Docker', get name() { return uiText('容器资源占用') }, command: 'docker stats --no-stream', get desc() { return uiText('一次性查看各容器 CPU 与内存占用') }, risk: 'safe' },
  { id: 'lib-docker-prune', category: 'Docker', get name() { return uiText('清理无用镜像') }, command: 'docker system prune -f', get desc() { return uiText('释放未使用的容器和悬空镜像（请确认无重要缓存）') }, risk: 'caution' },

  { id: 'lib-nginx-test', category: 'Web 服务', get name() { return uiText('校验 Nginx 配置') }, command: 'nginx -t', get desc() { return uiText('修改配置后先校验语法，不会影响线上服务') }, risk: 'safe' },
  { id: 'lib-nginx-reload', category: 'Web 服务', get name() { return uiText('平滑重载 Nginx') }, command: 'systemctl reload nginx', get desc() { return uiText('在不中断现有连接的前提下让新配置生效') }, risk: 'caution' },

  { id: 'lib-df', category: '磁盘与文件', get name() { return uiText('磁盘空间总览') }, command: 'df -h', get desc() { return uiText('看每个分区还剩多少空间') }, risk: 'safe' },
  { id: 'lib-du-top', category: '磁盘与文件', get name() { return uiText('查找大目录') }, command: 'du -h --max-depth=1 . 2>/dev/null | sort -hr | head -n 12', get desc() { return uiText('按大小排序当前目录下一级子文件夹') }, risk: 'safe' },
  { id: 'lib-ls', category: '磁盘与文件', get name() { return uiText('查看所有文件详情') }, command: 'ls -lah', get desc() { return uiText('包含隐藏文件、可读大小和权限') }, risk: 'safe' },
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
      label: uiText('磁盘紧张'),
      summary: uiText('根分区空间已用 ') + diskPct.toFixed(0) + uiText('%，建议尽快排查大文件以免服务写入失败。'),
      action: { label: uiText('查找大目录'), command: 'du -h --max-depth=1 /var 2>/dev/null | sort -hr | head -n 10' },
    }
  }
  if (memPct >= 90) {
    return {
      level: 'critical',
      label: uiText('内存紧张'),
      summary: uiText('内存占用达 ') + memPct.toFixed(0) + uiText('%，可能触发系统自动杀进程。'),
      action: { label: uiText('查内存大户'), command: 'ps aux --sort=-%mem | head -n 10' },
    }
  }
  if (m.cpu >= 88) {
    return {
      level: 'critical',
      label: uiText('CPU 过载'),
      summary: uiText('CPU 占用 ') + m.cpu.toFixed(0) + uiText('%，终端和网页可能会变慢。'),
      action: { label: uiText('查高 CPU 进程'), command: 'ps aux --sort=-%cpu | head -n 10' },
    }
  }
  if (m.cpu >= 72 || memPct >= 78 || diskPct >= 78) {
    const culprit = m.cpu >= 72 ? 'CPU' : memPct >= 78 ? uiText('内存') : uiText('磁盘')
    return {
      level: 'warn',
      label: uiText('{0} 偏高', culprit),
      summary: uiText('{0}使用率较高，目前仍可正常运行，建议留意趋势。', culprit),
      action:
        m.cpu < 72 && memPct < 78
          ? { label: uiText('看磁盘空间'), command: 'df -h' }
          : { label: uiText('查看进程'), command: culprit === 'CPU' ? 'ps aux --sort=-%cpu | head -n 10' : 'ps aux --sort=-%mem | head -n 10' },
    }
  }
  return {
    level: 'healthy',
    label: uiText('运行健康'),
    summary: uiText('CPU、内存与磁盘均处于舒适区间。'),
  }
}

export function diagnoseConnectionError(reason: string): string[] {
  switch (connectionFailureKind(reason)) {
    case 'proxy':
      return [
        uiText('打开「编辑连接」检查 SSH 代理类型、地址和端口，确认本地代理正在运行'),
        uiText('在登录窗口点击「测试连接」检查 SSH 握手，测试无需密码'),
      ]
    case 'auth':
      return [
        uiText('确认用户名没有填错（Ubuntu 云主机常见为 ubuntu，阿里云等常见为 root）'),
        uiText('如果使用密码登录，检查是否复制了多余空格；如果使用私钥，确认选对了对应文件'),
        uiText('可在云控制台确认是否禁用了密码登录'),
      ]
    case 'refused':
      return [
        uiText('核对 SSH 端口是否为 22 或服务商指定的自定义端口'),
        uiText('确认服务器已开机且 sshd 服务正在运行'),
        uiText('检查云服务商「安全组 / 防火墙」是否已放行该端口'),
      ]
    case 'timeout':
      return [
        uiText('检查公网 IP 地址是否输入正确'),
        uiText('登录云控制台检查安全组入站规则是否允许 SSH 端口'),
        uiText('若直连不稳定，可在「编辑连接 → SSH 代理」中选择 SOCKS5 或 HTTP CONNECT，再测试连接'),
      ]
    case 'dns':
      return [
        uiText('确认域名拼写完整且 DNS 解析已生效'),
        uiText('也可以直接填写服务器公网 IPv4 地址测试'),
      ]
    case 'fingerprint':
      return [
        uiText('服务器重装系统或更换密钥会导致指纹变化，属于正常现象；请先向管理员确认'),
        uiText('确认安全后，可在「设置 → 数据与安全」移除旧指纹再重新连接'),
      ]
    case 'jump':
      return [
        uiText('失败发生在跳板机这一跳，请先确认跳板机地址、端口和登录凭据'),
        uiText('若跳板机可达，再检查它能否转发到下一跳或目标主机'),
      ]
    default:
      return [
        uiText('点击「重新连接」再试一次；若持续失败，可核对地址、端口和网络状态'),
      ]
  }
}
