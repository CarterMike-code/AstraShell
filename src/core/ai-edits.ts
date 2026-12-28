import { uiText } from './ui-text'
import { createTwoFilesPatch } from 'diff'
import { errorMessage, id, paths, TEXT_LIMIT, validName } from './shared'
import { isRemoteTrashPath } from './file-removal'
import { redactForChat, sensitiveFile } from './privacy'
import type { AgentToolCall } from './llm-types'
import type { FileAction, FileText } from './types'
import type { Session } from './session'

export interface EditPreview { id:string; path:string; patch:string; created:boolean }
export interface EditCommitResult { path: string; created: boolean; revision: string; undoId?: string; auditId?: string }
export interface EditStorage {
  read(path:string):Promise<FileText | undefined>
  change(action:FileAction):Promise<void>
  trashRemove?(path:string):Promise<void>
}
interface Draft {path:string; before?:FileText; after:string}
type Snapshot = Pick<Draft,'before'|'path'> & { revision:string }
const stale = () => new Error(uiText('edits.thisSnapshotExpiredOrBelongsToAnother'))
const conflicts = () => new Error(uiText('edits.fileChangedDuringApprovalOtherEditsWere'))
// oxlint-disable-next-line no-control-regex -- Check for non-printing bytes that can hide changes in a diff.
const unsafe = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/
const validateText = (text:unknown, token:string) => {
  if (typeof text !== 'string' || unsafe.test(text) || /\r(?!\n)/.test(text)) throw new Error(uiText('edits.onlySafelyPreviewableUtf8TextIs'))
  if (new TextEncoder().encode(text).length > TEXT_LIMIT) throw new Error(uiText('edits.aiEditsAreLimitedTo1Mb'))
  if (redactForChat(text,token) !== text) throw new Error(uiText('edits.potentialSensitiveContentReviewManuallyInA'))
  return text
}

export function aiFilePath(path:unknown) {
  if (typeof path !== 'string' || !path.startsWith('/') || paths.normalize(path)!==path || path.includes('\\') ||
      unsafe.test(path) || !validName(paths.basename(path)) || sensitiveFile(path) || isRemoteTrashPath(path) ||
      /(?:^|\/)(?:\.ssh|\.gnupg|\.aws|\.kube|\.docker)(?:\/|$)/i.test(path)) throw new Error(uiText('edits.blockedAnInvalidOrSensitiveFilePath'))
  return path
}

/** Each SFTP channel has an independent store. No originals, drafts or
 * snapshots are persisted, logged, or returned as model tool results. */
export class AssistantEditStore {
  private pending = new Map<string,Draft>()
  private saved = new Map<string,Snapshot>()
  constructor(private storage:EditStorage) {}

  async preview(call:AgentToolCall, token=''):Promise<EditPreview> {
    if (!['write_file','edit_file'].includes(call.name)) throw new Error(uiText('edits.invalidEditRequest'))
    const args=call.arguments
    const path=aiFilePath(args.path)
    const before=await this.storage.read(path)
    if (before && !before.revision) throw conflicts()
    const original=validateText(before?.text ?? '',token)
    let after:string
    if (call.name==='edit_file') {
      if (!before) throw new Error(uiText('edits.partialEditsRequireAnExistingFile'))
      const search=validateText(args.old_text,token)
      const replacement=validateText(args.new_text,token)
      const at=original.indexOf(search)
      if (!search || at<0 || original.lastIndexOf(search)!==at) throw new Error(uiText('edits.expectedASingleExactMatchReadAgain'))
      after=validateText(original.slice(0,at)+replacement+original.slice(at+search.length),token)
    } else after=validateText(args.text,token)
    if (before && original===after) throw new Error(uiText('edits.noChangesSkipped'))
    const patch=createTwoFilesPatch(before ? path : '/dev/null', path, original, after, '', '', {context:3, timeout:150, maxEditLength:4000})
    if (!patch || patch.length > 96_000 || patch.split('\n').length > 2000) throw new Error(uiText('edits.theDiffExceedsThePreviewLimitMake'))
    const key=id()
    if (this.pending.size>=4) this.pending.delete(this.pending.keys().next().value!)
    this.pending.set(key,{path,before,after})
    return {id:key, path, patch, created:!before}
  }

  peekPending(key:string) {
    const change=this.pending.get(key)
    if (!change) return undefined
    return { path: change.path, created: !change.before, beforeRevision: change.before?.revision }
  }

  discard(key:string) { this.pending.delete(key) }

  async commit(key:string): Promise<EditCommitResult> {
    const change=this.pending.get(key)
    if (!change) throw stale()
    this.pending.delete(key)
    const {path,before,after}=change
    if ((await this.storage.read(path))?.revision !== before?.revision) throw conflicts()
    await this.storage.change({op:'write',path,revision:before?.revision,text:after})
    // The server validates the original revision again during publication.
    const current=await this.storage.read(path)
    if (!current || current.text!==after || !current.revision) throw new Error(uiText('edits.writeRequestedButTheFinalVersionCould'))
    if (this.saved.size>=8) this.saved.delete(this.saved.keys().next().value!)
    this.saved.set(key,{path,before,revision:current.revision})
    return { path, created: !before, revision: current.revision }
  }

  peekSaved(key:string) {
    const saved=this.saved.get(key)
    if (!saved) return undefined
    return { path: saved.path, created: !saved.before, revision: saved.revision }
  }

  async undo(key:string) {
    const saved=this.saved.get(key)
    if (!saved) throw stale()
    const {path,revision,before}=saved
    if ((await this.storage.read(path))?.revision !== revision) throw conflicts()
    if (this.saved.get(key)!==saved) throw stale()
    this.saved.delete(key)
    if (before) await this.storage.change({op:'write',path,revision,text:before.text})
    else if (this.storage.trashRemove) await this.storage.trashRemove(path)
    else await this.storage.change({op:'remove',path,directory:false,revision})
    const check=await this.storage.read(path)
    if (check?.text!==before?.text) throw new Error(uiText('edits.couldNotVerifyRollbackCheckManually'))
  }
}

const localStores = new WeakMap<Session,AssistantEditStore>()
export function sessionEdits(s:Session) {
  if (!s.demo && typeof window!=='undefined') {
    const api=window.astra
    if (!api) throw new Error(uiText('edits.desktopEditingChannelUnavailable'))
    return {
      preview:(call:AgentToolCall)=>api.llmEditPreview(s.id,call),
      discard:(key:string)=>api.llmEditAction(s.id,key,'discard'),
      commit:async(key:string)=>{
        const res = await api.llmEditAction(s.id,key,'commit')
        await s.refresh()
        return res as EditCommitResult | undefined
      },
      undo:async(key:string)=>{await api.llmEditAction(s.id,key,'undo');await s.refresh()},
    }
  }
  let local=localStores.get(s)
  if(!local) {
    local=new AssistantEditStore({
      read:async path=>{
        try{return await s.read(path)}
        catch(e){
          if (/^(文件或目录不存在|missing)$/.test(errorMessage(e))) return undefined
          throw e
        }
      },
      change:action=>s.change(action),
    })
    localStores.set(s,local)
  }
  return local
}

export interface FsUndoEntry {
  key: string
  sessionId: string
  op: 'mkdir' | 'rename' | 'chmod'
  path: string
  target?: string
  previousMode?: number
}

/** In-memory bounded undo stack (max 8 entries) for granular AI SFTP operations. */
export class FsUndoStore {
  private items = new Map<string, FsUndoEntry>()

  record(entry: Omit<FsUndoEntry, 'key'>): FsUndoEntry {
    const key = id()
    const full: FsUndoEntry = { ...entry, key }
    if (this.items.size >= 8) this.items.delete(this.items.keys().next().value!)
    this.items.set(key, full)
    return full
  }

  get(key: string): FsUndoEntry | undefined {
    return this.items.get(key)
  }

  async undo(key: string, change: (action: FileAction) => Promise<void>): Promise<string> {
    const entry = this.items.get(key)
    if (!entry) throw stale()
    this.items.delete(key)
    if (entry.op === 'mkdir') {
      await change({ op: 'remove', path: entry.path, directory: true, recursive: false })
      return uiText('edits.undidDirectoryCreationP0', entry.path)
    }
    if (entry.op === 'rename') {
      if (!entry.target) throw stale()
      await change({ op: 'rename', path: entry.target, target: entry.path })
      return uiText('edits.undidRenameP0P1', entry.target, entry.path)
    }
    if (entry.op === 'chmod') {
      if (entry.previousMode === undefined) throw stale()
      await change({ op: 'chmod', path: entry.path, mode: entry.previousMode })
      return uiText('edits.restoredPermissionsP0P1', entry.path, entry.previousMode.toString(8).padStart(3, '0'))
    }
    throw stale()
  }
}

const fsUndoStores = new WeakMap<Session, FsUndoStore>()
export function sessionFsUndos(s: Session): FsUndoStore {
  let store = fsUndoStores.get(s)
  if (!store) {
    store = new FsUndoStore()
    fsUndoStores.set(s, store)
  }
  return store
}
