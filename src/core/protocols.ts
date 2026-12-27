import { uiText } from './ui-text'
// Multi-protocol configuration modeling and strict validation.
// Native RDP/Serial/VNC transports require explicit native helper approval and are
// intentionally isolated behind capability checks rather than bundling unapproved .node binaries.

import { validAddress } from './shared'

export type ProtocolKind = 'ssh' | 'telnet' | 'serial' | 'rdp' | 'vnc'

export interface ProtocolCapability {
  kind: ProtocolKind
  label: string
  defaultPort?: number
  encrypted: boolean
  runtimeAvailable: boolean
  securityNote: string
}

export const PROTOCOL_CAPABILITIES: Record<ProtocolKind, ProtocolCapability> = {
  ssh: {
    kind: 'ssh',
    label: 'SSH / SFTP',
    defaultPort: 22,
    encrypted: true,
    runtimeAvailable: true,
    get securityNote() { return uiText('端到端加密，支持主机指纹校验与安全存储凭据') },
  },
  telnet: {
    kind: 'telnet',
    label: 'Telnet',
    defaultPort: 23,
    encrypted: false,
    runtimeAvailable: false,
    get securityNote() { return uiText('明文协议：仅建议经 SSH 隧道或受信任隔离回环使用') },
  },
  serial: {
    kind: 'serial',
    label: 'Serial / COM',
    encrypted: false,
    runtimeAvailable: false,
    get securityNote() { return uiText('本地串口调试（需经明确授权的原生串口驱动，未内置未签名 .node 模块）') },
  },
  rdp: {
    kind: 'rdp',
    label: 'Windows RDP',
    defaultPort: 3389,
    encrypted: true,
    runtimeAvailable: false,
    get securityNote() { return uiText('远程桌面协议（需经明确授权的原生 RDP helper，未内置未签名原生二进制）') },
  },
  vnc: {
    kind: 'vnc',
    label: 'VNC / RFB',
    defaultPort: 5900,
    encrypted: false,
    runtimeAvailable: false,
    get securityNote() { return uiText('建议通过 SSH 本地转发加密隧道访问') },
  },
}

export interface SerialParams {
  device: string
  baudRate: number
  dataBits: 7 | 8
  parity: 'none' | 'even' | 'odd'
  stopBits: 1 | 2
}

export interface ProtocolEndpoint {
  protocol: ProtocolKind
  address?: string
  port?: number
  serial?: SerialParams
  viaSshTunnel?: boolean
}

const VALID_BAUD = new Set([9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600])

export function validateProtocolEndpoint(ep: ProtocolEndpoint): { ok: boolean; warning?: string; error?: string } {
  const cap = PROTOCOL_CAPABILITIES[ep.protocol]
  if (!cap) return { ok: false, error: uiText('不支持的协议类型') }
  if (ep.protocol === 'serial') {
    const s = ep.serial
    if (!s || !/^(?:COM[1-9]\d{0,2}|\/dev\/tty[\w.-]{1,48})$/i.test(s.device)) {
      return { ok: false, error: uiText('串口设备名无效（如 COM3 或 /dev/ttyUSB0）') }
    }
    if (!VALID_BAUD.has(s.baudRate)) return { ok: false, error: uiText('不支持的波特率') }
    if (![7, 8].includes(s.dataBits) || !['none', 'even', 'odd'].includes(s.parity) || ![1, 2].includes(s.stopBits)) {
      return { ok: false, error: uiText('串口帧参数无效') }
    }
    return { ok: true, warning: cap.securityNote }
  }
  if (!ep.address || !validAddress(ep.address)) return { ok: false, error: uiText('主机地址无效') }
  const port = ep.port ?? cap.defaultPort ?? 0
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: uiText('端口必须为 1–65535') }
  const loopback = ep.address === '127.0.0.1' || ep.address === '::1' || ep.address.toLowerCase() === 'localhost'
  if (!cap.encrypted && !loopback && !ep.viaSshTunnel) {
    return { ok: true, warning: cap.securityNote }
  }
  return { ok: true }
}
