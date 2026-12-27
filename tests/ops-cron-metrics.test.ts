import {test} from 'node:test'
import assert from 'node:assert/strict'
import {changeCommand} from '../src/core/ops-catalog.ts'
import {cronPreview} from '../src/core/cron.ts'
import {parseSample} from '../electron/metrics.ts'
test('numeric cron handles leap years, weekday unions, steps and impossible schedules in UTC',()=>{
  const now=new Date('2024-02-28T23:55:12Z')
  const next=(v:string)=>cronPreview(v,now).next
  assert.deepEqual(next('0 0 29 2 *'),['2024-02-29 00:00','2028-02-29 00:00','2032-02-29 00:00'])
  assert.equal(next('*/15 0-2 * * 1-5')[1],'2024-02-29 00:15')
  assert.equal(next('0 0 1 * 7')[0],'2024-03-01 00:00')
  for(const bad of ['1 2','* * 31 2 *','0 24 * * *','*/0 * * * *','* * * * 8','1,3 * * * * x'])assert.throws(()=>next(bad))
})
test('operations scripts restrict targets, ports, argument grammar and mutation flags',()=>{
  for(const [mode,value,b] of [['重启','/tmp;id',''],['调整优先级','1','4'],['调整优先级','555','-20'],['安装软件包','curl-',''],['安装软件包','-x',''],['新建无登录用户','root',''],['UFW 撤销允许','192.168.1.9','2222'],['UFW 允许来源','0.0.0.0','80'],['MTR 报告','-t','']]){
    assert.throws(()=>changeCommand(mode,value,b,2222))
  }
  assert.equal(changeCommand('预览安装','nginx').write,false)
  assert.equal(changeCommand('调整优先级','100','5').command,'renice -n 5 -p 100')
  assert.equal(changeCommand('重启','/srv/my-app').command,"cd '/srv/my-app' && docker compose restart")
  assert.equal(changeCommand('UFW 允许来源','10.0.1.4','8443').write,true)
})
test('container CPU usage requires two stable samples and accounting relative to quota',()=>{
  const raw='ASTRA1\ncpu 21 0 8 120 7 1 2 0\ncores 2\nmem 1048576 524288\nnet 102400 453\nup 5960\ndisk 204800 102400\ncgcpu '
  const {sample,counters}=parseSample(raw+'50000 100000 123456\n',1000,0)
  assert.equal(sample.cores,2)
  const limited=parseSample(raw+'50000 100000 623456\n',3000,0,counters).sample
  assert.equal(limited.cores,.5);assert.equal(limited.cpu,50)
  for(const fallback of ['50000 100000 0','200000 100000 623456','max 100000 123456']){
    assert.equal(parseSample(raw+fallback,3000,0,counters).sample.cpuScope,undefined)
  }
})

import {importMetadata} from '../src/core/host-import.ts'
test('asset import keeps nested names and ignores stored secrets, registry commands and non-SSH connections',()=>{
  const reg='Windows Registry Editor Version 5.00\n[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\qa%20node]\n"HostName"="127.0.0.1"\n"PortNumber"=dword:000008ae\n"UserName"="test"\n"Password"="forbidden"'
  const [p]=importMetadata(reg,'demo.reg')
  assert.equal(p.name,'qa node');assert.equal(p.port,2222)
  assert.ok(!JSON.stringify(p).includes('forbidden'))
  const [crt]=importMetadata('S:"Hostname"=local.test\nD:"[SSH2] Port"=000008ae\nS:"Username"=qa','example.ini')
  assert.equal(crt.port,2222)
  const [nested]=importMetadata(JSON.stringify({name:'组',children:[{name:'小组',sessions:[{host:'host.test'}]}]}),'folder.json')
  assert.equal(nested.group,'组/小组')
  const [tabby]=importMetadata('{"type":"ssh","name":"dev","options":{"host":"loop.test","user":"test","password":"forbidden"}}','tabby.json')
  assert.equal(tabby.address,'loop.test')
  assert.ok(!JSON.stringify(tabby).includes('forbidden'))
})

import {rankMemories,formatMemoriesForPrompt} from '../src/core/ai-memory.ts'
test('BM25 ranks older matching Chinese and English records inside the supplied scope only',()=>{
  const rows=['nginx 证书续签步骤','清理日志','当前偏好'].map((text,i)=>({text,id:String(i),createdAt:i,updatedAt:i,kind:'lesson' as const}))
  assert.equal(rankMemories(rows,'排查 NGINX 的证书')[0].id,'0')
  assert.equal(rankMemories(rows,'')[0].id,'2')
  assert.match(formatMemoriesForPrompt(rows,25,'证书'),/nginx/)
  assert.doesNotMatch(formatMemoriesForPrompt(rows.slice(1),25,'证书'),/nginx/)
})

import {discoverModels} from '../electron/local-models.ts'
test('user-triggered local model lookup carries no secrets, ignores malformed and oversized metadata',async()=>{
  const seen:string[]=[]
  const found=await discoverModels(async(url,init)=>{
    seen.push(String(url))
    assert.equal(init?.redirect,'error')
    assert.equal(init?.headers,undefined)
    assert.equal(init?.credentials,'omit')
    if(String(url).includes('11434'))return Response.json({data:[{id:'local:1b'},{id:'local:1b'},{id:'bad\nid'}]})
    if(String(url).includes(':8000'))return new Response('x'.repeat(300000))
    if(String(url).includes(':1234'))return Response.json({data:'bad'})
    throw Error()
  })
  assert.equal(seen.length,4)
  assert.ok(seen.every(url=>/^http:\/\/127\.0\.0\.1:(?:11434|8000|1234|8080)\/v1\/models$/.test(url)))
  assert.deepEqual(found,[{name:'Ollama',baseUrl:'http://127.0.0.1:11434/v1',models:['local:1b']}])
})

import {portableRoot,restoreWindow,saveWindow} from '../electron/window-state.ts'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
test('portable mode is opt-in, saved bounds clamp to visible displays and ignore malformed data',()=>{
  const dir=mkdtempSync(join(tmpdir(),'astra-window-'))
  assert.equal(portableRoot(dir),undefined)
  writeFileSync(join(dir,'AstraShell.portable'),'')
  const root=portableRoot(dir)!
  assert.equal(root,join(dir,'AstraShell-data'))
  const file=join(root,'bounds.json')
  const d={x:0,y:0,width:1366,height:768}
  saveWindow(file,{x:300,y:70,width:1480,height:930},true)
  assert.deepEqual(restoreWindow(file,[d]),{...d,maximized:true})
  assert.equal(restoreWindow(file,[{...d,x:-3500}]),undefined)
  writeFileSync(file,'not JSON')
  assert.equal(restoreWindow(file,[d]),undefined)
})
