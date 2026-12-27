import { Readable } from 'node:stream'
import { sftpCall, type RemoteFiles } from './files'

// A batch occupies at most three lanes. Keep same-name destinations in one lane so
// 'keep both' sees the preceding result and cannot race another publication.
export async function transferBatch<T>(
  items: readonly T[], key: (item: T, index: number) => string,
  perform: (item: T, index: number) => Promise<void>,
) {
  const groups = new Map<string, number[]>()
  items.forEach((item, index) => {
    const name = key(item, index).normalize('NFC').toLowerCase()
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name)!.push(index)
  })
  const queue = groups.values()
  let failed = false
  let error: unknown
  async function lane() {
    for (const group of queue) {
      for (const index of group) {
        if (failed) return
        try { await perform(items[index], index) }
        catch (err) { failed = true; error ??= err; return }
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(3, groups.size)}, lane))
  if (failed) throw error
}

// Maintain four requests in flight, but publish only a contiguous prefix to
// disk. A lost connection never leaves sparse holes interpreted as resume data.
export function pipelinedRead(fs: RemoteFiles, path: string, offset: number, size: number, signal: AbortSignal) {
  async function* chunks() {
    const handle = await sftpCall<Buffer>(done => fs.sftp.open(path, 'r', done))
    const pending = new Set<Promise<{bytes:Buffer} | {error: unknown}>>()
    const read = async (start: number, length: number) => {
      const bytes = Buffer.alloc(length)
      for (let n = 0; n < length;) {
        signal.throwIfAborted()
        const count = await sftpCall<number>(done => fs.sftp.read(handle, bytes, n, length-n, start+n, done))
        if (!count) throw new Error('下载期间源文件已截断')
        n += count
      }
      return bytes
    }
    try {
      while (offset < size || pending.size) {
        signal.throwIfAborted()
        while (pending.size < 4 && offset < size) {
          const n = Math.min(size-offset, 32768)
          pending.add(read(offset,n).then(bytes => ({bytes}), error => ({error})))
          offset += n
        }
        const next = pending.values().next().value!
        const result = await next
        pending.delete(next)
        if ('error' in result) throw result.error
        yield result.bytes
      }
    } finally {
      await Promise.allSettled(pending)
      await sftpCall(done => fs.sftp.close(handle, done))
    }
  }
  return Readable.from(chunks(), {objectMode:false, highWaterMark: 65536})
}
