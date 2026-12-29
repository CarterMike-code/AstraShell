import type { AiApprovalRequest, AiAuditEntry, AiPolicy, AiStatus, LocalMcpClient, McpClientId, AiUiAction } from './ai-types'
import type { LlmCompletionRequest, LlmCompletionResponse, LlmProviderConfig } from './llm-types'

export type SystemKind = 'ubuntu' | 'debian' | 'rocky' | 'centos' | 'mac' | 'linux' | 'windows' | 'docker'
export type AuthMode = 'password' | 'key' | 'agent'
export type SshProxy =
  | { type: 'direct' }
  | { type: 'socks5' | 'http'; address: string; port: number; username?: string }
export type TunnelType = 'local' | 'remote' | 'dynamic'
export interface TunnelRule {
  id: string
  type: TunnelType
  /** Local listen address (local/dynamic) or remote bind address (remote). Loopback unless explicitly changed. */
  bindAddress: string
  bindPort: number
  /** Destination reached through the SSH server. Not used by dynamic (SOCKS5) tunnels. */
  targetAddress?: string
  targetPort?: number
  autoStart?: boolean
  autoReconnect?: boolean
}
export interface TunnelStatus {
  ruleId: string
  sessionId: string
  state: 'starting' | 'running' | 'stopped' | 'error'
  listen?: string
  error?: string
}
export interface Host {
  id: string
  name: string
  address: string
  user: string
  port: number
  group: string
  os: SystemKind
  auth: AuthMode
  /** Unspecified selects a matching local OpenSSH route, otherwise direct. */
  proxy?: SshProxy
  /** Saved host id of the jump host (1-3 hops). */
  jumpHostId?: string
  /** Port forwarding rules bound to this host. */
  tunnels?: TunnelRule[]
  terminalPalette?:string
  production?:boolean
  keepalive?:number
  keepaliveCount?:number
  timeout?:number
  compression?:boolean
  forwardAgent?:boolean
  encoding?:string
  startupCommand?:string
  env?:Record<string,string>
  tags?:string[]
  favorite?: boolean
  demo?: boolean
  /** OpenSSH Host alias this entry was imported from. */
  sshAlias?: string
}
export interface Credentials {
  ticket?:string
  forwardAgent?:boolean
  password?: string
  keyId?: string
  passphrase?: string
  /** Proxy password, used once for this connection only. Never saved. */
  proxyPassword?: string
  /** Per-hop credentials keyed by jump host id. Used once for this connection only. */
  jump?: Record<string, Credentials>
  /** Save the password (or hop passwords) to the OS-encrypted credential store after a successful login. */
  remember?: boolean
}
export interface Snippet { id: string; name: string; command: string }
export interface Preferences {
  theme: 'dark' | 'light' | 'system'
  locale?: import('./i18n').Locale
  minimizeToTray?: boolean
  quakeHotkey?: boolean
  fontSize: number
  cursor: 'block' | 'underline' | 'bar'
  cursorBlink: boolean
  copySelection: boolean
  rightPaste: boolean
  followTerminal: boolean
  wallpaper: number
  reducedMotion: boolean
  showOrb: boolean
  monitorSeconds: 0 | 2 | 5 | 10
  showDemo: boolean
  showHidden: boolean
  terminalTheme: string
  fontFamily: string
  fontCjk: string
  bgImage: string
  bgOpacity: number
  bgBlur: number
  outputRules?: import('./output-rules').OutputRule[]
  highlightKeywords?: boolean
  autoRecordLog?: boolean
  webgl?: boolean
  ligatures?: boolean
  scrollback?: number
  cursorCompletion?: boolean
  showCommandBar?: boolean
  inlineAi?: boolean
  confirmMultilinePaste?: boolean
  restoreLayout?: boolean
}
export interface Dimensions { cols: number; rows: number }
export type ConnectionState = 'connecting' | 'connected' | 'disconnected'
export interface DiskUsage { filesystem: string; total: number; used: number; mount: string }
export interface ProcessBrief { pid: number; user: string; rss: number; comm: string }
export interface NetInterfaceStats { rx: number; tx: number; rxTotal: number; txTotal: number }
export interface Metrics {
  time: number
  cpu: number
  cores: number
  cpuScope?:'cgroup'
  memory: number
  memoryTotal: number
  disk: number
  diskTotal: number
  rx: number
  tx: number
  /** Cumulative network bytes since boot (optional). */
  rxTotal?: number
  txTotal?: number
  /** Per-interface network stats (excluding loopback). */
  interfaces?: Record<string, NetInterfaceStats>
  /** Instantaneous disk I/O throughput in bytes/s (optional). */
  diskRead?: number
  diskWrite?: number
  /** Cumulative disk I/O bytes since boot (optional). */
  diskReadTotal?: number
  diskWriteTotal?: number
  uptime: number
  load: string
  os: string
  kernel: string
  latency: number
  /** All mounted filesystems (optional; older hosts may omit). */
  disks?: DiskUsage[]
  /** Top 10 processes by resident memory. */
  topMemory?: ProcessBrief[]
}
export interface RemoteEntry {
  name: string
  type: 'dir' | 'file' | 'link' | 'other'
  size: number
  mtime: number
  mode: number
  owner: string
  target?: string
  broken?: boolean
}
export interface Listing { path: string; files: RemoteEntry[] }
export interface FileWindow {
  offset: number
  size: number
  mtime: number
  bytes: Uint8Array
}
export interface ArchiveSummary {ticket:string;target:string;entries:{name:string;dir:boolean;size:number}[]}
export interface FileText { text: string; revision: string; encoding?: import('./encoding').TextEncoding; size?: number; mtime?: number }
export type FileAction =
  | { op: 'mkdir'; path: string }
  | { op: 'rename'; path: string; target: string }
  | { op: 'remove'; path: string; directory: boolean; recursive?: boolean; revision?: string }
  | { op: 'write'; path: string; text: string; revision?: string; overwrite?: boolean }
  | { op: 'chmod'; path: string; mode: number }

export type TransferState = 'running' | 'complete' | 'cancelled' | 'failed'
export interface Transfer {
  id: string
  sessionId: string
  host: string
  name: string
  path: string
  direction: 'up' | 'down' | 'relay'
  destinationId?: string
  destination?: string
  bytes: number
  total: number
  state: TransferState
  paused?: boolean
  error?: string
  started: number
  speed?: number
  retryable?: boolean
}
export type SyncDirection = 'up' | 'down' | 'both'
export interface SyncDiffSummary {
  ticket: string
  direction: SyncDirection
  downloads: string[]
  replacedLocal: string[]
  conflicts: string[]
  deletes?: string[]
  watchable?:string[]
  excluded: number
  localDir: string
  remoteDir: string
  added: string[]
  updated: string[]
  skipped: number
  totalBytes: number
}
export interface KnownHost { target: string; fingerprint: string; algorithm: string; date: number }
export interface KeyChoice { id:string; name:string }
export interface LocalShellOption { id: string; name: string; command: string }
export interface GeneratedKey { name: string; path: string; publicKey: string }
export interface ImportedHost {
  host:Host
  key?:KeyChoice
  warning?:string
  jumpChain?:string[]
  unrecognized?:string[]
  sourceAlias?:string
  status?:'new'|'changed'|'unchanged'
}
export interface KnownHostsImportSummary { imported:number; skipped:number; hashed:number; conflicts:number; unchanged:number }
export type Challenge =
  | { type:'passphrase'; target:string }
  | { type:'legacy-password'; target:string }
  | { type:'legacy-provider'; provider:string; url:string }
  | { type:'fingerprint'; host:KnownHost; previous?:KnownHost }
  | { type:'production-reconnect'; sessionId:string; hostName:string; target:string; fingerprint:string; runsStartup?:boolean }
  | { type:'keyboard'; target:string; title:string; instructions:string; prompts:{prompt:string;echo:boolean}[] }
  | { type:'sftp-guard'; target:string; kind:'recursive'|'shared'; path:string; count?:number }
  | { type:'conflict'; path:string; directory:boolean; canReplace:boolean }
export type ChallengeRequest = Challenge & { id:string }
export type ReconnectReview = Extract<ChallengeRequest, { type: 'production-reconnect' }>
export type DialogChallenge = Exclude<ChallengeRequest, ReconnectReview>
export type ChallengeAnswer = boolean | string[] | {action:'skip'|'overwrite'|'both';all:boolean} | null
export type AiBridgeRequest =
  | { requestId:string;kind:'connect_host';hostId:string }
  | { requestId: string; kind: 'hosts' }
  | { requestId: string; kind: 'sessions' }
  | { requestId: string; kind: 'screen'; sessionId: string; lines: number }
  | { requestId: string; kind: 'ui_action'; action: AiUiAction }

export type DesktopEvent =
  | {kind:'challenge';request:ChallengeRequest}
  | {kind:'challenge-end';id:string}
  | {kind:'auth-saved';sessionId:string}
  | {kind:'storage-warning';message:string}
  | {kind:'ai-approval-end';id:string}
  | { kind:'watch-state';sessionId:string;count:number;message:string }
  | { kind:'log-ended'; sessionId:string; failed:boolean }
  | { kind: 'output'; sessionId: string; data: Uint8Array }
  | { kind: 'closed'; sessionId: string; reason: string; code?: import('./ipc-errors').IpcErrorCode; hop?: string }
  | { kind: 'reconnecting'; sessionId: string; attempt: number; delayMs: number; reason?: string; hop?: string }
  | { kind: 'reconnected'; sessionId: string }
  | { kind: 'power-resume' }
  | { kind: 'watch-resumed'; sessionId: string; count: number }
  | { kind: 'tunnels'; sessionId: string; tunnels: TunnelStatus[] }
  | { kind: 'transfer'; transfer: Transfer }
  | { kind: 'maximize'; maximized: boolean }
  | { kind: 'request-close' }
  | { kind: 'ai-status'; status: AiStatus }
  | { kind: 'ai-audit'; entry: AiAuditEntry }
  | { kind: 'ai-approval'; request: AiApprovalRequest }
  | { kind: 'ai-backup'; backup: import('./file-backups').UndoRecordSummary }
  | { kind: 'ai-bridge-request'; request: AiBridgeRequest }
  | { kind: 'update-progress'; progress: import('./update-check').UpdateDownloadProgress }

export type LockState={locked:boolean;enabled:boolean;minutes:number;broken:boolean}
export interface DesktopAPI {
  lockStatus?():Promise<LockState>
  setLock?(current:string,next:string,minutes:number):Promise<boolean>
  lockNow?():void
  unlock?(password:string):Promise<boolean>
  onLock?(fn:(state:LockState)=>void):()=>void
  fonts?():Promise<string[]>
  platform: string
  writeClipboardText(text: string): Promise<void>
  resolveSshRoute(host: Host): Promise<SshProxy>
  probeSsh(host: Host): Promise<{ fingerprint: string; verified: boolean; elapsedMs: number }>
  answerChallenge(id:string,answer:ChallengeAnswer):void
  listKeys():Promise<KeyChoice[]>
  generateKey?(opts: { name: string; comment?: string; passphrase?: string; algorithm?:'rsa'|'ed25519'|'ecdsa'; bits?:number }): Promise<GeneratedKey>
  readPublicKey?(keyName: string): Promise<string>
  localShells?(): Promise<LocalShellOption[]>
  localShellOpen?(sessionId: string, shellId: string, size?:Dimensions): Promise<void>
  localShellResize?(sessionId:string,size:Dimensions):void
  localShellAck?(sessionId:string,bytes:number):void
  localShellInput?(sessionId: string, data: string): void
  localShellClose?(sessionId: string): void
  hasSavedKey(host:Host):Promise<boolean>
  rememberKey(host:Host,keyId:string):Promise<void>
  forgetKey(hostId:string):Promise<void>
  agentAvailable():Promise<boolean>
  scanSshConfig():Promise<ImportedHost[]>
  importKnownHosts?():Promise<KnownHostsImportSummary>
  retryNow?(sessionId:string):void
  readClipboardText():Promise<string>
  openHttp(url:string):Promise<void>
  checkUpdate?():Promise<import('./update-check').ReleaseNotice|null>
  checkUpdateNow?():Promise<import('./update-check').UpdateCheckResult>
  downloadUpdate?(version:string):Promise<import('./update-check').DownloadedUpdate>
  cancelUpdateDownload?():Promise<boolean>
  installUpdate?(version:string):Promise<import('./update-check').UpdateInstallResult>
  revealUpdate?(version:string):Promise<boolean>
  chooseKey(): Promise<{ id: string; name: string } | null>
  releaseKey(id: string): void
  stageLogin?(ticket:string,host:Host,credentials:Credentials):void
  discardLogin?(ticket:string):void
  connect(sessionId: string, host: Host, auth: Credentials, dimensions: Dimensions, chain?: Host[], mode?: 'reconnect'): Promise<void>
  disconnect(sessionId: string): void
  startTunnel(sessionId: string, rule: TunnelRule): Promise<TunnelStatus[]>
  stopTunnel(sessionId: string, ruleId: string): Promise<TunnelStatus[]>
  tunnels(sessionId: string): Promise<TunnelStatus[]>
  input(sessionId: string, data: string): void
  exec(sessionId: string, command: string, timeoutMs?: number): Promise<{ stdout: string; stderr: string; exitCode: number | null; durationMs: number }>
  ack(sessionId: string, size: number): void
  resize(sessionId: string, size: Dimensions): void
  metrics(sessionId: string): Promise<Metrics>
  list(sessionId: string, path: string): Promise<Listing>
  resolveLink(sessionId: string, path: string): Promise<{type:'file'|'dir';path:string}>
  fileWindow(sessionId: string, path: string, offset: number | 'end', length: number): Promise<FileWindow>
  read(sessionId: string, path: string, encoding?: import('./encoding').TextEncoding): Promise<FileText>
  change(sessionId: string, action: FileAction): Promise<void>
  upload(sessionId: string, directory: string): Promise<void>
  uploadDirectory?(sessionId: string, directory: string): Promise<void>
  previewArchive?(id:string,path:string):Promise<ArchiveSummary>
  extractArchive?(id:string,ticket:string):Promise<void>
  discoverModels?():Promise<{name:string;baseUrl:string;models:string[]}[]>
  startLog?(id:string,format:import('./session-log').LogFormat,size:Dimensions):Promise<boolean>
  stopLog?(id:string):Promise<boolean>
  saveSessionLog?(defaultName: string, content: string): Promise<string | null>
  webdavSync?(req: { method: 'GET' | 'PUT'; url: string; username?: string; password?: string; body?: string }): Promise<{ ok: boolean; status: number; text: string }>
  uploadPaths(sessionId: string, directory: string, paths: string[]): Promise<void>
  pathForFile(file: File): string
  download(sessionId: string, path: string): Promise<void>
  relay(from: string, sourcePath: string, to: string, destPath: string): Promise<void>
  setTransferSpeedLimit?(bytesPerSec: number): Promise<number>
  pickSyncDir?(sessionId: string, remoteDir: string, direction: SyncDirection, excludes: string[], allowDelete?: boolean): Promise<SyncDiffSummary | null>
  prepareDrag?(id:string,path:string):Promise<{key:string;name:string}>
  beginDrag?(id:string,key:string):Promise<void>
  watchText?(id:string,path:string):Promise<boolean>
  stopWatch?(id:string):Promise<void>
  runSyncDir?(sessionId: string, ticket: string, watch?: boolean, confirmDelete?: boolean): Promise<{ uploaded: number; downloaded: number; skipped: number; deleted?: number }>
  newWindow?(): Promise<number>
  setLocale?(locale: import('./i18n').Locale): Promise<void>
  setMinimizeToTray?(enabled: boolean): Promise<boolean>
  setQuakeHotkey?(enabled: boolean): Promise<boolean>
  pauseTransfer(id: string, paused: boolean): void
  cancelTransfer(id: string): void
  pauseAllTransfers?(paused: boolean): void
  cancelAllTransfers?(): void
  retryTransfer?(id: string): Promise<void>
  knownHosts(): Promise<KnownHost[]>
  forgetHost(target: string, algorithm?: string): Promise<void>
  hasSavedPasswords(hostIds: string[], hosts: Host[]): Promise<Record<string, boolean>>
  forgetSavedPassword(hostId: string): Promise<void>
  aiProbe():Promise<{count:number;ms:number}>
  detectClients():Promise<LocalMcpClient[]>
  writeClients(ids:McpClientId[]):Promise<string[]>
  downloadMany(sessionId:string,paths:string[]):Promise<void>
  aiStatus(): Promise<AiStatus>
  aiSetEnabled(enabled: boolean, port?: number): Promise<AiStatus>
  aiUpdatePolicy(patch: Partial<AiPolicy>): Promise<AiStatus>
  aiRotateToken(): Promise<AiStatus>
  aiAudit(): Promise<AiAuditEntry[]>
  aiClearAudit(): Promise<void>
  aiRecordAudit?(entry: { tool: string; summary: string; status: 'ok' | 'denied' | 'error'; durationMs?: number; sessionId?: string; undoReason?: string }): Promise<AiAuditEntry>
  aiFileAction?(sessionId: string, action: FileAction): Promise<{ ok: boolean; undoId?: string; auditId?: string; trashPath?: string }>
  aiApprove(id: string, approved: boolean): void
  aiRestoreBackup?(id: string, sessionId?: string): Promise<import('./file-backups').UndoRecordSummary | void>
  aiVerifyUndo?(id: string, sessionId?: string): Promise<import('./file-backups').UndoRecordSummary>
  aiPurgeTrash?(id: string, sessionId?: string): Promise<import('./file-backups').UndoRecordSummary>
  aiUndoSummary?(): Promise<import('./file-backups').UndoStoreSummary>
  aiUndoRetentionPreview?(patch: Partial<import('./file-backups').UndoRetentionPolicy>): Promise<import('./file-backups').UndoRetentionPreview>
  aiUndoRetention?(patch: Partial<import('./file-backups').UndoRetentionPolicy>): Promise<{ summary: import('./file-backups').UndoStoreSummary; cleanup: import('./file-backups').UndoCleanupResult }>
  aiUndoCleanup?(): Promise<{ summary: import('./file-backups').UndoStoreSummary; cleanup: import('./file-backups').UndoCleanupResult }>
  aiBackups?(): Promise<import('./file-backups').UndoRecordSummary[]>
  aiReplyBridge(requestId: string, payload: { ok: boolean; data?: unknown; error?: string }): void
  llmHasKeys(ids: string[]): Promise<Record<string, boolean>>
  llmSetKey(providerId: string, apiKey: string, baseUrl:string): Promise<boolean>
  llmRemoveKey(providerId: string): Promise<void>
  llmFetchModels(provider: Pick<LlmProviderConfig, 'id' | 'protocol' | 'baseUrl'>, inlineKey?: string): Promise<string[]>
  llmReadText(sessionId:string,path:string):Promise<string>
  llmEditPreview(sessionId:string,call:import('./llm-types').AgentToolCall):Promise<import('./ai-edits').EditPreview>
  llmEditAction(sessionId:string,key:string,action:'discard'|'commit'|'undo'):Promise<import('./ai-edits').EditCommitResult | void>
  llmComplete(req: LlmCompletionRequest, requestId: string, preview?: (text:string)=>void): Promise<LlmCompletionResponse>
  llmCancel(requestId: string): void
  control(action: 'minimize' | 'maximize' | 'close' | 'confirm-close'): void
  onEvent(handler: (ev: DesktopEvent) => void): () => void
}
declare global {
  interface Window { astra?: DesktopAPI }
}
