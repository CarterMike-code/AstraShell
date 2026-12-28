/** Bounded isolated Windows endurance run. Uses only a disposable loopback server.
 * Example: TEST_SSH=1 node tests/stability.mjs --seconds=86400 --hosts=10
 * Results are JSON lines, without terminal contents, credentials or host addresses.
 */
import { _electron as electron, expect } from '@playwright/test'
import { mkdir, mkdtemp, rm, writeFile, cp, copyFile, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const number=(name,defaultValue,max)=>{
  const n=Number(process.argv.find(a=>a.startsWith('--'+name+'='))?.split('=')[1]??defaultValue)
  assert.ok(Number.isInteger(n)&&n>=1&&n<=max)
  return n
}
const seconds=number('seconds',90,604800)
const count=number('hosts',10,24)
const interval=number('interval',2,60)*1000
const churn=number('churn',60,86400)*1000
const burst=process.argv.includes('--burst')
const report=row=>console.log(JSON.stringify({at:new Date().toISOString(),...row}))
assert.equal(process.env.TEST_SSH,'1')
await mkdir('.cache',{recursive:true})
const base=await mkdtemp(resolve('.cache/endurance-'))
const profile=join(base,'.cache','profile')
const root=join(base,'remote')
await Promise.all([mkdir(profile,{recursive:true}),mkdir(root),mkdir(join(base,'tests'))])
for(const item of ['dist','desktop'])await cp(item,join(base,item),{recursive:true})
for(const file of ['tests/headless.cjs','package.json'])await copyFile(file,join(base,file))
await writeFile(join(root,'only.txt'),'loopback')
const hash=createHash('sha256').update(await readFile(join(base,'desktop','main.cjs'))).update(await readFile(join(base,'dist','index.html'))).digest('hex')
const env={...process.env,HOME:profile,USERPROFILE:profile,APPDATA:profile,LOCALAPPDATA:profile,SSH_AUTH_SOCK:'',ASTRASHELL_CONFIG:'',ASTRASHELL_API_URL:'',ASTRASHELL_API_TOKEN:'',ASTRA_DISPOSABLE_PROFILE:profile}
const server=spawn(process.env.PYTHON||'python3',['tests/fixture.py',root,'--forward',...(burst?['--burst']:[])],{windowsHide:true,stdio:['pipe','pipe','inherit'],env})
let app
let ended=false
let failures=0
let phase='fixture'
let stop=false
process.on('SIGINT',()=>{stop=true})
process.on('SIGTERM',()=>{stop=true})
try {
  const lines=createInterface({input:server.stdout})
  const line=await lines[Symbol.asyncIterator]().next()
  const {port,password,fingerprint}=JSON.parse(line.value)
  const start=performance.now()
  phase='launch'
  app=await electron.launch({
    cwd:base,
    args:['--headless','--ozone-platform=headless','--disable-gpu','--disable-background-networking','--disable-dev-shm-usage','--disable-background-timer-throttling','--disable-renderer-backgrounding','--user-data-dir='+profile,'tests/headless.cjs'],
    env,timeout:30000,
  })
  const page=await app.firstWindow({timeout:20000})
  page.setDefaultTimeout(24000)
  page.on('pageerror',()=>{failures++})
  page.on('crash',()=>{failures++;stop=true})
  await app.evaluate(({BrowserWindow})=>{
    const w=BrowserWindow.getAllWindows()[0]
    if(w.isVisible())throw Error('Expected hidden window')
    w.setBounds({x:0,y:0,width:1500,height:940})
  })
  await expect(page.getByRole('textbox',{name:'一行极速连接'})).toBeVisible({timeout:20000})
  const coldMs=Math.round(performance.now()-start)
  await page.evaluate(({port})=>{
    const hosts=Array.from({length:1},(_,i)=>({
      id:'loop-'+i,name:'Loop '+String(i).padStart(2,'0'),group:'Stress',os:'linux',
      address:'127.0.0.1',user:'tester',port,auth:'password',proxy:{type:'direct'},
    }))
    localStorage.setItem('astrashell.v1.hosts',JSON.stringify(hosts))
    localStorage.setItem('astrashell.v1.prefs',JSON.stringify({showDemo:false,monitorSeconds:2,reducedMotion:true,cursorBlink:false}))
  },{port})
  await page.reload()
  const button=name=>page.getByRole('button',{name,exact:true})
  const tab=page.getByRole('tab',{name:'Loop 00',exact:true}).first()
  await page.evaluate(()=>{
    window.testSessions=new Set()
    window.testEvents={closed:0,reconnecting:0,reconnected:0,bytes:0}
    window.astra.onEvent(event=>{
      if(event.kind==='output'){window.testSessions.add(event.sessionId);window.testEvents.bytes+=event.data.length}
      if(event.kind==='closed'){window.testSessions.delete(event.sessionId);window.testEvents.closed++}
      if(['reconnected','reconnecting'].includes(event.kind))window.testEvents[event.kind]++
    })
  })
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const connect=async n=>{
    phase='login-'+n
    if(!n)await page.locator('.host-main').first().click()
    else {
      await tab.click({button:'right'})
      await page.getByRole('menuitem',{name:'新建相同会话',exact:true}).click()
    }
    const box=page.locator('.dialog')
    await box.locator('input[type=password]').first().fill(password)
    await box.locator('input[type=checkbox]').first().uncheck()
    await button('连接').click()
    if(!n){
      await expect(page.locator('.challenge-dialog')).toContainText(fingerprint,{timeout:20000})
      await button('信任并连接').click()
    }
    await expect(page.locator('.tab .led.connected')).toHaveCount(n+1,{timeout:25000})
    await expect.poll(()=>page.evaluate(()=>window.testSessions.size),{timeout:12000}).toBe(n+1)
    phase='running'
  }
  await connect(0)
  for(let i=1;i<count;i++)await connect(i)
  report({event:'ready',hash,seconds,hosts:count,coldMs,setupMs:Math.round(performance.now()-start)})
  let samples=0,cycles=0
  const steady=performance.now()
  let nextCycle=steady+Math.min(churn,Math.max(1000,seconds*500))
  let nextReport=steady
  const readMetrics=async()=>{
    const state=await page.evaluate(async()=>{
      const ids=[...window.testSessions]
      const metrics=await Promise.all(ids.map(id=>window.astra.metrics(id)))
      return {sessions:ids.length,valid:metrics.filter(m=>m.os==='Linux Test'&&m.memoryTotal>0).length,events:window.testEvents}
    })
    assert.equal(state.valid,count)
    samples+=state.valid
    return state
  }
  const snapshot=async state=>{
    const proc=await app.evaluate(({app,ipcMain,BrowserWindow})=>({
      rss:process.memoryUsage().rss,heap:process.memoryUsage().heapUsed,
      handles:process.getActiveResourcesInfo().reduce((a,k)=>{a[k]=(a[k]||0)+1;return a},{}),
      listeners:ipcMain.eventNames().reduce((n,k)=>n+ipcMain.listenerCount(k),0),
      visible:BrowserWindow.getAllWindows().some(w=>w.isVisible()),
      processes:app.getAppMetrics().map(m=>({type:m.type,cpu:m.cpu.percentCPUUsage,rssKiB:m.memory.workingSetSize})),
    }))
    assert.equal(proc.visible,false)
    const metrics=(await cdp.send('Performance.getMetrics')).metrics
    const renderer=Object.fromEntries(metrics.filter(m=>['JSHeapUsedSize','Nodes','JSEventListeners','Documents','TaskDuration'].includes(m.name)).map(m=>[m.name,m.value]))
    report({event:'sample',elapsed:Math.round((performance.now()-steady)/1000),cycles,samples,failures,...state,proc,renderer})
    assert.equal(failures,0)
  }
  if(burst){
    phase='burst'
    await page.locator('.terminal-pane.active .xterm-helper-textarea').focus()
    await page.evaluate(()=>{
      const samples=window.astraBurst={frames:0,slow:0,maxGap:0,stop:false}
      let last=performance.now()
      function frame(now){
        if(samples.stop)return
        const gap=now-last
        samples.frames++
        if(gap>34)samples.slow++
        samples.maxGap=Math.max(samples.maxGap,gap)
        last=now
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
    const t=performance.now()
    await page.keyboard.type('fixture-burst')
    await page.keyboard.press('Enter')
    const delays=[]
    while(performance.now()-t<180000){
      const before=performance.now()
      const done=await page.evaluate(()=>document.querySelector('.terminal-pane.active .xterm-rows')?.textContent.includes('END_BURST_1000000'))
      delays.push(performance.now()-before)
      if(done)break
      await delay(40)
    }
    await expect(page.locator('.terminal-pane.active .xterm-rows')).toContainText('END_BURST_1000000')
    const bytes=await page.evaluate(()=>window.testEvents.bytes)
    assert.ok(bytes>=500000000)
    const sorted=delays.sort((a,b)=>a-b)
    const frameStats=await page.evaluate(()=>{window.astraBurst.stop=true;return window.astraBurst})
    const rafPerSecond=Math.round(frameStats.frames*10000/(performance.now()-t))/10
    report({event:'burst',frameStats,rafPerSecond,bytes,lines:1000000,elapsedMs:Math.round(performance.now()-t),maxDispatch:sorted.at(-1),p95Dispatch:sorted[Math.floor(sorted.length*.95)]})
  }
  while(!stop){
    phase='metrics'
    const state=await readMetrics()
    const now=performance.now()
    if(now>=nextReport){
      await snapshot(state)
      nextReport=now+30000
    }
    if(now-steady>=seconds*1000)break
    if(now>=nextCycle){
      await connect(count)
      phase='split'
      await button('左右分屏').click()
      await expect(page.locator('.terminal-pane:visible')).toHaveCount(2)
      await button('结束分屏').click()
      await page.locator('.tab.active').getByRole('button',{name:/关闭 Loop/}).click()
      await button('关闭会话').click()
      await expect(page.locator('.tab .led.connected')).toHaveCount(count)
      await expect.poll(()=>page.evaluate(()=>window.testSessions.size)).toBe(count)
      cycles++
      nextCycle=performance.now()+churn
    }
    await delay(Math.max(1,Math.min(interval,seconds*1000-(performance.now()-steady))))
  }
  await snapshot(await readMetrics())
  assert.ok(!stop)
  ended=true
  report({event:'passed',seconds:Math.round((performance.now()-steady)/1000),cycles,samples})
}catch(e){
  report({event:'failed',phase,kind:e.name,reason:String(e.message).split('\n').slice(0,5).join(' ').slice(0,210)})
  process.exitCode=1
}finally{
  if(app) {
    await app.evaluate(({app})=>app.exit(0)).catch(()=>{})
    await app.close().catch(()=>{})
  }
  server.stdin.end()
  if(server.exitCode===null)await once(server,'exit')
  // oxlint-disable-next-line no-unsafe-finally -- Refuse recursive cleanup outside the disposable test directory even after a test failure.
  if(!base.startsWith(resolve('.cache')+String.fromCharCode(process.platform==='win32'?92:47)+'endurance-'))throw Error('Bad test root')
  await rm(base,{recursive:true,force:true,maxRetries:8,retryDelay:300})
  if(!ended)process.exitCode=1
}
