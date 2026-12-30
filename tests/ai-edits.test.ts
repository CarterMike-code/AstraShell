import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp,rm,mkdir,writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {DemoFiles,sampleHosts,demoMetric} from '../src/core/demo.ts'
import {sessionEdits} from '../src/core/ai-edits.ts'
import {runAgentLoop} from '../src/core/ai-agent.ts'
import {remoteEditStore,readAssistantFile} from '../electron/ai-edits.ts'
import {RemoteConnection} from '../electron/connection.ts'
import {KnownHosts} from '../electron/known-hosts.ts'
import {target} from '../src/core/shared.ts'
import {metricHistory} from '../src/core/ai-metric-history.ts'
import type {Host,FileAction,DesktopEvent} from '../src/core/types.ts'
import type {Session} from '../src/core/session.ts'
const edit = {name:'edit_file',id:'e1',arguments:{path:'/etc/nginx/nginx.conf',old_text:'auto',new_text:'2'}}
const demoHost=sampleHosts[0]
function session(){
  const demo = new DemoFiles(demoHost)
  return {id:'sandbox',demo,host:demoHost,state:'connected',path:'/etc/nginx',read:async(path:string)=>demo.read(path),
    change:async(action:FileAction)=>demo.change(action)} as unknown as Session
}
for(const permission of ['ask','guarded','auto'] as const)test('edit_file always requires an exact Diff in '+permission+', excludes snapshots from tool history and can be undone once',async()=>{
  const s=session(), path=edit.arguments.path
  const before=await s.read(path)
  let approved=0
  const result=await runAgentLoop({provider:{id:'demo',name:'Demo',protocol:'openai-chat',baseUrl:'http://127.0.0.1',models:['test']},model:'test',
    getSession:()=>s,permission,maxTurns:1,history:[{role:'user',content:'two workers'}],isAborted:()=>false,
    onStepUpdate:()=>{},callLlm:async req=>{
      assert.doesNotMatch(JSON.stringify(req.messages),/worker_connections/)
      return req.tools?{content:'',toolCalls:[edit]}:{content:'done',toolCalls:[]}
    },
    confirmStep:async step=>{
      approved++
      assert.equal((await s.read(path)).text,before.text)
      assert.match(step.preview!.patch,/-worker_processes auto;/)
      assert.match(step.preview!.patch,/\+worker_processes 2;/)
      return true
    }})
  assert.equal(approved,1)
  assert.equal((await s.read(path)).text,before.text.replace('auto','2'))
  assert.doesNotMatch(JSON.stringify(result.steps),/worker_connections|old_text|new_text/)
  const key=result.steps[0].undo!.key
  await assert.rejects(sessionEdits(session()).undo(key),/失效/)
  await sessionEdits(s).undo(key)
  assert.equal((await s.read(path)).text,before.text)
  await assert.rejects(sessionEdits(s).undo(key),/失效/)
})

test('edit previews reject secrets, ambiguous replacements, discarded drafts, stale writes and stale undo',async()=>{
  const s=session(), store=sessionEdits(s)
  const write=(text:string,path='/tmp/test')=>store.preview({id:'c',name:'write_file',arguments:{path,text}})
  for(const path of ['/root/.ssh/authorized_keys','/tmp/.env','/tmp/../aaa','/root/id_rsa','/tmp/a\\b'])
    await assert.rejects(write('demo',path),/路径|敏感/)
  await assert.rejects(write('password=test'),/敏感/)
  for(const old_text of ['','o','missing'])await assert.rejects(store.preview({...edit,arguments:{...edit.arguments,old_text}}),/唯一/)
  const discarded=await write('123')
  await store.discard(discarded.id)
  await assert.rejects(store.commit(discarded.id),/失效/)
  const a=await write('user-created')
  const b=await write('intervening')
  await store.commit(a.id)
  await assert.rejects(store.commit(b.id),/变化/)
  const c=await write('edited')
  await store.commit(c.id)
  await assert.rejects(store.undo(a.id),/变化/)
  assert.equal((await s.read('/tmp/test')).text,'edited')
})

test('metric history uses only current scalar data and marks simulated samples',()=>{
  const samples=[10,20,90].map((cpu,i)=>({...demoMetric(demoHost,i,i*1000),cpu,topMemory:[{user:'secret-test',comm:'command',pid:33,rss:123}]}))
  const text=metricHistory(samples,2,true)
  assert.doesNotMatch(text,/secret-test|command|eth0/)
  const report=JSON.parse(text)
  assert.equal(report.source,'demo')
  assert.equal(report.stats.cpuPercent.delta,70)
  assert.deepEqual(report.stats.cpuPercent.peak,{time:2000,value:90})
})

test('real loopback SFTP edit and create, protected originals, stale revisions, guarded rollback',{skip:!process.env.TEST_SSH,timeout:30000},async t=>{
  await mkdir('.cache',{recursive:true})
  const base=await mkdtemp('.cache/assist-')
  const remote=join(base,'server')
  await mkdir(remote)
  const proc=spawn(process.env.PYTHON || 'python3',['tests/fixture.py',remote],{
    stdio:['pipe','pipe','pipe'],
    windowsHide:true,
    env:{...process.env,ASTRA_FIXTURE_DIAG:'2'},
  })
  const fixtureStderr:string[]=[]
  proc.stderr?.setEncoding('utf8')
  proc.stderr?.on('data',(chunk:string)=>{
    fixtureStderr.push(chunk)
    if (fixtureStderr.length>200) fixtureStderr.shift()
  })
  let ssh:RemoteConnection|undefined
  t.after(async()=>{
    ssh?.disconnect()
    proc.stdin.end()
    if (proc.exitCode===null) await once(proc,'exit')
    await rm(base,{recursive:true,force:true,maxRetries:3})
  })
  const line=await createInterface({input:proc.stdout})[Symbol.asyncIterator]().next()
  assert.ok(!line.done)
  const {port,fingerprint,password}=JSON.parse(line.value)
  const host:Host={id:'tmp',address:'127.0.0.1',port,name:'loop',group:'loop',user:'tester',os:'linux',auth:'password',proxy:{type:'direct'}}
  const trust=new KnownHosts(join(base,'known.json'))
  const events:Array<{at:number;kind:string;reason?:string;code?:string}>=[]
  const started=Date.now()
  let step='open'
  ssh=new RemoteConnection('tmp',host,(ev:DesktopEvent)=>{
    if (ev.kind!=='output') events.push({at:Date.now()-started,kind:ev.kind,reason:'reason' in ev ? ev.reason : undefined,code:'code' in ev ? ev.code : undefined})
  },()=>{})
  try {
    await ssh.open({password},{rows:24,cols:80},(_,key)=>trust.verify(target(host),key,async info=>info.fingerprint===fingerprint))
    step='files'
    const fs=await ssh.files(), store=remoteEditStore(fs)
    const path='/demo.conf', file=join(remote,'demo.conf')
    const proposal={...edit,arguments:{...edit.arguments,path}}
    await writeFile(file,'workers auto\n')
    step='preview-1'
    const draft=await store.preview(proposal)
    step='commit-1'
    await store.commit(draft.id)
    assert.equal(await readFile(file,'utf8'),'workers 2\n')
    step='undo-1'
    await store.undo(draft.id)
    assert.equal(await readFile(file,'utf8'),'workers auto\n')
    step='create-preview'
    const create=await store.preview({name:'write_file',id:'new',arguments:{path:'/new',text:'abc'}})
    step='create-commit'
    await store.commit(create.id)
    step='create-undo'
    await store.undo(create.id)
    // Undoing a newly created file moves it to remote trash instead of unlinking it.
    step='list-root'
    const entries = (await fs.list('/')).files.map(f=>f.name).sort()
    assert.deepEqual(entries,['.astrashell-trash','demo.conf'])
    step='list-trash'
    const trashDirs = (await fs.list('/.astrashell-trash')).files
    assert.equal(trashDirs.length, 1)
    step='read-trash'
    assert.equal((await fs.read('/.astrashell-trash/' + trashDirs[0].name + '/new')).text, 'abc')
    step='stale-preview'
    const stale=await store.preview(proposal)
    await writeFile(file,'workers 1\n')
    step='stale-commit'
    await assert.rejects(store.commit(stale.id),/变化/)
    await writeFile(file,'password=sample-only\n')
    step='secret-preview'
    await assert.rejects(store.preview(proposal),/敏感/)
    step='read-assistant'
    assert.doesNotMatch(await readAssistantFile(fs,path,''),/sample-only/)
  } catch (err) {
    // Allow AsyncSSH stderr flush briefly so disconnect reason is captured before rethrowing.
    await new Promise(r=>setTimeout(r,150))
    const tail=fixtureStderr.join('').split(/\r?\n/).filter(Boolean).slice(-60).join('\n')
    const diagnostic=`[ai-edits-diag] step=${step} elapsed=${Date.now()-started}ms procExit=${proc.exitCode} signal=${proc.signalCode} events=${JSON.stringify(events)} fixtureStderr=${JSON.stringify(tail)}`
      .replaceAll(password,'[redacted]')
    // Keep the context in the failure summary even when CI drops test console output.
    t.diagnostic(diagnostic)
    throw new Error(`${err instanceof Error ? err.message : String(err)}\n${diagnostic}`,{cause:err})
  }
})
