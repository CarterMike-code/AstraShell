import type { LucideIcon } from 'lucide-react'
import type { Axis } from '../panes'
import type { Session } from '../session'
import type { AiApprovalRequest } from '../ai-types'
import type { ChatTurnItem, LlmProviderConfig } from '../llm-types'
import type { OpsRunbook } from '../ai-runbook'
import type { FileText, Host, Snippet } from '../types'
import { target } from '../shared'

export function sameLogin(a: Host, b: Host) {
  return a.id === b.id && a.user === b.user && target(a) === target(b)
}
export type DrawerPage = 'files' | 'transfers' | 'snippets' | 'tunnels' | 'services' | 'processes' | 'network'
export type InspectorTab = 'monitor' | 'ai'
export interface AiChatThread {
  id: string
  title: string
  hostName?: string
  createdAt: number
  updatedAt: number
  turns: ChatTurnItem[]
}
export type Sheet =
  | {type:'fleet'}
  | {type:'runbook'; initial?: OpsRunbook}
  | { type:'archive';session:Session;path:string }
  | { type: 'directory-sync'; session: Session; path: string }
  | { type: 'file-preview'; session: Session; path: string; mode:'text'|'hex'|'tail'|'image' }
  | {type:'import-hosts'}
  | { type: 'host'; host?: Host; group?: string; duplicate?: boolean }
  | { type: 'login'; host: Host; replace?: Session; splitFrom?:{id:string;axis:Axis}; initial?:{ticket?:string;remember:boolean;key:import('../types').KeyChoice|null} }
  | { type: 'settings'; page?: 'appearance' | 'terminal' | 'privacy' | 'extensions' | 'keys' | 'about' }
  | { type: 'palette' }
  | { type:'template'; command:string; names:string[]; insert:(value:string)=>void }
  | { type: 'snippet'; snippet?: Snippet }
  | { type: 'editor'; session: Session; path: string; original: FileText; draft?:string; location?: {line:number; column:number} }
  | { type: 'confirm'; title: string; message: string; confirm: string; action: () => unknown; danger?: boolean }
  | { type: 'prompt'; title: string; initial: string; placeholder: string; confirm: string; action: (value: string) => unknown }
  | { type: 'relay'; session: Session; path: string; size: number; compare?: boolean; same?:boolean }
  | { type: 'compare'; session: Session; path: string; size: number; other: Session; otherPath: string; local?:string }
  | { type: 'paste'; text: string; session: Session }
  | { type: 'shell-integration' }
  | { type: 'demo' }
  | { type: 'guide' }
  | { type: 'provider'; provider?: LlmProviderConfig; initialMode?: 'preset' | 'custom'; presetId?: string }
  | { type: 'ai-bridge' }
  | { type: 'ai-approval'; request: AiApprovalRequest }
  | { type: 'ai-context' }
export interface Option {
  label: string
  icon?: LucideIcon
  shortcut?: string
  active?: boolean
  disabled?: boolean
  danger?: boolean
  separate?: boolean
  run: () => unknown
}
export type Anchor = {x: number; y: number; right?: boolean}
export function below(element: Element, right = false): Anchor {
  const b = element.getBoundingClientRect()
  return { x: right ? b.right : b.left, y: b.bottom + 6, right }
}
export const isMac = window.astra?.platform === 'darwin' || (!window.astra && /Mac|iPhone|iPad/.test(navigator.platform))
export const mod = isMac ? '⌘' : 'Ctrl '
export const appMod = isMac ? '⌘' : 'Ctrl Shift '
export const web = !window.astra
