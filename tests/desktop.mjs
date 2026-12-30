/**
 * End-to-end verification with the actual Electron preload and local disposable SSH server.
 * Only file pickers are mocked. Trust, credentials and networking use the application code.
 */
import { _electron as electron, expect } from '@playwright/test'
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import ssh2 from 'ssh2'
import pkg from '../package.json' with { type: 'json' }

await mkdir('.cache', { recursive: true })
const base = await mkdtemp(resolve('.cache/desktop-'))
const remote = join(base,'remote')
const profile = join(base,'profile')
await mkdir(remote)
await mkdir(profile)
const passphrase=randomBytes(24).toString('base64url')
const protectedKey=ssh2.utils.generateKeyPairSync('ed25519',{cipher:'aes256-ctr',passphrase,rounds:16})
const proc = spawn(process.env.PYTHON || 'python3', ['tests/fixture.py', remote, '--protected'], {stdio:['pipe','pipe','inherit'],windowsHide:true})
proc.stdin.write(protectedKey.public.trim()+'\n')
let app
let page
try {
  const lines = createInterface({input:proc.stdout})
  const line = await lines[Symbol.asyncIterator]().next()
  if (!line.value) throw new Error('Install asyncssh before running the desktop test')
  const {port,password,fingerprint} = JSON.parse(line.value)
  const nonce = randomBytes(65537)
  const localFile = join(base,'demo.dat')
  const privateKey = join(base,'fixture')
  const capture=join(base,'recording.cast')
  const lockLog=join(base,'on-lock.html')
  const copyFile = join(base,'copy.dat')
  await writeFile(localFile,nonce)
  await writeFile(privateKey,protectedKey.private,{mode:0o600})
  await writeFile(join(remote,'hello.txt'),'Hello from a test server\n')
  const many = join(remote,'large-directory')
  await mkdir(many)
  for (let start=0;start<1200;start+=40) {
    await Promise.all(Array.from({length:40},(_,i)=>writeFile(join(many,'sample-'+(start+i+1)+'.txt'),String(start+i+1))))
  }
  const launch = {
    args: ['--ozone-platform=headless','--headless','--disable-gpu','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--disable-dev-shm-usage','--user-data-dir='+profile,'tests/headless.cjs'],
    env: {...process.env, HOME:profile,USERPROFILE:profile,APPDATA:profile,LOCALAPPDATA:profile,SSH_AUTH_SOCK:'',ASTRASHELL_CONFIG:'',ASTRASHELL_API_URL:'',ASTRASHELL_API_TOKEN:'',ASTRA_DISPOSABLE_PROFILE:profile},timeout:20000,
  }
  app = await electron.launch(launch)
  const mainErrors=[]
  app.on('console',msg=>{
    if(msg.type()==='error') mainErrors.push(msg.text().match(/handler for '([\w:-]+)'/)?.[1]??'main error')
  })
  page = await app.firstWindow({timeout:10000})
  page.setDefaultTimeout(16000)
  expect(await app.evaluate(({app,BrowserWindow})=>({
    downloads:app.getPath('downloads'),visible:BrowserWindow.getAllWindows().some(w=>w.isVisible()),
  }))).toEqual({downloads:join(profile,'Downloads'),visible:false})
  expect(await app.evaluate(({BrowserWindow})=>{
    const {sandbox,contextIsolation,nodeIntegration,webSecurity,webviewTag}=BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
    return {sandbox,contextIsolation,nodeIntegration,webSecurity,webviewTag}
  })).toEqual({sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,webviewTag:false})
  const output=page.locator('.terminal-pane.active .xterm-rows')
  const failures=[]
  page.on('pageerror',e=>failures.push(e.message))
  await app.evaluate(({BrowserWindow,dialog}, values)=>{
    const win = BrowserWindow.getAllWindows()[0]
    win.webContents.startDrag=({file,icon})=>{win.testDrag={file,icon}}
    win.setBounds({x:0,y:0,width:1440,height:900})
    dialog.showOpenDialog=async (_window,opts)=>({canceled:false,filePaths:[opts.title.includes('私钥') ? values.privateKey : values.localFile]})
    dialog.showSaveDialog=async (_window,opts)=>({canceled:false,filePath:opts.defaultPath?.endsWith('.cast')?values.capture:opts.defaultPath?.endsWith('.html')?values.lockLog:values.copyFile})
  }, {fingerprint,localFile,privateKey,copyFile,capture,lockLog})
  const button = name=>page.getByRole('button',{name,exact:true})
  const input=name=>page.getByRole('textbox',{name,exact:true})
  await expect(input('一行极速连接')).toBeVisible()
  await expect(page.locator('.terminal-pane')).toHaveCount(0)
  // Check desktop-only strings against the actual preload, before opening a session.
  await button('切换语言 (中 / EN)').click()
  await expect(page.locator('html')).toHaveAttribute('lang','en-US')
  await button('Settings').click()
  const settings = page.locator('.settings-dialog')
  for (const tab of ['Terminal','Security','Shortcuts']) {
    await settings.getByRole('button',{name:tab,exact:true}).click()
    if (tab === 'Security') {
      await expect(settings.locator('.lock-prefs')).toBeVisible()
      await expect(settings).toContainText('WebDAV')
    }
    const text = await settings.evaluate(root => [
      root.innerText, ...Array.from(root.querySelectorAll('[placeholder],[aria-label]'), el =>
        [el.getAttribute('placeholder'),el.getAttribute('aria-label')].join(' ')),
    ].join('\n'))
    expect(text).not.toMatch(/\p{Script=Han}/u)
    if(process.env.ASTRA_PREVIEW_DIR) await settings.screenshot({
      path:join(process.env.ASTRA_PREVIEW_DIR,'desktop-en-'+tab+'.png'),animations:'disabled',
    })
  }
  await settings.getByRole('button',{name:'Done',exact:true}).click()
  await page.locator('.side-mcp-main').click()
  const bridge=page.locator('.mcp-dialog')
  await expect(bridge).toContainText('Local MCP server')
  await expect(bridge).not.toContainText(/\p{Script=Han}/u)
  if(process.env.ASTRA_PREVIEW_DIR) await bridge.screenshot({
    path:join(process.env.ASTRA_PREVIEW_DIR,'desktop-en-bridge.png'),animations:'disabled',
  })
  await bridge.getByRole('button',{name:'Done',exact:true}).click()
  await button('Switch Language (ZH / EN)').click()
  await button('体验本地沙盒').click()
  await expect(output).toContainText('fastfetch')
  const probe=await page.evaluate(async()=>{
    const state=await window.astra.aiSetEnabled(true,0)
    const result=await window.astra.aiProbe()
    return {path:state.mcpScriptPath,count:result.count,endpoint:state.endpoint,token:state.token}
  })
  if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(probe.endpoint))throw new Error('MCP did not bind to loopback')
  const callTool=async(name,args={})=>{
    const response=await fetch(probe.endpoint+'/mcp',{method:'POST',redirect:'error',signal:AbortSignal.timeout(16000),
      headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',Authorization:'Bearer '+probe.token},
      body:JSON.stringify({jsonrpc:'2.0',method:'tools/call',id:1,params:{name:'astrashell_'+name,arguments:args}})})
    const {result}=await response.json()
    if(result?.isError)return {denied:true}
    return JSON.parse(result.content[0].text)
  }
  expect(probe.path).toBe(resolve('scripts/mcp-server.mjs'))
  expect(probe.count).toBe(16)
  expect((await callTool('status')).version).toBe(pkg.version)
  expect(await page.evaluate(()=>[window.astra.platform,typeof window.require,typeof window.process])).toEqual([process.platform,'undefined','undefined'])
  await button('新建连接 · 生产环境').click()
  await input('连接名称').fill('Local Test')
  await input('主机地址').fill('tester@127.0.0.1:'+port)
  await page.locator('input[type=password]').fill(password)
  await page.getByRole('checkbox',{name:/记住密码/}).uncheck()
  await button('保存并连接').click()
  await expect(page.locator('.challenge-dialog')).toContainText(fingerprint)
  await button('信任并连接').click()
  await expect(page.getByRole('cell',{name:'hello.txt'})).toBeVisible({timeout:25000})
  await expect(output).toContainText('AstraShell SSH fixture',{timeout:25000})
  expect((await callTool('list_sessions')).sessions.find(s=>s.active)).toMatchObject({hostName:'Local Test',state:'connected'})
  expect((await callTool('exec_command',{command:'uptime'})).denied).toBe(true)
  expect(await page.evaluate(()=>window.astra.knownHosts())).toMatchObject([{fingerprint}])
  await page.locator('.terminal-pane.active .xterm').click()
  const record=page.locator('.rec-pill')
  await record.click()
  await page.getByRole('menuitem',{name:/asciinema/}).click()
  await expect(record).toHaveText('写盘中')
  await page.locator('.terminal-pane.active .xterm').click()
  await page.keyboard.type('Hello!')
  await page.keyboard.press('Enter')
  await expect(output).toContainText('received: Hello!')
  await expect.poll(async()=> (await readFile(capture,'utf8')).includes('received: Hello!')).toBe(true)
  await page.keyboard.type('token=not-a-real-key')
  await page.keyboard.press('Enter')
  await expect(output).toContainText('received: token=')
  await record.click()
  await page.getByRole('menuitem',{name:/停止写盘/}).click()
  await expect(record).toHaveText('日志')
  const recording=await readFile(capture,'utf8')
  expect(JSON.parse(recording.split('\n')[0]).version).toBe(2)
  expect(recording.includes('not-a-real-key')).toBe(false)
  expect(recording).toContain('敏感输出已隐藏')
  await expect(page.getByText('Linux Test',{exact:true})).toBeVisible()
  const id=(await callTool('list_sessions')).sessions.find(x=>x.active).id
  const drag=await page.evaluate(async id=>{
    const copy=await window.astra.prepareDrag(id,'/hello.txt')
    await window.astra.beginDrag(id,copy.key)
    return copy.name
  },id)
  expect(drag).toBe('hello.txt')
  const staged=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].testDrag)
  expect(staged.icon.endsWith('icon.png')).toBe(true)
  expect(await readFile(staged.file,'utf8')).toBe('Hello from a test server\n')
  await page.getByRole('cell',{name:'large-directory'}).click()
  const table = page.getByRole('table',{name:'远程文件'})
  await expect(table).toHaveAttribute('aria-rowcount','1201')
  expect(await table.getByRole('row').count()).toBeLessThan(100)
  await table.evaluate(el=>{el.scrollTop=el.scrollHeight})
  const last = page.getByRole('cell',{name:'sample-1200.txt', exact:true})
  await expect(last).toBeInViewport()
  await button('筛选文件').click()
  await input('筛选文件').fill('sample-326.txt')
  await expect(table).toHaveAttribute('aria-rowcount','2')
  await page.getByRole('cell',{name:'sample-326.txt',exact:true}).click()
  await expect(input('文件内容')).toHaveText('326')
  await button('关闭编辑器').click()
  await button('关闭筛选').click()
  await expect(table).toHaveAttribute('aria-rowcount','1201')
  await expect(page.getByRole('cell',{name:'sample-1.txt',exact:true})).toBeInViewport()
  await button('上级目录').click()
  await page.getByRole('cell',{name:'hello.txt'}).click()
  await input('文件内容').click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('desktop 编辑')
  await page.keyboard.press('Enter')
  await button('保存').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await readFile(join(remote,'hello.txt'),'utf8')).toBe('desktop 编辑\n')
  await button('上传文件').click()
  await page.getByRole('cell',{name:'demo.dat'}).hover()
  await button('下载 demo.dat').click()
  await expect.poll(async()=>{try{return nonce.equals(await readFile(copyFile))}catch{return false}}).toBe(true)
  expect(nonce.equals(await readFile(join(remote,'demo.dat')))).toBe(true)
  await button('关闭 Local Test').click()
  await button('关闭会话').click()
  expect((await callTool('connect_host',{hostName:'Local Test'})).denied).toBe(true)
  await page.evaluate(()=>window.astra.aiUpdatePolicy({allowUiControl:true}))
  expect((await callTool('connect_host',{hostName:'Local Test'})).waiting).toBe(true)
  await button('私钥').click()
  await button('选择私钥文件').click()
  await expect(button('fixture')).toBeVisible()
  await button('连接').click()
  await expect(page.locator('.challenge-dialog')).toContainText('解锁本机私钥')
  await page.locator('.challenge-dialog input[type=password]').fill(passphrase)
  await button('解锁并连接').click()
  await expect(output).toContainText('AstraShell SSH fixture',{timeout:25000})
  const stored=await page.evaluate(()=>JSON.stringify(localStorage))
  expect(stored.includes(password)).toBe(false)
  expect(stored.includes(protectedKey.private)).toBe(false)
  expect(stored.includes(passphrase)).toBe(false)
  expect(stored.includes(probe.token)).toBe(false)
  expect(stored.includes(privateKey)).toBe(false)
  const binding=await readFile(join(profile,'key-locations.json'),'utf8')
  expect(binding.includes(privateKey)).toBe(false)
  expect(binding.includes(passphrase)).toBe(false)
  expect(JSON.parse(binding).encrypted).toBe(true)
  await button('关闭 Local Test').click()
  await button('关闭会话').click()
  expect((await callTool('connect_host',{hostName:'Local Test'})).waiting).toBe(true)
  await expect(page.locator('.challenge-dialog')).toContainText('解锁本机私钥')
  await page.locator('.challenge-dialog input[type=password]').fill(passphrase)
  await button('解锁并连接').click()
  await expect(output).toContainText('AstraShell SSH fixture',{timeout:25000})
  await record.click()
  await page.getByRole('menuitem',{name:/持续写入 HTML/}).click()
  await expect(record).toHaveText('写盘中')
  const pin=randomBytes(32).toString('base64url')
  expect(await page.evaluate(password=>window.astra.setLock('',password,1),pin)).toBe(true)
  await page.keyboard.press('Control+Shift+l')
  await expect(page.locator('.screen-lock')).toBeVisible()
  await expect(page.locator('.shell')).toBeHidden()
  await expect.poll(async()=>(await readFile(lockLog,'utf8')).trim().endsWith('</pre>')).toBe(true)
  await expect.poll(async()=>{try{
    const r=await fetch(probe.endpoint+'/v1/health',{signal:AbortSignal.timeout(1200),headers:{Authorization:'Bearer '+probe.token}})
    return r.status
  }catch{return 0}}).toBe(0)
  expect(await page.evaluate(()=>window.astra.unlock('wrong'))).toBe(false)
  await expect(page.locator('.screen-lock')).toBeVisible()
  expect((await readFile(join(profile,'screen-lock.json'),'utf8')).includes(pin)).toBe(false)
  await expect.poll(()=>page.evaluate(password=>window.astra.unlock(password),pin),{intervals:[700,1100,1500]}).toBe(true)
  await expect(page.locator('.screen-lock')).toHaveCount(0)
  await expect(record).toHaveText('日志')
  await expect(output).toContainText('AstraShell SSH fixture')
  expect(await page.evaluate(async()=> (await window.astra.aiProbe()).count)).toBe(16)
  expect(await page.evaluate(password=>window.astra.setLock(password,'',0),pin)).toBe(true)
  await page.evaluate(()=>window.astra.aiSetEnabled(false))
  await button('关闭 Local Test').click()
  await button('关闭会话').click()
  expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.isVisible()))).toBe(false)
  expect(failures).toEqual([])
  expect(mainErrors).toEqual([])
  // A cancelled update must not leave the next normal quit stuck without a window.
  await page.evaluate(() => window.addEventListener('beforeunload', event => {
    event.preventDefault()
    event.returnValue = false
  }, { once: true }))
  await app.evaluate(({ app, BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.webContents.once('will-prevent-unload', () => { win.testVeto = true })
    app.quit()
  })
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.testVeto)).toBe(true)
  expect(page.isClosed()).toBe(false)
  const stopped = app.waitForEvent('close', { timeout: 10000 })
  await app.evaluate(({ app }) => { setImmediate(() => app.quit()) })
  await stopped
  app = undefined
  console.log('PASS a renderer veto keeps the app open and the following normal quit completes')
  console.log('PASS hidden Electron sandbox, staged drag (mock shell), redacted live cast, lock closes HTML, MCP pause and unlock, MCP 16 tools, policy, manual login and reconnect, fingerprint, password, shell, metrics, 1200-file SFTP, edit, upload, download, encrypted key and storage')
} catch (e) {
  if (page && !page.isClosed()) {
    const reason=await page.locator('.disconnect,.file-warning,.form-error').allTextContents()
    if (reason.length) console.error('Visible session error',reason)
    await page.screenshot({path:join(process.env.ASTRA_PREVIEW_DIR||'.cache','desktop-failure.png'),mask:[page.locator('input[type=password],.token-value')]})
  }
  throw e
} finally {
  if (app) {
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.destroy())).catch(()=>{})
    await app.close().catch(()=>{})
  }
  proc.stdin.end()
  if (proc.exitCode===null) await once(proc,'exit')
  await rm(base,{recursive:true,force:true,maxRetries:3})
}
