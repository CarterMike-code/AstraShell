import {test} from 'node:test'
import {compareText} from '../src/core/compare.ts'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {describeKey,KnownHosts} from '../electron/known-hosts.ts'
import {assertPath} from '../electron/files.ts'
import {parseSample} from '../electron/metrics.ts'
import {exportProfiles,importProfiles} from '../src/core/config.ts'
import {demoMetric,DemoFiles,sampleHosts} from '../src/core/demo.ts'
import {paths,permissions,formatBytes,validHost,target,validAddress,validName,TEXT_LIMIT} from '../src/core/shared.ts'
import type {Host} from '../src/core/types.ts'

const host:Host = {id:'first',name:'Project 1',address:'dev.EXAMPLE.org',port:2222,user:'demo',os:'ubuntu',group:'Development',auth:'key'}

test('addresses and ports accept literal hosts, IPv4 and IPv6',()=>{
  for(const name of ['example.org','测试.中国','a_b','localhost','192.0.2.42','2001:db8::1','::1']) assert.equal(validAddress(name),true,name)
  for(const name of ['','..','example..com','255.256.54.0','123','a..','::1:bad:host','http://example.org','admin@example.org','foo:22','bad name','a/b','test\n']) assert.equal(validAddress(name),false,name)
  for(const port of [0,65536,2.5,-1,Number.NaN]) assert.equal(validHost({...host,port}),false)
  assert.equal(validHost({...host,user:'example:secret'}),false)
  assert.equal(target(host),'dev.example.org:2222')
  assert.equal(target({...host,address:'2001:db8::68'}),'[2001:db8::68]:2222')
})
test('export strips credentials and demo profiles; import validates, rekeys and deduplicates',()=>{
  const expanded={...host,password:'pw',keyPath:'/private-key',passphrase:'pp',demo:false}
  const exported=exportProfiles([expanded,sampleHosts[2]])
  const item=JSON.parse(exported).hosts[0]
  for(const name of ['password','keyPath','passphrase','demo']) assert.equal(Object.hasOwn(item,name),false)
  const profiles=importProfiles(exported,[])
  assert.equal(profiles.length,1)
  assert.notEqual(profiles[0].id,host.id)
  assert.deepEqual(importProfiles(exported,[host]),[])
  const envelope=(hosts:Host[])=>JSON.stringify({format:'AstraShell',version:1,hosts})
  assert.equal(importProfiles(envelope([expanded,expanded]),[]).length,1)
  assert.throws(()=>importProfiles(envelope([{...host,port:65536}]),[]))
  assert.throws(()=>importProfiles(envelope(sampleHosts),[]))
  assert.throws(()=>importProfiles(envelope(Array(1001).fill(host)),[]))
  for(const doc of ['no','{}','null','[]',JSON.stringify({format:'AstraShell',version:2,hosts:[host]})]) assert.throws(()=>importProfiles(doc,[]))
})
test('POSIX paths, display formats and protected filenames',()=>{
  assert.equal(paths.parent('/'),'/')
  assert.equal(paths.join('/abc','../c//d/.'),'/c/d')
  assert.equal(paths.join('/abc','/other'),'/other')
  assert.equal(paths.basename('/home/白 空.txt'),'白 空.txt')
  for (const p of ['/','/a/b/','a','/../d','/a/../b','//foo','/a//b','/a/\n','/a/\0b']) assert.throws(()=>assertPath(p,true))
  assert.doesNotThrow(()=>assertPath('/'))
  assert.doesNotThrow(()=>assertPath('/文件 名',true))
  for(const name of ['.','..','bad/name','bad\u0001','x'.repeat(256)]) assert.equal(validName(name),false)
  assert.equal(permissions(0o4755,'file'),'-rwsr-xr-x')
  assert.equal(permissions(0o1777,'dir'),'drwxrwxrwt')
  assert.equal(formatBytes(1536,1,true),'1.5 KB/s')
})
test('example files enforce revisions, type and size, and preserve nested paths across rename',()=>{
  const fs=new DemoFiles(sampleHosts[0])
  fs.change({op:'mkdir',path:'/root/a'})
  fs.change({op:'write',path:'/root/a/doc',text:'old'})
  assert.throws(()=>fs.change({op:'remove',path:'/root/a',directory:true}),/空目录/)
  fs.change({op:'rename',path:'/root/a',target:'/root/b'})
  const revision=fs.read('/root/b/doc').revision
  fs.change({op:'write',path:'/root/b/doc',revision,text:'中文'})
  assert.throws(()=>fs.change({op:'write',path:'/root/b/doc',revision,text:'old'}),/更改/)
  assert.equal(fs.read('/root/b/doc').text,'中文')
  fs.upload('/root/null',Uint8Array.of(0))
  fs.upload('/root/big',new Uint8Array(TEXT_LIMIT+1))
  assert.throws(()=>fs.read('/root/null'),/UTF-8/)
  assert.throws(()=>fs.read('/root/big'),/1 MB/)
  assert.throws(()=>fs.upload('/root/null',Uint8Array.of(1)),/同名/)
})
test('sample parsing uses counter differences, recovers from resets and rejects malformed data',()=>{
  const sample=(counters:string,rx:number,tx:number)=>[
    'banner','ASTRA1','cpu '+counters,'cores 8','mem 1024 384','disk 4096 2048','net '+rx+' '+tx,
    'up 1234.5','load 1.2 1.3 1.4','os "Test OS"','kernel 6.3.1',''
  ].join('\n')
  const first=parseSample(sample('10 0 15 70 5 0 0 0',800,250),10000,8)
  assert.equal(first.sample.cpu,25)
  assert.equal(first.sample.memory,640*1024)
  assert.equal(first.sample.os,'Test OS')
  assert.equal(first.sample.uptime,1234)
  assert.equal(first.sample.rx,0)
  const second=parseSample(sample('20 0 15 80 5 0 0 0',1800,450),12000,7,first.counters)
  assert.equal(second.sample.cpu,50)
  assert.equal(second.sample.rx,500)
  assert.equal(second.sample.tx,100)
  const reset=parseSample(sample('1 0 1 2 0 0 0 0',0,0),13000,8,second.counters)
  assert.equal(reset.sample.rx,0)
  assert.equal(reset.sample.cpu,50)
  for (const bad of ['missing','ASTRA1\n','ASTRA1\ncpu foo\n']) assert.throws(()=>parseSample(bad,0,0))
  for (const h of sampleHosts) {
    const m=demoMetric(h,1,0)
    assert.ok(m.cpu>=0 && m.cpu<=100 && m.memory<=m.memoryTotal && m.disk<=m.diskTotal)
  }
})
test('host trust fails closed, never re-prompts on a mismatch, and detects concurrent first connections',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'astra-known-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'trust.json')
  const pins=new KnownHosts(file)
  const first=Buffer.concat([Buffer.from([0,0,0,11]),Buffer.from('ssh-ed25519'),Buffer.from([0,0,0,32]),Buffer.alloc(32,1)])
  const second=Buffer.from(first)
  second[second.length-1]=2
  const key=target(host)
  assert.throws(()=>describeKey(key,Buffer.alloc(4)))
  assert.equal(describeKey(key,first).algorithm,'ssh-ed25519')
  await assert.rejects(pins.verify(key,first,async()=>false),/取消/)
  assert.equal(pins.list().length,0)
  await assert.rejects(pins.verify(key,second,async()=>{
    await pins.verify(key,first,async()=>true)
    return true
  }),/指纹发生变化/)
  assert.equal(pins.list().length,1)
  if (process.platform!=='win32') assert.equal((await stat(file)).mode & 0o077,0)
  const shouldNotAsk=async()=>{throw new Error('unexpected trust prompt')}
  await pins.verify(key,first,shouldNotAsk)
  await assert.rejects(pins.verify(key,second,shouldNotAsk),/指纹发生变化/)
  const original=await readFile(file,'utf8')
  await writeFile(file,'invalid-data')
  await assert.rejects(pins.verify(key,first,shouldNotAsk),/停止连接/)
  await writeFile(file,original)
  pins.forget(key)
  assert.deepEqual(pins.list(),[])
})


test('read-only diff keeps line numbers, final newlines and context',()=>{
  const unchanged=compareText('same\n','same\n')
  assert.deepEqual(unchanged,{groups:0,removed:0,added:0,rows:[]})
  const changes=compareText('a\nb\nc\n','a\nd\nc\ne')
  assert.equal(changes.groups,2)
  assert.equal(changes.added,2)
  assert.equal(changes.removed,1)
  assert.deepEqual(changes.rows.at(-1),{kind:'change',group:1,left:undefined,right:{number:4,text:'e',ending:'无换行'}})
  const endings=compareText('a\nb\r\n','a\nb').rows[1]
  assert.equal(endings.kind,'change')
  if (endings.kind==='change') {
    assert.equal(endings.left?.ending,'CRLF')
    assert.equal(endings.right?.ending,'无换行')
  }
  const a='x\n'.repeat(32)
  const b='y\n'.repeat(32)
  const context=compareText(a+'before\n'+b,a+'after\n'+b)
  assert.equal(context.rows[0].kind,'skip')
  assert.equal(context.rows.at(-1)?.kind,'skip')
  assert.equal(context.rows.length,11)
  assert.deepEqual(context.rows[5],{kind:'change',group:0,left:{text:'before',number:33,ending:'LF'},right:{text:'after',number:33,ending:'LF'}})
  assert.throws(()=>compareText('a\n'.repeat(20001),''),/过大/)
})

