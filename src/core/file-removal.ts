import type { FileAction } from './types'
import { uiText } from './ui-text'

type Removal = Extract<FileAction, { op: 'remove' }>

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
