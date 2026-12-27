import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliCompressSync, gzipSync, zstdCompressSync } from 'node:zlib'
import { LogFilter } from '../src/core/session-log.ts'
import { SessionLogs } from '../electron/session-log.ts'
import { OutputRules, compileRule, validateExpectReply } from '../src/core/output-rules.ts'
import { stripAnsi } from '../src/core/highlight.ts'
import { readArchive } from '../electron/archive.ts'
import { decodeBuffer, detectEncoding } from '../src/core/encoding.ts'
import { TransferManager, batchConflicts, relayResumePaths } from '../electron/transfers.ts'
import { TextWatch } from '../electron/watch-text.ts'
import { RemoteConnection } from '../electron/connection.ts'
import { KnownHosts } from '../electron/known-hosts.ts'
import { target } from '../src/core/shared.ts'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { Host } from '../src/core/types.ts'

function makeTar(entries: { name: string; content: string }[]): Buffer {
  const blocks: Buffer[] = []
  for (const { name, content } of entries) {
    const data = Buffer.from(content, 'utf8')
    const header = Buffer.alloc(512, 0)
    header.write(name, 0, 100, 'utf8')
    header.write('0000644\0', 100, 8, 'ascii')
    header.write('0000000\0', 108, 8, 'ascii')
    header.write('0000000\0', 116, 8, 'ascii')
    header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii')
    header.write('00000000000\0', 136, 12, 'ascii')
    header.fill(0x20, 148, 156)
    header[156] = 48
    header.write('ustar\0', 257, 6, 'ascii')
    header.write('00', 263, 2, 'ascii')
    let sum = 0
    for (let i = 0; i < 512; i++) sum += header[i]
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
    blocks.push(header)
    if (data.length) {
      const pad = (512 - (data.length % 512)) % 512
      blocks.push(data, Buffer.alloc(pad, 0))
    }
  }
  blocks.push(Buffer.alloc(1024, 0))
  return Buffer.concat(blocks)
}

test('R5-P1: LogFilter mid-stream secret start, lone END PRIVATE KEY, long line, and SessionLogs backpressure', async () => {
  // 1) Starting mid-stream hides the partial first line even if it only contains the tail of a secret
  const mid = new LogFilter(() => 'bridge-tok-123', { midStream: true })
  const out: string[] = []
  mid.feed('leaked-tail-half\nnormal line\n-----END RSA PRIVATE KEY-----\nok2\n', p => out.push(p))
  assert.deepEqual(out, ['[敏感输出已隐藏]', 'normal line', '[敏感输出已隐藏]', 'ok2'])

  // 2) Long line (>16384) and Bearer header redaction
  const f = new LogFilter(() => 'tok')
  const out2: string[] = []
  f.feed('a'.repeat(20000) + '\nBearer abcdef123456\nclean\n', p => out2.push(p))
  assert.deepEqual(out2, ['[敏感输出已隐藏]', '[敏感输出已隐藏]', 'clean'])

  // 3) Backpressure cap triggers failed=true and stops recording cleanly
  const dir = await mkdtemp(join(tmpdir(), 'r5-log-bp-'))
  try {
    const file = join(dir, 'bp.log')
    const events: [string, boolean][] = []
    const logs = new SessionLogs(() => 'tok', (id, failed) => events.push([id, failed]), 2048)
    await logs.start('s1', file, 'log', { cols: 80, rows: 24 }, () => true, { midStream: true })
    const big = Buffer.from(('line ' + 'x'.repeat(200) + '\n').repeat(100))
    logs.output('s1', big)
    await logs.closeAll()
    assert.ok(events.some(([id, failed]) => id === 's1' && failed === true))
    assert.equal(logs.has('s1'), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('R5-P1: OutputRules controlled Expect rejects secrets/danger and carries safe reply for human review', () => {
  assert.equal(validateExpectReply('yes'), 'yes')
  assert.throws(() => validateExpectReply('password=12345'))
  assert.throws(() => validateExpectReply('rm -rf /'))
  assert.throws(() => validateExpectReply('yes\nno'))
  assert.throws(() => compileRule({ pattern: 'Continue', regex: false, exact: false, foreground: '#ff8800', alert: true, action: 'diagnose', reply: 'yes' }))

  const hits: [string | undefined, string | undefined][] = []
  let rendered = ''
  const rules = new OutputRules(s => { rendered += s }, (a, r) => hits.push([a, r]))
  rules.configure([{ pattern: 'Proceed?', regex: false, exact: false, foreground: '#22aa55', alert: true, action: 'review', reply: 'yes' }], 'h1')
  for (const ch of 'Are you sure? Pro\x1b[32mceed?\n') {
    rules.push(ch)
    rules.flush()
  }
  assert.deepEqual(hits, [['review', 'yes']])
  assert.equal(stripAnsi(rendered), 'Are you sure? Proceed?\n')
  assert.ok(rendered.includes('\x1b[38;2;34;170;85m?'))
})

test('R5-P1: Archive supports .tar.br and single-file .gz/.zst/.br with safety checks', async () => {
  const tarBuf = makeTar([{ name: 'cfg/app.conf', content: 'port=8080\n' }])
  const brEntries = await readArchive('/tmp/demo.tar.br', brotliCompressSync(tarBuf))
  assert.equal(brEntries.length, 1)
  assert.equal(brEntries[0].name, 'cfg/app.conf')
  assert.equal(brEntries[0].data.toString('utf8'), 'port=8080\n')

  const gzSingle = await readArchive('/tmp/access.log.gz', gzipSync(Buffer.from('hello gz\n')))
  assert.equal(gzSingle[0].name, 'access.log')
  assert.equal(gzSingle[0].data.toString('utf8'), 'hello gz\n')

  const zstSingle = await readArchive('/tmp/notes.txt.zst', zstdCompressSync(Buffer.from('hello zst\n')))
  assert.equal(zstSingle[0].name, 'notes.txt')
  assert.equal(zstSingle[0].data.toString('utf8'), 'hello zst\n')

  const brSingle = await readArchive('/tmp/data.json.br', brotliCompressSync(Buffer.from('{"ok":true}')))
  assert.equal(brSingle[0].name, 'data.json')
  assert.equal(brSingle[0].data.toString('utf8'), '{"ok":true}')

  // Path traversal inside tar.br is still rejected
  const badTar = makeTar([{ name: '../evil.txt', content: 'nope' }])
  await assert.rejects(readArchive('/tmp/bad.tar.br', brotliCompressSync(badTar)))
})

test('R5-P1: Text encoding detector and decoder handle UTF-8, GB18030/GBK, Shift-JIS, and reject binary', () => {
  const utf8 = Buffer.from('你好 AstraShell', 'utf8')
  assert.equal(detectEncoding(utf8), 'utf-8')
  assert.equal(decodeBuffer(utf8, 'utf-8'), '你好 AstraShell')

  // GBK bytes for "中文" = 0xD6 0xD0 0xCE 0xC4
  const gbk = Buffer.from([0xd6, 0xd0, 0xce, 0xc4])
  assert.throws(() => decodeBuffer(gbk, 'utf-8'))
  assert.equal(decodeBuffer(gbk, 'gbk'), '中文')
  assert.equal(decodeBuffer(gbk, 'gb18030'), '中文')
  assert.equal(detectEncoding(gbk), 'gb18030')

  // Binary NUL rejected under all encodings
  assert.throws(() => decodeBuffer(Buffer.from([0x41, 0x00, 0x42]), 'gb18030'))
  assert.throws(() => detectEncoding(Buffer.from([0x00, 0x01])))
})

async function startLoopbackSsh(remoteRoot: string) {
  const py = process.env.PYTHON || 'python'
  const proc = spawn(py, ['tests/fixture.py', remoteRoot], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
  const line = await createInterface({ input: proc.stdout })[Symbol.asyncIterator]().next()
  assert.ok(line.value)
  const info = JSON.parse(line.value) as { port: number; password: string; fingerprint: string }
  return {
    ...info,
    user: 'tester',
    stop: async () => {
      proc.stdin.end()
      if (proc.exitCode === null) await once(proc, 'exit')
    },
  }
}

test('R5-P1: Loopback SSH/SFTP relay conflict/resume, mirror-delete preview guard, and TextWatch stopAndWait', { skip: !process.env.TEST_SSH, timeout: 60000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), 'r5-sftp-'))
  const remoteRoot = join(work, 'remote')
  await mkdir(remoteRoot, { recursive: true })
  const srv = await startLoopbackSsh(remoteRoot)
  const pins = new KnownHosts(join(work, 'known.json'))
  const hostA: Host = { id: 'ha', name: 'HostA', address: '127.0.0.1', port: srv.port, user: srv.user, group: 'test', os: 'linux', auth: 'password', proxy: { type: 'direct' } }
  const hostB: Host = { id: 'hb', name: 'HostB', address: '127.0.0.1', port: srv.port, user: srv.user, group: 'test', os: 'linux', auth: 'password', proxy: { type: 'direct' } }
  const connA = new RemoteConnection('sa', hostA, () => {}, () => {})
  const connB = new RemoteConnection('sb', hostB, () => {}, () => {})
  try {
    await connA.open({ password: srv.password }, { cols: 80, rows: 24 }, (h, key) => pins.verify(target(h), key, async p => p.fingerprint === srv.fingerprint))
    await connB.open({ password: srv.password }, { cols: 80, rows: 24 }, (h, key) => pins.verify(target(h), key, async p => p.fingerprint === srv.fingerprint))

    const fsA = await connA.files()
    const resumeDir = join(work, 'resume')
    await fsA.change({ op: 'mkdir', path: '/r5-relay' })
    await fsA.change({ op: 'write', path: '/r5-relay/src.txt', text: 'source payload v2' })
    await fsA.change({ op: 'write', path: '/r5-relay/dst.txt', text: 'old dest' })

    const tm = new TransferManager(() => {}, resumeDir)

    // 1) Relay conflict: skip preserves existing destination
    await tm.relay(connA, '/r5-relay/src.txt', connB, '/r5-relay/dst.txt', batchConflicts(async () => ({ action: 'skip', all: false })))
    assert.equal((await fsA.read('/r5-relay/dst.txt')).text, 'old dest')

    // 2) Relay conflict: both creates dst (1).txt
    await tm.relay(connA, '/r5-relay/src.txt', connB, '/r5-relay/dst.txt', batchConflicts(async () => ({ action: 'both', all: false })))
    assert.equal((await fsA.read('/r5-relay/dst (1).txt')).text, 'source payload v2')

    // 3) Relay conflict: overwrite replaces destination cleanly
    await tm.relay(connA, '/r5-relay/src.txt', connB, '/r5-relay/dst.txt', batchConflicts(async () => ({ action: 'overwrite', all: false })))
    assert.equal((await fsA.read('/r5-relay/dst.txt')).text, 'source payload v2')

    // 4) Relay resume from existing partial .part + .meta
    const bigPayload = '0123456789abcdef'.repeat(200)
    await fsA.change({ op: 'write', path: '/r5-relay/big.txt', text: bigPayload })
    const bigStat = await fsA.stat('/r5-relay/big.txt')
    const { tmp: partPath, meta: metaPath } = relayResumePaths(resumeDir, hostA, '/r5-relay/big.txt', hostB, '/r5-relay/big-resumed.txt', bigStat.size, bigStat.mtime * 1000)
    await mkdir(resumeDir, { recursive: true })
    await writeFile(metaPath, JSON.stringify({ total: bigStat.size, mtime: bigStat.mtime * 1000 }))
    await fsA.change({ op: 'write', path: partPath, text: bigPayload.slice(0, 1024) })
    await tm.relay(connA, '/r5-relay/big.txt', connB, '/r5-relay/big-resumed.txt')
    assert.equal((await fsA.read('/r5-relay/big-resumed.txt')).text, bigPayload)

    // 5) Mirror delete preview guard: default allowDelete=false produces no deletes; allowDelete=true requires confirmDelete=true
    const localSync = join(work, 'sync-local')
    await mkdir(localSync, { recursive: true })
    await writeFile(join(localSync, 'keep.txt'), 'keep-me')
    await fsA.change({ op: 'mkdir', path: '/r5-sync' })
    await fsA.change({ op: 'write', path: '/r5-sync/keep.txt', text: 'keep-me' })
    await fsA.change({ op: 'write', path: '/r5-sync/orphan.txt', text: 'remote only' })

    const planNoDel = await tm.planSync(connA, localSync, '/r5-sync', 'up', [])
    assert.equal(planNoDel.deletes, undefined)
    await tm.applySync(connA, planNoDel.ticket)
    assert.equal((await fsA.read('/r5-sync/orphan.txt')).text, 'remote only')

    // With allowDelete=true but confirmDelete=false -> still not deleted!
    const planDel1 = await tm.planSync(connA, localSync, '/r5-sync', 'up', [], { allowDelete: true })
    assert.deepEqual(planDel1.deletes, ['orphan.txt'])
    const resNoConfirm = await tm.applySync(connA, planDel1.ticket, undefined, { confirmDelete: false })
    assert.equal(resNoConfirm.deleted, 0)
    assert.equal((await fsA.read('/r5-sync/orphan.txt')).text, 'remote only')

    // With allowDelete=true and confirmDelete=true -> deletes orphan safely
    const planDel2 = await tm.planSync(connA, localSync, '/r5-sync', 'up', [], { allowDelete: true })
    const resConfirm = await tm.applySync(connA, planDel2.ticket, undefined, { confirmDelete: true })
    assert.equal(resConfirm.deleted, 1)
    await assert.rejects(fsA.stat('/r5-sync/orphan.txt'))

    // 6) TextWatch stopAndWait cleans up without trailing reports
    const watchMsgs: string[] = []
    const watch = new TextWatch(() => 'tok', (_id, _c, msg) => watchMsgs.push(msg), 60)
    const copy = join(work, 'watch-copy.txt')
    await watch.external(connA, '/r5-sync/keep.txt', copy, () => true)
    await writeFile(copy, 'updated text')
    await watch.stopAndWait(connA, '手动停止')
    const countAfterStop = watchMsgs.length
    await new Promise(r => setTimeout(r, 150))
    assert.equal(watchMsgs.length, countAfterStop)
    assert.equal(watchMsgs.at(-1), '手动停止')
  } finally {
    connA.disconnect()
    connB.disconnect()
    await srv.stop()
    await rm(work, { recursive: true, force: true, maxRetries: 5 })
  }
})
