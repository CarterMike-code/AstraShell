import {test, type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {mkdtemp,rm,writeFile,readFile,mkdir,readdir,stat,utimes,symlink} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {setTimeout as wait} from 'node:timers/promises'
import {KnownHosts} from '../electron/known-hosts.ts'
import {RemoteConnection} from '../electron/connection.ts'
import {batchConflicts, TransferManager} from '../electron/transfers.ts'
import {transferBatch} from '../electron/transfer-pool.ts'
import {listingOwner} from '../electron/files.ts'
import {exclusionRules} from '../electron/directory-sync.ts'
import {combineTail,hexDump,imageType,PAGE_SIZE,textChunk} from '../src/core/preview.ts'
import type {Host, Transfer} from '../src/core/types'
import {target} from '../src/core/shared.ts'

const sshOnly={timeout:90000,skip:!process.env.TEST_SSH}
async function fixture(t:TestContext) {
  const base=await mkdtemp(join(tmpdir(),'astra-sftp-'))
  t.after(()=>rm(base,{recursive:true,force:true,maxRetries:5}))
  const remote=join(base,'remote'),local=join(base,'local')
  await mkdir(remote);await mkdir(local)
  const child=spawn(process.env.PYTHON||'python',['tests/fixture.py',remote,'--slow'],{windowsHide:true,stdio:['pipe','pipe','inherit']})
  const sessions:RemoteConnection[]=[]
  t.after(async()=>{
    for(const session of sessions)session.disconnect()
    child.stdin.end()
    if(child.exitCode===null)await once(child,'exit')
  })
  const line=await createInterface({input:child.stdout})[Symbol.asyncIterator]().next()
  assert.ok(line.value)
  const info=JSON.parse(line.value)
  const pins=new KnownHosts(join(base,'known.json'))
  const host:Host={id:'test',name:'loopback',group:'isolated',user:'tester',address:'127.0.0.1',port:info.port,auth:'password',os:'linux',proxy:{type:'direct'}}
  const open=async()=>{
    const conn=new RemoteConnection('session-'+sessions.length,host,()=>{},()=>{})
    sessions.push(conn)
    await conn.open({password:info.password},{cols:80,rows:24},(h,key)=>pins.verify(target(h),key,async p=>p.fingerprint===info.fingerprint))
    return conn
  }
  const events:Transfer[]=[]
  const manager=new TransferManager(e=>events.push(e.transfer),join(base,'resume'))
  return {base,remote,local,open,manager,events}
}

test('three transfer lanes bound concurrency, serialize collisions and do not stack prompts',async()=>{
  let max=0,running=0,prompts=0
  const active=new Set<string>()
  const choose=batchConflicts(async()=>{prompts++;await wait(10);return {action:'both',all:true}})
  await transferBatch(['A','b','a','c','d','B'],x=>x,async name=>{
    const normalized=name.toLowerCase()
    assert.equal(active.has(normalized),false)
    active.add(normalized)
    max=Math.max(++running,max)
    assert.equal(await choose(name,false,true),'both')
    await wait(10)
    active.delete(normalized)
    running--
  })
  assert.equal(max,3)
  assert.equal(prompts,1)
})

test('preview never infers an image from its extension and handles UTF-8 page boundaries',()=>{
  assert.throws(()=>imageType(Buffer.from('<svg/>')))
  assert.equal(imageType(Buffer.from([137,80,78,71,13,10,26,10])),'image/png')
  const raw={offset:0,size:7,mtime:0,bytes:Buffer.from('爱你!')}
  const right={...raw,offset:4,bytes:raw.bytes.subarray(4)}
  assert.equal(textChunk(raw,0,4,'utf-8')+textChunk(right,4,4,'utf-8'),'爱你!')
  assert.match(hexDump(raw),/00000000   e7 88 b1/)
  const left={...raw,offset:0,bytes:Buffer.alloc(PAGE_SIZE*2)}
  const tail=combineTail(left,{...raw,offset:PAGE_SIZE*2})
  assert.equal(tail.bytes.length,PAGE_SIZE*2)
  assert.equal(tail.offset,7)
  assert.equal(listingOwner('-rw-r--r-- 1 admin staff 80 Jan 1 2020 file'),'admin:staff')
  assert.equal(listingOwner('unknown',123),'123')
  const excluded=exclusionRules(['*.tmp','cache/**/scratch'])
  for(const name of ['x/.env.test','test.key','node_modules','abc.tmp','cache/a/b/scratch'])assert.equal(excluded(name),true)
  assert.equal(excluded('notes.txt'),false)
  assert.throws(()=>exclusionRules(['../outside']))
})

test('paged SFTP, paused transfers, preserved mtime and recursive relay use live loopback streams',sshOnly,async t=>{
  const {remote,local,open,manager,events}=await fixture(t)
  const conn=await open(),fs=await conn.files()
  const data=randomBytes(1500000)
  await writeFile(join(local,'large.bin'),data)
  await utimes(join(local,'large.bin'),1700000000,1700000000)
  manager.setSpeedLimit(400000)
  const work=manager.upload(conn,'/',join(local,'large.bin'))
  for(let i=0;i<250&&!events.some(x=>x.bytes>0);i++)await wait(10)
  const id=events[0].id
  manager.pause(id,true)
  await wait(220)
  const frozen=events.at(-1)!
  assert.equal(frozen.paused,true)
  await wait(260)
  assert.equal(events.at(-1)?.bytes,frozen.bytes)
  manager.pause(id,false);manager.setSpeedLimit(0)
  await work
  assert.equal(events.at(-1)?.state,'complete',events.at(-1)?.error)
  const page=await fs.window('/large.bin',8433,131072)
  assert.ok(data.subarray(8433,8433+131072).equals(page.bytes))
  assert.equal(page.mtime,1700000000000)
  assert.ok(data.subarray(-50).equals((await fs.window('/large.bin','end',50)).bytes))
  assert.equal((await fs.window('/large.bin',2000000,10)).bytes.length,0)
  await assert.rejects(()=>fs.window('/large.bin',0,262145))
  await assert.rejects(()=>fs.window('/large.bin',-1,1))
  let active=0,max=0
  const original=fs.sftp.read.bind(fs.sftp)
  fs.sftp.read=(handle,bytes,offset,length,position,done)=>{
    max=Math.max(++active,max)
    original(handle,bytes,offset,length,position,(...args)=>{active--;done(...args)})
  }
  await manager.download(conn,'/large.bin',join(local,'recv.bin'))
  assert.equal(events.at(-1)?.state,'complete',events.at(-1)?.error)
  assert.equal(max,4)
  assert.ok(data.equals(await readFile(join(local,'recv.bin'))))
  assert.equal((await stat(join(local,'recv.bin'))).mtimeMs,1700000000000)
  await mkdir(join(remote,'tree','sub'),{recursive:true})
  await writeFile(join(remote,'tree','sub','hello.txt'),'loopback')
  const other=await open()
  await manager.relay(conn,'/tree',other,'/copy')
  assert.equal(events.at(-1)?.state,'complete',events.at(-1)?.error)
  assert.equal(await readFile(join(remote,'copy','sub','hello.txt'),'utf8'),'loopback')
  await manager.relay(conn,'/tree',other,'/copy')
  assert.equal(events.at(-1)?.state,'failed')
})

test('directory tickets bind to session and exact files, skip conflicts and fail closed on swaps',sshOnly,async t=>{
  const {base,remote,local,open,manager}=await fixture(t)
  const conn=await open()
  const far=join(remote,'target')
  await mkdir(far)
  await mkdir(join(local,'folder'))
  await writeFile(join(local,'folder','from-local'),'local')
  await writeFile(join(far,'remote-only'),'remote')
  for(const dir of [local,far]){
    await writeFile(join(dir,'same'),'same')
    await writeFile(join(dir,'conflict'),dir===local?'one':'two')
    await utimes(join(dir,'conflict'),1700000000,1700000000)
  }
  await writeFile(join(local,'.env'),'fixture')
  await writeFile(join(far,'skip.tmp'),'fixture')
  const plan=await manager.planSync(conn,local,'/target','both',['*.tmp'])
  assert.deepEqual(plan.added,['folder/from-local'])
  assert.deepEqual(plan.downloads,['remote-only'])
  assert.deepEqual(plan.conflicts,['conflict'])
  assert.equal(plan.excluded,2)
  assert.equal(plan.skipped,1)
  await writeFile(join(local,'not-approved'),'new')
  await assert.rejects(()=>manager.applySync({} as RemoteConnection,plan.ticket),/失效/)
  const result=await manager.applySync(conn,plan.ticket)
  assert.deepEqual(result,{uploaded:1,downloaded:1,skipped:1})
  await assert.rejects(()=>manager.applySync(conn,plan.ticket),/失效/)
  assert.equal(await readFile(join(far,'folder','from-local'),'utf8'),'local')
  assert.equal(await readFile(join(local,'remote-only'),'utf8'),'remote')
  assert.ok(!(await readdir(far)).includes('not-approved'))
  assert.ok(!(await readdir(local)).includes('skip.tmp'))
  const pull=await manager.planSync(conn,local,'/target','down',['*.tmp'])
  assert.deepEqual(pull.replacedLocal,['conflict'])
  await writeFile(join(local,'conflict'),'changed after approval')
  await assert.rejects(()=>manager.applySync(conn,pull.ticket))
  assert.equal(await readFile(join(local,'conflict'),'utf8'),'changed after approval')
  await mkdir(join(far,'new-folder'))
  await writeFile(join(far,'new-folder','test'),'remote')
  const next=await manager.planSync(conn,local,'/target','down',['*.tmp','conflict'])
  const outside=join(base,'outside')
  await mkdir(outside)
  await symlink(outside,join(local,'new-folder'),process.platform==='win32'?'junction':'dir')
  await assert.rejects(()=>manager.applySync(conn,next.ticket))
  assert.deepEqual(await readdir(outside),[])
  await assert.rejects(()=>manager.planSync(conn,local,'/missing','up',[]))
})

import {zipSync,strToU8} from 'fflate'
import {gzipSync,zstdCompressSync} from 'node:zlib'
import {Archives,readArchive} from '../electron/archive.ts'
const zipSample=(name:string,text='fixture')=>Buffer.from(zipSync({[name]:strToU8(text)}))
function tarSample(name:string,type='0'){
  const buf=Buffer.alloc(2048)
  buf.write(name)
  buf.write('00000000003',124)
  buf.fill(32,148,156)
  buf.write(type,156)
  const sum=buf.subarray(0,512).reduce((n,b)=>n+b,0)
  buf.write(sum.toString(8).padStart(6,'0')+'\0 ',148)
  buf.write('abc',512)
  return buf
}
test('archive parser rejects links, traversal, case aliases, invalid sizes and corrupt streams',async()=>{
  for(const name of ['../evil','/absolute','sub\\evil','C:/test','sub/../../x','nul','a\u202etxt','./../y','././x','a.']){
    await assert.rejects(readArchive('x.zip',zipSample(name)))
    await assert.rejects(readArchive('x.tar',tarSample(name)))
  }
  const tar=tarSample('tree/x')
  for(const [name,buf] of [['x.tar',tar],['x.tgz',gzipSync(tar)],['x.tar.zst',zstdCompressSync(tar)]] as const){
    const entry=(await readArchive(name,buf))[0]
    assert.equal(entry.name,'tree/x')
    assert.equal(entry.data.toString(),'abc')
  }
  for(const type of ['1','2','3','x','g','S'])await assert.rejects(readArchive('x.tar',tarSample('a',type)))
  const unsafe:Record<string,Uint8Array>[]=[{a:strToU8('1'),A:strToU8('2')},{a:strToU8('1'),'a/b':strToU8('2')}]
  for(const fields of unsafe){
    await assert.rejects(readArchive('x.zip',Buffer.from(zipSync(fields))))
  }
  for(const offset of [14,22,30,31]){
    const buf=zipSample('file')
    buf[offset]^=1
    await assert.rejects(readArchive('x.zip',buf))
  }
  const symlink=zipSample('link')
  symlink.writeUInt32LE(0xa1ff0000,symlink.readUInt32LE(symlink.length-6)+38)
  await assert.rejects(readArchive('x.zip',symlink))
})

test('SFTP archive approval binds session and archive bytes, stages in a fresh directory, never overwrites',sshOnly,async t=>{
  const {remote,open}=await fixture(t)
  const fs=await (await open()).files()
  const other=await (await open()).files()
  const store=new Archives()
  const file=join(remote,'input.zip')
  await writeFile(file,zipSample('tree/a.txt'))
  const show=()=>store.preview(fs,'/input.zip')
  await assert.rejects(store.extract(other,(await show()).ticket,()=>true))
  const stale=await show()
  await writeFile(file,zipSample('b'))
  await assert.rejects(store.extract(fs,stale.ticket,()=>true),/更改/)
  await writeFile(file,zipSample('tree/a.txt'))
  const plan=await show()
  assert.deepEqual(plan.entries,[{name:'tree/a.txt',dir:false,size:7}])
  assert.deepEqual(await readdir(remote),['input.zip'])
  await store.extract(fs,plan.ticket,()=>true)
  await assert.rejects(store.extract(fs,plan.ticket,()=>true),/失效/)
  await assert.rejects(store.extract(fs,(await show()).ticket,()=>true))
  assert.equal(await readFile(join(remote,'input.zip.unpacked/tree/a.txt'),'utf8'),'fixture')
  assert.deepEqual((await readdir(remote)).sort(),['input.zip','input.zip.unpacked'])
})

import {TextWatch} from '../electron/watch-text.ts'
test('live text return follows just reviewed paths, blocks concurrent remote edits and stops for secrets',sshOnly,async t=>{
  const {remote,local,open,manager}=await fixture(t)
  const conn=await open()
  const localFile=join(local,'app.txt'),far=join(remote,'app.txt')
  await writeFile(localFile,'initial')
  await writeFile(far,'initial')
  const seen:number[]=[]
  const watch=new TextWatch(()=>'',(_id,n)=>seen.push(n),80)
  t.after(()=>watch.clear())
  const plan=await manager.planSync(conn,local,'/','up',[])
  assert.deepEqual(plan.watchable,['app.txt'])
  await manager.applySync(conn,plan.ticket,p=>watch.directory(conn,p.localDir,p.remoteDir,p.watchable!,()=>true))
  await writeFile(join(local,'unapproved.txt'),'other')
  await writeFile(localFile,'reviewed')
  const waitFor=async(test:()=>boolean)=>{
    for(let i=0;i<200&&!test();i++)await wait(75)
    assert.equal(test(),true)
  }
  await waitFor(()=>seen.length>=2)
  assert.deepEqual(seen,[1,1])
  assert.equal(await readFile(far,'utf8'),'reviewed')
  assert.equal((await readdir(remote)).includes('unapproved.txt'),false)
  await writeFile(far,'conflict')
  await writeFile(localFile,'cannot overwrite')
  await waitFor(()=>seen.at(-1)===0)
  assert.equal(await readFile(far,'utf8'),'conflict')
  const copy=join(local,'external.txt')
  await watch.external(conn,'/app.txt',copy,()=>true)
  assert.equal(await readFile(copy,'utf8'),'conflict')
  await writeFile(copy,'password=fake-value')
  await waitFor(()=>seen.at(-1)===0)
  assert.equal(await readFile(far,'utf8'),'conflict')
  await assert.rejects(watch.external(conn,'/app.txt',copy,()=>true))
  await assert.rejects(watch.external(conn,'/.env',join(local,'other.txt'),()=>true))
})
