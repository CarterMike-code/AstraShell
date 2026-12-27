// Context-aware GPT-style suggested questions & Tab-completion generator for AstraShell AI Assistant.

export interface SuggestionContext {
  connected: boolean
  hostName?: string
  path?: string
  lastUserText?: string
  lastBotText?: string
  draft?: string
  locale?: import('./i18n').Locale
}

const PREFIX_TEMPLATES_EN: string[] = [
  'Check CPU, memory, disk usage, and load average on this server',
  'List all listening ports and their processes',
  'Inspect the last 50 lines of system and web error logs',
  'Find the top 10 directories using the most disk space',
  'Check nginx configuration syntax and recent error logs',
  'List failed systemd services and diagnose the root cause',
  'List running Docker containers and their resource usage',
  'Analyze configuration files in the current directory',
]

const PREFIX_TEMPLATES: string[] = [
  '查看当前服务器 CPU、内存、磁盘和负载概况',
  '查看当前监听端口和对应进程，排查异常暴露',
  '查看最近 50 行系统与服务报错日志',
  '找出占用磁盘空间最大的前 10 个目录',
  '检查 nginx 配置语法并查看最近错误日志',
  '查看所有 systemd 异常服务并分析原因',
  '查看正在运行的 Docker 容器及资源占用',
  '分析当前目录下的配置文件并指出风险点',
  '帮我打开底部服务面板并查看 nginx 状态',
  '帮我切换浅色主题并把终端字号调到 15',
  '帮我开启上下分屏并把 SFTP 切到 /etc/nginx',
  '帮我新建一条本地端口转发隧道 127.0.0.1:8080 到远端 80',
  '记住：修改重要配置文件前都先备份到 /root/backup',
  '检查防火墙规则与 SSH 安全配置是否合理',
  '排查当前网络连接延迟和 DNS 解析情况',
]

export function buildContextualSuggestions(ctx: SuggestionContext): string[] {
  const out: string[] = []
  const add = (text: string) => {
    const clean = text.trim()
    if (clean && !out.includes(clean)) out.push(clean)
  }

  const last = (ctx.lastBotText || '').toLowerCase()
  const path = ctx.path || ''
  const en = ctx.locale === 'en-US'

  if (!ctx.connected) {
    if (en) {
      add('List my saved hosts and help me connect')
      add('Open a local terminal or adjust the theme')
      add('Show me AstraShell shortcuts and AI capabilities')
    } else {
      add('列出我已保存的主机并帮我连接')
      add('帮我打开本地终端或调整外观主题')
      add('介绍一下 AstraShell 的快捷操作和 AI 工具能力')
    }
    return out
  }

  // 1) Follow-up suggestions derived from the last assistant response
  if (last) {
    if (/\bnginx\b|\bcaddy\b|\bapache\b/.test(last)) {
      add(en ? 'Check web server config syntax and recent error logs' : '检查 Web 服务配置语法并查看最近错误日志')
      add(en ? 'List related virtual host config files and explain them' : '列出相关虚拟主机配置文件并帮我解读')
    }
    if (/\bdocker\b|\bcontainer\b|容器/.test(last)) {
      add(en ? 'Check all Docker container statuses and recent exit logs' : '查看所有 Docker 容器状态和最近退出日志')
      add(en ? 'Check disk usage of Docker images and volumes' : '统计 Docker 镜像与卷占用的磁盘空间')
    }
    if (/磁盘|disk|\/dev\/|df\b|gb\b|使用率/.test(last)) {
      add(en ? 'Find the top 10 directories using the most disk space' : '找出占用磁盘空间最大的前 10 个目录')
      add(en ? 'List large old logs or caches safe to clean (read-only)' : '检查可安全清理的旧日志或缓存文件（先只读列出）')
    }
    if (/error|failed|异常|报错|timeout|refused|oom/.test(last)) {
      add(en ? 'Dig deeper into the root cause and suggest safe fix steps' : '继续深入排查该报错的根因并给出安全修复步骤')
      add(en ? 'Inspect the last 80 lines of journalctl logs for this service' : '查看对应 systemd 服务的 journalctl 最近 80 行日志')
    }
    if (/端口|listen|ss\b|netstat|tcp|udp/.test(last)) {
      add(en ? 'Check firewall rules to verify no unintended public ports are exposed' : '检查防火墙放行规则，确认有没有不该暴露的公网端口')
    }
    if (/cpu|负载|load|内存|memory/.test(last)) {
      add(en ? 'List the top 10 processes by CPU and memory usage' : '按 CPU 和内存排序列出前 10 个进程并分析是否异常')
    }
  }

  // 2) Path-aware suggestions
  if (/\/nginx/i.test(path)) add(en ? 'Explain the nginx configs in this directory and check for risks' : '解读当前目录的 nginx 配置并检查潜在风险')
  else if (/\/log/i.test(path)) add(en ? 'Inspect recent error log files in this directory' : '排查当前目录最近产生报错的日志文件')
  else if (/\/etc\/systemd/i.test(path)) add(en ? 'Inspect systemd unit files in this directory' : '检查当前目录的 systemd unit 文件配置')

  // 3) High-value defaults for connected hosts
  add(en ? 'Check CPU, memory, disk usage, and failed services' : '帮我检查这台服务器的 CPU、内存、磁盘与异常服务')
  add(en ? 'Inspect listening ports and their processes' : '查看当前监听端口和对应进程')
  add(en ? 'List and explain key config files in the current directory' : '列出并解读当前目录下的主要配置文件')
  add(en ? 'Check recent system or service error logs' : '排查最近的系统或服务报错日志')

  return out.slice(0, 6)
}

/**
 * Compute an inline ghost completion for the current draft.
 * - When draft is empty: returns the active suggested question as full ghost text.
 * - When draft is a non-empty single-line prefix: finds the best matching suggestion starting with draft.
 */
export function resolveInlineGhost(
  draft: string,
  suggestions: string[],
  suggestionIndex = 0,
): { full: string; suffix: string } | null {
  if (draft.includes('\n')) return null
  if (!draft) {
    if (!suggestions.length) return null
    const full = suggestions[suggestionIndex % suggestions.length]
    return { full, suffix: full }
  }
  const trimmed = draft.trimStart()
  if (trimmed.length < 1 || trimmed.length > 48) return null
  const lower = trimmed.toLowerCase()
  const pool = [...suggestions, ...PREFIX_TEMPLATES, ...PREFIX_TEMPLATES_EN]
  const match = pool.find(item => item.toLowerCase().startsWith(lower) && item.length > trimmed.length)
  if (!match) return null
  return { full: match, suffix: match.slice(trimmed.length) }
}
