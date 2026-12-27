import {test, expect} from '@playwright/test'

for (const theme of ['dark', 'light'] as const) {
  test('sidebar aligns with the first tab and uses full-width host rows · ' + theme, async ({page}) => {
    await page.addInitScript(theme => localStorage.setItem('astrashell.v1.prefs', JSON.stringify({theme, reducedMotion:true})), theme)
    await page.goto('/')
    const button = (name:string) => page.getByRole('button', { name, exact: true })
    const side = page.locator('.sidebar')
    const logo = side.locator('.brand-icon')
    await expect(logo).toHaveCSS('width', '16px')
    await expect(logo).toHaveCSS('height','16px')
    expect(await logo.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    await expect(side.locator('.host-search')).toHaveCSS('height', '28px')
    await expect(side.locator('.host-search')).toHaveCSS('border-radius', '4px')
    await expect(side.locator('.group-title .new-host')).toHaveCount(3)
    const current = side.locator('.host.selected')
    await expect(current).toHaveCSS('height','44px')
    await expect(current).toHaveCSS('border-radius','0px')
    await expect(current).toHaveCSS('box-shadow','none')
    await expect(current.locator('.os-icon')).toHaveCSS('background-color','rgba(0, 0, 0, 0)')
    await expect(current.locator('strong')).toHaveCSS('color',theme==='dark'?'rgb(234, 232, 227)':'rgb(31, 30, 29)')
    for (const width of [1440, 1366, 1120]) {
      await page.setViewportSize({width, height:768})
      await expect.poll(async () => page.evaluate(() => {
        const side = document.querySelector('.sidebar')!.getBoundingClientRect()
        const row = document.querySelector('.host.selected')!.getBoundingClientRect()
        const first = document.querySelector('.tabs .tab')!.getBoundingClientRect()
        return [row.x-side.x,side.right-row.right,first.x-side.right]
      })).toEqual([0, 1, 0])
    }
    await button('新建连接 · 开发环境').click()
    await expect(page.locator('input[list=group-names]')).toHaveValue('开发环境')
    await button('取消').click()
    for (const panel of ['bottom','right']) {
      const toggle = page.locator('.layout-'+panel)
      await page.mouse.move(600,200)
      await expect(toggle).toHaveCSS('background-color','rgba(0, 0, 0, 0)')
      await expect(toggle).toHaveAttribute('aria-pressed','true')
      const fill = () => toggle.evaluate(el => getComputedStyle(el,'::after').content)
      expect(await fill()).not.toBe('none')
      await toggle.hover()
      await expect(toggle).not.toHaveCSS('background-color','rgba(0, 0, 0, 0)')
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-pressed','false')
      expect(await fill()).toBe('none')
      await toggle.click()
    }
    await button('关闭 Web Server').click()
    await expect(page.getByRole('tab',{name:'Web Server', exact:true})).toHaveCount(0)
    await expect(page.locator('.tabs .tab')).toHaveCount(2)
  })
}
