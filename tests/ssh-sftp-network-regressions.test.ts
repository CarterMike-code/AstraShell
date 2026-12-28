import {test, type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,writeFile,readFile,mkdir,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer,connect,type Socket} from 'node:net'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {setTimeout as wait} from 'node:timers/promises'
import {detectRisk} from '../src/core/beginner.ts'
import {KnownHosts} from '../electron/known-hosts.ts'
import {RemoteConnection} from '../electron/connection.ts'
import {TransferManager} from '../electron/transfers.ts'
import {RemoteFiles} from '../electron/files.ts'
import {TunnelManager} from '../electron/tunnels.ts'
import type {Host,TunnelRule} from '../src/core/types'
import {target} from '../src/core/shared.ts'
import {LINUX_SAMPLE,parseSample} from '../electron/metrics.ts'

const ip='127.0.0.1'
const options={timeout:50000,skip:!process.env.TEST_SSH}
async function temp(t:TestContext){
  const path=await mkdtemp(join(tmpdir(),'as-roadmap-'))
  t.after(()=>rm(path,{recursive:true,force:true,maxRetries:3}))
  return path
}
test('#4 only known read operations can skip normal approval',()=>{
  for(const cmd of ['sed -i s/a/b/ app.conf','echo value > /etc/nginx/nginx.conf','tee /etc/example','python -c "print(1)"','sh -c "echo hi"','iptables -F','userdel demo','unknown-command','echo $(date)','ls && touch note','find . -delete','echo test | tee /tmp/log']){
    assert.notEqual(detectRisk(cmd).level,'safe',cmd)
  }
  for(const cmd of ['df -h','echo ok','uptime','ls -la','ps aux --sort=-%cpu | head -n 10','uname -a && cat /etc/os-release | head -n 5'])assert.equal(detectRisk(cmd).level,'safe',cmd)
  for(const cmd of ['iptables -F','userdel demo','echo value > /etc/nginx/nginx.conf'])assert.equal(detectRisk(cmd).level,'danger',cmd)
})
test('#10 each new host-key algorithm needs separate trust and a changed key never replaces a pin',async t=>{
  const db=new KnownHosts(join(await temp(t),'known.json'))
  const data=(algorithm:string,n:number)=>{
    const buf=Buffer.alloc(4);buf.writeUInt32BE(algorithm.length)
    return Buffer.concat([buf,Buffer.from(algorithm),Buffer.alloc(32,n)])
  }
  const a=data('ssh-ed25519',1),b=data('ecdsa-sha2-nistp256',2)
  let count=0
  const yes=async()=>{count++;return true}
  await db.verify(ip,a,yes)
  await assert.rejects(db.verify(ip,b,async()=>false),/取消/)
  await db.verify(ip,b,yes)
  await db.verify(ip,a,yes)
  await db.verify(ip,b,yes)
  await assert.rejects(db.verify(ip,data('ssh-ed25519',2),yes),/指纹发生变化/)
  assert.equal(count,2)
  assert.equal(db.list().length,2)
  db.forget(ip,'ssh-ed25519')
  assert.deepEqual(db.list().map(k=>k.algorithm),['ecdsa-sha2-nistp256'])
})
test('#7 macOS uses the reported VM page size and CPU idle percentage',()=>{
  assert.match(LINUX_SAMPLE,/page size of/)
  const raw='ASTRA1\ncores 8\ncpupct 74.5\nvmstat 16384 500\nmem 8192 0\nnet 50 92\nup 230\ndisk 8192 4096\nos macOS 15\n'
  for(const page of [4096,16384]){
    const {sample}=parseSample(raw.replace('16384',String(page)),1,0)
    assert.equal(sample.memory,8192*1024-page*500)
    assert.equal(sample.cpu,25.5)
    assert.equal(sample.uptime,230)
  }
})
async function ssh(t:TestContext,flag:string){
  const base=await temp(t)
  const child=spawn(process.env.PYTHON||'python',['tests/fixture.py',base,flag],{windowsHide:true,stdio:['pipe','pipe','inherit']})
  const line=await createInterface({input:child.stdout})[Symbol.asyncIterator]().next()
  assert.ok(line.value)
  const info=JSON.parse(line.value)
  const host:Host={id:'h',name:'loopback',group:'sandbox',user:'tester',address:ip,port:info.port,auth:'password',os:flag==='--many-ifaces'?'mac':'linux',proxy:{type:'direct'}}
  const state:string[]=[]
  const conn=new RemoteConnection('s',host,event=>{state.push(event.kind)},()=>{})
  t.after(async()=>{conn.disconnect();child.stdin.end();if(child.exitCode===null)await once(child,'exit')})
  const pins=new KnownHosts(join(base,'known.json'))
  await conn.open({password:info.password},{cols:90,rows:24},(h,key)=>pins.verify(target(h),key,async p=>p.fingerprint===info.fingerprint))
  return {conn,state,base}
}
test('#7 #8 remote metrics permits macOS and more than 16 KiB of interface data over real SSH',options,async t=>{
  const {conn}=await ssh(t,'--many-ifaces')
  const sample=await conn.metrics()
  assert.equal(sample.os,'macOS 15')
  assert.equal(sample.cpu,25)
  assert.equal(sample.memory,512 * 1024*1024)
  assert.ok(sample.interfaces?.en1599)
})
async function loopback(t:TestContext){
  const server=createServer(s=>{s.on('error',()=>{});s.pipe(s)})
  server.listen(0,ip);await once(server,'listening')
  const addr=server.address();assert.ok(addr&&typeof addr!=='string')
  t.after(()=>{server.close()})
  return addr.port
}
async function client(t:TestContext,port:number) {
  const socket=connect(port,ip)
  socket.on('error',()=>{})
  t.after(()=>{socket.destroy()})
  await once(socket,'connect')
  return socket
}
async function receive(s:Socket,n:number){
  let out=Buffer.alloc(0)
  return new Promise<Buffer>((resolve,reject)=>{
    const finish=()=>{clearTimeout(timer);s.off('data',read);s.off('close',close)}
    const close=()=>{finish();reject(new Error('connection closed before complete response'))}
    const read=(buf:Buffer)=>{out=Buffer.concat([out,buf]);if(out.length>=n){finish();resolve(out)}}
    const timer=setTimeout(()=>{finish();reject(new Error('loopback reply timeout'))},3500)
    s.on('data',read);s.once('close',close)
  })
}
test('#9 fragmented SOCKS5 negotiation and coalesced payload stay on loopback',options,async t=>{
  const {conn}=await ssh(t,'--forward')
  const tunnels=new TunnelManager(()=>{},()=>conn)
  t.after(()=>tunnels.stopAll('s'))
  const dest=await loopback(t)
  const [status]=await tunnels.start('s',{id:'d',type:'dynamic',bindAddress:ip,bindPort:0})
  assert.equal(status.state,'running',status.error)
  const s=await client(t,Number(status.listen!.split(':').at(-1)))
  const greet=receive(s,2)
  s.write(Buffer.from([5,2]))
  await wait(25)
  s.write(Buffer.from([2,0]))
  assert.deepEqual([...(await greet)],[5,0])
  const result=receive(s,14)
  for(const n of [5,1,0,1,127,0,0,1,dest>>8]){s.write(Buffer.from([n]));await wait(2)}
  s.write(Buffer.concat([Buffer.from([dest&255]),Buffer.from('ping')]))
  const reply=await result
  assert.equal(reply[1],0)
  assert.equal(reply.subarray(10).toString(),'ping')
  const invalid=await client(t,Number(status.listen!.split(':').at(-1)))
  const response=receive(invalid,2)
  invalid.write(Buffer.from([5,1,2]))
  assert.deepEqual([...(await response)],[5,255])
})
test('#2 #18 remote forward is usable before and after forced loss and obeys reconnect policy',options,async t=>{
  const {conn,state}=await ssh(t,'--forward')
  const tunnels=new TunnelManager(()=>{},()=>conn)
  t.after(()=>tunnels.stopAll('s'))
  const port=await loopback(t)
  const rule:TunnelRule={id:'r',type:'remote',bindAddress:ip,bindPort:0,targetAddress:ip,targetPort:port,autoReconnect:true}
  conn.setReconnectHooks({onInterrupted:()=>tunnels.interrupt('s'),onReconnected:()=>{void tunnels.restore('s')},onClosed:()=>tunnels.stopAll('s')})
  const verify=async()=>{
    const status=tunnels.status('s').find(s=>s.ruleId==='r')
    assert.equal(status?.state,'running',status?.error)
    const socket=await client(t,Number(status.listen!.split(':').at(-1)))
    const reply=receive(socket,4)
    socket.write('echo')
    assert.equal((await reply).toString(),'echo')
    socket.destroy()
  }
  await tunnels.start('s',rule)
  await tunnels.start('s',{...rule,id:'no-retry',type:'local',autoReconnect:false})
  await verify()
  conn.write('fixture-drop\r')
  for(let i=0;i<150&&!state.includes('reconnecting');i++)await wait(20)
  assert.ok(state.includes('reconnecting'))
  assert.equal(tunnels.status('s').filter(s=>s.state==='running').length,0)
  for(let i=0;i<700&&!tunnels.status('s').some(s=>s.state==='running');i++)await wait(25)
  assert.ok(state.includes('reconnected'))
  assert.deepEqual(tunnels.status('s').map(s=>s.ruleId),['r'])
  await verify()
})


test('#5 #6 #15 confirmed recursive removal, file link resolution and recoverable SFTP replacement',options,async t=>{
  const {conn,base}=await ssh(t,'--portable')
  const raw=(await conn.files()).sftp
  const actions:string[]=[]
  const fs=new RemoteFiles(raw,async check=>{actions.push(check.kind);return true})
  const filename=join(base,'shared.txt')
  await writeFile(filename,'original')
  await mkdir(join(base,'tree','sub'),{recursive:true})
  await writeFile(join(base,'tree','sub','test'),'data')
  await assert.rejects(fs.change({op:'remove',path:'/tree',directory:true}))
  await assert.rejects(fs.change({op:'remove',path:'/',directory:true,recursive:true}))
  await assert.rejects(new RemoteFiles(raw).change({op:'remove',path:'/tree',directory:true,recursive:true}))
  await fs.change({op:'remove',path:'/tree',directory:true,recursive:true})
  assert.ok(actions.includes('recursive'))
  await assert.rejects(fs.stat('/tree'))
  // Simulate a server advertising v3 only, while all ordinary SFTP I/O uses the live transport.
  raw.ext_openssh_rename=()=>{throw new Error('Server does not support this extended request')}
  const original=await fs.read('/shared.txt')
  await fs.change({op:'write',path:'/shared.txt',revision:original.revision,text:'saved'})
  assert.equal(await readFile(filename,'utf8'),'saved')
  await assert.rejects(fs.change({op:'write',path:'/shared.txt',revision:original.revision,text:'stale'}),/变更|改变/)
  const rename=raw.rename.bind(raw)
  raw.rename=(src,dest,cb)=>{
    if(dest==='/shared.txt' && !src.endsWith('.bak'))return cb(new Error('simulated publish failure'))
    return rename(src,dest,cb)
  }
  const saved=await fs.read('/shared.txt')
  await assert.rejects(fs.change({op:'write',path:'/shared.txt',revision:saved.revision,text:'failed'}))
  assert.equal(await readFile(filename,'utf8'),'saved')
  raw.rename=rename
  const lstat=raw.lstat.bind(raw),realpath=raw.realpath.bind(raw)
  raw.lstat=(path,cb)=>lstat(path==='/link'?'/shared.txt':path,(err,s)=>{
    if(!err && path==='/link'){s.isSymbolicLink=()=>true;s.isFile=()=>false}
    cb(err,s)
  })
  raw.realpath=(path,cb)=>realpath(path==='/link'?'/shared.txt':path,cb)
  assert.deepEqual(await fs.resolveLink('/link'),{type:'file',path:'/shared.txt'})
  assert.equal((await fs.read('/link')).text, 'saved')
  const transfer=new TransferManager(()=>{},join(base,'metadata'))
  const source=join(base,'source')
  await mkdir(source)
  await writeFile(join(source,'shared.txt'),'uploaded')
  const session={id:'s',host:conn.host,files:async()=>fs} as RemoteConnection
  await transfer.upload(session,'/',join(source,'shared.txt'),async()=>'overwrite')
  assert.equal(await readFile(filename,'utf8'),'uploaded')
  const current=await fs.read('/shared.txt')
  const staged='/other-owner'
  await writeFile(join(base,'other-owner'),'same inode')
  const stagedStat=await fs.stat(staged)
  stagedStat.uid=Number(stagedStat.uid??0)+1
  await assert.rejects(new RemoteFiles(raw).replace(staged,'/shared.txt',await fs.stat('/shared.txt'),stagedStat))
  await fs.replace(staged,'/shared.txt',await fs.stat('/shared.txt'),stagedStat,{revision:current.revision})
  assert.equal(await readFile(filename,'utf8'),'same inode')
  assert.ok(actions.includes('shared'))
  assert.deepEqual((await readdir(base)).filter(n=>n.startsWith('.astra-')),[])
})

test('shared writes restore on failure and retain the original backup when close is unconfirmed', options, async t => {
  const { conn, base } = await ssh(t, '--portable')
  const raw = (await conn.files()).sftp
  const fs = new RemoteFiles(raw, async check => check.kind === 'shared')
  const path = '/shared.txt'
  const staged = '/staged.txt'
  await writeFile(join(base, path), 'original')
  await writeFile(join(base, staged), 'edited')
  const stagedStat = await fs.stat(staged)
  const replace = async () => {
    const before = await fs.stat(path)
    stagedStat.uid = Number(before.uid ?? 0) + 1
    return fs.replace(staged, path, before, stagedStat)
  }
  const backups = async () => (await readdir(base)).filter(name => name.endsWith('.bak'))

  // Fail after the first write. The real SFTP handle must still permit rollback.
  const fsetstat = raw.fsetstat.bind(raw)
  raw.fsetstat = (handle, attrs, done) => {
    // ssh2 also calls fsetstat to set the backup's mode. Only fail the data resize.
    if (attrs.size === undefined) return fsetstat(handle, attrs, done)
    raw.fsetstat = fsetstat
    done(new Error('fixture write failure'))
  }
  await assert.rejects(replace(), /fixture write failure/)
  assert.equal(await readFile(join(base, path), 'utf8'), 'original')
  assert.deepEqual(await backups(), [])

  // Lose only the acknowledgement of the shared file close, after the server closes it.
  let shared: Buffer | undefined
  const fstat = raw.fstat.bind(raw)
  raw.fstat = (handle, done) => {
    shared = handle
    raw.fstat = fstat
    fstat(handle, done)
  }
  const close = raw.close.bind(raw)
  raw.close = (handle, done) => close(handle, err => done(handle === shared ? new Error('fixture close failure') : err))
  await assert.rejects(replace(), /未确认写入结果，请核对备份 .*\.bak/)
  const copies = await backups()
  assert.equal(copies.length, 1)
  assert.equal(await readFile(join(base, copies[0]), 'utf8'), 'original')
  assert.equal(await readFile(join(base, path), 'utf8'), 'edited')
})

test('#18 concurrent transfers share one bandwidth limit and cancellation releases the queue',options,async t=>{
  const {conn,base}=await ssh(t,'--limits')
  const source=join(base,'source')
  await mkdir(source)
  const files=['one','two'].map(n=>join(source,n))
  for(const f of files)await writeFile(f,Buffer.alloc(65536))
  const events:any[]=[]
  const transfer=new TransferManager(e=>events.push(e.transfer),join(base,'metadata'))
  transfer.setSpeedLimit(65536)
  const start=performance.now()
  await Promise.all(files.map(f=>transfer.upload(conn,'/',f)))
  assert.equal(events.filter(e=>e.state==='complete').length,2)
  assert.ok(performance.now()-start>=1875,'each task received the full bandwidth')
  transfer.setSpeedLimit(1)
  await writeFile(join(source,'aborted'),Buffer.alloc(4096))
  const work=transfer.upload(conn,'/',join(source,'aborted'))
  for(let i=0;i<150&&!events.some(e=>e.name==='aborted');i++)await wait(10)
  await wait(100)
  transfer.cancel(events.find(e=>e.name==='aborted').id)
  await work
  assert.equal(events.at(-1).state,'cancelled')
  transfer.setSpeedLimit(0)
  await transfer.upload(conn,'/',join(source,'aborted'))
  assert.equal(events.at(-1).state,'complete')
})

