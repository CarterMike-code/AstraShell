import {expect, test} from '@playwright/test'

for (const theme of ['dark', 'light']) {
  test('flat desktop panels keep their dimensions and join edge to edge · '+theme, async ({page}) => {
    await page.addInitScript(theme => {
      localStorage.setItem('astrashell.v1.prefs',JSON.stringify({theme, reducedMotion:true}))
    }, theme)
    await page.goto('/')
    await expect(page.locator('.file-row').first()).toHaveCSS('height','28px')
    await expect(page.locator('.stage')).toHaveCSS('background-color',theme==='dark'?'rgb(33, 32, 30)':'rgb(249, 248, 246)')
    await expect(page.locator('.stage .alpine,.stage .terminal-bg')).toHaveCount(0)
    await expect(page.locator('.terminal-pane.active .xterm-rows')).toHaveCSS('font-family', /Cascadia Mono/)
    for (const selector of ['.stage','.drawer','.monitor','.drawer-tabs button','.inspector-tabs button']) {
      const area = page.locator(selector).first()
      await expect(area).toHaveCSS('border-radius','0px')
      await expect(area).toHaveCSS('box-shadow','none')
    }
    for (const selector of ['.drawer .upload-file','.drawer .path-row .tool','.drawer .crumbs button','.monitor .rate']) {
      await expect(page.locator(selector).first()).toHaveCSS('border-radius','4px')
    }
    for (const width of [1440,1120]) {
      await page.setViewportSize({width,height:768})
      await expect.poll(()=>page.evaluate(()=>{
        const box = (s:string)=>document.querySelector(s)!.getBoundingClientRect()
        const term=box('.stage'),files=box('.drawer'),monitor=box('.monitor')
        return [term.left-box('.sidebar').right,files.top-term.bottom,monitor.left-files.right,innerWidth-monitor.right,term.top-box('.topbar').bottom].map(x=>Math.round(x))
      })).toEqual([0,0,0,0,0])
    }
    await page.getByRole('button',{name:'设置',exact:true}).click()
    await expect(page.locator('.settings-dialog')).toHaveCSS('border-radius', '8px')
    const wallpaper=page.getByRole('slider',{name:'山景亮度'})
    await wallpaper.fill('50')
    await expect(page.locator('.stage .alpine')).toHaveCSS('opacity','0.5')
    await wallpaper.fill('0')
    await expect(page.locator('.stage .alpine')).toHaveCount(0)
  })
}
