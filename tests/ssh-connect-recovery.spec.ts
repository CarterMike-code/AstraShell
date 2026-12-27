import { test, expect, type Page } from '@playwright/test'

async function openSession(page: Page, locale: 'zh-CN' | 'en-US' = 'zh-CN') {
  await page.addInitScript(locale => {
    localStorage.setItem('astrashell.v1.prefs', JSON.stringify({
      locale, theme: 'light', showDemo: false, reducedMotion: true, cursorBlink: false,
    }))
    localStorage.setItem('astrashell.v1.hosts', JSON.stringify([
      { id: 'road', name: 'Loopback', group: 'Test', address: '127.0.0.1', port: 22, user: 'tester', auth: 'password', os: 'linux' },
    ]))
    localStorage.setItem('astrashell.v1.guideSeen', 'true')
    let listener = (_event: unknown) => {}
    const sessions: string[] = []
    const bridge = {
      platform: 'win32',
      onEvent: (fn: typeof listener) => { listener = fn; return () => {} },
      aiStatus: async () => ({ running: false, enabled: false, token: '', port: 0, endpoint: '', configPath: '', mcpScriptPath: '', connectedClients: 0, policy: {} }),
      aiAudit: async () => [],
      hasSavedPasswords: async () => ({ road: true }),
      resolveSshRoute: async () => ({ type: 'direct' }),
      llmHasKeys: async () => ({}),
      listKeys: async () => [],
      connect: async (id: string) => {
        sessions.push(id)
        listener({ kind: 'output', sessionId: id, data: new TextEncoder().encode('Loopback\r\n$ ') })
      },
      list: async (_id: string, path: string) => ({ path: path === '.' ? '/tmp' : path, files: [] }),
      metrics: async () => { throw new Error('fixture') },
      control: () => {}, ack: () => {}, resize: () => {}, disconnect: () => {},
      input: () => {}, writeClipboardText: async () => {},
      probeSsh: async () => ({ elapsedMs: 12, verified: true }),
    }
    Object.assign(window, {
      astra: bridge,
      fixtureSessions: sessions,
      emitFixture: (event: unknown) => listener(event),
    })
  }, locale)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page.locator('.host-main').filter({ hasText: 'Loopback' }).first().click()
  await expect(page.locator('.xterm-helper-textarea').first()).toBeAttached()
  await expect(page.locator('.host.selected .led.connected, .tab.active .led.connected').first()).toBeVisible()
  await expect.poll(() => page.evaluate(() => (window as unknown as { fixtureSessions: string[] }).fixtureSessions.length)).toBe(1)
}

async function closeFixture(page: Page, reason: string) {
  await page.evaluate(reason => {
    const id = (window as unknown as { fixtureSessions: string[] }).fixtureSessions[0]
    ;(window as unknown as { emitFixture: (event: unknown) => void }).emitFixture({
      kind: 'closed', sessionId: id, reason,
    })
  }, reason)
  await expect(page.locator('.disconnect')).toBeVisible()
}

test('palette offers quick connect for host:port and ssh CLI forms', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('astrashell.v1.prefs', JSON.stringify({ showDemo: false, reducedMotion: true, theme: 'light' }))
    localStorage.setItem('astrashell.v1.guideSeen', 'true')
  })
  await page.goto('/')
  await page.getByRole('button', { name: /搜索主机/ }).click()
  const input = page.getByRole('combobox', { name: '搜索主机与操作' })
  await input.fill('ubuntu@203.0.113.10:2222')
  await expect(page.getByRole('option').filter({ hasText: '快速连接' })).toBeVisible()
  await input.fill('ssh -p 2200 lab.example.com')
  await expect(page.getByRole('option').filter({ hasText: '快速连接' })).toBeVisible()
  await input.fill('Loopback')
  await expect(page.getByRole('option').filter({ hasText: '快速连接' })).toHaveCount(0)
})

test('English disconnect banner keeps recovery actions and auth tips', async ({ page }) => {
  await openSession(page, 'en-US')
  await closeFixture(page, '身份验证失败，请核对用户名和登录凭据')
  await expect(page.getByText('Authentication failed. Check username and credentials.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Reconnect' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change login credentials' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit connection' })).toBeVisible()
  await expect(page.locator('.disconnect-tips')).toContainText('username')
})

test('clean English disconnect hides troubleshooting tips', async ({ page }) => {
  await openSession(page, 'en-US')
  await closeFixture(page, 'Disconnected')
  await expect(page.locator('.disconnect')).toContainText('Disconnected')
  await expect(page.locator('.disconnect-tips')).toHaveCount(0)
})

test('reconnect reuses a saved password instead of opening the login sheet', async ({ page }) => {
  await openSession(page, 'zh-CN')
  await closeFixture(page, '连接超时，请检查网络和主机地址')
  await page.getByRole('button', { name: '重新连接' }).click()
  await expect(page.locator('.login-dialog')).toHaveCount(0)
  await expect(page.locator('.disconnect')).toHaveCount(0)
  await expect(page.locator('.terminal-pane.active .xterm-helper-textarea')).toBeAttached()
  await expect(page.locator('.host.selected .led.connected, .tab.active .led.connected').first()).toBeVisible()
})
