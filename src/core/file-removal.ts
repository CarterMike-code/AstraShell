import type { FileAction } from './types'
import { uiText } from './ui-text'

type Removal = Extract<FileAction, { op: 'remove' }>

export const REMOTE_TRASH_DIR = '.astrashell-trash'

/** Reject any path targeting or residing inside the remote trash isolation directory. */
export function isRemoteTrashPath(path: string, trashRoot?: string): boolean {
  if (typeof path !== 'string' || !path) return false
  if (trashRoot && (path === trashRoot || path.startsWith(trashRoot + '/'))) return true
  return /(?:^|\/)\.astrashell-trash(?:\/|$)/i.test(path)
}

// MCP and the built-in assistant must preview exactly the scope they execute.
export function removalAction(path: string, args: Record<string, unknown>): Removal {
  const directory = args.directory === true
  return { op: 'remove', path, directory, recursive: directory && args.recursive === true }
}

export function removalPreview(action: Removal) {
  return {
    detail: (action.recursive ? 'remove recursive=true ' : 'remove ') + action.path,
    reason: uiText(action.recursive ? 'sftp.confirmRecursiveRemoval' : 'sftp.confirmRemoval', action.path),
  }
}
