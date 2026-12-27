import { id } from './shared'

export interface FileBackup {
  id: string
  sessionId: string
  hostName: string
  path: string
  created: boolean
  beforeText?: string
  revision?: string
  time: number
  source: 'ai' | 'mcp'
}

const MAX_BACKUPS = 16

/** In-memory snapshots taken immediately before AI/MCP mutates a remote file. */
export class FileBackupStore {
  private items: FileBackup[] = []

  list() {
    return this.items.map(item => ({ ...item }))
  }

  get(backupId: string) {
    const item = this.items.find(entry => entry.id === backupId)
    return item ? { ...item } : undefined
  }

  capture(input: Omit<FileBackup, 'id' | 'time'> & { id?: string; time?: number }) {
    const backup: FileBackup = {
      ...input,
      id: input.id || id(),
      time: input.time ?? Date.now(),
    }
    this.items = [backup, ...this.items.filter(item => item.id !== backup.id)].slice(0, MAX_BACKUPS)
    return { ...backup }
  }

  remove(backupId: string) {
    this.items = this.items.filter(item => item.id !== backupId)
  }

  clear() {
    this.items = []
  }
}

export function backupLabel(backup: FileBackup) {
  return backup.hostName + ' · ' + backup.path
}
