import { test, expect } from '@playwright/test'

for (const theme of ['dark', 'light']) {
  test('pending SSH indicator stays small and static in the sidebar and tab (' + theme + ')', async ({ page }) => {
    await page.addInitScript(theme => {
      localStorage.setItem('astrashell.v1.prefs', JSON.stringify({ theme, showDemo: false }))
      Object.defineProperty(window, 'astra', { value: {
        platform: 'win32',
        onEvent: () => () => {},
        aiStatus: async () => ({ running: false }),
        aiAudit: async () => [],
        resolveSshRoute: async () => ({ type: 'direct' }),
        // Hold a local test connection open. No traffic leaves the browser.
        connect: () => new Promise(() => {}),
        disconnect: () => {},
      } })
    }, theme)
    await page.goto('/')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.getByRole('button',{name:'新建连接 · 我的主机',exact:true}).click()
    await page.getByRole('textbox', { name: '连接名称' }).fill('测试主机')
    await page.getByRole('textbox', { name: '主机地址' }).fill('tester@127.0.0.1:2222')
    await page.locator('.advanced-settings summary').click()
    await expect(page.getByRole('textbox', { name: '端口' })).toHaveValue('2222')
    await button('保存并连接').click()
    await page.locator('input[type=password]').fill('placeholder')
    await button('连接').click()
    await page.mouse.move(760, 410)
    await expect(page.getByText(/正在连接 127\.0\.0\.1/)).toBeVisible()
    const indicators = page.locator('.host.selected .led, .tab.active .led')
    await expect(indicators).toHaveCount(2)
    const styles = await indicators.evaluateAll(nodes => nodes.map(el => {
      const style = getComputedStyle(el)
      const box = el.getBoundingClientRect()
      return {
        width: box.width, height: box.height, position: style.position, animation: style.animationName,
        background: style.backgroundColor, padding: style.padding,
        overlapsText: [...el.parentElement!.children].some(other => {
          if (other === el) return false
          const box2 = other.getBoundingClientRect()
          return box.left < box2.right && box.right > box2.left && box.top < box2.bottom && box.bottom > box2.top
        }),
      }
    }))
    for (const style of styles) {
      expect(style).toMatchObject({ width: expect.closeTo(6, 2), height: expect.closeTo(6, 2), position: 'static', animation: 'none',
        background: 'rgba(0, 0, 0, 0)', padding: '0px', overlapsText: false })
    }
    await expect(page.locator('.terminal-pane.active .connection-notice')).toHaveCSS('position', 'absolute')
    await button('取消').click()
    await expect(page.locator('.connection-notice')).toHaveCount(0)
    await expect(page.locator('.tab.active')).toHaveCount(0)
  })
}

test('a manual proxy survives reload and can be switched to direct without keeping endpoint fields', async ({ page }) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const input = (name: string) => page.getByRole('textbox', { name, exact: true })
  const proxy = page.getByRole('combobox', { name: 'SSH 代理' })
  await button('新建连接 · 生产环境').click()
  await input('连接名称').fill('路由测试')
  await input('主机地址').fill('192.0.2.9')
  await input('用户名').fill('demo')
  await page.locator('.advanced-settings summary').click()
  await expect(proxy).toHaveValue('auto')
  await proxy.selectOption('http')
  await expect(input('代理地址')).toHaveValue('127.0.0.1')
  await expect(input('代理端口')).toHaveValue('10808')
  await input('代理端口').fill('65536')
  await button('保存连接').click()
  await expect(page.getByRole('alert')).toContainText('代理端口')
  await input('代理端口').fill('9001')
  await button('保存连接').click()
  await page.reload()
  await button('管理 路由测试').click()
  await page.getByRole('menuitem', { name: '编辑连接' }).click()
  await page.locator('.advanced-settings summary').click()
  await expect(proxy).toHaveValue('http')
  await expect(input('代理端口')).toHaveValue('9001')
  await proxy.selectOption('direct')
  await expect(input('代理端口')).toHaveCount(0)
  await button('保存连接').click()
  const host = await page.evaluate(() => JSON.parse(localStorage.getItem('astrashell.v1.hosts')!)[0])
  expect(host.proxy).toEqual({ type: 'direct' })
})

test('automatic route is visible, can be tested without credentials and is reused for the chosen host', async ({ page }) => {
  await page.addInitScript(() => {
    const route = { type: 'socks5', address: '127.0.0.1', port: 10808 }
    Object.defineProperty(window, 'astra', { value: {
      platform: 'win32', onEvent: () => () => {}, aiStatus: async () => ({ running: false }), aiAudit: async () => [],
      resolveSshRoute: async () => route,
      probeSsh: async (...args: unknown[]) => {
        sessionStorage.setItem('test-params', JSON.stringify(args))
        return { verified: true, elapsedMs: 800, fingerprint: 'SHA256:test' }
      },
      connect: (_id: string, host: unknown) => {
        sessionStorage.setItem('connected-host', JSON.stringify(host))
        return new Promise(() => {})
      },
      disconnect: () => {},
    } })
  })
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('新建连接 · 生产环境').click()
  await page.getByRole('textbox', { name: '主机地址' }).fill('192.0.2.9')
  await page.getByRole('textbox', { name: '用户名' }).fill('demo')
  await button('保存并连接').click()
  await expect(page.locator('.ssh-route')).toContainText('SOCKS5')
  await expect(page.locator('.ssh-route')).toContainText('127.0.0.1:10808')
  await page.locator('input[type=password]').fill('local-secret')
  await button('测试连接').click()
  await expect(page.locator('.ssh-probe-result')).toContainText('指纹匹配')
  expect(await page.evaluate(() => sessionStorage.getItem('test-params'))).not.toContain('local-secret')
  await button('连接').click()
  await expect(page.locator('.connection-notice')).toBeVisible()
  // The "connecting" notice appears before a first terminal has measured its font and called the bridge.
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('connected-host') ?? 'null')?.proxy))
    .toEqual({ type: 'socks5', address: '127.0.0.1', port: 10808 })
})

test('status bar address copies through the desktop bridge once, even when the browser clipboard is denied', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __writes: string[]; __web: string[] }
    w.__writes = []
    w.__web = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { w.__web.push(text); throw new Error('NotAllowedError') } },
    })
    Object.defineProperty(window, 'astra', { value: {
      platform: 'win32', onEvent: () => () => {}, aiStatus: async () => ({ running: false }), aiAudit: async () => [],
      resolveSshRoute: async () => ({ type: 'direct' }),
      writeClipboardText: async (text: string) => { w.__writes.push(text) },
      connect: () => new Promise(() => {}), disconnect: () => {},
    } })
  })
  await page.goto('/')
  await page.getByRole('button',{name:'体验本地沙盒'}).click()
  const endpoint = page.locator('.statusbar .endpoint')
  await expect(endpoint).toBeVisible()
  const text = (await endpoint.innerText()).trim()
  expect(text).toMatch(/^\w+@[\d.]+:\d+$/)
  await endpoint.click()
  await expect(page.getByRole('status')).toContainText('已复制到剪贴板')
  // The SSH indicator still opens its menu and the session stays connected; the menu copy uses the same bridge.
  await page.locator('.statusbar .security').click()
  await expect(page.getByRole('menuitem', { name: '断开连接' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: '重新连接' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: '复制连接信息' }).click()
  const calls = await page.evaluate(() => {
    const w = window as unknown as { __writes: string[]; __web: string[] }
    return { writes: w.__writes, web: w.__web }
  })
  expect(calls.writes).toEqual([text, text])
  expect(calls.web).toEqual([])
  expect(text).not.toContain('•')
})

test('a rejected desktop clipboard write shows the failure hint and never falls back to the browser API', async ({ page }) => {
  await page.addInitScript(() => {
    ;(window as unknown as { __writes: string[] }).__writes = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { (window as unknown as { __web: string[] }).__web.push(text) } },
    })
    ;(window as unknown as { __web: string[] }).__web = []
    Object.defineProperty(window, 'astra', { value: {
      platform: 'win32', onEvent: () => () => {}, aiStatus: async () => ({ running: false }), aiAudit: async () => [],
      resolveSshRoute: async () => ({ type: 'direct' }),
      writeClipboardText: async (text: string) => {
        ;(window as unknown as { __writes: string[] }).__writes.push(text)
        throw new Error('剪贴板不可用')
      },
      connect: () => new Promise(() => {}), disconnect: () => {},
    } })
  })
  await page.goto('/')
  await page.getByRole('button',{name:'体验本地沙盒'}).click()
  await page.locator('.statusbar .endpoint').click()
  await expect(page.getByRole('status')).toContainText('剪贴板不可用，请手动复制')
  const calls = await page.evaluate(() => {
    const w = window as unknown as { __writes: string[]; __web: string[] }
    return { writes: w.__writes, web: w.__web }
  })
  expect(calls.writes).toHaveLength(1)
  expect(calls.web).toEqual([])
})

test('browser preview keeps using the browser clipboard when no desktop bridge exists', async ({ page }) => {
  await page.addInitScript(() => {
    const store: string[] = []
    ;(window as unknown as { __web: string[] }).__web = store
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { store.push(text) } },
    })
  })
  await page.goto('/')
  const endpoint = page.locator('.statusbar .endpoint')
  const text = (await endpoint.innerText()).trim()
  await endpoint.click()
  await expect(page.getByRole('status')).toContainText('已复制到剪贴板')
  const copied = await page.evaluate(() => (window as unknown as { __web: string[] }).__web)
  expect(copied).toEqual([text])
})
