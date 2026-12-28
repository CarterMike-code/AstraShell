import { createHash, randomUUID } from 'node:crypto'
import type { SFTPWrapper, Stats, FileEntryWithStats } from 'ssh2'
import type { FileAction, FileWindow, FileText, Listing, RemoteEntry } from '../src/core/types'
import { TEXT_LIMIT, paths, validName } from '../src/core/shared'
import { uiText } from '../src/core/ui-text'
import { decodeBuffer, isValidEncoding, type TextEncoding } from '../src/core/encoding'

export interface FileCheck { kind: 'recursive' | 'shared'; path: string; count?: number }
type Result<T> = (err: Error | undefined | null, data: T) => void
export function sftpCall<T = void>(run: (finish: Result<T>) => void) {
  return new Promise<T>((resolve, reject) => run((err, data) => err ? reject(err) : resolve(data)))
}
export function assertPath(path: string, file = false) {
  if (typeof path !== 'string' || !path.length || path.length > 8192 ||
    // oxlint-disable-next-line no-control-regex -- Reject C0 and DEL in remote paths.
    !path.startsWith('/') || path !== paths.normalize(path) || /[\x00-\x1f\x7f]/.test(path) ||
    (file && !validName(paths.basename(path)))) throw new Error('无效的远程路径')
}
export function tempPath(path: string) { return paths.join(paths.parent(path), '.astra-' + randomUUID() + '.part') }
// Accept only the standard Unix long listing prefix. Other servers still show the UID.
export function listingOwner(value: string | undefined, uid?: number) {
  const fields = typeof value === 'string' && /^[-bcdlps][rwxstST-]{9}[+@.]?\s+\d+\s+([\w@.-]{1,64})\s+([\w@.-]{1,64})\s+\d+\s/.exec(value)
  return fields ? fields[1] + ':' + fields[2] : String(uid ?? '—')
}
export function listingLinkTarget(longname: string | undefined, name: string) {
  if (typeof longname !== 'string') return
  const marker = ' -> '
  const at = longname.lastIndexOf(marker)
  if (at < 0) return
  const target = longname.slice(at + marker.length).trim()
  // oxlint-disable-next-line no-control-regex -- Do not follow a link target containing control bytes.
  if (!target || target.length > 4096 || /[\x00-\x1f\x7f]/.test(target)) return
  if (!longname.includes(name)) return
  return target
}
export class RemoteFiles {
  constructor(readonly sftp: SFTPWrapper, private approve?: (check: FileCheck) => Promise<boolean>) {}
  async resolveLink(path: string): Promise<{type:'file'|'dir';path:string}> {
    if (!(await this.stat(path)).isSymbolicLink()) throw new Error('符号链接已变化，请刷新目录')
    const resolved = await sftpCall<string>(done => this.sftp.realpath(path, done))
    assertPath(resolved)
    const target = await sftpCall<Stats>(done => this.sftp.lstat(resolved,done))
    if (!target.isDirectory() && !target.isFile()) throw new Error('只允许打开指向普通文件或目录的链接')
    return {type:target.isDirectory()?'dir':'file',path:resolved}
  }
  private async removeTree(root: string) {
    assertPath(root,true)
    if (root.includes('\\') || /^\/[a-z]:$/i.test(root)) throw new Error('禁止递归删除根目录或不确定的路径')
    const plan: Array<{path:string;dir:boolean;attrs:Stats}> = []
    const checkDir = async (path:string) => {
      const canonical = await sftpCall<string>(done=>this.sftp.realpath(path,done))
      if (canonical !== path) throw new Error('目录路径含链接或已变更，请打开真实路径后重试')
    }
    const walk = async (path:string,depth:number) => {
      if (depth > 64 || plan.length >= 20000) throw new Error('目录过深或超过两万项，请分批操作')
      const attrs = await this.stat(path)
      const dir = attrs.isDirectory() && !attrs.isSymbolicLink()
      if (!dir && !depth) throw new Error('目录已变更，删除已停止')
      if (dir) {
        await checkDir(path)
        const children = await sftpCall<FileEntryWithStats[]>(done=>this.sftp.readdir(path,done))
        for (const {filename} of children) {
          if (filename === '.' || filename === '..') continue
          if (!validName(filename) || filename.includes('\\')) throw new Error('不安全的目录项，删除已停止')
          await walk(paths.join(path,filename),depth+1)
        }
      }
      plan.push({path,dir,attrs})
    }
    await walk(root,0)
    if (!await this.approve?.({kind:'recursive',path:root,count:plan.length})) throw new Error('已取消递归删除')
    for (const {path,dir,attrs} of plan) {
      await checkDir(dir ? path : paths.parent(path))
      const now = await this.stat(path)
      if (now.mode !== attrs.mode || now.uid !== attrs.uid || now.gid !== attrs.gid ||
          (!dir && (now.size !== attrs.size || now.mtime !== attrs.mtime))) throw new Error('目录内容有变化，已停止后续删除')
      if (dir) await sftpCall(done=>this.sftp.rmdir(path,done))
      else await this.unlink(path)
    }
  }
  async list(path: string): Promise<Listing> {
    let resolved = path
    if (path === '.') {
      resolved = await sftpCall<string>(done => this.sftp.realpath('.', done))
      assertPath(resolved)
    } else {
      // Skip the redundant realpath RTT for already-normalized absolute paths (saves ~1 full RTT per click).
      assertPath(path)
    }
    const list = await sftpCall<FileEntryWithStats[]>(done => this.sftp.readdir(resolved, done))
    const files: RemoteEntry[] = []
    let links = 0
    for (const {filename: name, attrs, longname} of list) {
      if (!validName(name)) continue
      const type = attrs.isSymbolicLink() ? 'link' : attrs.isDirectory() ? 'dir' : attrs.isFile() ? 'file' : 'other'
      const entry: RemoteEntry = {
        name, type, mode: attrs.mode, size: attrs.size, mtime: attrs.mtime * 1000, owner: listingOwner(longname, attrs.uid),
      }
      if (type === 'link') {
        entry.target = listingLinkTarget(longname, name)
        if (!entry.target) {
          try { entry.target = await sftpCall<string>(done => this.sftp.readlink(paths.join(resolved, name), done)) }
          catch { entry.broken = true }
        }
        if (entry.target && links < 200) {
          links++
          try { await this.resolveLink(paths.join(resolved, name)) }
          catch { entry.broken = true }
        }
      }
      files.push(entry)
    }
    return { path: resolved, files }
  }
  stat(path: string) {
    assertPath(path, true)
    return sftpCall<Stats>(done => this.sftp.lstat(path, done))
  }
  async assertNew(path: string) {
    try { await this.stat(path) }
    catch (e) { if ((e as {code?: number}).code === 2) return; throw e }
    throw new Error('同名文件或目录已存在，请更换名称')
  }
  private async regularFile(path: string, preview = false) {
    const unsupported = preview ? '仅支持预览普通文件' : '只支持打开普通文件'
    const info = await this.stat(path)
    if (info.isFile()) return { path, info }
    if (!info.isSymbolicLink()) throw new Error(unsupported)
    const resolved = await this.resolveLink(path)
    if (resolved.type !== 'file') throw new Error(unsupported)
    const target = await this.stat(resolved.path)
    if (!target.isFile()) throw new Error(unsupported)
    return { path: resolved.path, info: target }
  }
  async window(path: string, offset: number | 'end', length: number): Promise<FileWindow> {
    if ((offset !== 'end' && (!Number.isSafeInteger(offset) || offset < 0)) ||
        !Number.isSafeInteger(length) || length < 1 || length > 256 * 1024) throw new Error('无效的预览范围')
    const followed = await this.regularFile(path, true)
    path = followed.path
    const info = followed.info
    if (!info.isFile() || !Number.isSafeInteger(info.size) || info.size < 0) throw new Error('仅支持预览普通文件')
    const start = offset === 'end' ? Math.max(0, info.size - length) : Math.min(offset, info.size)
    const bytes = Buffer.alloc(Math.min(info.size - start, length))
    if (bytes.length) {
      const handle = await sftpCall<Buffer>(done => this.sftp.open(path, 'r', done))
      try {
        const opened = await sftpCall<Stats>(done => this.sftp.fstat(handle, done))
        if (!opened.isFile() || opened.size < start + bytes.length || opened.uid !== info.uid || opened.gid !== info.gid)
          throw new Error('目标文件已改变，请刷新预览')
        for (let n = 0; n < bytes.length;) {
          const count = await sftpCall<number>(done =>
            this.sftp.read(handle, bytes, n, Math.min(32768, bytes.length - n), start + n, done))
          if (!count) throw new Error('文件已截断，请刷新预览')
          n += count
        }
      } finally {
        await sftpCall(done => this.sftp.close(handle, done))
      }
    }
    return {offset: start, size: info.size, mtime: info.mtime * 1000, bytes}
  }
  async read(path: string, encoding: TextEncoding = 'utf-8'): Promise<FileText> {
    if (!isValidEncoding(encoding)) throw new Error('不支持的文本编码')
    const followed = await this.regularFile(path)
    path = followed.path
    const stat = followed.info
    if (!stat.isFile()) throw new Error('只支持打开普通文件')
    if (stat.size > TEXT_LIMIT) throw new Error('在线编辑支持 1 MB 以内的文本文件，请下载后查看')
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of this.sftp.createReadStream(path)) {
      size += chunk.length
      if (size > TEXT_LIMIT) throw new Error('文件超过 1 MB')
      chunks.push(chunk)
    }
    const buf = Buffer.concat(chunks)
    if (encoding === 'utf-8') {
      if (buf.includes(0) || !Buffer.from(buf.toString('utf8')).equals(buf)) throw new Error('仅可编辑 UTF-8 文本，请下载后查看该文件')
      const revision = createHash('sha256').update(buf).digest('hex')
      return {text: buf.toString('utf8'), revision, encoding: 'utf-8', size: stat.size, mtime: stat.mtime * 1000}
    }
    const text = decodeBuffer(buf, encoding)
    const revision = createHash('sha256').update(buf).digest('hex')
    return {text, revision, encoding, size: stat.size, mtime: stat.mtime * 1000}
  }
  unlink(path: string) { return sftpCall(done => this.sftp.unlink(path, done)) }
  async renameNew(from: string, target: string) {
    await this.assertNew(target)
    await sftpCall(done => this.sftp.rename(from, target, done))
  }
  private async unchanged(path: string, before: Stats, revision?: string) {
    const current = await this.stat(path)
    if (!current.isFile() || !before.isFile() || current.mode !== before.mode || current.size !== before.size ||
        current.mtime !== before.mtime || current.uid !== before.uid || current.gid !== before.gid ||
        (revision && (await this.read(path)).revision !== revision)) throw new Error('远程内容已变更。请复制本地内容并重新打开文件')
    if (current.mode & 0o7000) throw new Error('无法安全保留特殊权限，已取消保存')
  }
  // Keep the original inode for a group-writable file. The server cannot change
  // ownership on an atomic rename. Require separate desktop approval and keep a
  // private, same-directory recovery copy until both write and close succeed.
  private async updateShared(tmp:string,path:string,before:Stats,staged:Stats,revision?:string,signal?:AbortSignal) {
    if (!await this.approve?.({kind:'shared',path})) throw new Error('未确认共享文件覆盖，已保留原文件')
    signal?.throwIfAborted()
    await this.unchanged(path,before,revision)
    const backup = tempPath(path)+'.bak'
    const handle = await sftpCall<Buffer>(done=>this.sftp.open(path,'r+',done))
    let backupComplete = false, changed = false, keep = false
    const copyInto = async (source:string,size:number,abort?:AbortSignal) => {
      let pos=0
      for await (const chunk of this.sftp.createReadStream(source)) {
        abort?.throwIfAborted()
        if (pos+chunk.length > size) throw new Error('文件内容已变更')
        await sftpCall(done=>this.sftp.write(handle,chunk,0,chunk.length,pos,done))
        pos+=chunk.length
      }
      if (pos!==size) throw new Error('传输不完整')
      await sftpCall(done=>this.sftp.fsetstat(handle,{size},done))
    }
    try {
      const current = await sftpCall<Stats>(done=>this.sftp.fstat(handle,done))
      if (!current.isFile() || current.uid !== before.uid || current.gid !== before.gid || current.mode !== before.mode ||
          current.mtime !== before.mtime || current.size !== before.size) throw new Error('共享文件已变更')
      const {pipeline} = await import('node:stream/promises')
      await pipeline(this.sftp.createReadStream(path),this.sftp.createWriteStream(backup,{flags:'wx',mode:0o600}),{signal})
      backupComplete = true
      if ((await this.stat(backup)).size !== before.size) throw new Error('原文件备份不完整')
      await this.unchanged(path,before,revision)
      signal?.throwIfAborted()
      changed = true
      await copyInto(tmp,staged.size,signal)
    } catch (error) {
      if (changed) {
        try { await copyInto(backup,before.size) }
        catch { keep = true; throw new Error('连接中断或回滚失败，原文件备份位于 '+backup) }
      }
      throw error
    } finally {
      try { await sftpCall(done=>this.sftp.close(handle,done)) }
      // oxlint-disable-next-line no-unsafe-finally -- A failed close makes the write outcome unknown. Preserve the backup and report its location.
      catch { if (backupComplete) { keep = true; throw new Error('未确认写入结果，请核对备份 '+backup) } }
      if (backupComplete && !keep) await this.unlink(backup).catch(()=>{})
    }
    await this.unlink(tmp).catch(()=>{})
  }
  async replace(tmp:string,path:string,original:Stats,staged:Stats,opts:{revision?:string;signal?:AbortSignal}={}) {
    assertPath(path,true)
    assertPath(tmp,true)
    if (tmp===path || paths.parent(tmp)!==paths.parent(path) || !staged.isFile()) throw new Error('临时文件路径或类型不符')
    await this.unchanged(path,original,opts.revision)
    opts.signal?.throwIfAborted()
    if (original.uid !== staged.uid || original.gid !== staged.gid) {
      return this.updateShared(tmp,path,original,staged,opts.revision,opts.signal)
    }
    if ((staged.mode & 0o777)!==(original.mode & 0o777)) {
      await sftpCall(done=>this.sftp.chmod(tmp,original.mode & 0o777,done))
      if (((await this.stat(tmp)).mode & 0o7777)!==(original.mode & 0o777)) throw new Error('服务器无法保留原权限')
    }
    opts.signal?.throwIfAborted()
    try {
      await sftpCall(done=>this.sftp.ext_openssh_rename(tmp,path,done))
      return
    } catch (err) {
      // Permission, I/O and connection errors are never treated as unsupported.
      if ((err as {code?:number}).code!==8 && (err as Error).message!=='Server does not support this extended request') throw err
    }
    await this.unchanged(path,original,opts.revision)
    opts.signal?.throwIfAborted()
    const backup = tempPath(path)+'.bak'
    await this.renameNew(path,backup)
    try {
      await this.unchanged(backup,original,opts.revision)
      opts.signal?.throwIfAborted()
      await this.renameNew(tmp,path)
    } catch (err) {
      try { await this.renameNew(backup,path) }
      catch { throw new Error('未能自动恢复，请核对原文件备份 '+backup) }
      throw err
    }
    try { await this.unlink(backup) }
    catch { throw new Error('新文件已写入，请手动清理原文件备份 '+backup) }
  }
  async change(action: FileAction,signal?:AbortSignal) {
    signal?.throwIfAborted()
    const {path} = action
    assertPath(path, true)
    switch (action.op) {
      case 'mkdir':
        return sftpCall(done => this.sftp.mkdir(path, done))
      case 'rename':
        return this.renameNew(path, action.target)
      case 'remove':
        if (action.revision !== undefined && (action.directory || !action.revision || (await this.read(path)).revision !== action.revision))
          throw new Error('文件已变化，已取消撤销')
        if (action.directory) {
          const info = await this.stat(path)
          if (info.isSymbolicLink()) return this.unlink(path)
          if (!info.isDirectory()) throw new Error('目标不是目录')
          if (action.recursive === true) return this.removeTree(path)
          try { return await sftpCall(done => this.sftp.rmdir(path, done)) }
          catch (err) {
            const children = await sftpCall<FileEntryWithStats[]>(done => this.sftp.readdir(path, done)).catch(() => [])
            if (children.some(item => item.filename !== '.' && item.filename !== '..'))
              throw new Error(uiText('sftp.nonEmptyRequiresRecursive'))
            throw err
          }
        }
        return this.unlink(path)
      case 'chmod': {
        if (!Number.isInteger(action.mode) || action.mode < 0 || action.mode > 0o7777) throw new Error('权限值无效')
        return sftpCall(done => this.sftp.chmod(path, action.mode, done))
      }
      case 'write': {
        if (typeof action.text !== 'string' || Buffer.byteLength(action.text) > TEXT_LIMIT) throw new Error('在线编辑上限为 1 MB')
        if (!action.revision && !action.overwrite) {
          await this.assertNew(path)
          return sftpCall(done => this.sftp.writeFile(path, action.text, {flag: 'wx', mode: 0o600}, done))
        }
        const original = await this.stat(path)
        if (!original.isFile()) throw new Error('无法替换非普通文件')
        const tmp = tempPath(path)
        try {
          await sftpCall(done => this.sftp.writeFile(tmp, action.text, {flag: 'wx', mode: 0o600}, done))
          const staged = await this.stat(tmp)
          if (staged.size !== Buffer.byteLength(action.text)) throw new Error('写入不完整')
          await this.replace(tmp,path,original,staged,{revision:action.overwrite ? undefined : action.revision,signal})
        } catch (err) {
          await this.unlink(tmp).catch(() => {})
          throw err
        }
        return
      }
      default: throw new Error('不支持的文件操作')
    }
  }
}
