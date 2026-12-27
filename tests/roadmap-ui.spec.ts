import {test,expect,type Page} from '@playwright/test'

async function session(page:Page,theme='light',motion=false){
  await page.addInitScript(({theme,motion})=>{
    if(!sessionStorage.getItem('seeded')){
      sessionStorage.setItem('seeded','1')
      for(const [key,value] of Object.entries({
        prefs:{theme,showDemo:false,reducedMotion:!motion,cursorBlink:false},
        hosts:[{id:'road',name:'Loopback',group:'Test',address:'127.0.0.1',port:22,user:'tester',auth:'password',os:'linux'}],
        favorites:['road'],cmdHistory:['echo retained','echo test-bridge-opaque'],
        snippets:[{id:'s1',name:'DeployTemplate',command:'echo {service} {zone} {service}'}],
        bottom:true,side:true,monitor:true,
      })) localStorage.setItem('astrashell.v1.'+key,JSON.stringify(value))
    }
    let listener=(event:unknown)=>{void event}
    const chunks:string[]=[]
    const status={running:true,enabled:true,token:'test-bridge-opaque',port:17823,endpoint:'http://127.0.0.1:17823',configPath:'',mcpScriptPath:'',connectedClients:0,policy:{allowExec:false,allowTerminalInput:false,allowFileWrite:false,allowUiControl:false,requireConfirmDangerous:true}}
    const bridge={
      platform:'win32',onEvent:(fn:typeof listener)=>{listener=fn;return ()=>{}},
      aiStatus:async()=>status,aiAudit:async()=>[],hasSavedPasswords:async()=>({road:true}),
      resolveSshRoute:async()=>({type:'direct'}),llmHasKeys:async()=>({}),listKeys:async()=>[],
      connect:async(id:string)=>{listener({kind:'output',sessionId:id,data:new TextEncoder().encode('Loopback\r\n$ ')})},
      list:async(_id:string,path:string)=>({path:path==='.'?'/tmp':path,files:['alpha.txt','beta.txt','alice.txt'].map(name=>({name,type:'file',owner:'tester',size:100,mtime:1,mode:33188}))}),
      metrics:async()=>{throw new Error('fixture')},control:()=>{},ack:()=>{},resize:()=>{},disconnect:()=>{},
      input:(_id:string,data:string)=>{chunks.push(data)},writeClipboardText:async()=>{},
    }
    Object.assign(window,{astra:bridge,captured:chunks,emitFixture:(e:unknown)=>listener(e)})
  },{theme,motion})
  await page.setViewportSize({width:1440,height:900})
  await page.goto('/')
  await page.locator('.host-main').filter({hasText:'Loopback'}).first().click()
  await expect(page.locator('.xterm-helper-textarea').first()).toBeAttached()
  await expect(page.getByLabel('命令输入栏')).toBeEnabled()
}
const capture=(page:Page)=>page.evaluate(()=>(window as any).captured.join('') as string)
test('#1 bare Ctrl letters reach xterm, modified shortcuts reach the application',async({page})=>{
  await session(page)
  await page.locator('.xterm-helper-textarea').first().focus()
  for(const key of ['k','b','j','f','w','n','t']){
    await page.keyboard.press('Control+'+key)
    await expect.poll(()=>capture(page),{timeout:1300}).toContain(String.fromCharCode(key.charCodeAt(0)-96))
  }
  await page.keyboard.press('Control+Shift+k')
  await expect(page.getByRole('combobox',{name:'搜索主机与操作'})).toBeVisible()
})
test('#12 favorites migrate into host records, survive reload and can be cleared',async({page})=>{
  await session(page)
  const favorite=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('astrashell.v1.hosts')!)[0].favorite)
  expect(await favorite()).toBe(true)
  await page.locator('.host-main').filter({hasText:'Loopback'}).first().click({button:'right'})
  await page.getByText('取消收藏',{exact:true}).click()
  expect(await favorite()).toBe(false)
  await page.reload()
  await expect(page.locator('.host-main').filter({hasText:'Loopback'})).toHaveCount(1)
  expect(await favorite()).toBe(false)
})
test('#13 command path completion filters basenames and excludes bridge tokens after mount',async({page})=>{
  await session(page)
  const input=page.getByLabel('命令输入栏')
  await input.fill('cat /tmp/al')
  await expect(page.locator('.command-suggestions button')).toHaveCount(2)
  await expect(page.locator('.command-suggestions')).not.toContainText('beta')
  await input.press('Tab')
  await expect(input).toHaveValue('cat /tmp/alpha.txt ')
  await input.fill('echo ')
  await expect(page.locator('.command-suggestions')).toContainText('retained')
  await expect(page.locator('.command-suggestions')).not.toContainText('test-bridge-opaque')
})
for(const source of ['palette','bar','drawer']){
  test('#14 templates insert one reviewed preview from '+source,async({page})=>{
    await session(page)
    if(source==='palette'){
      await page.keyboard.press('Control+Shift+k')
      const input=page.getByRole('combobox',{name:'搜索主机与操作'})
      await input.fill('DeployTemplate')
      await input.press('Enter')
    }else if(source==='bar'){
      const input=page.getByLabel('命令输入栏')
      await input.fill('DeployTemplate')
      await input.press('Tab')
    }else{
      await page.getByText('快捷命令',{exact:true}).last().click()
      await page.locator('.snippet-row').filter({hasText:'DeployTemplate'}).getByText('插入').click()
    }
    const dialog=page.getByRole('dialog')
    await expect(dialog).toContainText('填写参数')
    await dialog.getByLabel('service',{exact:true}).fill('nginx')
    await dialog.getByLabel('zone',{exact:true}).fill('west')
    await expect(dialog).toContainText('echo nginx west nginx')
    expect(await capture(page)).not.toContain('nginx')
    await dialog.getByRole('button',{name:'插入预览'}).click()
    if(source==='bar') await expect(page.getByLabel('命令输入栏')).toHaveValue('echo nginx west nginx')
    else await expect.poll(()=>capture(page)).toContain('echo nginx west nginx')
    expect(await capture(page)).not.toMatch(/[{}\r\n]/)
  })
}

test('#16 idle and hidden AI orb stop scheduling frames and resume on motion',async({page})=>{
  await page.addInitScript(()=>{
    const original=window.requestAnimationFrame.bind(window)
    ;(window as any).framesScheduled=0
    window.requestAnimationFrame=(fn)=>{
      ;(window as any).framesScheduled++
      return original(fn)
    }
  })
  await session(page,'light',true)
  await page.getByRole('button',{name:'AI 助手',exact:true}).click()
  const orb=page.locator('.gork-orb-btn')
  await expect(orb).toBeVisible()
  const count=()=>page.evaluate(()=>(window as any).framesScheduled as number)
  await page.waitForTimeout(1300)
  let before=await count()
  await page.waitForTimeout(550)
  expect((await count())-before).toBeLessThan(8)
  before=await count()
  await page.mouse.move(850,630)
  await page.waitForTimeout(300)
  expect((await count())-before).toBeGreaterThan(3)
  await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))})
  await page.waitForTimeout(150)
  before=await count()
  await page.mouse.move(20,20)
  await page.waitForTimeout(500)
  expect((await count())-before).toBeLessThan(6)
})
test('#17 stop control keeps danger background and panel size matches saved dimensions',async({page})=>{
  await session(page)
  await page.getByRole('button',{name:'AI 助手',exact:true}).click()
  const button=page.locator('.ai-composer .ai-send-btn')
  await expect(button).toBeVisible()
  const colors=await button.evaluate(el=>{
    const stop=el.cloneNode(true) as HTMLButtonElement
    stop.disabled=false;stop.classList.add('stop');el.parentElement!.append(stop)
    const normal=getComputedStyle(stop).backgroundColor
    stop.style.backgroundColor='var(--danger)'
    const danger=getComputedStyle(stop).backgroundColor
    stop.remove()
    return {normal,danger}
  })
  expect(colors.normal).toEqual(colors.danger)
  const separator=page.locator('.resizer-monitor')
  const box=await separator.boundingBox()
  expect(box).toBeTruthy()
  await page.mouse.move(box!.x+3,box!.y+60)
  await page.mouse.down()
  await page.mouse.move(360,box!.y+60,{steps:3})
  await page.mouse.up()
  const width=await page.evaluate(()=>Number(localStorage.getItem('astrashell.v1.monitorWidth')))
  expect(width).toEqual(720)
  await expect(page.locator('.monitor-slot')).toHaveCSS('width',width+'px')
  await page.reload()
  await expect(page.locator('.monitor-slot')).toHaveCSS('width',width+'px')
})


for(const support of ['404','alias','401'])test('#19 preset discovery '+support+' needs honest activation and protects the key',async({page})=>{
  await session(page)
  await page.evaluate(mode=>{
    const api=(window as any).astra
    api.llmFetchModels=async()=>{
      if(mode==='alias')return ['different-name']
      throw new Error('API 请求失败 ('+mode+')：fixture')
    }
    api.llmSetKey=async()=>{document.body.dataset.keySaved='true'; return true}
  },support)
  await page.getByRole('button',{name:'AI 助手',exact:true}).click()
  await page.getByRole('button',{name:'选择大模型',exact:true}).click()
  await page.getByRole('menuitem',{name:/添加模型提供商/}).click()
  await page.getByPlaceholder('输入 API 密钥').fill('synthetic-local-only')
  await page.getByRole('button',{name:'测试并启用'}).click()
  const manual=page.getByRole('button',{name:'按手填模型保存'})
  if(support==='401'){
    await expect(page.getByRole('alert')).toContainText('401')
    await expect(manual).not.toBeVisible()
    await expect(page.locator('body')).not.toHaveAttribute('data-key-saved','true')
  }else{
    await expect(manual).toBeVisible()
    await expect(page.getByRole('dialog')).toContainText('未验证')
    await manual.click()
    await expect(page.locator('body')).toHaveAttribute('data-key-saved','true')
    await expect(page.locator('.model-selector')).toContainText('DeepSeek')
    expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain('synthetic-local-only')
  }
})

