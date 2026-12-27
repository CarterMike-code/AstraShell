import { readFile } from 'node:fs/promises'
import { Socket, isIP } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { domainToASCII } from 'node:url'
import { validAddress, validSshProxy } from '../src/core/shared'
import type { Host, SshProxy } from '../src/core/types'

type Target = Pick<Host, 'address' | 'port'>
type ProxyEndpoint = Exclude<SshProxy, { type: 'direct' }>

// Recognize only an exact Host block and the local connect.exe form. Treat the
// config as data. Never invoke a shell, run ProxyCommand, or expand Include/Match.
export function proxyFromOpenSsh(config: string, host: Target & Pick<Host, 'user'>): ProxyEndpoint | undefined {
  const options = new Map<string, string>()
  let match = false
  for (const line of config.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const token = line.trim().match(/^([a-zA-Z]+)(?:\s*=\s*|\s+)(.*)$/)
    if (!token) continue
    const name = token[1].toLowerCase()
    const value = token[2].replace(/\s+#.*$/, '').trim()
    if (name === 'host' || name === 'match') {
      match = name === 'host' && value.toLowerCase() === host.address.toLowerCase()
      continue
    }
    if (match && !options.has(name)) options.set(name, value)
  }
  if (options.has('hostname') && options.get('hostname')?.toLowerCase() !== host.address.toLowerCase()) return
  if (options.has('user') && options.get('user') !== host.user) return
  if (Number(options.get('port') ?? '22') !== host.port) return
  const cmd = options.get('proxycommand')
  if (!cmd || cmd.toLowerCase() === 'none') return
  const parsed = cmd.match(/^(?:"(?:[^"\r\n]*[\\/])?connect(?:\.exe)?"|(?:[^\s"]*[\\/])?connect(?:\.exe)?)\s+-([SH])\s+(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})\s+%h\s+%p$/)
  if (!parsed || !Number(parsed[3]) || Number(parsed[3]) > 65535) {
    throw new Error('当前主机的 ProxyCommand 无法自动识别，请在编辑连接中手动选择代理或直连。')
  }
  return { type: parsed[1] === 'S' ? 'socks5' : 'http', address: parsed[2].replace(/^\[|\]$/g, ''), port: Number(parsed[3]) }
}

export async function resolveSshRoute(host: Host): Promise<SshProxy> {
  if (host.proxy !== undefined) {
    if (!validSshProxy(host.proxy)) throw new Error('SSH 代理配置无效')
    return host.proxy
  }
  let config = ''
  try {
    config = await readFile(join(homedir(), '.ssh', 'config'), 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error('无法读取本机 SSH 配置，请在编辑连接中手动选择代理或直连。')
    }
  }
  return proxyFromOpenSsh(config, host) ?? { type: 'direct' }
}

function socksAddress(address: string): Buffer {
  if (isIP(address) === 4) return Buffer.from([1, ...address.split('.').map(Number)])
  if (isIP(address) === 6) {
    const normalized = new URL('http://[' + address + ']/').hostname.slice(1, -1)
    const [left, right = ''] = normalized.split('::')
    const start = left ? left.split(':') : []
    const end = right ? right.split(':') : []
    const parts = [...start, ...Array(8 - start.length - end.length).fill('0'), ...end]
    const bytes = Buffer.alloc(17)
    bytes[0] = 4
    parts.forEach((word, i) => bytes.writeUInt16BE(parseInt(word, 16), 1 + i * 2))
    return bytes
  }
  const name = Buffer.from(domainToASCII(address), 'ascii')
  if (name.length < 1 || name.length > 255) throw new Error('目标域名无效或过长')
  return Buffer.concat([Buffer.from([3, name.length]), name])
}

// Return a paused socket. ssh2 takes over after the tunnel is established.
// A proxy reply and the SSH banner can arrive in the same TCP packet.
export interface ProxyAuth { username: string; password: string }
export function connectThroughProxy(
  proxy: ProxyEndpoint,
  target: Target,
  signal?: AbortSignal,
  timeoutMs = 12000,
  auth?: ProxyAuth,
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    if (!validSshProxy(proxy) || !validAddress(target.address) || !Number.isInteger(target.port) ||
        target.port < 1 || target.port > 65535) throw new Error('SSH 代理或目标地址无效')
    const isHttp = proxy.type === 'http'
    const label = (isHttp ? 'HTTP CONNECT' : 'SOCKS5') + ' 代理 ' + proxy.address + ':' + proxy.port
    const authority = (isIP(target.address) === 6 ? '[' + target.address + ']' : domainToASCII(target.address)) + ':' + target.port
    const basic = auth ? Buffer.from(auth.username + ':' + auth.password, 'utf8').toString('base64') : ''
    const request = isHttp
      ? Buffer.from('CONNECT ' + authority + ' HTTP/1.1\r\nHost: ' + authority + '\r\n' +
          (auth ? 'Proxy-Authorization: Basic ' + basic + '\r\n' : '') + '\r\n')
      : Buffer.concat([Buffer.from([5, 1, 0]), socksAddress(target.address), Buffer.from([target.port >> 8, target.port & 255])])
    const socket = new Socket()
    let received = Buffer.alloc(0)
    let phase: 'greet' | 'auth' | 'connect' | 'http' = isHttp ? 'http' : 'greet'
    const timer = setTimeout(() => fail('连接超时，请检查代理端口和所选节点'), timeoutMs)
    const onAbort = () => fail('连接已取消')
    const onClose = () => fail('协商完成前断开连接')
    const onError = (e: NodeJS.ErrnoException) => fail('无法连接，请确认代理正在运行（' + (e.code || e.message) + '）')
    function cleanup() {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      socket.off('error', onError).off('close', onClose).off('data', onData)
    }
    function fail(reason: string) {
      cleanup()
      socket.destroy()
      reject(new Error(label + ' ' + reason))
    }
    function complete(size: number) {
      socket.pause()
      cleanup()
      if (received.length > size) socket.unshift(received.subarray(size))
      resolve(socket)
    }
    function greeting() {
      if (!auth) return Buffer.from([5, 1, 0])
      if (!auth.username || auth.username.length > 255 || auth.password.length > 255) {
        throw new Error('代理用户名或密码过长')
      }
      return Buffer.from([5, 2, 0, 2])
    }
    function authPacket() {
      const user = Buffer.from(auth!.username, 'utf8')
      const pass = Buffer.from(auth!.password, 'utf8')
      return Buffer.concat([Buffer.from([1, user.length]), user, Buffer.from([pass.length]), pass])
    }
    function onData(chunk: Buffer) {
      received = Buffer.concat([received, chunk])
      if (phase === 'http') {
        const end = received.indexOf('\r\n\r\n')
        if (end > 16384 || (end === -1 && received.length > 16384)) return fail('响应头过长')
        if (end === -1) return
        const status = /^HTTP\/1\.[01] (\d{3})(?:[ \r]|$)/.exec(received.toString('latin1', 0, end))?.[1]
        if (!status || status[0] !== '2') {
          return fail(status === '407'
            ? (auth ? '代理用户名或密码错误（HTTP 407）' : '要求认证（HTTP 407），请在连接时填写代理用户名和密码')
            : '拒绝建立隧道（HTTP ' + (status || '响应无效') + '）')
        }
        return complete(end + 4)
      }
      if (phase === 'greet') {
        if (received.length < 2) return
        if (received[0] !== 5) return fail('协议不匹配，请检查代理类型')
        const method = received[1]
        received = received.subarray(2)
        if (method === 0) {
          phase = 'connect'
          socket.write(request)
        } else if (method === 2) {
          if (!auth) return fail('代理需要用户名密码认证（SOCKS5），请在连接时填写代理用户名和密码')
          phase = 'auth'
          socket.write(authPacket())
        } else if (method === 255) {
          return fail(auth ? '代理不接受免认证或用户名密码认证' : '代理不接受免认证连接，请填写代理用户名和密码')
        } else {
          return fail('代理选择了不支持的认证方式')
        }
      }
      if (phase === 'auth') {
        if (received.length < 2) return
        if (received[0] !== 1) return fail('返回了无效的 SOCKS5 认证响应')
        if (received[1] !== 0) return fail('代理用户名或密码错误（SOCKS5 认证失败）')
        received = received.subarray(2)
        phase = 'connect'
        socket.write(request)
      }
      if (phase !== 'connect' || received.length < 4) return
      if (received[0] !== 5 || received[2] !== 0) return fail('返回了无效的 SOCKS5 响应')
      if (received[1] !== 0) {
        const errors = ['', '服务异常', '规则拒绝', '网络不可达', '主机不可达', '目标拒绝连接', '连接超时', '不支持 CONNECT', '地址类型不支持']
        return fail(errors[received[1]] || '建立隧道失败')
      }
      const type = received[3]
      if (type === 3 && received.length < 5) return
      const length = type === 1 ? 10 : type === 4 ? 22 : type === 3 ? 7 + received[4] : 0
      if (!length) return fail('地址类型无效')
      if (received.length >= length) complete(length)
    }
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort, { once: true })
    socket.once('error', onError).once('close', onClose).on('data', onData)
    socket.setNoDelay(true)
    socket.connect(proxy.port, proxy.address, () => {
      if (isHttp) return socket.write(request)
      try { socket.write(greeting()) } catch (e) { fail((e as Error).message) }
    })
  })
}
