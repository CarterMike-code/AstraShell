import {test,expect,type Page} from '@playwright/test'
import {join} from 'node:path'

const shot=async(page:Page,name:string)=>{
  if(process.env.ASTRA_PREVIEW_DIR)await page.screenshot({path:join(process.env.ASTRA_PREVIEW_DIR,'r4-'+name+'.png'),animations:'disabled'})
}
const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const menu=(p:Page,name:string)=>p.getByRole('menuitem',{name,exact:true})

test('command bar macros exclude sensitive commands, shortcuts and keystrokes even with OSC shell', async({page})=>{
  await page.goto('/')
  const term=page.locator('.terminal-pane.active .xterm')
  await expect(term).toContainText('fastfetch')
  await term.click({button:'right'})
  await menu(page,'录制命令宏 · 命令栏').click()
  for(const cmd of ['echo bar-only','echo token=fake']){
    const input=page.getByRole('textbox',{name:'命令输入栏'})
    await input.fill(cmd)
    await button(page,'发送命令').click()
  }
  await page.locator('.terminal-pane.active .xterm-helper-textarea').focus()
  await page.keyboard.type('echo direct-keys')
  await page.keyboard.press('Enter')
  await expect(term).toContainText('direct-keys')
  await term.click({button:'right'})
  await menu(page,'停止录制命令宏').click()
  await term.click({button:'right'})
  await menu(page,'回放命令宏').click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText('echo bar-only')
  await expect(dialog).not.toContainText(/direct-keys|token|fake/)
})
test('matching output offers bounded review without typing into a shell',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('astrashell.v1.prefs',JSON.stringify({
    theme:'light',reducedMotion:true,outputRules:[{pattern:'check-r4',regex:false,foreground:'#a13711',alert:true,action:'review'}]
  })))
  await page.goto('/')
  const term=page.locator('.terminal-pane.active .xterm')
  await expect(term).toContainText('fastfetch')
  await page.getByRole('textbox',{name:'命令输入栏'}).fill('echo check-r4')
  await button(page,'发送命令').click()
  await expect(button(page,'核对应答')).toBeVisible()
  await shot(page,'trigger')
  await button(page,'核对应答').click()
  await expect(page.getByRole('dialog')).toContainText('应答')
  await button(page,'取消').click()
  await expect(button(page,'核对应答')).toHaveCount(0)
  await expect(term).not.toContainText('yes')
})

test('same-host and local comparison select a hunk and only modify remote on explicit editor save',async({page})=>{
  await page.goto('/')
  const choose=async()=>{
    await button(page,'管理 nginx.conf').click()
    await menu(page,'同主机或本地对比').click()
  }
  await choose()
  await button(page,'docker-compose.yml').click()
  await button(page,'开始对比').click()
  await expect(page.getByRole('region',{name:'文件差异内容'})).toContainText('services:')
  await button(page,'重新选择').click()
  const local=page.getByLabel('选择本地对比文件')
  await local.setInputFiles({name:'fixture.conf',mimeType:'text/plain',buffer:Buffer.from('server {\n    listen 9999;\n    server_name local;\n}\n')})
  await button(page,'词级标注').click()
  await expect(page.locator('.diff-cell mark').filter({hasText:'9999'})).toBeVisible()
  await button(page,'采用右侧此处').click()
  await shot(page,'compare')
  await button(page,'预览合并到左侧 (1)').click()
  const editor=page.getByRole('textbox',{name:'文件内容'})
  await expect(editor).toContainText('listen 9999;')
  await expect(button(page,'保存')).toBeEnabled()
  await button(page,'保存').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('cell',{name:'nginx.conf'}).click()
  await expect(editor).toContainText('listen 9999;')
})

test('batch updates include subfolders and Cron preview stays local on demo',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('astrashell.v1.hosts',JSON.stringify(['lab','lab/one'].map((group,i)=>({
    group,id:'node'+i,name:'Node'+i,user:'test',port:22,address:'127.0.0.1',auth:'password',os:'linux'
  })))))
  await page.goto('/')
  await page.getByRole('button',{name:'批量编辑 · lab',exact:true}).click()
  await menu(page,'设置心跳秒数').click()
  await page.getByRole('dialog').getByRole('textbox').fill('45')
  await button(page,'应用到 2 台').click()
  await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('astrashell.v1.hosts')!).map((x:{keepalive:number})=>x.keepalive))).toEqual([45,45])
  await page.getByText('服务',{exact:true}).first().click()
  await page.getByLabel('运维工具').selectOption('Cron')
  await page.getByLabel('Cron 表达式').fill('*/15 9-12 * * 1-5')
  await expect(page.getByText(/下三次 UTC/)).toBeVisible()
  await expect(button(page,'预览追加')).toBeDisabled()
  await shot(page,'cron')
})

test('model code blocks support copy, fill, saved snippet and confirmed shell execution, link review never navigates',async({page})=>{
  await page.addInitScript(()=>{
    localStorage.setItem('astrashell.v1.llmProviders',JSON.stringify([{
      id:'mockr4',name:'本机测试',baseUrl:'http://127.0.0.1:19844/v1',protocol:'openai-chat',models:['mock']
    }]))
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async(text:string)=>{document.body.dataset.copied=text}}})
  })
  await page.route('http://127.0.0.1:19844/v1/**',r=>r.fulfill({json:{choices:[{message:{
    content:'[参考说明](https://example.invalid/guide)\n\n\x60\x60\x60bash\necho r4-reviewed\n\x60\x60\x60'
  }}],usage:{prompt_tokens:41,completion_tokens:7}}}))
  await page.goto('/')
  await button(page,'AI 助手').click()
  const input=page.getByRole('textbox',{name:'向 AI 助手提问'})
  await input.fill('给一条示例命令')
  await input.press('Enter')
  const block=page.locator('.ai-code')
  await expect(block).toContainText('bash')
  await button(page,'复制代码').click()
  await expect(page.locator('body')).toHaveAttribute('data-copied','echo r4-reviewed')
  await button(page,'填入命令栏').click()
  await expect(page.getByRole('textbox',{name:'命令输入栏'})).toHaveValue('echo r4-reviewed')
  const term=page.locator('.terminal-pane.active .xterm-rows')
  await expect(term).not.toContainText('r4-reviewed')
  await button(page,'存为快捷命令').click()
  await page.getByRole('dialog').getByRole('textbox').fill('R4 示例')
  await button(page,'保存').click()
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).toContain('R4 示例')
  await page.getByRole('link',{name:'参考说明'}).click()
  await expect(page.getByRole('dialog')).toContainText('example.invalid')
  await button(page,'取消').click()
  await shot(page,'markdown')
  await button(page,'在当前终端执行').click()
  await expect(term).not.toContainText('r4-reviewed')
  await button(page,'确认执行').click()
  await expect(term).toContainText('r4-reviewed')
})

test('memory editor supports create, update, scoped search and delete',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('astrashell.v1.llmProviders',JSON.stringify([{
    id:'review',name:'本地测试',baseUrl:'http://127.0.0.1:19844/v1',protocol:'openai-chat',models:['test']
  }])))
  await page.goto('/')
  await button(page,'AI 助手').click()
  await button(page,'长期记忆').click()
  await button(page,'新增记忆').click()
  await page.getByRole('dialog').getByRole('textbox').fill('证书到期前核对')
  await button(page,'保存记忆').click()
  const panel=page.getByRole('region',{name:'长期记忆'})
  await expect(panel).toContainText('证书到期前核对')
  await panel.getByRole('button',{name:'编辑'}).click()
  await page.getByRole('dialog').getByRole('textbox').fill('核对证书到期时间')
  await button(page,'保存记忆').click()
  await expect(panel).toContainText('核对证书到期时间')
  await page.getByLabel('搜索当前记忆').fill('不匹配')
  await expect(panel).not.toContainText('核对证书到期时间')
  await page.getByLabel('搜索当前记忆').fill('证书')
  await shot(page,'memory')
  await panel.getByRole('button',{name:/删除记忆/}).click()
  await expect(panel).not.toContainText('核对证书到期时间')
})
