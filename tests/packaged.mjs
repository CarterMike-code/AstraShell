/** Runs an isolated smoke test against the built Linux desktop distribution. */
import {chromium, expect} from '@playwright/test'
import {mkdtemp, mkdir, rm} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {resolve} from 'node:path'
import {createInterface} from 'node:readline'

await mkdir('.cache',{recursive:true})
const data = await mkdtemp(resolve('.cache/package-test-'))
const exe = process.argv[2] || 'artifacts/AstraShell-linux-x64/AstraShell'
const child = spawn(resolve(exe), [
  '--ozone-platform=headless','--headless','--disable-gpu','--disable-dev-shm-usage',
  '--remote-debugging-port=0','--user-data-dir='+data,
  ...process.argv.slice(3),
], {env:{...process.env,HOME:data},stdio:['ignore','ignore','pipe']})
let browser
const timeout = setTimeout(()=>child.kill(),25000)
try {
  let url
  let stderr=''
  const lines = createInterface({input:child.stderr})
  lines.on('line', line=>{ stderr += line+'\n' })
  for await (const line of lines) {
    url = line.match(/DevTools listening on (ws:\S+)/)?.[1]
    if (url) break
  }
  if (!url) throw new Error('Could not start package: '+stderr)
  browser = await chromium.connectOverCDP(url)
  const ctx = browser.contexts()[0]
  const page = ctx.pages()[0] ?? await ctx.waitForEvent('page',{timeout:8000})
  page.setDefaultTimeout(4500)
  await page.setViewportSize({width:1440,height:900})
  await expect(page.locator('.terminal-pane.active .xterm-rows')).toContainText('fastfetch',{timeout:6000})
  expect(await page.evaluate(()=>[window.astra.platform,typeof window.require,typeof window.process])).toEqual(['linux','undefined','undefined'])
  const button=name=>page.getByRole('button',{name,exact:true})
  await button('左右分屏').click()
  await expect(page.locator('.terminal-pane:visible .xterm-rows')).toHaveCount(2)
  await button('结束分屏').click()
  if (await button('展开主机栏').isVisible()) await button('展开主机栏').click()
  await button('新建连接 · 生产环境').click()
  await expect(button('保存并连接')).toBeVisible()
  await button('取消').click()
  await page.waitForTimeout(450)
  await page.screenshot({path:'.cache/package-linux.png'})
  console.log('PASS packaged Linux desktop app, preload, split and connection dialog')
} finally {
  clearTimeout(timeout)
  await browser?.close().catch(()=>{})
  if (child.exitCode===null && child.signalCode===null) {
    const closed=once(child,'exit')
    child.kill()
    await closed
  }
  await rm(data,{recursive:true,force:true,maxRetries:6})
}

