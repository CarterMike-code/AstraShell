
import {expect,test,type Page} from '@playwright/test'
import {join} from 'node:path'
import {mkdir} from 'node:fs/promises'

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const cell=(page:Page,name:string)=>page.getByRole('cell',{name,exact:true})
const previews=process.env.ASTRA_PREVIEW_DIR
async function expectTerminalTheme(page:Page,theme:string){
  const light=theme==='light'
  await expect(page.locator('.stage')).toHaveCSS('background-color',light?'rgb(249, 248, 246)':'rgb(33, 32, 30)')
  await expect(page.locator('.stage .alpine,.stage .terminal-bg')).toHaveCount(0)
  // The xterm wrapper inherits UI text. The DOM renderer applies its palette to the rows.
  const rows=page.locator('.terminal-pane.active .xterm-rows')
  await expect(rows).toBeVisible()
  await expect(rows).toHaveCSS('color',light?'rgb(31, 30, 29)':'rgb(234, 232, 227)')
  await expect(rows).toHaveCSS('background-color','rgba(0, 0, 0, 0)')
}
async function capture(page:Page,name:string){
  await page.evaluate(()=>document.fonts.ready)
  await expect(page.locator('.toast')).toHaveCount(0,{timeout:6000})
  await page.mouse.move(1,Math.floor((page.viewportSize()?.height||600)/2))
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))
  const errors=await page.evaluate(()=>{
    const bad:string[]=[]
    for(const el of document.querySelectorAll<HTMLElement>('.dialog,.mcp-body,.ai-dials,.agent-intro,.form-body,.practice-strip,.batch-bar,.quick-connect,.ai-composer,.mcp-presets')){
      if(!el.clientWidth || el.closest('[inert]'))continue
      const rect=el.getBoundingClientRect()
      if(el.scrollWidth>el.clientWidth+2||rect.left<0||rect.right>innerWidth+1)bad.push(el.className)
    }
    return bad
  })
  expect(errors).toEqual([])
  if(previews){
    await mkdir(previews,{recursive:true})
    await page.screenshot({path:join(previews,name+'.png'),animations:'disabled'})
  }
}
async function desktop(page:Page,theme:string,showDemo?:boolean){
  await page.addInitScript(({theme,showDemo})=>{
    if(showDemo!==undefined)localStorage.setItem('astrashell.v1.prefs',JSON.stringify({theme,showDemo,reducedMotion:true,cursorBlink:false}))
    localStorage.setItem('astrashell.v1.monitorWidth','388')
    const status={running:true,enabled:true,token:'synthetic-token-hidden',port:17823,endpoint:'http://127.0.0.1:17823',configPath:'',mcpScriptPath:'D:\\AstraShell\\mcp-server.mjs',connectedClients:0,policy:{allowExec:false,allowTerminalInput:false,allowFileWrite:false,allowUiControl:false,requireConfirmDangerous:true}}
    let listener:(event:unknown)=>void=()=>{}
    const bridge={
      platform:'win32',onEvent:(fn:typeof listener)=>{listener=fn;return ()=>{}},
      aiStatus:async()=>status,aiAudit:async()=>[],aiUpdatePolicy:async(p:object)=>({...status,policy:{...status.policy,...p}}),
      hasSavedPasswords:async()=>({}),resolveSshRoute:async()=>({type:'direct'}),agentAvailable:async()=>true,
      listKeys:async()=>[{id:'k1',name:'id_ed25519'}],chooseKey:async()=>null,releaseKey:()=>{},
      connect:async(id:string,host:{address:string;port:number;user:string},auth:{password?:string;remember?:boolean})=>{
        document.body.dataset.lastConnection=[host.address,host.port,host.user,Boolean(auth.password),auth.remember].join(' ')
        listener({kind:'output',sessionId:id,data:new TextEncoder().encode('Connected to test fixture\r\n')})
      },
      aiProbe:async()=>({count:16,ms:4}),
      detectClients:async()=>[{id:'cursor',name:'Cursor',installed:true,path:'example',exists:true}],
      writeClients:async(ids:string[])=>{document.body.dataset.clients=ids.join();return ['配置已保存']},
      writeClipboardText:async(text:string)=>{document.body.dataset.copied=text.includes('mcp-server.mjs')?'script':'http'},
      list:async()=>({path:'/home/demo',files:[]}),metrics:async()=>{throw new Error('fixture')},
      resize:()=>{},disconnect:()=>{},ack:()=>{},input:()=>{},control:()=>{},llmHasKeys:async()=>({}),
      llmFetchModels:async()=>['deepseek-chat','deepseek-reasoner'],llmSetKey:async()=>true,
    }
    Object.defineProperty(window,'astra',{value:bridge})
  },{theme,showDemo})
  await page.setViewportSize({width:1440,height:900})
  await page.goto('/')
}
test('a fresh desktop starts on quick connect, keeps examples explicitly local and can hide them',async({page})=>{
  await desktop(page,'dark')
  await expect(page.getByRole('textbox',{name:'一行极速连接'})).toBeVisible()
  await expect(page.locator('.terminal-pane')).toHaveCount(0)
  await expect(page.locator('.host').first()).toContainText('示例')
  await button(page,'体验本地沙盒').click()
  await expect(page.locator('.practice-strip')).toContainText('仅在本地模拟')
  await expect(page.locator('.xterm-rows')).toContainText('fastfetch')
  await button(page,'隐藏示例主机').click()
  await page.reload()
  await expect(page.locator('.host')).toHaveCount(0)
  const address=page.getByRole('textbox',{name:'一行极速连接'})
  for(const raw of ['127.0.0.1','root@127.0.0.1','ssh -p 2222 ubuntu@example.com']){
    await address.fill(raw)
    await address.press('Enter')
    await expect(page.locator('.login-dialog')).toContainText(raw.startsWith('ssh')?'ubuntu@example.com:2222':'root@127.0.0.1:22')
    await button(page,'取消').click()
  }
})
for(const theme of ['dark','light']){
  test(theme+' · quick login, minimal form, key picker and single-submit credentials',async({page})=>{
    await desktop(page,theme,false)
    const quick=page.getByRole('textbox',{name:'一行极速连接'})
    await quick.fill('ssh -p 2222 ubuntu@example.com')
    await capture(page,'01-welcome-'+theme)
    await quick.press('Enter')
    await expect(page.locator('.login-dialog')).toContainText('ubuntu@example.com:2222')
    await page.locator('.login-dialog input[type=password]').fill('synthetic-password')
    await page.locator('.login-dialog').getByRole('button',{name:'连接',exact:true}).click()
    await expect(button(page,'保存为主机')).toBeVisible()
    await button(page,'保存为主机').click()
    await expect(page.locator('.host')).toContainText('example.com')
    await button(page,'新建连接 · 我的主机').click()
    const address=page.getByRole('textbox',{name:'主机地址'})
    await address.fill('ssh -p 2202 admin@dev.example.com')
    await expect(address).toHaveValue('dev.example.com')
    await expect(page.getByRole('textbox',{name:'用户名'})).toHaveValue('admin')
    await expect(page.locator('.advanced-settings')).not.toHaveAttribute('open','')
    await button(page,'私钥').click()
    await expect(page.getByLabel('本机私钥')).toContainText('id_ed25519')
    await button(page,'SSH Agent').click()
    await expect(page.locator('.auth-field')).toContainText('SSH Agent 可用')
    await button(page,'密码').click()
    await capture(page,'02-connection-'+theme)
    const password=page.locator('.auth-field input[type=password]')
    await password.fill('not-for-another-host')
    await address.fill('new.example.com')
    await expect(password).toHaveValue('')
    await address.fill('dev.example.com')
    await password.fill('dummy-only')
    await button(page,'保存并连接').click()
    await expect(page.locator('body')).toHaveAttribute('data-last-connection','dev.example.com 2202 admin true true')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toMatch(/dummy-only|synthetic-password/)
  })
  test(theme+' · two assistant routes, MCP presets, masked client tabs, targeted write and preset model setup',async({page})=>{
    await desktop(page,theme,true)
    await button(page,'体验本地沙盒').click()
    await button(page,'AI 助手').click()
    await expect(page.locator('.agent-intro')).toContainText('免 API Key')
    await capture(page,'03-assistant-'+theme)
    await page.getByRole('button',{name:/通过 MCP 接入已有/}).click()
    const dialog=page.locator('.mcp-dialog')
    await expect(dialog.locator('.mcp-presets button[aria-pressed=true]')).toHaveText('只读排查')
    await capture(page,'04-mcp-'+theme)
    await button(page,'测试 MCP 连通').click()
    await expect(dialog.getByRole('status')).toContainText('16 个工具')
    await button(page,'常规运维').click()
    await expect(button(page,'常规运维')).toHaveAttribute('aria-pressed','true')
    for(const name of ['Claude Code','Codex','Cursor 等','curl / OpenAPI','Claude Desktop']){
      await dialog.getByRole('tab',{name}).click()
      await expect(dialog.locator('.mcp-code')).not.toContainText('synthetic-token')
    }
    await expect(dialog.locator('.mcp-code')).toContainText('mcp-server.mjs')
    await button(page,'复制配置').click()
    await expect(page.locator('body')).toHaveAttribute('data-copied','script')
    await button(page,'检测本机 Agent').click()
    await expect(button(page,'备份并写入所选配置')).toBeDisabled()
    await dialog.getByRole('checkbox',{name:'Cursor'}).check()
    await button(page,'备份并写入所选配置').click()
    await expect(page.locator('body')).toHaveAttribute('data-clients','cursor')
    await button(page,'完成').click()
    await button(page,'直连大模型 API').click()
    await expect(page.getByRole('tab',{name:'常用服务商'})).toHaveAttribute('aria-selected','true')
    await expect(page.getByRole('textbox',{name:'Provider ID'})).toBeHidden()
    await capture(page,'05-provider-'+theme)
    await page.getByPlaceholder('输入 API 密钥').fill('synthetic-api-key')
    await button(page,'测试并启用').click()
    await expect(page.locator('.model-selector')).toContainText('DeepSeek')
    await expect(button(page,'运行选项')).toHaveAttribute('aria-expanded','false')
    await button(page,'运行选项').click()
    const effort=page.getByRole('slider',{name:'思考强度'})
    const limit=page.getByRole('slider',{name:'工具上限'})
    for(const slider of [effort,limit]){
      await slider.press('Home')
      await expect(slider).toHaveValue('0')
      const area=(await slider.boundingBox())!
      const y=area.y+area.height/2
      await page.mouse.move(area.x+12,y)
      await page.mouse.down()
      await page.mouse.move(area.x+area.width-2,y,{steps:12})
      await page.mouse.up()
      const max=Number(await slider.getAttribute('max'))
      await expect(slider).toHaveValue(String(max))
      await slider.press('ArrowLeft')
      await expect(slider).toHaveValue(String(max-1))
    }
    await effort.fill('3')
    await limit.press('End')
    await expect(page.locator('.effort-thumb').last()).toHaveText('∞')
    await capture(page,'06-sliders-'+theme)
    await page.setViewportSize({width:820,height:570})
    await expect(button(page,'AI 助手')).toHaveAttribute('aria-pressed','false')
    await button(page,'AI 助手').click()
    await expect(button(page,'运行选项')).toHaveAttribute('aria-expanded','false')
    await button(page,'运行选项').click()
    await expect(limit).toBeInViewport({ratio:.99})
    await expect(page.locator('.ai-composer')).toBeInViewport({ratio:.99})
    await limit.press('Home')
    await limit.press('End')
    await expect(page.locator('.effort-thumb').last()).toHaveText('∞')
    await capture(page,'10-compact-'+theme)
    expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toMatch(/synthetic-api-key|synthetic-token/)
  })

  test(theme+' · multi-select, bulk actions, OSC 7, file context, terminal colors, editor and folder download',async({page})=>{
    await page.addInitScript(theme=>localStorage.setItem('astrashell.v1.prefs',JSON.stringify({theme,reducedMotion:true,cursorBlink:false})),theme)
    await page.setViewportSize({width:1440,height:900})
    await page.goto('/')
    const follow=page.getByRole('switch',{name:'跟随终端目录'})
    await expect(follow).toBeChecked()
    await expectTerminalTheme(page,theme)
    await cell(page,'backups').click({modifiers:['Control']})
    await cell(page,'www').click({modifiers:['Shift']})
    await expect(page.locator('.file-row.selected')).toHaveCount(3)
    await cell(page,'nginx.conf').click({modifiers:['Control']})
    await expect(page.locator('.file-row.selected')).toHaveCount(4)
    await capture(page,'07-files-'+theme)
    await button(page,'批量删除').click()
    await expect(page.getByRole('dialog')).toContainText('永久删除')
    await button(page,'取消').click()
    await button(page,'取消选择').click()
    await cell(page,'backups').click({button:'right'})
    const firstDownload=page.waitForEvent('download')
    await page.getByRole('menuitem',{name:'下载文件夹'}).click()
    expect((await firstDownload).suggestedFilename()).toBe('backups.zip')
    await cell(page,'logs').click({button:'right'})
    await page.getByRole('menuitem',{name:'在终端中进入此目录'}).click()
    await expect(page.locator('.crumbs')).toContainText('logs')
    await cell(page,'access.log').click({button:'right'})
    await expect(page.getByRole('menuitem',{name:/实时跟踪/})).toBeVisible()
    await page.getByRole('menuitem',{name:'让 AI 解读此文件'}).click()
    await expect(page.getByRole('textbox',{name:'向 AI 助手提问'})).toHaveValue(/access\.log/)
    await expect(page.locator('.ai-msg')).toHaveCount(0)
    await follow.click()
    await expect(follow).not.toBeChecked()
    const bar=page.getByRole('textbox',{name:'命令输入栏'})
    await bar.fill('cd /etc');await bar.press('Enter')
    await expect(page.locator('.terminal-pane.active .xterm-rows')).toContainText('/etc')
    await expect(page.locator('.crumbs')).toContainText('logs')
    await button(page,'上级目录').click()
    await cell(page,'nginx.conf').click()
    await expect(page.locator('.cm-host')).toHaveCSS('background-color',theme==='dark'?'rgb(33, 32, 30)':'rgb(249, 248, 246)')
    await capture(page,'08-editor-'+theme)
    await button(page,'关闭编辑器').click()
    await button(page,theme==='dark'?'切换到浅色':'切换到深色').click()
    await expectTerminalTheme(page,theme==='dark'?'light':'dark')
    await button(page,theme==='dark'?'切换到深色':'切换到浅色').click()
    await expectTerminalTheme(page,theme)
  })
}
test('an explicitly selected palette keeps both ink and paper after light and dark switches',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('astrashell.v1.prefs',JSON.stringify({theme:'light',terminalTheme:'dracula',reducedMotion:true})))
  await page.goto('/')
  const pane=page.locator('.terminal-pane.active')
  for(const mode of ['浅色','深色','浅色']){
    await expect(pane.locator('.xterm-rows')).toHaveCSS('color','rgb(248, 248, 242)')
    await expect(pane).toHaveCSS('background-color','rgb(40, 42, 54)')
    await button(page,mode==='浅色'?'切换到深色':'切换到浅色').click()
  }
})
test('Markdown code blocks follow both themes without contacting any model',async({page})=>{
  await page.setViewportSize({width:1440,height:900})
  await page.emulateMedia({colorScheme:'dark'})
  await page.addInitScript(()=>{
    const save=(key:string,value:unknown)=>localStorage.setItem('astrashell.v1.'+key,JSON.stringify(value))
    save('prefs',{theme:'system',reducedMotion:true,cursorBlink:false})
    save('monitorWidth',388)
    save('llmProviders',[{id:'local',name:'本地演示',protocol:'openai-chat',baseUrl:'http://127.0.0.1:11434/v1',models:['demo']}])
    save('aiChatTurns',[{role:'user',time:1,content:'如何查看当前目录？'},{role:'assistant',time:2,content:'使用 `pwd` 显示当前目录。\n\n```sh\npwd\nls -la\n```\n\n第二行可以列出隐藏文件和权限。'}])
  })
  await page.goto('/')
  await button(page,'AI 助手').click()
  const code=page.locator('.ai-msg-text pre code')
  await expect(code).toContainText('ls -la')
  for(const colorScheme of ['dark','light'] as const){
    await page.emulateMedia({colorScheme})
    await expectTerminalTheme(page,colorScheme)
    await expect(page.locator('.ai-msg-text pre')).toHaveCSS('background-color',colorScheme==='light'?'rgb(249, 248, 246)':'rgb(33, 32, 30)')
    await expect(code).toHaveCSS('color',colorScheme==='light'?'rgb(31, 30, 29)':'rgb(234, 232, 227)')
    await capture(page,'09-ai-code-'+colorScheme)
  }
})
test('CodeMirror preserves unsaved text, selection history and search when the system theme changes',async({page})=>{
  await page.emulateMedia({colorScheme:'dark'})
  await page.addInitScript(()=>localStorage.setItem('astrashell.v1.prefs',JSON.stringify({theme:'system',reducedMotion:true})))
  await page.goto('/')
  await cell(page,'nginx.conf').click()
  const editor=page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText('unsaved local edits')
  await expect(editor).toHaveText('unsaved local edits')
  await page.keyboard.press('Control+f')
  const query=page.locator('.cm-search input[name=search]')
  await query.fill('local')
  for(const colorScheme of ['light','dark'] as const){
    await page.emulateMedia({colorScheme})
    await expectTerminalTheme(page,colorScheme)
    await expect(editor).toHaveText('unsaved local edits')
    await expect(query).toHaveValue('local')
    await expect(page.locator('.cm-editor')).toHaveCSS('background-color',colorScheme==='dark'?'rgb(33, 32, 30)':'rgb(249, 248, 246)')
  }
  await query.press('Escape')
  await editor.press('Control+z')
  await expect(editor).toContainText('server_name')
  await expect(button(page,'保存')).toBeDisabled()
  await editor.press('Control+y')
  await expect(editor).toHaveText('unsaved local edits')
  await button(page,'保存').click()
  await cell(page,'nginx.conf').click()
  await expect(editor).toHaveText('unsaved local edits')
})
test('CodeMirror code and line numbers remain readable on both backgrounds',async({page})=>{
  await page.emulateMedia({colorScheme:'dark'})
  await page.addInitScript(()=>localStorage.setItem('astrashell.v1.prefs',JSON.stringify({theme:'system',reducedMotion:true})))
  await page.goto('/')
  await cell(page,'nginx.conf').click()
  for(const colorScheme of ['dark','light'] as const){
    await page.emulateMedia({colorScheme})
    await expect(page.locator('.cm-editor')).toHaveCSS('background-color',colorScheme==='dark'?'rgb(33, 32, 30)':'rgb(249, 248, 246)')
    const ratios=await page.locator('.cm-editor').evaluate(root=>{
      function luminance(color:string) {
        const [r,g,b]=color.match(/\d+/g)!.map(Number).map(channel=>{
          const c=channel/255
          return c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4)
        })
        return 0.2126*r+0.7152*g+0.0722*b+0.05
      }
      const base=luminance(getComputedStyle(root).backgroundColor)
      return [...root.querySelectorAll('.cm-line span, .cm-content, .cm-lineNumbers')].map(el=>{
        const color=luminance(getComputedStyle(el).color)
        return Math.max(base,color)/Math.min(base,color)
      })
    })
    expect(ratios.length).toBeGreaterThan(2)
    expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5)
  }
})
test('import review, field allowlist and duplicate control',async({page})=>{
  await page.goto('/')
  await button(page,'导入外部主机').click()
  const data='name,host,port,user,password\nTest,test.invalid,22,ops,synthetic-password\nDuplicate,test.invalid,22,ops,other'
  await page.locator('.import-dialog input[type=file]').setInputFiles({name:'export.csv',mimeType:'text/csv',buffer:Buffer.from(data)})
  await expect(page.locator('.import-list strong')).toHaveCount(1)
  await page.getByRole('button',{name:'导入所选 1'}).click()
  await expect(page.locator('.host',{hasText:'test.invalid'})).toBeVisible()
  expect(await page.evaluate(()=>localStorage.getItem('astrashell.v1.hosts'))).not.toContain('synthetic-password')
})
