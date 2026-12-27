import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdtemp, mkdir, rm, readFile, writeFile, readdir, chmod, stat } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { KnownHosts } from '../electron/known-hosts.ts'
import { RemoteConnection } from '../electron/connection.ts'
import { TransferManager, resumePaths, batchConflicts } from '../electron/transfers.ts'
import { target } from '../src/core/shared.ts'
import type { Host, Transfer } from '../src/core/types'

test('real SSH, PTY resize, host trust, SFTP and transfers on loopback', {skip: !process.env.TEST_SSH, timeout: 60000}, async t => {
  await mkdir('.cache', {recursive: true})
  const base = await mkdtemp('.cache/ssh-')
  const remote = join(base, 'remote')
  await mkdir(remote)
  const proc = spawn(process.env.PYTHON || 'python3', ['tests/fixture.py', remote], {stdio: ['pipe','pipe','inherit']})
  const active = new Set<RemoteConnection>()
  t.after(async () => {
    for (const connection of active) connection.disconnect()
    proc.stdin.end()
    if (proc.exitCode === null) await once(proc, 'exit')
    await rm(base, {recursive: true, force: true})
  })
  const lines = createInterface({input: proc.stdout})
  const line = await lines[Symbol.asyncIterator]().next()
  assert.ok(!line.done, 'Install asyncssh to run TEST_SSH=1')
  const fixture = JSON.parse(line.value)
  const host: Host = {id: 'test', address: '127.0.0.1', port: fixture.port, name: 'test', group: 'tests', user: 'tester', os: 'ubuntu', auth: 'password', proxy:{type:'direct'}}
  const trust = new KnownHosts(join(base, 'known.json'))
  const size = {rows: 24, cols: 90}
  let output = ''
  function create() {
    const connection: RemoteConnection = new RemoteConnection(randomUUID(), host, ev => {
      if (ev.kind === 'output') {
        output += Buffer.from(ev.data).toString()
        connection.ack(ev.data.length)
      }
    }, () => active.delete(connection))
    active.add(connection)
    return connection
  }
  let confirmations = 0
  const verify = (_host: unknown, key: Buffer) => trust.verify(target(host), key, async (record) => {
    confirmations++
    assert.equal(record.fingerprint, fixture.fingerprint)
    return true
  })
  const ssh = create()
  await ssh.open({password: fixture.password}, size, verify)
  const expectOutput = async (part: string) => {
    for (let i = 0; i < 100 && !output.includes(part); i++) await delay(25)
    assert.ok(output.includes(part), 'Missing ' + part + ' in ' + output)
  }
  await expectOutput('AstraShell SSH fixture')
  ssh.write('hello world\r')
  await expectOutput('received: hello world')
  ssh.resize({rows: 41, cols: 117})
  ssh.write('size\r')
  await expectOutput('117x41')
  const metric = await ssh.metrics()
  assert.equal(metric.memory, 512 * 1024 * 1024)
  assert.equal(metric.os, 'Linux Test')

  const interactive=new RemoteConnection(randomUUID(),{...host,user:'otp-test'},()=>{},()=>{})
  active.add(interactive)
  let answered=false
  await interactive.open({},size,verify,{keyboard:async q=>{
    assert.equal(q.prompts[0].prompt,'Test code')
    assert.equal(q.prompts[0].echo,false)
    answered=true
    return [fixture.password]
  }})
  assert.equal(answered,true)
  interactive.disconnect()
  const fs = await ssh.files()
  assert.deepEqual(await fs.list('.'), {path: '/', files: []})
  await fs.change({op: 'mkdir', path: '/中文 demo'})
  const path = '/中文 demo/test.txt'
  await fs.change({op: 'write', path, text: 'A\n'})
  assert.equal((await fs.list('/中文 demo')).files[0].type, 'file')
  await chmod(join(remote,path),0o640)
  const initial = await fs.read(path)
  assert.equal(initial.text, 'A\n')
  await fs.change({op: 'write', path, text: 'B中文', revision: initial.revision})
  await assert.rejects(() => fs.change({op: 'write', path, text: 'C', revision: initial.revision}), /已变更/)
  assert.equal((await fs.read(path)).text, 'B中文')
  // Windows does not support POSIX permission bits; Node's chmod only toggles read-only there.
  if (process.platform !== 'win32') assert.equal((await stat(join(remote,path))).mode & 0o777,0o640)
  assert.deepEqual(await readdir(join(remote,'中文 demo')),['test.txt'])
  await assert.rejects(()=>fs.change({op:'remove',path:'/中文 demo',directory:true}))
  await assert.rejects(()=>fs.change({op:'write',path,text:'duplicate'}),/同名/)
  await fs.change({op: 'rename', path, target: '/new'})
  await fs.change({op: 'remove', path: '/中文 demo', directory: true})
  await fs.change({op: 'remove', path: '/new', directory: false})
  const changes: Transfer[] = []
  const transfers = new TransferManager(event => { if (event.kind === 'transfer') changes.push(event.transfer) }, join(base, 'transfer-resume'))
  const source = randomBytes(3145728 + 3)
  await writeFile(join(base, 'bytes'), source)
  await transfers.upload(ssh, '/', join(base, 'bytes'))
  assert.equal(changes.at(-1)?.state, 'complete', changes.at(-1)?.error)
  await transfers.upload(ssh, '/', join(base, 'bytes'))
  assert.equal(changes.at(-1)?.state, 'failed')
  await transfers.download(ssh, '/bytes', join(base, 'new'))
  assert.equal(changes.at(-1)?.state, 'complete', changes.at(-1)?.error)
  assert.ok(source.equals(await readFile(join(base, 'new'))))
  // Seed a real interrupted SFTP part and restart with a fresh manager for both directions.
  const resume=join(base,'transfer-resume')
  const file=join(base,'resumable.bin')
  await writeFile(file,source)
  const fresh=new TransferManager(e=>changes.push(e.transfer),resume)
  for(const dir of ['up','down'] as const){
    const remoteName='/中文-'+dir
    const sourceFile=dir==='up'?'/resumable.bin':'/bytes'
    const local=dir==='up'?file:join(base,'resumed-download')
    const mtime=dir==='up'?(await stat(file)).mtimeMs:(await fs.stat(sourceFile)).mtime*1000
    const part=resumePaths(resume,host,sourceFile,local,dir,source.length,mtime)
    await writeFile(part.meta,JSON.stringify({total:source.length,mtime}))
    const prefix=99137
    await writeFile(dir==='up'?join(remote,part.tmp):part.tmp,source.subarray(0,prefix))
    if(dir==='up')await fresh.upload(ssh,'/',file)
    else await fresh.download(ssh,sourceFile,local)
    assert.equal(changes.at(-1)?.state,'complete',changes.at(-1)?.error)
    assert.ok(changes.some(c=>c.id===changes.at(-1)?.id&&c.bytes===prefix),remoteName)
    assert.ok((await readFile(dir==='up'?join(remote,sourceFile):local)).equals(source))
    await assert.rejects(()=>stat(part.meta))
  }
  await writeFile(file,'new body')
  await fresh.upload(ssh,'/',file,async()=>'skip')
  assert.ok((await readFile(join(remote,'resumable.bin'))).equals(source))
  let prompts=0
  const choose=batchConflicts(async()=>{prompts++;return {action:'both',all:true}})
  await fresh.upload(ssh,'/',file,choose)
  await fresh.upload(ssh,'/',file,choose)
  assert.equal(prompts,1)
  assert.equal(await readFile(join(remote,'resumable (2).bin'),'utf8'),'new body')
  await fresh.upload(ssh,'/',file,async()=>'overwrite')
  assert.equal(changes.at(-1)?.state,'complete',changes.at(-1)?.error)
  assert.equal(await readFile(join(remote,'resumable.bin'),'utf8'),'new body')
  assert.deepEqual(await readdir(resume),[])
  const sshKey = create()
  await sshKey.open({privateKey: Buffer.from(fixture.key)}, size, verify)
  assert.equal(confirmations, 1)
  assert.equal(trust.list()[0].target, target(host))
  await transfers.relay(ssh, '/bytes', sshKey, '/mirror')
  assert.equal(changes.at(-1)?.state, 'complete', changes.at(-1)?.error)
  assert.equal(changes.at(-1)?.destinationId, sshKey.id)
  assert.ok(source.equals(await readFile(join(remote, 'mirror'))))
  await transfers.relay(ssh, '/new-missing', sshKey, '/missing').then(
    () => assert.fail('missing file must fail'), () => undefined)
  await transfers.relay(ssh, '/bytes', sshKey, '/mirror')
  assert.equal(changes.at(-1)?.state,'failed')
  await assert.rejects(()=>fs.read('/bytes'),/1 MB/)
  await writeFile(join(remote,'binary.dat'),Buffer.from([0,1,2]))
  await assert.rejects(()=>fs.read('/binary.dat'),/UTF-8/)
  await writeFile(join(base,'empty'),Buffer.alloc(0))
  await transfers.upload(ssh,'/',join(base,'empty'))
  assert.equal(changes.at(-1)?.state,'complete',changes.at(-1)?.error)
  await transfers.download(ssh,'/empty',join(base,'empty-copy'))
  assert.equal((await stat(join(base,'empty-copy'))).size,0)
  await transfers.relay(ssh,'/empty',sshKey,'/empty-relay')
  assert.equal((await stat(join(remote,'empty-relay'))).size,0)

  // Cancel during the first chunk and ensure the final path and existing local data are untouched.
  const cancel = new TransferManager(event => {
    if (event.kind !== 'transfer') return
    changes.push(event.transfer)
    if (event.transfer.bytes>0 && event.transfer.state==='running') cancel.cancel(event.transfer.id)
  }, join(base, 'transfer-resume'))
  await writeFile(join(base,'cancel-upload'),source)
  await cancel.upload(ssh,'/',join(base,'cancel-upload'))
  assert.equal(changes.at(-1)?.state,'cancelled')
  await writeFile(join(base,'cancel-download'),'original')
  await cancel.download(ssh,'/bytes',join(base,'cancel-download'))
  assert.equal(changes.at(-1)?.state,'cancelled')
  assert.equal(await readFile(join(base,'cancel-download'),'utf8'),'original')
  await cancel.relay(ssh,'/bytes',sshKey,'/cancel-relay')
  assert.equal(changes.at(-1)?.state,'cancelled')
  assert.deepEqual((await readdir(remote)).filter(f=>f.endsWith('.part') || f.startsWith('cancel')),[])
  assert.deepEqual((await readdir(base)).filter(f=>f.endsWith('.part')),[])
  sshKey.disconnect()
  trust.forget(target(host))
  assert.equal(trust.list().length, 0)
  const declined = create()
  await assert.rejects(() => declined.open({password: fixture.password}, size, (_host, key) => trust.verify(target(host), key, async () => false)), /取消/)
  ssh.disconnect()
})

test('directory upload/download and chmod over loopback SFTP', {skip: !process.env.TEST_SSH, timeout: 45000}, async t => {
  await mkdir('.cache', {recursive: true})
  const base = await mkdtemp('.cache/ssh-dir-')
  const remote = join(base, 'remote')
  await mkdir(remote)
  const localRoot = join(base, 'tree')
  await mkdir(join(localRoot, 'sub', 'deep'), {recursive: true})
  await writeFile(join(localRoot, 'a.txt'), 'alpha')
  await writeFile(join(localRoot, 'sub', 'b.bin'), randomBytes(200000))
  await writeFile(join(localRoot, 'sub', 'deep', 'empty'), '')
  const proc = spawn(process.env.PYTHON || 'python3', ['tests/fixture.py', remote], {stdio: ['pipe','pipe','inherit']})
  t.after(async () => { ssh.disconnect(); proc.stdin.end(); if (proc.exitCode === null) await once(proc, 'exit'); await rm(base, {recursive: true, force: true}) })
  const line = await createInterface({input: proc.stdout})[Symbol.asyncIterator]().next()
  assert.ok(!line.done, 'Install asyncssh to run TEST_SSH=1')
  const fixture = JSON.parse(line.value)
  const host: Host = {id: 'test2', address: '127.0.0.1', port: fixture.port, name: 'test2', group: 'tests', user: 'tester', os: 'ubuntu', auth: 'password', proxy:{type:'direct'}}
  const trust = new KnownHosts(join(base, 'known.json'))
  const changes: Transfer[] = []
  const transfers = new TransferManager(event => { if (event.kind === 'transfer') changes.push(event.transfer) }, join(base, 'transfer-resume'))
  const ssh = new RemoteConnection(randomUUID(), host, () => {}, () => {})
  await ssh.open({password: fixture.password}, {rows: 24, cols: 90}, (_h, key) => trust.verify(target(host), key, async () => true))
  const fs = await ssh.files()
  await fs.change({op: 'mkdir', path: '/中文 目录'})
  await transfers.upload(ssh, '/中文 目录', localRoot)
  assert.equal(changes.at(-1)?.state, 'complete', changes.at(-1)?.error)
  assert.equal(changes.at(-1)?.total, 200005)
  const list = await fs.list('/中文 目录/tree')
  assert.ok(list.files.some(f => f.name === 'sub' && f.type === 'dir'))
  assert.equal((await fs.read('/中文 目录/tree/sub/deep/empty')).text, '')
  assert.equal((await fs.read('/中文 目录/tree/a.txt')).text, 'alpha')
  // Directory download into a fresh local path and compare bytes.
  const destLocal = join(base, 'out')
  await transfers.download(ssh, '/中文 目录/tree', destLocal)
  assert.equal(changes.at(-1)?.state, 'complete', changes.at(-1)?.error)
  assert.ok((await readFile(join(destLocal, 'sub', 'b.bin'))).equals(await readFile(join(localRoot, 'sub', 'b.bin'))))
  await assert.rejects(() => transfers.upload(ssh, '/中文 目录', localRoot), /已存在|同名/)
  // chmod action is accepted by RemoteFiles (POSIX bits are not meaningful on Windows).
  await fs.change({op: 'chmod', path: '/中文 目录/tree/a.txt', mode: 0o600})
  await assert.rejects(() => fs.change({op: 'chmod', path: '/中文 目录/tree/a.txt', mode: 0o10000}), /权限值/)
  ssh.disconnect()
})
