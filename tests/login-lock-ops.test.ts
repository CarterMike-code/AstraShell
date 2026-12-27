import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import ssh2 from 'ssh2'
import {LoginTickets} from '../electron/login-tickets.ts'
import {generateSshKeyPair} from '../electron/local-ssh.ts'
import {grid,layout,leaves,pair,substitute} from '../src/core/panes.ts'
import type {Host} from '../src/core/types.ts'
const host:Host={id:'demo',name:'One',address:'127.0.0.1',port:22,auth:'password',group:'A/B',user:'tester',os:'linux'}
test('login tickets are single-use and bound to host ID, target, account and method even on failures',()=>{
  const tickets=new LoginTickets()
  const secret=randomBytes(28).toString('hex')
  const add=()=>{const id=randomUUID();tickets.stage(id,host,{password:secret});return id}
  for(const patch of [{id:'2'},{user:'other'},{port:2222},{address:'::1'},{auth:'agent'}] as Partial<Host>[]){
    const id=add()
    assert.throws(()=>tickets.take(id,{...host,...patch}),/过期/)
    assert.throws(()=>tickets.take(id,host),/过期/)
  }
  const id=add()
  tickets.stage(id,host,{password:'different'})
  assert.ok(tickets.take(id,host).password===secret)
  assert.throws(()=>tickets.take(id,host))
  const dropped=add()
  tickets.discard(dropped)
  assert.throws(()=>tickets.take(dropped,host))
  const any=add()
  tickets.clear()
  assert.throws(()=>tickets.take(any,host))
})
test('login tickets expire even if the event loop is delayed and reject malformed IDs and exhaustion',()=>{
  let time=1000
  const tickets=new LoginTickets(()=>time)
  const id=randomUUID()
  tickets.stage(id,host,{remember:true})
  time+=60000
  assert.throws(()=>tickets.take(id,host))
  for(const key of ['','-'.repeat(36),'a'.repeat(36)]){
    tickets.stage(key,host,{remember:true})
    assert.throws(()=>tickets.take(key,host))
  }
  for(let i=0;i<64;i++)tickets.stage(randomUUID(),host,{})
  const overflow=randomUUID()
  tickets.stage(overflow,host,{})
  assert.throws(()=>tickets.take(overflow,host))
  tickets.clear()
})
test('OpenSSH keys generated inside the process unlock with the original passphrase and preserve unrelated files',async t=>{
  const dir=await mkdtemp('.cache/key-r3-')
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:5}))
  const passphrase=randomBytes(27).toString('base64url')
  for(const algorithm of ['ed25519','ecdsa','rsa'] as const){
    const name='id_'+algorithm
    const result=await generateSshKeyPair(dir,{name,algorithm,passphrase,comment:'r3-local'})
    const raw=await readFile(join(dir,name))
    try{
      assert.ok(!raw.includes(passphrase)&&!JSON.stringify(result).includes(passphrase))
      assert.ok(ssh2.utils.parseKey(raw) instanceof Error)
      assert.ok(ssh2.utils.parseKey(raw,'wrong') instanceof Error)
      const priv=ssh2.utils.parseKey(raw,passphrase)
      const pub=ssh2.utils.parseKey(result.publicKey)
      assert.ok(!(priv instanceof Error)&&!(pub instanceof Error))
      assert.ok(priv.isPrivateKey()&&priv.getPublicSSH().equals(pub.getPublicSSH()))
      assert.ok(result.publicKey.includes('r3-local'))
    }finally{raw.fill(0)}
  }
  await writeFile(join(dir,'collision.pub'),'preserve')
  await assert.rejects(generateSshKeyPair(dir,{name:'collision'}))
  assert.equal(await readFile(join(dir,'collision.pub'),'utf8'),'preserve')
  await assert.rejects(generateSshKeyPair(dir,{name:'x',algorithm:'rsa',bits:1024}))
})
test('nested split geometry covers the surface once and collapses only the removed leaf',()=>{
  const tree=substitute(grid(['a','b','c','d']),'a',pair('vertical','a','e'))!
  const {boxes,handles}=layout(tree)
  assert.equal(handles.length,4)
  assert.equal([...boxes.values()].reduce((total,b)=>total+b.h*b.w,0),10000)
  handles[2].node.ratio=.36
  assert.equal(layout(tree).boxes.get('a')!.h,18)
  const after=substitute(tree,'b',null)!
  assert.deepEqual(leaves(after),['a','e','c','d'])
  assert.equal(layout(after).boxes.get('a')!.h,18)
  assert.deepEqual(layout(after).boxes.get('d'),boxes.get('d'))
})

import {ScreenLock} from '../electron/screen-lock.ts'
test('application lock persists a verifier only, rate limits, locks after idle and fails closed if damaged',async t=>{
  const dir=await mkdtemp('.cache/lock-r3-')
  t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:5}))
  const file=join(dir,'lock.json')
  let now=1000
  const lock=new ScreenLock(file,()=>now)
  await lock.load()
  const secret=randomBytes(32).toString('hex')
  assert.equal(await lock.change('',secret,1),true)
  assert.ok(!(await readFile(file,'utf8')).includes(secret))
  now+=59000
  assert.equal(lock.idle(),false)
  now+=1001
  assert.ok(lock.idle())
  lock.lock()
  assert.equal(await lock.change(secret,'',0),false)
  assert.equal(await lock.change('incorrect',undefined,0),false)
  assert.equal(await lock.change(secret,undefined,0),false)
  now+=1000
  assert.ok(await lock.change(secret,undefined,0))
  const again=new ScreenLock(file)
  await again.load()
  assert.ok(again.locked)
  assert.ok(await again.change(secret,undefined,0))
  assert.ok(await again.change(secret,'',0))
  await writeFile(file,'malformed')
  await again.load()
  assert.ok(again.locked&&again.status.broken)
})

import {OutputRules,compileRule} from '../src/core/output-rules.ts'
test('custom highlights span split output, reject costly patterns and leave alternative screens untouched',()=>{
  let out='',alerts=0
  const handler=new OutputRules(s=>out+=s,()=>alerts++)
  const rule={pattern:'build [0-9]',foreground:'#ff8800',exact:false,alert:true,regex:true,hostId:'x'}
  assert.throws(()=>compileRule({...rule,pattern:'(a+)+$'}))
  handler.configure([rule],'y')
  assert.equal(handler.active,false)
  handler.configure([rule],'x')
  handler.push('Bui')
  handler.push('ld 3\nBuild 5\n')
  assert.ok(out.includes('\x1b[38;2;255;136;0mBuild 3'))
  assert.equal(alerts,1)
  out=''
  handler.push('\x1b[?10');handler.push('49h');handler.push('Build 3\n')
  assert.equal(out,'\x1b[?1049hBuild 3\n')
  handler.flush()
})

import {dockerRows,containerAction,processFiles} from '../src/core/ops-catalog.ts'
import {validUnitName,parseSystemdServices} from '../src/components/Ops.tsx'
test('operations accept validated IDs and full systemd units, never command fragments',()=>{
  const id='ab'.repeat(32)
  const rows=dockerRows(id+'\tdemo\tlocal\tUp\nbad; id\tbad\timage\tUp')
  assert.equal(rows.length,1)
  assert.equal(containerAction(id,'restart'),'docker restart '+id)
  assert.throws(()=>containerAction(id,'restart; id'))
  assert.throws(()=>containerAction('$(id)','stop'))
  assert.throws(()=>processFiles('2;id'))
  for(const name of ['cron.timer','sshd.socket','graphical.target']){
    assert.ok(validUnitName(name))
    assert.equal(parseSystemdServices(name+' loaded active running sample')[0].unit,name)
  }
})

import {parseSample} from '../electron/metrics.ts'
test('container memory uses the finite cap and rejects unlimited or malformed counters',()=>{
  const raw='ASTRA1\ncpu 21 0 8 120 7 1 2 0\ncores 2\nmem 1048576 524288\nnet 102400 453\nup 5960\nload 0.03 0.00 0.01\ndisk 204800 102400\n'
  const read=(v:string)=>parseSample(raw+'cgmem '+v+'\n',1,1).sample
  assert.equal(read('1048576 262144').memory,262144)
  assert.equal(read('1048576 262144').memoryTotal,1048576)
  assert.equal(read('max 123').memoryTotal,1073741824)
  assert.equal(read('1024 NaN').memoryTotal,1073741824)
})
