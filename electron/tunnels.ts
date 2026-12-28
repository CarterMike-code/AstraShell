import { createServer, connect, type Server, type Socket } from 'node:net'
import type { ClientChannel } from 'ssh2'
import type { DesktopEvent, Host, TunnelRule, TunnelStatus } from '../src/core/types'
import { validTunnelRule } from '../src/core/shared'
import type { RemoteConnection } from './connection'

interface Running {
  rule: TunnelRule
  server?: Server
  sockets: Set<Socket | ClientChannel>
  boundPort?: number
  state: TunnelStatus['state']
  error?: string
}

function destroyEndpoint(endpoint: Socket | ClientChannel) {
  try {
    endpoint.destroy()
  } catch {
    // Never include peer addresses or exception text in cleanup diagnostics.
    console.warn('Tunnel endpoint destruction failed')
  }
}

const pipe = (a: Socket | ClientChannel, b: Socket | ClientChannel) => {
  a.on('error', () => destroyEndpoint(a))
  b.on('error', () => destroyEndpoint(b))
  a.pipe(b)
  b.pipe(a)
  a.once('close', () => destroyEndpoint(b))
  b.once('close', () => destroyEndpoint(a))
}

function listen(server: Server, address: string, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => { server.off('listening', onListening); reject(err) }
    const onListening = () => { server.off('error', onError); resolve() }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, address)
  })
}

/** Minimal SOCKS5 (no auth, CONNECT only) for dynamic port forwarding. */
function socksServer(connectionFor: () => RemoteConnection | undefined, track: (s: Socket | ClientChannel) => void): Server {
  return createServer(socket => {
    track(socket)
    socket.on('error', () => {})
    const deadline = setTimeout(() => socket.destroy(), 10000)
    deadline.unref()
    socket.once('close', () => clearTimeout(deadline))
    let buffer = Buffer.alloc(0)
    let stage: 'greet' | 'request' | 'pipe' = 'greet'
    const onData = (chunk: Buffer) => {
      if (buffer.length + chunk.length > 128 * 1024) return fail()
      buffer = Buffer.concat([buffer, chunk])
      if (stage === 'greet') {
        if (buffer.length < 2) return
        const count = buffer[1]
        if (buffer[0] !== 5 || count === 0) return fail()
        if (buffer.length < 2 + count) return
        const methods = buffer.subarray(2, 2 + count)
        buffer = buffer.subarray(2 + count)
        if (!methods.includes(0)) return fail()
        socket.write(Buffer.from([5, 0]))
        stage = 'request'
      }
      if (stage === 'request') {
        if (buffer.length < 5) return
        if (buffer[0] !== 5 || buffer[1] !== 1 || buffer[2] !== 0) return fail(7)
        const atyp = buffer[3]
        let offset = 4
        let host = ''
        if (atyp === 1) {
          if (buffer.length < offset + 4 + 2) return
          host = Array.from(buffer.subarray(offset, offset + 4)).join('.')
          offset += 4
        } else if (atyp === 4) {
          if (buffer.length < offset + 16 + 2) return
          const parts: string[] = []
          for (let i = 0; i < 16; i += 2) parts.push(buffer.readUInt16BE(offset + i).toString(16))
          host = parts.join(':')
          offset += 16
        } else if (atyp === 3) {
          if (buffer.length < 5) return
          const len = buffer[4]
          if (buffer.length < 5 + len + 2) return
          host = buffer.subarray(5, 5 + len).toString('utf8')
          if (!/^[a-zA-Z0-9_.-]{1,253}$/.test(host)) return fail(8)
          offset = 5 + len
        } else return fail(8)
        const port = buffer.readUInt16BE(offset)
        buffer = buffer.subarray(offset + 2)
        if (!port) return fail()
        stage = 'pipe'
        socket.pause()
        socket.off('data', onData)
        const connection = connectionFor()
        if (!connection?.connected) return fail(1)
        connection.forwardOut(host, port).then(stream => {
          clearTimeout(deadline)
          if (socket.destroyed || connection !== connectionFor()) { stream.destroy(); return }
          track(stream)
          socket.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
          if (buffer.length) stream.write(buffer)
          buffer = Buffer.alloc(0)
          pipe(socket, stream)
        }, () => fail(5))
      }
    }
    const fail = (code = 1) => {
      socket.off('data', onData)
      if (!socket.destroyed) socket.end(Buffer.from(stage === 'greet' ? [5, 255] : [5, code, 0, 1, 0, 0, 0, 0, 0, 0]), () => socket.destroy())
    }
    socket.on('data', onData)
    socket.once('close', () => socket.off('data', onData))
  })
}

export class TunnelManager {
  private pending = new Map<string, Map<string, TunnelRule>>()
  private bySession = new Map<string, Map<string, Running>>()
  constructor(
    private emit: (event: DesktopEvent) => void,
    private getConnection: (id: string) => RemoteConnection | undefined,
  ) {}

  private list(sessionId: string): Running[] {
    return [...(this.bySession.get(sessionId)?.values() ?? [])]
  }
  status(sessionId: string): TunnelStatus[] {
    return this.list(sessionId).map(item => ({
      ruleId: item.rule.id, sessionId, state: item.state, error: item.error,
      listen: item.boundPort === undefined ? undefined
        : (item.rule.type === 'remote' ? 'remote ' : '') + item.rule.bindAddress + ':' + item.boundPort,
    }))
  }
  private publish(sessionId: string) {
    this.emit({ kind: 'tunnels', sessionId, tunnels: this.status(sessionId) })
  }
  private track(running: Running, socket: Socket | ClientChannel) {
    running.sockets.add(socket)
    socket.once('close', () => running.sockets.delete(socket))
  }
  private async handleTcpConnection(sessionId: string, info: { destIP: string; destPort: number }, accept: () => ClientChannel, reject: () => void) {
    const running = this.list(sessionId).find(item => item.rule.type === 'remote' && item.state === 'running' && item.boundPort === info.destPort
      && (item.rule.bindAddress === info.destIP || (item.rule.bindAddress === 'localhost' && ['127.0.0.1','::1'].includes(info.destIP))))
    if (!running || !running.rule.targetAddress || !running.rule.targetPort) { reject(); return }
    let stream: ClientChannel
    try { stream = accept() } catch { return }
    this.track(running, stream)
    const local = connect(running.rule.targetPort, running.rule.targetAddress)
    this.track(running, local)
    local.once('error', () => {
      try {
        stream.close()
      } catch {
        // The SSH channel may already be failing. Fall back to forced teardown.
        destroyEndpoint(stream)
      }
    })
    stream.once('error', () => destroyEndpoint(local))
    pipe(local, stream)
  }
  async start(sessionId: string, rule: TunnelRule): Promise<TunnelStatus[]> {
    if (!validTunnelRule(rule)) throw new Error('隧道规则无效')
    const connection = this.getConnection(sessionId)
    if (!connection?.connected) throw new Error('会话未连接，无法启动隧道')
    let map = this.bySession.get(sessionId)
    if (!map) { map = new Map(); this.bySession.set(sessionId, map) }
    const existing = map.get(rule.id)
    if (existing && existing.state !== 'error') return this.status(sessionId)
    if (existing) this.teardown(sessionId, existing)
    const running: Running = { rule, sockets: new Set(), state: 'starting' }
    map.set(rule.id, running)
    this.publish(sessionId)
    try {
      if (rule.type === 'remote') {
        connection.setTcpConnectionHandler((info, accept, reject) => {
          void this.handleTcpConnection(sessionId, info, accept, reject)
        })
        const port = await connection.forwardIn(rule.bindAddress, rule.bindPort)
        if (map.get(rule.id) !== running || this.bySession.get(sessionId) !== map) {
          if (connection.connected) await connection.unforwardIn(rule.bindAddress, port)
          return this.status(sessionId)
        }
        running.boundPort = port
      } else if (rule.type === 'local') {
        const server = createServer(client => {
          const conn = this.getConnection(sessionId)
          if (!conn?.connected) { client.destroy(); return }
          this.track(running, client)
          conn.forwardOut(rule.targetAddress!, rule.targetPort!).then(stream => {
            if (client.destroyed || this.bySession.get(sessionId)?.get(rule.id) !== running) { stream.destroy(); return }
            this.track(running, stream)
            pipe(client, stream)
          }, () => client.destroy())
        })
        server.on('error', err => {
          running.state = 'error'
          running.error = '无法监听 ' + rule.bindAddress + ':' + rule.bindPort + '：' + ((err as NodeJS.ErrnoException).code || err.message)
          this.publish(sessionId)
        })
        await this.bind(sessionId, running, server)
      } else {
        const server = socksServer(() => this.getConnection(sessionId), socket => this.track(running, socket))
        server.on('error', err => {
          running.state = 'error'
          running.error = '无法监听 ' + rule.bindAddress + ':' + rule.bindPort + '：' + ((err as NodeJS.ErrnoException).code || err.message)
          this.publish(sessionId)
        })
        await this.bind(sessionId, running, server)
      }
      if (running.boundPort) running.state = 'running'
      else if (this.bySession.get(sessionId)?.get(rule.id) === running) throw new Error('未收到监听端口')
    } catch (err) {
      running.state = 'error'
      const code = (err as NodeJS.ErrnoException).code
      running.error = code === 'EADDRINUSE' ? '端口已被占用：' + rule.bindAddress + ':' + rule.bindPort
        : (code === 'EACCES' ? '没有权限监听该端口：' + rule.bindPort : ((err as Error).message || '启动隧道失败'))
      // A failed bind does not own the port. Never unbind someone else's rule.
    }
    this.publish(sessionId)
    return this.status(sessionId)
  }
  private async bind(sessionId: string, running: Running, server: Server) {
    const { rule } = running
    running.server = server
    const address = rule.type === 'dynamic' && rule.bindAddress === 'localhost' ? '127.0.0.1' : rule.bindAddress
    await listen(server, address, rule.bindPort)
    if (this.bySession.get(sessionId)?.get(rule.id) !== running) { server.close(); return }
    const bound = server.address()
    if (!bound || typeof bound === 'string') throw new Error('无法获取监听端口')
    running.boundPort = bound.port
  }
  async stop(sessionId: string, ruleId: string): Promise<TunnelStatus[]> {
    this.pending.get(sessionId)?.delete(ruleId)
    const map = this.bySession.get(sessionId)
    const running = map?.get(ruleId)
    if (!running) return this.status(sessionId)
    this.teardown(sessionId, running)
    map!.delete(ruleId)
    if (!map!.size) this.bySession.delete(sessionId)
    this.publish(sessionId)
    return this.status(sessionId)
  }
  private teardown(sessionId: string, running: Running) {
    try {
      running.server?.close()
    } catch {
      console.warn('Tunnel listener shutdown failed')
    }
    for (const socket of running.sockets) destroyEndpoint(socket)
    running.sockets.clear()
    if (running.rule.type === 'remote' && running.boundPort !== undefined) {
      void this.getConnection(sessionId)?.unforwardIn(running.rule.bindAddress, running.boundPort).catch(() => {})
    }
  }
  interrupt(sessionId: string) {
    const pending = this.pending.get(sessionId) ?? new Map<string,TunnelRule>()
    for (const { rule, state } of this.list(sessionId)) {
      if ((state === 'running' || state === 'starting') && (rule.autoReconnect ?? rule.autoStart)) pending.set(rule.id,rule)
    }
    this.stopAll(sessionId)
    if (pending.size) this.pending.set(sessionId,pending)
  }
  async restore(sessionId: string) {
    const pending = this.pending.get(sessionId)
    if (!pending) return
    for (const rule of pending.values()) {
      if (this.pending.get(sessionId) !== pending || !this.getConnection(sessionId)?.connected) return
      pending.delete(rule.id)
      await this.start(sessionId,rule).catch(() => {})
      const status = this.status(sessionId).find(item => item.ruleId === rule.id)
      if (status && status.state !== 'running') this.publish(sessionId)
    }
    if (this.pending.get(sessionId) === pending) this.pending.delete(sessionId)
  }
  stopAll(sessionId: string) {
    this.pending.delete(sessionId)
    this.getConnection(sessionId)?.setTcpConnectionHandler(undefined)
    const map = this.bySession.get(sessionId)
    if (!map) return
    for (const running of map.values()) this.teardown(sessionId, running)
    this.bySession.delete(sessionId)
    this.publish(sessionId)
  }
  /** Start rules marked autoStart. Never opens a listener for rules the user did not save with autoStart. */
  async autoStart(sessionId: string, host: Host) {
    const rules = (host.tunnels ?? []).filter(rule => rule.autoStart)
    for (const rule of rules) {
      if (!this.getConnection(sessionId)?.connected) break
      await this.start(sessionId, rule).catch(() => {})
    }
  }
}
