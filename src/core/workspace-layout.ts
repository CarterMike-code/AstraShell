import { leaves, type Pane } from './panes'

export interface LayoutTab {
  hostId: string
  path: string
  tabName?: string
  pinned?: boolean
}

export interface WorkspaceLayout {
  tabs: LayoutTab[]
  tree: Pane | null
  active: number
}

const MAX_TABS = 24

function validPath(path: unknown): path is string {
  // oxlint-disable-next-line no-control-regex -- Reject control characters in restored workspace paths.
  return typeof path === 'string' && path.length > 0 && path.length <= 2048 && !/[\x00-\x1f\x7f]/.test(path)
}

function validHostId(id: unknown): id is string {
  return typeof id === 'string' && /^[\w.-]{1,80}$/.test(id)
}

export function parseLayout(raw: unknown): WorkspaceLayout | undefined {
  if (!raw || typeof raw !== 'object') return
  const value = raw as Partial<WorkspaceLayout>
  if (!Array.isArray(value.tabs) || !value.tabs.length || value.tabs.length > MAX_TABS) return
  const tabs: LayoutTab[] = []
  for (const item of value.tabs) {
    if (!item || !validHostId(item.hostId) || !validPath(item.path)) return
    tabs.push({
      hostId: item.hostId,
      path: item.path,
      tabName: typeof item.tabName === 'string' ? item.tabName.slice(0, 40) : undefined,
      pinned: item.pinned === true,
    })
  }
  const active = Number.isInteger(value.active) ? Math.max(0, Math.min(tabs.length - 1, Number(value.active))) : 0
  const tree = parsePane(value.tree, tabs.length)
  return { tabs, tree, active }
}

function parsePane(node: unknown, count: number): Pane | null {
  if (node == null) return null
  if (typeof node === 'number' && Number.isInteger(node) && node >= 0 && node < count) return String(node)
  if (typeof node === 'string' && /^\d+$/.test(node) && Number(node) < count) return node
  if (!node || typeof node !== 'object') return null
  const value = node as { axis?: unknown; ratio?: unknown; first?: unknown; second?: unknown }
  if (value.axis !== 'horizontal' && value.axis !== 'vertical') return null
  const first = parsePane(value.first, count)
  const second = parsePane(value.second, count)
  if (first == null || second == null) return null
  const ratio = typeof value.ratio === 'number' && value.ratio >= 0.12 && value.ratio <= 0.88 ? value.ratio : 0.5
  return { axis: value.axis, ratio, first, second }
}

export function serializeLayout(tabs: LayoutTab[], tree: Pane | null, sessionIds: string[], activeId: string): WorkspaceLayout {
  const index = new Map(sessionIds.map((id, i) => [id, i]))
  const mapPane = (node: Pane | null): Pane | null => {
    if (!node) return null
    if (typeof node === 'string') {
      const at = index.get(node)
      return at === undefined ? null : String(at)
    }
    const first = mapPane(node.first)
    const second = mapPane(node.second)
    if (first == null || second == null) return first ?? second
    return { axis: node.axis, ratio: node.ratio, first, second }
  }
  const mapped = mapPane(tree)
  const used = mapped ? new Set(leaves(mapped).map(Number)) : new Set<number>()
  return {
    tabs: tabs.slice(0, MAX_TABS),
    tree: mapped && used.size >= 2 ? mapped : null,
    active: Math.max(0, sessionIds.indexOf(activeId)),
  }
}

export function remapTree(tree: Pane | null, sessionIds: string[]): Pane | null {
  if (!tree) return null
  if (typeof tree === 'string') return sessionIds[Number(tree)] ?? null
  const first = remapTree(tree.first, sessionIds)
  const second = remapTree(tree.second, sessionIds)
  if (!first || !second) return first ?? second
  return { axis: tree.axis, ratio: tree.ratio, first, second }
}
