import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import ssh2 from 'ssh2'
import { CredentialStore } from '../electron/credential-store.ts'
import { RemoteConnection } from '../electron/connection.ts'
import { TransferManager, resumePaths, batchConflicts } from '../electron/transfers.ts'
import { KnownHosts } from '../electron/known-hosts.ts'
import { target } from '../src/core/shared.ts'
import type { Host, Transfer } from '../src/core/types'

const baseHost:Host={id:'local',address:'127.0.0.1',port:22,name:'loopback',user:'tester',auth:'password',group:'tests',os:'linux',proxy:{type:'direct'}}
const cipher={
  available:()=>true, encrypt:(s:string)=>Buffer.from(s).toString('base64'),
  decrypt:(s:string)=>Buffer.from(s,'base64').toString('utf8'),
}
async function temporary(t:TestContext){
  await mkdir('.cache',{recursive:true})
  const base=await mkdtemp(resolve('.cache/continuity-'))
  t.after(()=>rm(base,{force:true,recursive:true,maxRetries:5}))
  return base
}
test('a remembered password is bound to its original user, address and port, including after restart',async t=>{
  const file=join(await temporary(t),'credentials.json')
  const store=new CredentialStore(file,cipher)
  const password=randomBytes(24).toString('hex')
  await store.setPassword(baseHost,password)
  const reopened=new CredentialStore(file,cipher)
  assert.ok(await reopened.passwordFor({...baseHost,name:'updated'})===password)
  for(const change of [{address:'127.0.0.2'},{port:2222},{user:'different'},{id:'other'}]){
    assert.ok(await reopened.passwordFor({...baseHost,...change})===undefined)
  }
  assert.ok(!(await readFile(file,'utf8')).includes(password))
  await reopened.set(baseHost.id,password) // 0.2.7 entry without an address binding
  assert.ok(await reopened.passwordFor(baseHost)===undefined)
  assert.ok(await reopened.passwordFor(baseHost,async()=>false)===undefined)
  assert.ok(await reopened.passwordFor(baseHost,async()=>true)===password)
})
test('concurrent credential updates retain all entries, failed writes preserve the previous store',async t=>{
  const base=await temporary(t)
  const file=join(base,'credentials.json')
  const store=new CredentialStore(file,cipher)
  await Promise.all(Array.from({length:8},(_,i)=>store.set('session-'+i,'value-'+i)))
  const reopened=new CredentialStore(file,cipher)
  assert.ok((await Promise.all(Array.from({length:8},(_,i)=>reopened.has('session-'+i)))).every(Boolean))
  const original=await readFile(file)
  const locked=new CredentialStore(file,{...cipher,available:()=>false})
  await assert.rejects(locked.set('new','unavailable'),/安全存储/)
  assert.ok((await readFile(file)).equals(original))
  await writeFile(file,'{invalid')
  await assert.rejects(new CredentialStore(file,cipher).set('another','value'),/存储|凭据/)
  assert.equal(await readFile(file,'utf8'),'{invalid')
})

async function fixture(t:TestContext,flag:string){
  const base=await temporary(t)
  const remote=join(base,'remote')
  await mkdir(remote)
  const passphrase=randomBytes(24).toString('base64url')
  const key=flag==='--protected'?ssh2.utils.generateKeyPairSync('ed25519',{cipher:'aes256-ctr',passphrase,rounds:16}):undefined
  const proc=spawn(process.env.PYTHON||'python3',['tests/fixture.py',remote,flag],{stdio:['pipe','pipe','inherit'],windowsHide:true})
  if(key)proc.stdin.write(key.public.trim()+'\n')
  const sessions=new Set<RemoteConnection>()
  t.after(async()=>{
    for(const session of sessions)session.disconnect()
    proc.stdin.end()
    if(proc.exitCode===null)await once(proc,'exit')
  })
  const line=await createInterface({input:proc.stdout})[Symbol.asyncIterator]().next()
  assert.ok(line.value,'Missing AsyncSSH loopback fixture')
  const info=JSON.parse(line.value)
  if(key){info.protectedKey=key.private;info.passphrase=passphrase}
  const host={...baseHost,port:info.port}
  const known=new KnownHosts(join(base,'known.json'))
  const verify=(_host:Host,key:Buffer)=>known.verify(target(host),key,async pin=>pin.fingerprint===info.fingerprint)
  const session=(h:Host=host,stop?:(id:string)=>void)=>{
    const id=randomUUID()
    const conn=new RemoteConnection(id,h,()=>{},()=>{sessions.delete(conn);stop?.(id)})
    sessions.add(conn)
    return conn
  }
  return {base,remote,host,info,verify,session}
}
const options={skip:!process.env.TEST_SSH,timeout:90000}
const size={rows:24,cols:90}
test('encrypted OpenSSH keys ask for a missing passphrase and respect cancellation',options,async t=>{
  const {host,info,verify,session}=await fixture(t,'--protected')
  const keyHost:Host={...host,auth:'key'}
  const cancelled=session(keyHost)
  await assert.rejects(cancelled.open({privateKey:Buffer.from(info.protectedKey)},size,verify,{
    askPassphrase:async()=>undefined,
  }),/口令.*取消/)
  let asked=0
  const conn=session(keyHost)
  await conn.open({privateKey:Buffer.from(info.protectedKey)},size,verify,{
    askPassphrase:async h=>{asked++;assert.equal(h.id,host.id);return info.passphrase},
  })
  assert.equal(asked,1)
  assert.ok(conn.connected)
})
test('multi-prompt keyboard-interactive and cancellation run against loopback SSH',options,async t=>{
  const {host,info,verify,session}=await fixture(t,'--interactive')
  const multi={...host,user:'multi-test'}
  const declined=session(multi)
  await assert.rejects(declined.open({},size,verify,{keyboard:async()=>{throw new Error('decline')}}),/验证已取消/)
  const conn=session(multi)
  await conn.open({},size,verify,{keyboard:async challenge=>{
    assert.deepEqual(challenge.prompts.map(p=>p.echo),[true,false])
    return ['test',info.password]
  }})
  assert.ok(conn.connected)
})
test('directory downloads merge safely, preserve skipped items, handle conflicts per kind and never follow junctions',options,async t=>{
  const {base,remote,info,verify,session}=await fixture(t,'--plain')
  const conn=session()
  await conn.open({password:info.password},size,verify)
  const reports:Transfer[]=[]
  const manager=new TransferManager(e=>reports.push(e.transfer),join(base,'resume'))
  const dest=join(base,'local')
  const source=join(remote,'tree')
  await mkdir(join(source,'nested'),{recursive:true})
  await mkdir(join(dest,'nested'),{recursive:true})
  for(const name of ['a.txt','b.txt','nested/c.txt']){
    await writeFile(join(source,name),'incoming')
    await writeFile(join(dest,name),'original')
  }
  await writeFile(join(dest,'only-here'),'retained')
  const choices:boolean[]=[]
  const choose=batchConflicts(async(_path,directory,canReplace)=>{
    assert.ok(canReplace)
    choices.push(directory)
    return {action:directory?'overwrite':'both',all:true}
  })
  await manager.download(conn,'/tree',dest,choose)
  assert.equal(reports.at(-1)?.state,'complete',reports.at(-1)?.error)
  assert.deepEqual(choices,[true,false])
  assert.equal(await readFile(join(dest,'nested/c (1).txt'),'utf8'),'incoming')
  assert.equal(await readFile(join(dest,'b (1).txt'),'utf8'),'incoming')
  assert.equal(await readFile(join(dest,'a.txt'),'utf8'),'original')
  await manager.download(conn,'/tree/a.txt',join(dest,'a.txt'),async()=>'skip')
  assert.equal(await readFile(join(dest,'a.txt'),'utf8'),'original')
  await manager.download(conn,'/tree/a.txt',join(dest,'a.txt'),async()=>'overwrite')
  assert.equal(await readFile(join(dest,'a.txt'),'utf8'),'incoming')
  await manager.download(conn,'/tree',dest,async()=>'both')
  assert.equal(await readFile(join(base,'local (1)/nested/c.txt'),'utf8'),'incoming')
  assert.equal(await readFile(join(dest,'only-here'),'utf8'),'retained')
  const outside=join(base,'outside')
  await mkdir(outside)
  await mkdir(join(source,'link'))
  await writeFile(join(source,'link/never-write'),'blocked')
  await symlink(outside,join(dest,'link'),process.platform==='win32'?'junction':'dir')
  await manager.download(conn,'/tree',dest,async(_path,_directory,canReplace)=>canReplace?'overwrite':'both')
  assert.equal(reports.at(-1)?.state,'complete',reports.at(-1)?.error)
  assert.deepEqual(await readdir(outside),[])
  assert.equal(await readFile(join(dest,'link (1)/never-write'),'utf8'),'blocked')
  const local=join(dest,'b.txt')
  await manager.download(conn,'/tree/b.txt',local,async()=>{
    await writeFile(local,'newer local version')
    return 'overwrite'
  })
  assert.equal(reports.at(-1)?.state,'failed')
  assert.equal(await readFile(local,'utf8'),'newer local version')
})
for(const direction of ['up','down'] as const)test('resume after disconnect during a real SFTP '+direction+' transfer',options,async t=>{
  const {base,remote,host,info,verify,session}=await fixture(t,'--slow')
  const resume=join(base,'transfer-resume')
  const transfers:Transfer[]=[]
  const manager=()=>new TransferManager(event=>transfers.push(event.transfer),resume)
  const first=manager()
  const conn=session(host,id=>first.stop(id))
  await conn.open({password:info.password},size,verify)
  const source=randomBytes(2*1024*1024+127)
  const local=join(base,'payload.bin')
  const far=join(remote,'payload.bin')
  const up=direction==='up'
  await writeFile(up?local:far,source)
  const mtime=up?(await stat(local)).mtimeMs:(await (await conn.files()).stat('/payload.bin')).mtime*1000
  const part=resumePaths(resume,host,'/payload.bin',local,direction,source.length,mtime)
  const scratch=up?join(remote,part.tmp):part.tmp
  const send=(m:TransferManager,c:RemoteConnection)=>up?m.upload(c,'/',local):m.download(c,'/payload.bin',local)
  const job=send(first,conn)
  for(let i=0;i<500;i++){
    if(await stat(scratch).then(s=>s.size>65536,()=>false))break
    await delay(10)
  }
  conn.disconnect()
  await job
  assert.equal(transfers.at(-1)?.state,'failed')
  assert.match(transfers.at(-1)?.error??'',/续传/)
  await assert.rejects(stat(up?far:local))
  assert.ok((await stat(part.meta)).isFile())
  const next=session()
  await next.open({password:info.password},size,verify)
  const offset=(await stat(scratch)).size
  assert.ok(offset>0&&offset<source.length)
  transfers.length=0
  await send(manager(),next)
  assert.equal(transfers.find(x=>x.bytes>0)?.bytes,offset)
  assert.equal(transfers.at(-1)?.state,'complete',transfers.at(-1)?.error)
  assert.ok(source.equals(await readFile(up?far:local)))
  assert.deepEqual(await readdir(resume),[])
  await assert.rejects(stat(scratch))
})
