import { uiText } from './ui-text'
import { isRemoteTrashPath, REMOTE_TRASH_DIR } from './file-removal'
import { formatBytes, id, paths, permissions, systemNames, TEXT_LIMIT, two, validName } from './shared'
import type { FileAction, FileText, Host, Listing, Metrics, RemoteEntry, SystemKind } from './types'

export const MiB = 1024 * 1024
export const GiB = 1024 * MiB
const seed = (slug: string, name: string, os: SystemKind, address: string, group: string, user = 'root'): Host => ({
  id: 'demo-' + slug, name, address, user, group, os, port: 22, auth: 'password', demo: true,
})
export const sampleHosts = [
  seed('web', 'Web Server', 'ubuntu', '192.168.1.100', '生产环境'),
  seed('db', 'Database', 'debian', '192.168.1.101', '生产环境', 'admin'),
  seed('api', 'API Gateway', 'centos', '192.168.1.102', '生产环境'),
  seed('dev', 'Dev Server', 'ubuntu', '10.0.0.21', '开发环境', 'dev'),
  seed('docker', 'Docker Host', 'docker', '10.0.0.22', '开发环境'),
  seed('mini', 'Mac mini', 'mac', '192.168.0.8', '个人设备', 'alex'),
  seed('nas', 'Home NAS', 'linux', '192.168.0.10', '个人设备', 'admin'),
]
export const machineName = (host: Host) => host.name.toLowerCase().replace(/\s/g, '-')
const versions: Record<SystemKind, string> = {
  ubuntu: 'Ubuntu 24.04.2 LTS', debian: 'Debian GNU/Linux 12', centos: 'CentOS Stream 9',
  docker: 'Debian GNU/Linux 12', rocky: 'Rocky Linux 9', mac: 'macOS 15.4',
  windows: 'Windows 11', linux: 'Linux',
}
function noise(n: number) {
  const v = Math.sin(n * 9.1238 + 5) * 43758.545
  return v - Math.floor(v)
}
export function demoMetric(host: Host, tick: number, time: number): Metrics {
  const seed = (sampleHosts.findIndex(h => h.id === host.id) + 1)
  const t = tick + seed * 123
  const net = (v: number) => .24 + noise(v) * .45 + .9 * (1 + Math.sin(v * .61)) ** 2 / 4 + (noise(v - 5) > .87 ? .85 : 0)
  const cpu = 9 + 14 * Math.sin(t / 5) ** 2 + noise(t) * 14 + (noise(t - 2) > .84 ? noise(t + 2) * 27 : 0)
  const memoryTotal = (seed === 2 ? 16 : 8) * GiB
  const memoryRatio = .413 + .023 * Math.sin(t / 7) + noise(t / 2) * .046 + (seed === 2 ? .21 : 0)
  const rx = net(t) * 2.4 * MiB
  const tx = net(t + 120) * .76 * MiB
  const diskRead = (.18 + noise(t + 31) * 1.6 + (noise(t - 7) > .82 ? 4.2 : 0)) * MiB
  const diskWrite = (.12 + noise(t + 77) * .95 + (noise(t - 3) > .85 ? 2.4 : 0)) * MiB
  return {
    cpu, memory: memoryTotal * memoryRatio, memoryTotal, disk: (45.3 + seed * 2.7) * GiB,
    diskTotal: 100 * GiB, rx, tx,
    rxTotal: (18.4 + seed * 6.3) * GiB + tick * 2.6 * MiB,
    txTotal: (6.2 + seed * 2.1) * GiB + tick * .9 * MiB,
    interfaces: {
      eth0: { rx: rx * 0.84, tx: tx * 0.82, rxTotal: (15.2 + seed * 5.2) * GiB + tick * 2.1 * MiB, txTotal: (5.1 + seed * 1.7) * GiB + tick * 0.72 * MiB },
      wg0: { rx: rx * 0.16, tx: tx * 0.18, rxTotal: (3.2 + seed * 1.1) * GiB + tick * 0.5 * MiB, txTotal: (1.1 + seed * 0.4) * GiB + tick * 0.18 * MiB },
    },
    diskRead, diskWrite,
    diskReadTotal: (42.8 + seed * 9.5) * GiB + tick * 1.4 * MiB,
    diskWriteTotal: (19.6 + seed * 4.2) * GiB + tick * .8 * MiB,
    latency: 10 + seed * 2 + Math.round(noise(t) * 2), time,
    cores: seed === 2 ? 8 : 4, uptime: 12 * 86400 + 3 * 3600 + 42 * 60 + tick * 2,
    load: '0.32  0.28  0.21', os: versions[host.os], kernel: host.os === 'mac' ? '24.4.0' : '6.8.0-60-generic',
  }
}

interface DemoNode extends RemoteEntry { data?: Uint8Array; revision: string; link?: string }
const encoder = new TextEncoder()
export class DemoFiles {
  readonly home: string
  private nodes = new Map<string, DemoNode>()
  constructor(private host: Host) {
    this.home = host.user === 'root' ? '/root' : (host.os === 'mac' ? '/Users/' : '/home/') + host.user
    const entries = [
      '/', '/bin', '/etc', '/etc/nginx', '/home', '/opt', '/srv', '/tmp', '/usr', '/usr/local',
      '/var', '/var/log', '/var/www', '/var/www/html',
      paths.parent(this.home), this.home, ...['backups', 'logs', 'www', '.config', '.ssh'].map(d => this.home + '/' + d),
    ]
    for (const dir of entries) this.set(dir, 'dir')
    const put = (path: string, text: string) => this.set(paths.join(this.home, path), 'file', encoder.encode(text))
    put('README.md', '# ' + host.name + uiText('demo.astrashellDemoWorkspaceTheseFilesExistOnly'))
    put('docker-compose.yml', 'services:\n  web:\n    image: nginx:alpine\n    ports:\n      - "80:80"\n    volumes:\n      - ./www:/usr/share/nginx/html:ro\n')
    put('nginx.conf', [
      'server {', '    listen ' + (host.id==='demo-web'?80:8080) + ';',
      '    server_name '+machineName(host)+'.local;', '',
      '    root /var/www/html;', '    index index.html;', '',
      '    location / {', '        try_files $uri $uri/ =404;', '    }',
      ...(host.id==='demo-web'?['','    gzip on;', '    gzip_types text/css application/json;']:[]),
      '}', ''
    ].join('\n'))
    put('.bashrc', '# AstraShell demo\nexport TERM=xterm-256color\n')
    put('/etc/os-release', 'PRETTY_NAME="' + versions[host.os] + '"\nNAME="' + systemNames[host.os] + '"\n')
    put('/etc/hostname', machineName(host) + '\n')
    put('/etc/nginx/nginx.conf', 'worker_processes auto;\nevents { worker_connections 1024; }\n')
    put('backups/compose.yml', 'services:\n  web:\n    image: nginx:alpine\n')
    put('backups/health.sh', '#!/bin/sh\nuptime\ndf -h /\n')
    for (const p of ['www/index.html', '/var/www/html/index.html']) put(p, '<!doctype html>\n<title>' + host.name + '</title>\n<h1>It works!</h1>\n')
    put('logs/access.log', '127.0.0.1 - - "GET / HTTP/1.1" 200 142\n127.0.0.1 - - "GET /health HTTP/1.1" 200 12\n')
    put('logs/error.log', '')
    put('backups/manifest.json', '{\n  "status": "complete",\n  "source": "/var/www"\n}\n')
    put('/var/log/syslog', 'systemd[1]: Started Daily Cleanup of Temporary Directories.\n')
    this.set('/tmp/bulk', 'dir')
    this.link(this.home + '/readme-link', 'README.md')
    this.link(this.home + '/broken-link', 'missing-target.txt')
    let i = 0
    for (const node of this.nodes.values()) node.mtime -= (1 + noise(i++) * 700) * 3600000
  }
  private set(path: string, type: 'file' | 'dir', data?: Uint8Array) {
    this.nodes.set(path, {
      name: paths.basename(path), data, type, size: data?.length ?? 4096, owner: this.host.user,
      mtime: Date.now(), mode: type === 'dir' || path.endsWith('.sh') ? 0o755 : 0o644, revision: id(),
    })
  }
  private link(path: string, target: string) {
    const resolved = target.startsWith('/') ? target : paths.join(paths.parent(path), target)
    const exists = this.nodes.has(resolved)
    this.nodes.set(path, {
      name: paths.basename(path), type: 'link', size: target.length, owner: this.host.user,
      mtime: Date.now(), mode: 0o777, revision: id(), target, broken: !exists, link: resolved,
    })
  }
  private ensureBulk() {
    const dir = '/tmp/bulk'
    if (this.nodes.has(dir + '/file-00000.txt')) return
    this.set(dir, 'dir')
    for (let i = 0; i < 10000; i++) {
      const name = 'file-' + String(i).padStart(5, '0') + '.txt'
      this.set(dir + '/' + name, 'file', encoder.encode('bulk ' + i + '\n'))
    }
  }
  resolveDemoLink(path: string) {
    const node = this.get(path)
    if (node.type !== 'link' || !node.link) throw new Error(uiText('error.symlinkChangedRefreshTheDirectory'))
    if (!this.nodes.has(node.link)) throw new Error(uiText('error.theSymlinkTargetDoesNotExist'))
    const target = this.get(node.link)
    if (target.type !== 'file' && target.type !== 'dir') throw new Error(uiText('error.onlyLinksToRegularFilesOrDirectories'))
    return { type: target.type, path: node.link }
  }
  get(path: string) {
    const node = this.nodes.get(path)
    if (!node) throw new Error(uiText('demo.fileOrDirectoryNotFound'))
    return node
  }
  list(path: string): Listing {
    const current = path === '.' ? this.home : path
    if (current === '/tmp/bulk' || current.startsWith('/tmp/bulk/')) this.ensureBulk()
    if (this.get(current).type !== 'dir') throw new Error(uiText('demo.theDestinationIsNotADirectory'))
    const files: RemoteEntry[] = []
    for (const [key, node] of this.nodes) {
      if (key !== '/' && paths.parent(key) === current) {
        const {data: _, revision: __, link: ___, ...info} = node
        files.push(info)
      }
    }
    return {path: current, files}
  }
  bytes(path: string) {
    const node = this.get(path)
    const data = node.type === 'link' && node.link ? this.get(node.link).data : node.data
    if (!data) throw new Error(uiText('demo.cannotOpenThisFile'))
    return data
  }
  rewrite(path: string, text: string) {
    this.get(path)
    this.set(path, 'file', encoder.encode(text))
  }
  read(path: string): FileText {
    const bytes = this.bytes(path)
    if (bytes.length > TEXT_LIMIT) throw new Error(uiText('demo.fileExceeds1MbDownloadToView'))
    try {
      if (bytes.includes(0)) throw new Error()
      const node = this.get(path)
      const file = node.type === 'link' && node.link ? this.get(node.link) : node
      return {text: new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes), revision: file.revision, size: file.size, mtime: file.mtime}
    } catch { throw new Error(uiText('demo.onlyUtf8TextIsEditableDownload')) }
  }
  private assertNew(path: string) {
    if (!validName(paths.basename(path))) throw new Error(uiText('demo.enterAValidName'))
    if (this.nodes.has(path)) throw new Error(uiText('demo.aFileOrDirectoryWithThisName'))
    if (this.get(paths.parent(path)).type !== 'dir') throw new Error(uiText('demo.invalidParentDirectory'))
  }
  upload(path: string, bytes: Uint8Array) { this.assertNew(path); this.set(path, 'file', bytes) }
  change(action: FileAction) {
    const {path} = action
    if (path === '/' || !validName(paths.basename(path))) throw new Error(uiText('demo.invalidName'))
    switch (action.op) {
      case 'mkdir':
        this.assertNew(path)
        this.set(path, 'dir')
        break
      case 'remove':
        if (this.get(path).type === 'dir' && this.list(path).files.length) {
          if (!action.directory || action.recursive !== true) throw new Error(uiText('sftp.nonEmptyRequiresRecursive'))
          for (const key of this.nodes.keys()) if (key.startsWith(path+'/')) this.nodes.delete(key)
        }
        this.nodes.delete(path)
        break
      case 'rename': {
        const {target} = action
        this.get(path)
        this.assertNew(target)
        if (target.startsWith(path + '/')) throw new Error(uiText('demo.invalidDestinationPath'))
        // oxlint-disable-next-line unicorn/no-useless-spread -- Rename deletes and inserts entries. Iterate only the original keys.
        for (const [key, node] of [...this.nodes]) {
          if (key === path || key.startsWith(path + '/')) {
            const dest = target + key.slice(path.length)
            this.nodes.delete(key)
            this.nodes.set(dest, {...node, name: paths.basename(dest)})
          }
        }
        break
      }
      case 'write':
        if (action.overwrite) {
          if (this.get(path).type !== 'file') throw new Error(uiText('error.onlyRegularFilesCanBeReplaced'))
        } else if (!action.revision) this.assertNew(path)
        else if (this.get(path).revision !== action.revision) throw new Error(uiText('error.theFileChangedRemotelyCopyYourLocal'))
        if (encoder.encode(action.text).length > TEXT_LIMIT) throw new Error(uiText('demo.editingIsLimitedTo1Mb'))
        this.set(path, 'file', encoder.encode(action.text))
        break
    }
  }
  moveToTrash(path: string, opts: { directory: boolean; recursive: boolean }) {
    const trashRoot = paths.join(this.home, REMOTE_TRASH_DIR)
    if (path === '/' || path === this.home || path === trashRoot || trashRoot.startsWith(path + '/') || isRemoteTrashPath(path, trashRoot)) {
      throw new Error('禁止移除受保护路径或回收站目录')
    }
    const node = this.get(path)
    if (node.type === 'dir') {
      if (!opts.directory) throw new Error('目标是目录，请明确指定目录删除选项')
      if (this.list(path).files.length && opts.recursive !== true) {
        throw new Error(uiText('sftp.nonEmptyRequiresRecursive'))
      }
    } else if (node.type === 'file' && opts.directory) {
      throw new Error('目标不是目录')
    }
    if (!this.nodes.has(trashRoot)) this.set(trashRoot, 'dir')
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
    const trashDir = paths.join(trashRoot, `${stamp}-${id().slice(0, 8)}`)
    this.set(trashDir, 'dir')
    const trashPath = paths.join(trashDir, paths.basename(path))
    this.change({ op: 'rename', path, target: trashPath })
    return {
      trashDir,
      trashPath,
      entryType: (node.type === 'link' ? 'link' : node.type === 'dir' ? 'dir' : 'file') as 'file' | 'dir' | 'link',
      linkTarget: node.target,
    }
  }
  restoreFromTrash(originalPath: string, trashDir: string, trashPath: string) {
    if (!this.nodes.has(trashPath)) throw new Error('远程回收站中的条目已丢失')
    if (this.nodes.has(originalPath)) throw new Error('原路径已存在同名文件或目录，已停止恢复以防覆盖')
    this.change({ op: 'rename', path: trashPath, target: originalPath })
    if (this.nodes.has(trashDir) && !this.list(trashDir).files.length) this.nodes.delete(trashDir)
  }
  purgeFromTrash(trashDir: string, trashPath: string) {
    if (!this.nodes.has(trashPath)) throw new Error('远程回收站中的条目已不存在')
    const node = this.get(trashPath)
    if (node.type === 'dir') {
      for (const key of this.nodes.keys()) {
        if (key === trashPath || key.startsWith(trashPath + '/')) this.nodes.delete(key)
      }
    } else {
      this.nodes.delete(trashPath)
    }
    if (this.nodes.has(trashDir) && !this.list(trashDir).files.length) this.nodes.delete(trashDir)
  }
}

const clear = '\x1b[0m'
const paint = (s: string, color: string) => '\x1b[' + color + 'm' + s + clear
const mint = (s: string) => paint(s, '1;32')
const blue = (s: string) => paint(s, '1;34')
const label = (s: string) => paint(s, '1;36')
const toLines = (s: string) => s.replace(/\r?\n/g, '\r\n')
// oxlint-disable-next-line no-control-regex -- Strip non-printing bytes from simulated terminal input.
const clean = (s: string) => s.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
export class DemoShell {
  private cwd: string
  private line = ''
  private caret = 0
  private history: string[] = []
  private index = 0
  private metric: Metrics
  constructor(
    private host: Host, private fs: DemoFiles, private print: (text: string) => void,
    private close: () => void, private onFilesChanged: () => void,
  ) {
    this.cwd = fs.home
    this.metric = demoMetric(host, 0, Date.now())
  }
  private get userHost() { return this.host.user + '@' + machineName(this.host) }
  private get prompt() {
    const path = this.cwd === this.fs.home ? '~' : this.cwd.startsWith(this.fs.home + '/') ? '~' + this.cwd.slice(this.fs.home.length) : this.cwd
    return '\x1b]133;A\x07' + mint(this.userHost) + ':' + blue(path) + (this.host.user === 'root' ? '# ' : '$ ') + '\x1b]133;B\x07'
  }
  start(cols: number, rows: number) {
    const date = new Date(Date.now() - 3705000)
    const lastLogin = date.toDateString().slice(0, 10) + ' ' + date.toTimeString().slice(0, 8) + ' ' + date.getFullYear()
    const lines: string[] = []
    this.width = cols
    const os=this.metric.os
    if (rows >= 16 && cols >= 29) {
      const suffix = this.host.os === 'mac' ? ' (Darwin arm64)' : ' (GNU/Linux ' + this.metric.kernel + ')'
      lines.push('Welcome to ' + os + (cols >= 11+os.length+suffix.length ? suffix : ''))
    }
    if (rows >= 13) lines.push('Last login: ' + lastLogin + (cols >= 54 ? ' from 192.168.1.5' : ''), '')
    if (cols >= 33 && rows >= 13) {
      lines.push(this.prompt + 'fastfetch', ...this.fetch())
      this.history.push('fastfetch')
    } else lines.push(this.prompt + 'uname -r', this.metric.kernel)
    if (rows - lines.length >= 5 && cols > 60) {
      lines.push('', this.prompt + 'ls', this.listing(this.fs.home, false, false))
      this.history.push('ls')
    }
    if (rows - lines.length >= 2) lines.push('')
    this.index = this.history.length
    this.print(lines.join('\r\n') + '\r\n' + this.prompt)
  }
  resize(columns: number) { this.width = columns }
  exec(cmd: string): { stdout: string; stderr: string; exitCode: number; durationMs: number } {
    const start = Date.now()
    const parts = cmd.split(/&&|;/).map(s => s.trim()).filter(Boolean)
    const out: string[] = []
    try {
      for (const p of parts) {
        const cleanCmd = p.split('|')[0].trim()
        const res = this.command(cleanCmd)
        // oxlint-disable-next-line no-control-regex -- Strip both SGR and OSC 777 sequences from simulated output.
        if (res) out.push(res.replace(/\x1b\[[0-9;]*m/g, '').replace(/\x1b\]777;[^\x07]*\x07/g, ''))
      }
      return { stdout: out.join('\n'), stderr: '', exitCode: 0, durationMs: Math.max(2, Date.now() - start) }
    } catch (e) {
      return { stdout: out.join('\n'), stderr: (e as Error).message, exitCode: 1, durationMs: Math.max(2, Date.now() - start) }
    }
  }
  private width=80
  private fetch() {
    const m = this.metric
    const compact = this.width < 53
    const lines = [
      mint(this.userHost),
      label('OS') + ': ' + m.os + (this.host.os === 'mac' ? ' arm64' : ' x86_64'),
      label('Kernel') + ': ' + m.kernel,
      label('Uptime') + ': 12 days, 3 hours, 42 mins',
      label('Shell') + ': bash 5.2.21',
      label('CPU') + ': ' + m.cores + ' vCPU @ 2.60 GHz',
      label('Memory') + ': ' + (m.memory / GiB).toFixed(2) + ' GiB / ' + (m.memoryTotal / GiB) + '.00 GiB',
      '',
      Array.from({length: 8}, (_, i) => paint('   ', String(40 + i))).join(''),
    ]
    return compact ? lines : lines.map((line,i) => (i === 0 ? '\x1b]777;astra-demo-os\x07' : '') + ' '.repeat(17) + line)
  }
  private listing(dir: string, all: boolean, long: boolean) {
    const items = this.fs.list(dir).files.filter(v => all || !v.name.startsWith('.')).sort((a,b) => a.name.localeCompare(b.name))
    return items.map(f => {
      const name = f.type === 'dir' ? blue(f.name) : (f.mode & 1 ? mint(f.name) : f.name)
      if (!long) return name
      const d = new Date(f.mtime)
      return permissions(f.mode, f.type) + '  1 ' + f.owner + ' ' + f.owner + ' ' + formatBytes(f.size).padStart(8) + '  ' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '  ' + name
    }).join(long ? '\n' : '  ')
  }
  private resolve(input: string) {
    return input === '~' ? this.fs.home : paths.join(this.cwd, input.startsWith('~/') ? this.fs.home + input.slice(1) : input)
  }
  private command(cmd: string) {
    const [command, ...args] = cmd.split(/\s+/)
    const quoted=cmd.match(/^cd\s+'(.*)'$/)
    const file = quoted?quoted[1].replaceAll("'\\''","'"):args.find(a => !a.startsWith('-'))
    const path = this.resolve(file ?? '.')
    const m = this.metric
    switch (command) {
      case '': return ''
      case 'help': return uiText('demo.astrashellIsolatedDemoTerminalLsPwdCd')
      case 'pwd': return this.cwd
      case 'ls': case 'll': return this.listing(path, /-\w*a/.test(cmd), command === 'll' || /-\w*l/.test(cmd))
      case 'cd': this.fs.list(file ? path : this.fs.home); this.cwd = file ? path : this.fs.home; this.print('\x1b]7;file://localhost'+this.cwd.split('/').map(encodeURIComponent).join('/')+'\x07');return ''
      case 'cat': return clean(this.fs.read(path).text).replace(/\n$/, '')
      case 'mkdir': case 'touch':
        if (!file) return command + uiText('demo.specifyAName')
        this.fs.change(command === 'mkdir' ? {op: 'mkdir', path} : {op: 'write', path, text: ''})
        this.onFilesChanged()
        return ''
      case 'echo': return args.join(' ').replace(/^["']|["']$/g, '')
      case 'whoami': return this.host.user
      case 'hostname': return machineName(this.host)
      case 'uname': return args.includes('-r') ? m.kernel : (args.includes('-a') ? 'Linux ' + machineName(this.host) + ' ' + m.kernel + ' #1 SMP x86_64 GNU/Linux' : 'Linux')
      case 'uptime': return new Date().toTimeString().slice(0, 8) + ' up 12 days, 03:42, 1 user, load average: 0.32, 0.28, 0.21'
      case 'date': return new Date().toString()
      case 'df': return 'Filesystem      Size  Used Avail Use% Mounted on\n/dev/vda1       100G   ' + Math.round(m.disk / GiB) + 'G   ' + Math.round((m.diskTotal - m.disk) / GiB) + 'G  ' + Math.round(m.disk / GiB) + '% /'
      case 'free': return '               total     used     free   available\nMem:            ' + Math.round(m.memoryTotal / GiB) + 'Gi     ' + (m.memory / GiB).toFixed(1) + 'Gi    1.2Gi     ' + ((m.memoryTotal - m.memory) / GiB).toFixed(1) + 'Gi'
      case 'ps': return 'USER       PID %CPU %MEM COMMAND\nroot         1  0.0  0.1 /sbin/init\nroot       274  0.0  0.2 /usr/sbin/sshd\nwww-data  1504  0.1  0.3 nginx: worker process'
      case 'history': return this.history.map((s, i) => String(i + 1).padStart(4) + '  ' + s).join('\n')
      case 'fastfetch': case 'neofetch': return this.fetch().join('\n')
      case 'clear': this.print('\x1b[2J\x1b[3J\x1b[H'); return ''
      case 'exit': case 'logout': this.close(); return ''
      default: return uiText('demo.unsupportedDemoCommandTypeHelpForA')
    }
  }
  private redraw() {
    this.print('\r\x1b[2K' + this.prompt + this.line + (this.caret === this.line.length ? '' : '\x1b[' + (this.line.length - this.caret) + 'D'))
  }
  input(data: string) {
    if (data === '\x1b[A' || data === '\x1b[B') {
      this.index = Math.max(0, Math.min(this.history.length, this.index + (data.endsWith('A') ? -1 : 1)))
      this.line = this.history[this.index] ?? ''
      this.caret = this.line.length
      this.redraw()
    } else if (data === '\x1b[D' || data === '\x1b[C') {
      this.caret = Math.max(0, Math.min(this.line.length, this.caret + (data.endsWith('D') ? -1 : 1)))
      this.redraw()
    } else if (data === '\x1b[H' || data === '\x01' || data === '\x1b[F' || data === '\x05') {
      this.caret = data === '\x1b[H' || data === '\x01' ? 0 : this.line.length
      this.redraw()
    } else if (data === '\x0c') { this.print('\x1b[2J\x1b[H'); this.redraw() }
    else if (data === '\x04' && !this.line) this.close()
    else if (data === '\x03' || data === '\x15') {
      this.line = ''; this.caret = 0; this.index = this.history.length
      if (data === '\x03') this.print('^C\r\n' + this.prompt)
      else this.redraw()
    } else if (data === '\x7f' || data === '\b') {
      if (this.caret === 0) return
      this.line = this.line.slice(0, this.caret - 1) + this.line.slice(this.caret)
      this.caret--
      this.redraw()
    } else if (data === '\t') {
      const last = this.line.split(' ').pop() || ''
      const matches = this.fs.list(this.cwd).files.filter(f => f.name.startsWith(last))
      if (matches.length === 1) this.input(matches[0].name.slice(last.length) + (matches[0].type === 'dir' ? '/' : ' '))
    } else if (!data.startsWith('\x1b')) {
      for (const s of data.split(/(\r\n|\r|\n)/)) {
        if (s === '\r' || s === '\n' || s === '\r\n') {
          const line = this.line.trim()
          if (line) this.history.push(line)
          this.index = this.history.length
          this.line = ''; this.caret = 0
          this.print('\r\n\x1b]133;C\x07')
          let status = 0
          try {
            const output = this.command(line)
            if (output === uiText('demo.unsupportedDemoCommandTypeHelpForA')) status=127
            if (output) this.print(toLines(output) + '\r\n')
          } catch (e) { status=1; this.print(paint((e as Error).message, '31') + '\r\n') }
          this.print('\x1b]133;D;' + status + '\x07' + this.prompt)
        } else if (s && this.line.length < 4096) {
          const text = clean(s).replaceAll('\t', '  ').slice(0, 4096)
          const end = this.caret === this.line.length
          this.line = this.line.slice(0, this.caret) + text + this.line.slice(this.caret)
          this.caret += text.length
          if (end) this.print(text)
          else this.redraw()
        }
      }
    }
  }
}
