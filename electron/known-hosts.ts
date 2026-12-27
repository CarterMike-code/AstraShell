import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { KnownHost } from '../src/core/types'

export function describeKey(target: string, key: Buffer): KnownHost {
  const len = key.readUInt32BE(0)
  if (len < 1 || len > 128 || len + 4 > key.length) throw new Error('主机公钥格式无效')
  const algorithm = key.toString('ascii', 4, 4 + len)
  if (!/^[A-Za-z0-9@._+-]+$/.test(algorithm)) throw new Error('无效的公钥算法')
  const fingerprint = 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
  return { target, algorithm, fingerprint, date: Date.now() }
}

export class KnownHosts {
  constructor(private file: string) {}
  list(): KnownHost[] {
    try {
      const records = JSON.parse(readFileSync(this.file, 'utf8'))
      if (!Array.isArray(records) || !records.every(x => x && typeof x.target === 'string' && x.fingerprint && x.algorithm)) throw new Error()
      return records
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw new Error('无法读取已信任的主机记录，已停止连接')
    }
  }
  private save(records: KnownHost[]) {
    const temporary = this.file + '.' + randomUUID()
    writeFileSync(temporary, JSON.stringify(records), { mode: 0o600, flag: 'wx' })
    renameSync(temporary, this.file)
  }
  forget(target: string, algorithm?: string) { this.save(this.list().filter(r => r.target !== target || (algorithm !== undefined && r.algorithm !== algorithm))) }
  /** Insert records that are not already pinned. Never overwrite a stored fingerprint. */
  importMissing(records: KnownHost[]) {
    const next = this.list()
    let imported = 0, conflicts = 0, unchanged = 0
    const seen = new Set<string>()
    for (const record of records) {
      const key = record.target + '\0' + record.algorithm
      if (seen.has(key)) continue
      seen.add(key)
      const found = next.find(item => item.target === record.target && item.algorithm === record.algorithm)
      if (!found) { next.push(record); imported++; continue }
      if (found.fingerprint !== record.fingerprint) conflicts++
      else unchanged++
    }
    if (imported) this.save(next)
    return { imported, conflicts, unchanged }
  }
  async verify(target: string, key: Buffer, confirm: (record: KnownHost) => Promise<boolean>, mismatch?:(current:KnownHost,previous:KnownHost)=>void) {
    const keyInfo = describeKey(target, key)
    const check = () => {
      const found = this.list().find(r => r.target === target && r.algorithm === keyInfo.algorithm)
      if (!found) return false
      if (found.fingerprint !== keyInfo.fingerprint) {
        mismatch?.(keyInfo,found)
        throw new Error('主机指纹发生变化，连接已阻止。请联系管理员核对后，在设置中移除旧记录。新指纹 ' + keyInfo.fingerprint)
      }
      return true
    }
    if (check()) return
    if (!await confirm(keyInfo)) throw new Error('已取消对该主机的信任')
    // Re-check after the dialog in case another session has pinned the same host.
    if (!check()) this.save([...this.list(), keyInfo])
  }
}
