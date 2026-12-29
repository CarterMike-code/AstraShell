import ssh2, { Client } from 'ssh2'
import type { ClientChannel, ConnectConfig, VerifyCallback } from 'ssh2'
import type { Duplex } from 'node:stream'
import type { Challenge, DesktopEvent, Dimensions, Host, Metrics, KnownHost } from '../src/core/types'
import { clamp, errorMessage, target } from '../src/core/shared'
import { formatIpcError, parseIpcError, type IpcErrorCode } from '../src/core/ipc-errors'
import { connectThroughProxy, resolveSshRoute, type ProxyAuth } from './ssh-proxy'
import { describeKey } from './known-hosts'
import { LINUX_SAMPLE, parseSample, type Counters } from './metrics'
import { RemoteFiles, type FileCheck } from './files'

export type Verify = (host: Host, key: Buffer, signal:AbortSignal) => Promise<void>
export type Logon = Pick<ConnectConfig, 'password' | 'privateKey' | 'passphrase' | 'agent' | 'agentForward'>
export interface ChainHop { host: Host; logon: Logon; proxyAuth?: ProxyAuth }
export interface OpenOptions {
  proxyAuth?: ProxyAuth
  chain?: ChainHop[]
  manualReconnect?: boolean
  confirmProductionReconnect?: (server: KnownHost, signal: AbortSignal) => Promise<boolean>
  keyboard?:(data:Extract<Challenge,{type:'keyboard'}>,signal:AbortSignal)=>Promise<string[]>
  approveFile?:(check:FileCheck,signal:AbortSignal)=>Promise<boolean>
  askPassphrase?:(host:Host, signal:AbortSignal)=>Promise<string|undefined>
}

// Only transient failures are retried. Authentication failures, host-key
// mismatches and user disconnects stop immediately.
export const RECONNECT_DELAYS = [1, 2, 4, 8, 16, 30]
export const RECONNECT_LIMIT = 10
const TRANSIENT_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH',
  'ENETDOWN', 'ENETRESET', 'ECONNABORTED', 'EADDRNOTAVAIL', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN',
])
const FATAL = Symbol('fatal')

/** Compute bounded exponential backoff delay (seconds) for a 0-based retry index. */
export function reconnectDelaySeconds(attemptIndex: number): number {
  const safeIdx = Number.isFinite(attemptIndex) ? Math.max(0, Math.floor(attemptIndex)) : 0
  return RECONNECT_DELAYS[Math.min(safeIdx, RECONNECT_DELAYS.length - 1)]
}

function fatalError(message: string) {
  const error = new Error(message) as Error & { [FATAL]?: boolean }
  error[FATAL] = true
  return error
}

export function isTransientFailure(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  if ((err as { [FATAL]?: boolean })[FATAL]) return false
  const { code, level } = err as { code?: string | number; level?: string }
  if (level === 'client-authentication') return false
  if (typeof code === 'string' && TRANSIENT_CODES.has(code)) return true
  const msg = errorMessage(err)
  const parsed = parseIpcError(msg)
  if (parsed.code && ['SSH_AUTH', 'SSH_FINGERPRINT', 'SSH_JUMP_AUTH', 'SSH_JUMP_FINGERPRINT', 'HOST_INVALID', 'SSH_CANCELLED'].includes(parsed.code)) return false
  if (/身份验证失败|主机指纹|主机公钥|配置无效|不存在|不支持|找不到/.test(msg)) return false
  return /keepalive|timed out|timeout|超时|reset|ECONN|EPIPE|socket|banner|closed|断开|已取消|连接已结束|握手/i.test(msg)
}

const dimensions = (size: Dimensions) => ({
  rows: clamp(Math.floor(size.rows) || 24, 2, 500),
  cols: clamp(Math.floor(size.cols) || 80, 2, 800),
})

export function explain(err: unknown) {
  const {code, level} = (err || {}) as {code?: string | number; level?: string}
  if (level === 'client-authentication') return '身份验证失败，请核对用户名和登录凭据'
  if (level === 'client-timeout') return '连接超时，请检查网络和主机地址'
  if (/Cannot parse privateKey/i.test(errorMessage(err))) return '无法读取私钥，请检查私钥格式及口令'
  switch (code) {
    case 'ENOTFOUND': case 'EAI_AGAIN': return '无法解析主机地址'
    case 'ECONNREFUSED': return '服务器拒绝了连接，请检查 SSH 端口'
    case 'ETIMEDOUT': case 'EHOSTUNREACH': return '无法访问该主机，请检查网络'
    case 'ENETUNREACH': case 'ENETDOWN': case 'ENETRESET': case 'ECONNABORTED': case 'EADDRNOTAVAIL':
      return '网络接口已切换或暂不可用，请检查网络连接'
    case 'ECONNRESET': return '远程主机已重置连接'
    case 2: return '文件或目录不存在'
    case 3: return '当前用户没有所需的文件权限'
    case 4: return '操作失败，请检查权限、目录是否为空或名称是否重复'
    default: return errorMessage(err) || '操作失败'
  }
}

function hopLabel(hop: Host, index: number, total: number) {
  return total > 1 && index < total - 1 ? '跳板机 ' + hop.name + '：' : ''
}

function hopCode(err: unknown, jump: boolean): IpcErrorCode {
  const { code, level } = (err || {}) as { code?: string | number; level?: string }
  const parsed = parseIpcError(errorMessage(err))
  if (parsed.code) return parsed.code
  if (level === 'client-authentication' || /身份验证失败|authentication failed/i.test(errorMessage(err))) return jump ? 'SSH_JUMP_AUTH' : 'SSH_AUTH'
  if (/指纹|主机公钥|host key/i.test(errorMessage(err))) return jump ? 'SSH_JUMP_FINGERPRINT' : 'SSH_FINGERPRINT'
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'SSH_DNS'
  if (code === 'ECONNREFUSED') return jump ? 'SSH_JUMP_UNREACHABLE' : 'SSH_REFUSED'
  if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || level === 'client-timeout') return jump ? 'SSH_JUMP_UNREACHABLE' : 'SSH_TIMEOUT'
  if (/代理|proxy/i.test(errorMessage(err))) return 'SSH_PROXY'
  if (/转发/.test(errorMessage(err))) return 'SSH_JUMP_FORWARD'
  return jump ? 'SSH_JUMP_UNREACHABLE' : 'SSH_TIMEOUT'
}

function wrapHopError(hop: Host, index: number, total: number, err: unknown) {
  const jump = total > 1 && index < total - 1
  const message = hopLabel(hop, index, total) + (parseIpcError(explain(err)).message || explain(err))
  const wrapped = new Error(formatIpcError(hopCode(err, jump), message)) as Error & { hop?: string; code?: IpcErrorCode }
  wrapped.hop = hop.name
  wrapped.code = hopCode(err, jump)
  if ((err as { [FATAL]?: boolean })?.[FATAL] || hopCode(err, jump) === 'SSH_AUTH' || hopCode(err, jump) === 'SSH_JUMP_AUTH' || hopCode(err, jump) === 'SSH_FINGERPRINT' || hopCode(err, jump) === 'SSH_JUMP_FINGERPRINT') {
    ;(wrapped as Error & { [FATAL]?: boolean })[FATAL] = true
  }
  return wrapped
}

function closeClient(client: Client, graceMs?: number) {
  const destroy = () => {
    try {
      client.destroy()
    } catch {
      // SSH errors may contain connection details. Keep cleaning up the other hops.
      console.warn('SSH client destruction failed')
    }
  }
  try {
    client.end()
  } catch {
    // A broken transport can reject graceful shutdown. Force it closed immediately.
    destroy()
    return
  }
  if (graceMs !== undefined) setTimeout(destroy, graceMs).unref()
}

function wipePrivateKey(key: Logon['privateKey']) {
  // Only mutable buffers can be wiped. Drop any immutable string with the logon below.
  if (!Buffer.isBuffer(key)) return
  try {
    key.fill(0)
  } catch {
    // Never log key material or the underlying exception.
    console.warn('SSH private key buffer could not be cleared')
  }
}

export class RemoteConnection {
  private client = new Client()
  private jumpClients: Client[] = []
  private proxyAbort = new AbortController()
  private shell?: ClientChannel
  private unacked = 0
  private counters?: Counters
  private fs?: Promise<RemoteFiles>
  private sample?: Promise<Metrics>
  private endReason = ''
  private closed = false
  private finish?: (reason: string) => void
  private logon?: Logon
  private openOptions: OpenOptions = {}
  private verifyFn?: Verify
  private size: Dimensions = { cols: 80, rows: 24 }
  private established = false
  private manual = false
  private reconnecting = false
  private reconnectAttempt = 0
  private reconnectTimer?: NodeJS.Timeout
  private lastFailure = ''
  private lastHop?: string
  verifiedHostKey?: { target: string; algorithm: string; fingerprint: string }
  private tcpHandler?: (info: { destIP: string; destPort: number }, accept: () => ClientChannel, reject: () => void) => void
  private onInterrupted?: () => void
  private onReconnected?: () => void
  private onClosed?: () => void
  constructor(
    readonly id: string, readonly host: Host,
    private emit: (event: DesktopEvent) => void,
    private cleanup: () => void,
  ) {}
  /** Called in the main process after the shell is restored following an automatic reconnect. */
  setReconnectHooks(hooks: { onInterrupted?: () => void; onReconnected?: () => void; onClosed?: () => void }) {
    this.onInterrupted = hooks.onInterrupted
    this.onReconnected = hooks.onReconnected
    this.onClosed = hooks.onClosed
  }
  setTcpConnectionHandler(handler?: (info: { destIP: string; destPort: number }, accept: () => ClientChannel, reject: () => void) => void) {
    this.tcpHandler = handler
  }
  get connected() { return !this.closed && !!this.shell }
  open(logon: Logon, size: Dimensions, verify: Verify, options: OpenOptions = {}) {
    this.logon = logon
    this.size = size
    this.verifyFn = verify
    this.openOptions = options
    this.manual = false
    this.established = false
    return new Promise<void>((resolve, reject) => {
      this.finish = (reason: string) => {
        if (this.closed) return
        this.closed = true
        this.manual = true
        clearTimeout(this.reconnectTimer)
        this.proxyAbort.abort()
        this.releaseSecrets()
        this.cleanup()
        this.onClosed?.()
        if (!this.established) reject(new Error(reason || '连接已结束'))
        const parsed = parseIpcError(reason || '远程会话已结束')
        this.emit({kind: 'closed', sessionId: this.id, reason: parsed.message || reason || '远程会话已结束', code: parsed.code, hop: this.lastHop})
        for (const client of [...this.jumpClients, this.client]) closeClient(client, 1500)
        this.jumpClients = []
      }
      void this.attempt(false).then(resolve, err => {
        if (this.closed) return
        this.finish?.(this.endReason || errorMessage(err) || explain(err))
      })
    })
  }
  private releaseSecrets() {
    wipePrivateKey(this.logon?.privateKey)
    for (const hop of this.openOptions.chain ?? []) wipePrivateKey(hop.logon.privateKey)
    if (this.logon) { this.logon = undefined }
    this.openOptions = {}
    this.verifyFn = undefined
  }
  private async connectHop(hop: ChainHop, sock: Duplex | undefined, signal: AbortSignal, index: number, total: number, isReconnect: boolean): Promise<Client> {
    const verify = this.verifyFn
    if (!verify) throw fatalError('连接已取消')
    return new Promise<Client>((resolve, reject) => {
      const client = new Client()
      let ready = false
      let verifyError = ''
      const onAbort = () => { cleanup(); client.destroy(); reject(new Error('连接已取消')) }
      const prompts = new AbortController()
      const cleanup = () => { prompts.abort(); signal.removeEventListener('abort', onAbort) }
      client.once('error', (e: Error) => {
        if (ready) return
        cleanup()
        if (verifyError) return reject(fatalError(verifyError))
        const { level } = e as { level?: string }
        const error = level === 'client-authentication' ? fatalError('身份验证失败，请核对用户名和登录凭据') : e
        reject(wrapHopError(hop.host, index, total, error))
      })
      client.once('close', () => {
        if (ready) return
        cleanup()
        reject(verifyError ? wrapHopError(hop.host, index, total, fatalError(verifyError)) : wrapHopError(hop.host, index, total, new Error('连接在就绪前关闭')))
      })
      client.once('ready', () => {
        ready = true
        cleanup()
        resolve(client)
      })
      const keyboard=this.openOptions.keyboard
      if(keyboard) client.on('keyboard-interactive',(title,instructions,_lang,questions,finish)=>{
        if(prompts.signal.aborted)return
        const data={type:'keyboard' as const,target:hop.host.user+'@'+target(hop.host),title:title.slice(0,256),instructions:instructions.slice(0,2000),prompts:questions.map(q=>({prompt:q.prompt.slice(0,512),echo:!!q.echo}))}
        void keyboard(data,prompts.signal).then(answers=>{
          if(!prompts.signal.aborted)finish(answers)
        }).catch(()=>{
          if(prompts.signal.aborted)return
          cleanup()
          reject(fatalError('二次验证已取消或超时'))
          client.destroy()
        })
      })
      try {
        client.connect({
          host: hop.host.address, port: hop.host.port, username: hop.host.user,
          ...(sock ? { sock } : {}),
          ...hop.logon,
          tryKeyboard: Boolean(keyboard), readyTimeout: hop.host.timeout ? hop.host.timeout*1000 : keyboard ? 260000 : 90000,
          keepaliveInterval: (hop.host.keepalive??15)*1000, keepaliveCountMax: hop.host.keepaliveCount??3,
          ...(hop.host.compression?{algorithms:{compress:['zlib@openssh.com','none']}}:{}),
          hostVerifier: (key: Buffer, accept: VerifyCallback) => {
            // Pause only the destination handshake, after host trust and before user authentication.
            // Each transport has its own abort signal, so an old answer cannot unlock the next retry.
            // On a failed handshake ssh2 has already closed. Calling accept(false) again can
            // emit a second, unhandled error. A live rekey, on the other hand, is already ready.
            const active = () => !this.closed && !signal.aborted && (ready || !prompts.signal.aborted)
            verify(hop.host, key, prompts.signal).then(async () => {
              if (!active() || index !== total - 1) return
              const info = describeKey(target(hop.host), key)
              if (!ready && hop.host.production && (isReconnect || this.openOptions.manualReconnect)) {
                const approved = await this.openOptions.confirmProductionReconnect?.(info, prompts.signal)
                if (approved !== true) throw fatalError('生产主机重连已取消或超时')
              }
              if (active()) this.verifiedHostKey = { target: info.target, algorithm: info.algorithm, fingerprint: info.fingerprint }
            }).then(() => {
              if (active()) accept(true)
            }, err => {
              if (!active()) return
              verifyError = errorMessage(err)
              this.lastHop = hop.host.name
              accept(false)
            })
          },
        })
      } catch (e) { cleanup(); reject(e as Error) }
      if (signal.aborted) onAbort()
    })
  }
  private async attempt(isReconnect: boolean): Promise<void> {
    if (!this.logon) throw new Error('连接已取消')
    const hops: ChainHop[] = [...(this.openOptions.chain ?? []), { host: this.host, logon: this.logon, proxyAuth: this.openOptions.proxyAuth }]
    const signal = this.proxyAbort.signal
    const clients: Client[] = []
    let sock: Duplex | undefined
    try {
      // Resolve local key prompts before opening a transport, including for jump hosts.
      for (const {host,logon} of hops) {
        if (!logon.privateKey || logon.passphrase || !this.openOptions.askPassphrase) continue
        const parsed=ssh2.utils.parseKey(logon.privateKey)
        if (parsed instanceof Error && /no passphrase given/i.test(parsed.message)) {
          const answer=await this.openOptions.askPassphrase(host,signal)
          if (!answer || signal.aborted) throw fatalError('私钥口令输入已取消或超时')
          logon.passphrase=answer
        }
      }
      for (let i = 0; i < hops.length; i++) {
        const hop = hops[i]
        let entrySock = sock
        if (!entrySock) {
          const route = await resolveSshRoute(hop.host)
          if (route.type !== 'direct') {
            entrySock = await connectThroughProxy(route, hop.host, signal, 12000,
              hop.proxyAuth ?? (hop.host.proxy && hop.host.proxy.type !== 'direct' && hop.host.proxy.username && hop.proxyAuth ? hop.proxyAuth : undefined))
          }
        }
        if (this.closed || signal.aborted) { entrySock?.destroy(); throw new Error('连接已取消') }
        let client: Client
        try {
          client = await this.connectHop(hop, entrySock, signal, i, hops.length, isReconnect)
        } catch (e) {
          this.lastHop = hop.host.name
          this.lastFailure = errorMessage(e)
          if (entrySock && i === hops.length - 1 && !sock) entrySock.destroy()
          throw e
        }
        clients.push(client)
        if (i < hops.length - 1) {
          const next = hops[i + 1].host
          sock = await new Promise<ClientChannel>((resolve, reject) =>
            client.forwardOut('127.0.0.1', 0, next.address, next.port, (err, stream) =>
              err ? reject(wrapHopError(hop.host, i, hops.length, fatalError('跳板机转发到 ' + next.address + ':' + next.port + ' 失败：' + errorMessage(err)))) : resolve(stream)))
        } else {
          sock = undefined
        }
      }
    } catch (e) {
      for (const client of clients.reverse()) closeClient(client, 300)
      throw e
    }
    this.jumpClients = clients.slice(0, -1)
    this.client = clients[clients.length - 1]
    this.endReason = ''
    const active = this.client
    active.on('error', (e: Error) => this.onConnectionLost(active, e))
    active.once('close', () => this.onConnectionLost(active, new Error('SSH 连接意外断开')))
    for (const jump of this.jumpClients) {
      jump.once('close', () => { if (this.client === active) this.onConnectionLost(active, new Error('跳板机连接已断开')) })
      jump.on('error', () => {})
    }
    active.on('tcp connection', (info, accept, reject) => {
      if (this.client !== active || !this.connected || !this.tcpHandler) return reject()
      this.tcpHandler(info, accept, reject)
    })
    await this.openShell(isReconnect)
  }
  private openShell(isReconnect: boolean): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const active = this.client
      active.shell({ term: 'xterm-256color', ...dimensions(this.size) }, (err, stream) => {
        if (err) { reject(err); return }
        if (this.closed || this.client !== active) { stream.close(); reject(new Error('连接已取消')); return }
        this.shell = stream
        this.unacked = 0
        this.fs = undefined
        this.sample = undefined
        const data = (bytes: Buffer) => {
          if (this.closed || this.client !== active) return
          this.unacked += bytes.length
          if (this.unacked > 512 * 1024) { stream.pause(); stream.stderr.pause() }
          this.emit({kind: 'output', sessionId: this.id, data: new Uint8Array(bytes)})
        }
        stream.on('data', data)
        stream.stderr.on('data', data)
        stream.on('error', () => {})
        let exited = false
        stream.once('exit', () => { exited = true })
        stream.once('close', () => {
          if (this.client !== active) return
          this.onConnectionLost(active, new Error(exited ? '远程会话已结束' : 'SSH 通道意外断开'))
        })
        this.established = true
        if (isReconnect) {
          this.emit({kind: 'reconnected', sessionId: this.id})
          this.onReconnected?.()
        }
        resolve()
      })
    })
  }
  private onConnectionLost(active: Client, err: Error) {
    if (this.closed || this.client !== active) return
    if (this.manual) return
    if (this.reconnecting) return
    const reason = this.endReason || explain(err)
    if (this.established && isTransientFailure(err) && this.reconnectAttempt < RECONNECT_LIMIT) {
      this.scheduleReconnect(reason)
      return
    }
    this.finish?.(reason)
  }
  private scheduleReconnect(reason: string) {
    this.reconnecting = true
    const delaySec = reconnectDelaySeconds(this.reconnectAttempt)
    this.reconnectAttempt++
    this.shell = undefined
    this.proxyAbort.abort()
    this.onInterrupted?.()
    this.fs = undefined
    this.sample = undefined
    for (const client of [...this.jumpClients, this.client]) closeClient(client)
    this.jumpClients = []
    this.lastFailure = reason
    this.emit({ kind: 'reconnecting', sessionId: this.id, attempt: this.reconnectAttempt, delayMs: delaySec * 1000, reason, hop: this.lastHop })
    this.reconnectTimer = setTimeout(() => this.runReconnect(reason), delaySec * 1000)
  }
  retryNow() {
    if (this.closed || !this.reconnecting || !this.reconnectTimer) return false
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = undefined
    this.runReconnect(this.lastFailure || '连接中断')
    return true
  }
  async probeLiveness() {
    if (this.closed || this.manual) return false
    // If the host wakes from sleep while waiting on a long backoff timer, reset backoff and retry immediately.
    // Production hosts still pause at confirmProductionReconnect before authentication — never bypassed.
    if (this.reconnecting) {
      if (this.reconnectTimer) {
        this.reconnectAttempt = 0
        this.retryNow()
      }
      return false
    }
    if (!this.established || !this.shell) return this.connected
    const sock = (this.client as Client & { _sock?: { destroyed?: boolean; writable?: boolean; readyState?: string } })._sock
    if (sock && (sock.destroyed || sock.writable === false || (sock.readyState && sock.readyState !== 'open'))) {
      this.onConnectionLost(this.client, new Error('SSH 连接意外断开'))
      return false
    }
    try {
      await this.exec('exit 0', 4000)
      return true
    } catch {
      if (!this.closed && !this.reconnecting) this.onConnectionLost(this.client, new Error('SSH 连接意外断开'))
      return false
    }
  }
  private runReconnect(reason: string) {
    this.reconnectTimer = undefined
    if (this.closed) return
    this.proxyAbort = new AbortController()
    void this.attempt(true).then(() => {
      this.reconnecting = false
      this.reconnectAttempt = 0
    }, err => {
      this.reconnecting = false
      if (this.closed) return
      if (isTransientFailure(err) && this.reconnectAttempt < RECONNECT_LIMIT) {
        this.scheduleReconnect(errorMessage(err) || explain(err))
      } else {
        this.finish?.(this.endReason || errorMessage(err) || explain(err) || reason)
      }
    })
  }
  write(data: string) {
    if (!this.closed && typeof data === 'string' && data.length <= 2 ** 21) this.shell?.write(data)
  }
  ack(bytes: number) {
    if (this.closed || !Number.isSafeInteger(bytes) || bytes <= 0) return
    this.unacked = Math.max(0, this.unacked - bytes)
    if (this.unacked < 128 * 1024 && this.shell?.isPaused()) {
      this.shell.resume()
      this.shell.stderr.resume()
    }
  }
  resize(size: Dimensions) {
    if (this.closed || !size) return
    this.size = dimensions(size)
    const { rows, cols } = this.size
    this.shell?.setWindow(rows, cols, 0, 0)
  }
  disconnect() {
    this.manual = true
    this.finish?.('连接已断开')
  }
  forwardOut(dstHost: string, dstPort: number): Promise<ClientChannel> {
    if (!this.connected) return Promise.reject(new Error('会话未连接'))
    return new Promise((resolve, reject) =>
      this.client.forwardOut('127.0.0.1', 0, dstHost, dstPort, (err, stream) => err ? reject(err) : resolve(stream)))
  }
  forwardIn(bindAddress: string, bindPort: number): Promise<number> {
    if (!this.connected) return Promise.reject(new Error('会话未连接'))
    return new Promise((resolve, reject) =>
      this.client.forwardIn(bindAddress, bindPort, (err, port) => err ? reject(err) : resolve(port || bindPort)))
  }
  unforwardIn(bindAddress: string, bindPort: number): Promise<void> {
    if (!this.connected) return Promise.resolve()
    return new Promise(resolve => this.client.unforwardIn(bindAddress, bindPort, () => resolve()))
  }
  exec(command: string, timeoutMs = 30000): Promise<{ stdout: string; stderr: string; exitCode: number | null; signal?: string; durationMs: number }> {
    if (this.closed || !this.shell) return Promise.reject(new Error('会话未连接'))
    const start = Date.now()
    const maxBytes = 512 * 1024
    return new Promise((resolve, reject) => {
      let stream: ClientChannel | undefined
      let settled = false
      const done = (fn: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        fn()
      }
      const timer = setTimeout(() => {
        stream?.close()
        done(() => reject(new Error('命令执行超时（' + Math.round(timeoutMs / 1000) + ' 秒）')))
      }, timeoutMs)
      this.client.exec(command, (err, channel) => {
        if (err) { done(() => reject(err)); return }
        stream = channel
        const out: Buffer[] = []
        const errs: Buffer[] = []
        let outBytes = 0
        let errBytes = 0
        let exitCode: number | null = null
        let signal: string | undefined
        channel.on('data', (chunk: Buffer) => {
          if (outBytes < maxBytes) {
            const slice = chunk.subarray(0, maxBytes - outBytes)
            out.push(slice)
            outBytes += slice.length
          }
        })
        channel.stderr.on('data', (chunk: Buffer) => {
          if (errBytes < maxBytes) {
            const slice = chunk.subarray(0, maxBytes - errBytes)
            errs.push(slice)
            errBytes += slice.length
          }
        })
        channel.on('exit', (code: number | null, sig?: string) => {
          exitCode = typeof code === 'number' ? code : null
          signal = sig
        })
        channel.on('error', (e: Error) => done(() => reject(e)))
        channel.once('close', () => {
          done(() => resolve({
            stdout: Buffer.concat(out).toString('utf8'),
            stderr: Buffer.concat(errs).toString('utf8'),
            exitCode,
            signal,
            durationMs: Date.now() - start,
          }))
        })
      })
    })
  }
  files() {
    if (this.closed || !this.shell) return Promise.reject(new Error('会话未连接'))
    if (!this.fs) {
      const signal = this.proxyAbort.signal
      this.fs = new Promise<RemoteFiles>((resolve, reject) => this.client.sftp((err, sftp) => {
        if (err) { this.fs = undefined; reject(err); return }
        sftp.on('error', () => { this.fs = undefined })
        sftp.once('close', () => { this.fs = undefined })
        resolve(new RemoteFiles(sftp, async check => !signal.aborted && await this.openOptions.approveFile?.(check,signal) === true && !signal.aborted))
      }))
    }
    return this.fs
  }
  metrics() {
    if (this.closed || !this.shell) return Promise.reject(new Error('会话未连接'))
    if (this.sample) return this.sample
    if (this.host.os === 'windows') return Promise.reject(new Error('资源采样需要 Linux 或 macOS 主机'))
    const start = Date.now()
    this.sample = new Promise<Metrics>((resolve, reject) => {
      let stream: ClientChannel | undefined
      const timer = setTimeout(() => {
        reject(new Error('服务器采样超时'))
        stream?.close()
      }, 12000)
      this.client.exec(LINUX_SAMPLE, (err, channel) => {
        if (err) { clearTimeout(timer); reject(err); return }
        if (Date.now() - start >= 12000) { channel.close(); return }
        const latency = Date.now() - start
        stream = channel
        const chunks: Buffer[] = []
        let bytes = 0
        channel.stderr.resume()
        channel.on('data', (chunk: Buffer) => {
          bytes += chunk.length
          if (bytes > 2 * 1024 * 1024) { reject(new Error('监控数据过长')); channel.close(); return }
          chunks.push(chunk)
        })
        channel.on('error', (e: Error) => { clearTimeout(timer); reject(e) })
        channel.once('close', () => {
          clearTimeout(timer)
          try {
            const {sample, counters} = parseSample(Buffer.concat(chunks).toString(), Date.now(), latency, this.counters)
            this.counters = counters
            resolve(sample)
          } catch (e) { reject(e) }
        })
      })
    }).finally(() => { this.sample = undefined })
    return this.sample
  }
}

// The same dialer and SSH negotiation as a real connection, with a verifier
// that always declines before user authentication. No keys are saved here.
export async function probeSsh(host: Host, pins?: string | KnownHost[], options: OpenOptions = {}) {
  let pinnedFingerprint = typeof pins === 'string' ? pins : undefined
  const start = Date.now()
  let fingerprint = ''
  let timeout = false
  const session = new RemoteConnection('check', host, () => {}, () => {})
  const timer = setTimeout(() => { timeout = true; session.disconnect() }, 15000)
  try {
    await session.open({}, { cols: 80, rows: 24 }, async (hop, key) => {
      if (hop.id !== host.id && hop.address !== host.address) throw new Error('跳板机公钥已收到，测试不登录服务器')
      const description = describeKey(target(host), key)
      fingerprint = description.fingerprint
      if (Array.isArray(pins)) pinnedFingerprint = pins.find(p => p.target === description.target && p.algorithm === description.algorithm)?.fingerprint
      throw new Error('主机公钥已收到，测试不登录服务器')
    }, options)
  } catch (error) {
    if (timeout) throw new Error('SSH 握手超时，请检查代理节点或直连线路。')
    if (!fingerprint) throw error
  } finally {
    clearTimeout(timer)
    session.disconnect()
  }
  if (!fingerprint || (pinnedFingerprint && fingerprint !== pinnedFingerprint)) {
    throw new Error('服务器主机指纹与本机记录不一致，已阻止连接。请先核对服务器身份。')
  }
  return { fingerprint, verified: Boolean(pinnedFingerprint), elapsedMs: Date.now() - start }
}
