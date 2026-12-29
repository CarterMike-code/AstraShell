import { uiText } from './ui-text'
export interface AiPolicy {
  /** Allow non-interactive SSH exec commands (POST /v1/sessions/:id/exec). */
  allowExec: boolean
  /** Allow typing into interactive terminal tabs (POST /v1/sessions/:id/send). */
  allowTerminalInput: boolean
  /** Allow creating, modifying, renaming, or deleting remote files. */
  allowFileWrite: boolean
  /** Allow switching tabs, panels, theme, and displaying toasts. */
  allowUiControl: boolean
  /** Pause and ask the human user before running dangerous commands. */
  requireConfirmDangerous: boolean
}

export const defaultAiPolicy: AiPolicy = {
  allowExec: false,
  allowTerminalInput: false,
  allowFileWrite: false,
  allowUiControl: false,
  requireConfirmDangerous: true,
}

export interface AiStatus {
  enabled: boolean
  running: boolean
  port: number
  endpoint: string
  token: string
  configPath: string
  mcpScriptPath: string
  policy: AiPolicy
  error?: string
  connectedClients: number
  demo?: boolean
}

export type AiAuditStatus = 'ok' | 'denied' | 'pending' | 'error' | 'cancelled'
export type AiAuditSource = 'user' | 'ai' | 'mcp'
export type AiRiskLevel = 'safe' | 'caution' | 'danger'
export type ApprovalRecoverability = 'snapshot' | 'trash' | 'irreversible'

export interface AiAuditEntry {
  id: string
  time: number
  method: string
  path: string
  tool: string
  summary: string
  sessionId?: string
  hostId?: string
  hostName?: string
  source?: AiAuditSource
  status: AiAuditStatus
  durationMs?: number
  detail?: string
  backupId?: string
  undoKind?: import('./file-backups').UndoKind
  undoReason?: string
  relatedAuditId?: string
  targetPath?: string
}

export interface AiApprovalRequest {
  id: string
  sessionId: string
  hostName: string
  hostUser?: string
  hostAddress?: string
  production?: boolean
  tool: string
  command: string
  reason: string
  risk?: AiRiskLevel
  source?: AiAuditSource
  clientName?: string
  recoverability?: ApprovalRecoverability
  createdAt: number
}

export interface AiContextSnapshot {
  time: number
  model: string
  hostName?: string
  messages: Array<{ role: string; content: string; attachments?: string[] }>
}

export interface AiSessionSummary {
  id: string
  hostId: string
  hostName: string
  address: string
  port: number
  user: string
  os: string
  state: 'connecting' | 'connected' | 'disconnected'
  path: string
  active: boolean
  demo: boolean
  production?: boolean
  cols: number
  rows: number
  latency?: number
  cpu?: number
  memoryPercent?: number
}

export interface AiUiAction {
  action: 'activate_session' | 'switch_drawer' | 'toggle_split' | 'toggle_monitor' | 'set_theme' | 'notify' | 'navigate_dir'
  sessionId?: string
  drawer?: 'files' | 'transfers' | 'snippets' | 'ai' | 'tunnels' | 'services' | 'processes' | 'network'
  theme?: 'dark' | 'light' | 'system'
  message?: string
  path?: string
}

export function buildMcpConfigJson(endpoint: string, token: string, scriptPath: string) {
  if (!/^(?:[a-z]:[\\/]|\/|\\\\)/i.test(scriptPath)) throw new Error(uiText('ai.copyTheStdioConfigurationInTheDesktop'))
  return JSON.stringify(
    {
      mcpServers: {
        astrashell: {
          command: 'node',
          args: [scriptPath],
          env: {
            ASTRASHELL_API_URL: endpoint || 'http://127.0.0.1:17823',
            ASTRASHELL_API_TOKEN: token || uiText('ai.generatedAfterEnablingTheApiInThe'),
          },
        },
      },
    },
    null,
    2,
  )
}


export type McpClientId='cursor'|'claude'|'codex'
export interface LocalMcpClient {id:McpClientId; name:string; path:string; exists:boolean; installed:boolean}
export type McpFormat=McpClientId|'windsurf'|'cline'|'http'|'command'|'curl'
export function mcpSnippet(format:McpFormat, state:Pick<AiStatus,'endpoint'|'token'|'mcpScriptPath'>){
  const {endpoint,token,mcpScriptPath}=state
  const url=endpoint+'/mcp'
  const headers={Authorization:'Bearer '+token}
  switch(format){
    case 'http':return url+'\nAuthorization: '+headers.Authorization
    case 'command':return `claude mcp add --transport http astrashell ${url} --header "Authorization: ${headers.Authorization}"`
    case 'codex':return `[mcp_servers.astrashell]\nurl = ${JSON.stringify(url)}\nhttp_headers = { Authorization = ${JSON.stringify(headers.Authorization)} }`
    case 'claude':return buildMcpConfigJson(endpoint,token,mcpScriptPath)
    case 'curl':return buildCurlExamples(endpoint,token)
    default:{
      const entry=format==='windsurf'?{serverUrl:url,headers}:format==='cline'?{type:'streamableHttp',url,headers}:{url,headers}
      return JSON.stringify({mcpServers:{astrashell:entry}},null,2)
    }
  }
}
export function buildCurlExamples(endpoint:string,token:string){
  return ['status','sessions','openapi.json'].map(path=>`curl.exe -H "Authorization: Bearer ${token}" "${endpoint}/v1/${path}"`).join('\n')
}
