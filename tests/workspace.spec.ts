import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const button = (page:Page,name:string) => page.getByRole('button',{name,exact:true})
const tab = (page:Page,name:string) => page.getByRole('tab',{name,exact:true})
const input = (page:Page,name:string) => page.getByRole('textbox',{name,exact:true})
const output = (page:Page) => page.locator('.terminal-pane.active .xterm-rows')
const enter = async (page:Page, command:string) => {
  await page.locator('.terminal-pane.active .xterm').click()
  await page.keyboard.type(command)
  await page.keyboard.press('Enter')
}
const errors=new WeakMap<Page,string[]>()
test.beforeEach(async ({page})=>{
  const failures:string[]=[]
  errors.set(page,failures)
  page.on('pageerror',err=>failures.push(err.message))
  page.on('console',m=>{if(m.type()==='error') failures.push(m.text())})
  await page.goto('/')
  await expect(page.locator('.terminal-pane.active')).toContainText('fastfetch', { timeout: 15000 })
})
test.afterEach(({page})=>{
  expect(errors.get(page)).toEqual([])
})
test('simulated terminal has history, shares SFTP contents and switches sessions',async({page})=>{
  await enter(page,'echo hello-user')
  await expect(output(page)).toContainText('hello-user')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect.poll(async()=>((await output(page).innerText()).match(/hello-user/g)||[]).length).toBeGreaterThanOrEqual(4)
  await enter(page,'mkdir alpha')
  await expect(page.getByRole('cell',{name:'alpha'})).toBeVisible()
  await enter(page,'cd alpha')
  await enter(page,'pwd')
  await expect(output(page)).toContainText('/root/alpha')
  await tab(page,'Database').click()
  await expect(output(page)).toContainText('admin@database')
  await expect(page.getByRole('cell',{name:'alpha'})).toHaveCount(0)
  await tab(page,'Web Server').click()
  await expect(output(page)).toContainText('/root/alpha')
  await expect(page.locator('.crumbs')).toContainText('alpha')
  await button(page,'上级目录').click()
  await expect(page.getByRole('cell',{name:'alpha'})).toBeVisible()
  await enter(page,'exit')
  await expect(button(page,'重新连接')).toBeVisible()
  await button(page,'重新连接').click()
  await expect(button(page,'重新连接')).toHaveCount(0)
  await expect(output(page)).toContainText('root@web-server')
})
test('open and edit, reject discarded changes, rename then delete a remote file',async({page})=>{
  await button(page,'新建文件夹').click()
  await input(page,'文件夹名称').fill('01-新目录')
  await button(page,'创建').click()
  await page.getByRole('cell',{name:'01-新目录'}).click()
  await expect(page.getByText('此目录为空')).toBeVisible()
  await button(page,'新建文件').click()
  await input(page,'文件名称').fill('draft.txt')
  await button(page,'创建').click()
  await page.getByRole('cell',{name:'draft.txt'}).click()
  await input(page,'文件内容').fill('hello world\n第二行')
  await button(page,'关闭编辑器').click()
  await button(page,'继续编辑').click()
  await button(page,'保存').click()
  await button(page,'管理 draft.txt').click()
  await page.getByRole('menuitem',{name:'重命名'}).click()
  await input(page,'文件名称').fill('note.txt')
  await button(page,'重命名').click()
  await page.getByRole('cell',{name:'note.txt'}).click()
  await expect(input(page,'文件内容')).toContainText('hello world'); await expect(input(page,'文件内容')).toContainText('第二行')
  await button(page,'关闭编辑器').click()
  await button(page,'管理 note.txt').click()
  await page.getByRole('menuitem',{name:'删除'}).click()
  await button(page,'删除').click()
  await expect(page.getByText('此目录为空')).toBeVisible()
  await button(page,'后退').click()
  await expect(page.getByRole('cell',{name:'01-新目录'})).toBeVisible()
  await button(page,'前进').click()
  await expect(page.getByText('此目录为空')).toBeVisible()
  await button(page,'主目录').click()
  await expect(page.getByRole('cell',{name:'01-新目录'})).toBeVisible()
})
test('binary upload and download roundtrip, file filtering and transfers',async({page})=>{
  const name='binary.data'
  const buffer=Buffer.from([0,127,133,0,1,234,255])
  await page.locator('.drawer-tools input[type=file]').setInputFiles({name,mimeType:'application/octet-stream',buffer})
  await button(page,'筛选文件').click()
  await input(page,'筛选文件').fill('binary')
  await page.getByRole('cell',{name}).hover()
  const completed = page.waitForEvent('download')
  await button(page,'下载 '+name).click()
  const download=await completed
  expect(download.suggestedFilename()).toBe(name)
  expect(await readFile(await download.path())).toEqual(buffer)
  await tab(page,'传输列表').click()
  await expect(page.locator('.transfer-row.complete')).toHaveCount(2)
  await button(page,'清空已结束的任务').click()
  await expect(page.getByText('暂无传输任务')).toBeVisible()
})
test('validate, save, import and export safe connection metadata in preview',async({page})=>{
  await button(page,'新建连接 · 生产环境').click()
  await input(page,'连接名称').fill('Staging')
  await input(page,'主机地址').fill('bad/host')
  await button(page,'保存连接').click()
  await expect(page.getByRole('alert')).toContainText('有效')
  await input(page,'主机地址').fill('alice@lab.example.com:2222')
  await page.locator('.advanced-settings summary').click()
  await expect(input(page,'端口')).toHaveValue('2222')
  await expect(input(page,'用户名')).toHaveValue('alice')
  await button(page,'保存连接').click()
  await page.reload()
  await page.getByText('Staging',{exact:true}).first().click()
  await expect(page.getByRole('dialog')).toContainText('使用桌面端连接')
  await expect(page.locator('input[type=password]')).toHaveCount(0)
  await button(page,'管理配置').click()
  const completed=page.waitForEvent('download')
  await button(page,'导出').click()
  const data = JSON.parse(await readFile(await (await completed).path(),'utf8'))
  expect(data.hosts).toHaveLength(1)
  expect(data.hosts[0]).toMatchObject({name:'Staging',user:'alice',address:'lab.example.com',port:2222})
  data.hosts[0].name='Imported'
  data.hosts[0].password='remove-on-import'
  await page.locator('.pref-scroll input[type=file]').setInputFiles({name:'hosts.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
  await button(page,'导入').click()
  await expect(page.getByText('Imported',{exact:true})).toBeVisible()
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain('remove-on-import')
})
test('palette, terminal search, snippets, split view, focus mode, persistent theme',async({page})=>{
  await page.keyboard.press('Control+Shift+k')
  await page.getByRole('combobox').fill('10.0.0.22')
  await page.keyboard.press('Enter')
  await expect(output(page)).toContainText('docker-host')
  await button(page,'查找终端内容').click()
  await input(page,'查找终端内容').fill('docker-host')
  await expect(page.locator('.terminal-search small')).toHaveText(/\d+ \/ [1-9]\d*/)
  await page.keyboard.press('Escape')
  await expect(page.locator('.terminal-search')).toHaveCount(0)
  await button(page,'左右分屏').click()
  await expect(page.locator('.terminal-pane.visible')).toHaveCount(2)
  await page.locator('.terminal-pane.visible:not(.active) .xterm').click()
  await expect(tab(page,'Web Server')).toHaveAttribute('aria-selected','true')
  await button(page,'结束分屏').click()
  await button(page,'专注模式').click()
  await expect(page.locator('.shell')).toHaveClass(/focus-mode/)
  await page.keyboard.press('Escape')
  await tab(page,'快捷命令').click()
  await button(page,'添加快捷命令').click()
  await input(page,'名称').fill('输出测试')
  await page.getByPlaceholder('df -h').fill('echo ok')
  await button(page,'保存').click()
  await button(page,'插入').first().click()
  await expect(output(page)).toContainText('echo ok')
  await page.keyboard.press('Enter')
  await expect.poll(async()=>(await output(page).innerText()).includes('\nok\n')).toBe(true)
  const initialTheme = await page.locator('html').getAttribute('data-theme')
  const nextTheme = initialTheme === 'dark' ? 'light' : 'dark'
  await button(page, nextTheme === 'light' ? '切换到浅色' : '切换到深色').click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', nextTheme)
})
test('narrow layout exposes drawers and host creation',async({page})=>{
  await page.setViewportSize({width:390,height:844})
  await button(page,'展开主机栏').click()
  await button(page,'新建连接 · 生产环境').click()
  await expect(page.getByRole('dialog')).toBeInViewport()
  await button(page,'取消').click()
  await button(page,'收起面板').click({position:{x:350,y:330}})
  await button(page,'显示系统监控').click()
  await expect(page.locator('.monitor')).toBeInViewport()
  await button(page,'关闭监控').click()
  await button(page,'展开底部面板').click()
  await expect(tab(page,'传输列表')).toBeInViewport()
})
test('no content is sent to a remote server and no panel overlaps at common sizes',async({page})=>{
  const external:string[]=[]
  page.on('request',r=>{if(!/^(http:\/\/127\.0\.0\.1|blob:|data:)/.test(r.url())) external.push(r.url())})
  for(const [width,height] of [[1440,900],[1366,768],[1280,720],[1120,705],[1024,768],[820,570],[390,844],[320,640]]) {
    await page.setViewportSize({width,height})
    await page.waitForTimeout(510)
    const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll<HTMLElement>(
      '.topbar,.statusbar,.xterm-mount,.drawer-head,.sidebar,.monitor,.site-controls,.file-grid'
    )).filter(el=>el.offsetWidth && el.scrollWidth-el.offsetWidth>1).map(el=>el.className))
    expect(overflow,'width='+width).toEqual([])
  }
  expect(external).toEqual([])
})
test('copy between independent hosts and guard against overwrites',async({page})=>{
  await button(page,'管理 README.md').click()
  await page.getByRole('menuitem',{name:'复制到其他主机'}).click()
  await button(page,'开始复制').click()
  await expect(page.getByRole('alert')).toContainText('同名文件')
  await input(page,'目标文件名').fill('copied-from-web.md')
  await button(page,'开始复制').click()
  await expect(page.locator('.transfer-row.complete')).toContainText('Database')
  await tab(page,'Database').click()
  await tab(page,'文件管理').click()
  await page.getByRole('cell',{name:'copied-from-web.md'}).click()
  await expect(input(page,'文件内容')).toContainText('Web Server')
})

test('compare text across sessions, navigate changes, reselect identical files',async({page})=>{
  await button(page,'管理 nginx.conf').click()
  await page.getByRole('menuitem',{name:'跨主机对比'}).click()
  await button(page,'开始对比').click()
  const panel=page.getByRole('dialog',{name:'文件差异'})
  await expect(panel.getByText('1 / 2 处差异')).toBeVisible()
  await expect(panel.getByText('listen 8080;')).toBeVisible()
  await button(page,'下一处差异').click()
  await expect(panel.getByText('2 / 2 处差异')).toBeVisible()
  await expect(panel.locator('.diff-line.current')).toContainText(['','gzip on;'])
  await button(page,'重新选择').click()
  await button(page,'docker-compose.yml').click()
  await button(page,'开始对比').click()
  await expect(panel).toContainText('services:')
  await button(page,'完成').click()
  await button(page,'管理 docker-compose.yml').click()
  await page.getByRole('menuitem',{name:'跨主机对比'}).click()
  await button(page,'开始对比').click()
  await expect(panel).toContainText('两个文件内容相同')
  await button(page,'完成').click()
  await page.getByRole('cell',{name:'nginx.conf'}).click()
  await expect(input(page,'文件内容')).toContainText('listen 80;')
  await button(page,'关闭编辑器').click()
})
test('split restores automatically hidden panes and respects manual controls',async({page})=>{
  await button(page,'左右分屏').click()
  await expect(button(page,'显示系统监控')).toBeVisible()
  await button(page,'结束分屏').click()
  await expect(button(page,'关闭系统监控')).toBeVisible()
  await button(page,'关闭系统监控').click()
  await button(page,'左右分屏').click()
  await button(page,'结束分屏').click()
  await expect(button(page,'显示系统监控')).toBeVisible()
  await page.setViewportSize({width:980,height:740})
  await button(page,'左右分屏').click()
  await expect(button(page,'展开主机栏')).toBeVisible()
  await button(page,'关闭 Database').click()
  await expect(button(page,'收起主机栏')).toBeVisible()
  await expect(button(page,'左右分屏')).toBeVisible()
})
test('search teardown, keyboard menu use and reduced motion',async({page})=>{
  await button(page,'查找终端内容').click()
  await input(page,'查找终端内容').fill('Ubuntu')
  await button(page,'关闭 Web Server').click()
  await expect(output(page)).toContainText('admin@database')
  await button(page,'文件显示选项').click()
  await expect(page.getByRole('menuitem',{name:'显示隐藏文件'})).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('cell',{name:'.bashrc'})).toBeAttached()
  await button(page,'设置').click()
  await page.getByRole('switch',{name:'减少动态效果'}).click()
  await button(page,'完成').click()
  await expect(page.locator('html')).toHaveClass(/reduce-motion/)
  expect(await page.locator('.monitor-slot').evaluate(el=>parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThan(.01)
})
test('beginner guide, custom LLM API provider dialog, model discovery and AI Ops agent',async({page})=>{
  // Mock a custom OpenAI-compatible gateway so we verify real /models discovery and tool-calling chat end-to-end
  let chatCalls = 0
  await page.route('http://127.0.0.1:19999/v1/**', async route => {
    const url = route.request().url()
    if (url.endsWith('/models')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ id: 'acme-ops-v1' }, { id: 'acme-fast' }] }),
      })
      return
    }
    if (url.endsWith('/chat/completions')) {
      chatCalls++
      const body =
        chatCalls === 1
          ? {
              choices: [
                {
                  message: {
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_df',
                        type: 'function',
                        function: { name: 'run_command', arguments: JSON.stringify({ command: 'df -h' }) },
                      },
                    ],
                  },
                },
              ],
            }
          : {
              choices: [
                {
                  message: {
                    content: '根分区使用率 48%，空间充裕，无需清理。',
                    tool_calls: [],
                  },
                },
              ],
            }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      return
    }
    await route.abort()
  })

  // 1. Smart SSH command parsing
  await button(page,'新建连接 · 生产环境').click()
  await input(page,'主机地址').fill('ssh -p 2222 -i ~/.ssh/id_ed25519 ubuntu@203.0.113.10')
  await page.locator('.advanced-settings summary').click()
  await expect(input(page,'端口')).toHaveValue('2222')
  await expect(input(page,'用户名')).toHaveValue('ubuntu')
  await expect(page.getByText('已自动识别')).toBeVisible()
  await button(page,'取消').click()

  // 2. Open AI Copilot -> Custom Model API Provider Dialog (matching screenshot fields)
  await button(page,'AI 助手').click()
  await button(page,'配置自定义模型 API').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('tab',{name:'常用服务商'})).toBeVisible()
  await expect(dialog.getByRole('tab',{name:'自定义模型 API'})).toHaveAttribute('aria-selected','true')

  await input(page,'Provider ID').fill('acme-gateway')
  await input(page,'显示名称').fill('Acme 中转网关')
  await input(page,'API 地址').fill('http://127.0.0.1:19999/v1')
  await page.getByPlaceholder('输入 API 密钥').fill('sk-demo-key')

  // Fetch models from API
  await button(page,'获取可用模型').click()
  await expect(dialog.getByText('acme-ops-v1').first()).toBeVisible()
  await button(page,'创建提供商').click()

  // 3. Chat with built-in AI Ops Agent and verify real tool execution against active SSH session
  await expect(page.locator('.model-selector')).toContainText('Acme 中转网关 · acme-ops-v1')
  await input(page,'向 AI 助手提问').fill('帮我查看磁盘空间')
  await button(page,'发送消息').click()
  await expect(page.locator('.agent-step.done')).toContainText('df -h')
  await expect(page.locator('.ai-msg-text')).toContainText('根分区使用率 48%')
})

