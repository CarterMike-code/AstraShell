import { test, expect, type Page } from '@playwright/test'

async function boot(page: Page, locale: 'zh-CN' | 'en-US' = 'zh-CN') {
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
    const retries: string[] = []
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
      retryNow: (id: string) => { retries.push(id) },
      scanSshConfig: async () => ([
        {
          host: { id: 'app', name: 'app', sshAlias: 'app', address: '10.1.2.3', port: 2200, user: 'ubuntu', group: 'OpenSSH', os: 'linux', auth: 'key', jumpHostId: 'inner' },
          sourceAlias: 'app', jumpChain: ['inner'], unrecognized: ['canonicalizehostname'], key: { id: 'k', name: 'id_ed25519' },
        },
        {
          host: { id: 'inner', name: 'inner', sshAlias: 'inner', address: '10.0.0.9', port: 22, user: 'inner', group: 'OpenSSH', os: 'linux', auth: 'password' },
          sourceAlias: 'inner',
        },
      ]),
      importKnownHosts: async () => ({ imported: 2, skipped: 1, hashed: 1, conflicts: 0, unchanged: 0 }),
    }
    Object.assign(window, {
      astra: bridge,
      fixtureSessions: sessions,
      fixtureRetries: retries,
      emitFixture: (event: unknown) => listener(event),
    })
  }, locale)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
}

test('SSH config import preview shows jump chains, unrecognized directives and rescan', async ({ page }) => {
  await boot(page)
  await page.getByRole('button', { name: '导入外部主机' }).click()
  await page.getByRole('button', { name: '扫描 ~/.ssh/config' }).click()
  await expect(page.getByText('ubuntu@10.1.2.3:2200')).toBeVisible()
  await expect(page.getByText(/跳板 inner/)).toBeVisible()
  await expect(page.getByText(/未识别：canonicalizehostname/)).toBeVisible()
  await expect(page.getByRole('button', { name: '重新扫描并对比' })).toBeEnabled()
  await page.getByRole('button', { name: '重新扫描并对比' }).click()
  await expect(page.getByText('可导入')).toBeVisible()
})

test('English import preview keeps jump-chain copy', async ({ page }) => {
  await boot(page, 'en-US')
  await page.getByRole('button', { name: 'Import External Hosts' }).click()
  await page.getByRole('button', { name: 'Scan ~/.ssh/config' }).click()
  await expect(page.getByText(/Jump inner/)).toBeVisible()
  await expect(page.getByText(/Unrecognized: canonicalizehostname/)).toBeVisible()
})

test('reconnecting banner offers Retry now and records the action', async ({ page }) => {
  await boot(page)
  await page.locator('.host-main').filter({ hasText: 'Loopback' }).first().click()
  await expect(page.locator('.xterm-helper-textarea').first()).toBeAttached()
  await expect(page.locator('.host.selected .led.connected, .tab.active .led.connected').first()).toBeVisible()
  await page.evaluate(() => {
    const id = (window as unknown as { fixtureSessions: string[] }).fixtureSessions[0]
    ;(window as unknown as { emitFixture: (event: unknown) => void }).emitFixture({
      kind: 'reconnecting', sessionId: id, attempt: 1, delayMs: 4000, hop: 'bastion', reason: '[SSH_JUMP_UNREACHABLE] 跳板机 bastion：无法访问该主机，请检查网络',
    })
  })
  await expect(page.getByRole('button', { name: '立即重试' })).toBeVisible()
  await expect(page.getByText('失败位置：bastion')).toBeVisible()
  await page.getByRole('button', { name: '立即重试' }).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { fixtureRetries: string[] }).fixtureRetries.length)).toBe(1)
})

test('English reconnect banner shows Retry now', async ({ page }) => {
  await boot(page, 'en-US')
  await page.locator('.host-main').filter({ hasText: 'Loopback' }).first().click()
  await expect(page.locator('.xterm-helper-textarea').first()).toBeAttached()
  await expect(page.locator('.host.selected .led.connected, .tab.active .led.connected').first()).toBeVisible()
  await page.evaluate(() => {
    const id = (window as unknown as { fixtureSessions: string[] }).fixtureSessions[0]
    ;(window as unknown as { emitFixture: (event: unknown) => void }).emitFixture({
      kind: 'reconnecting', sessionId: id, attempt: 2, delayMs: 2000,
    })
  })
  await expect(page.getByRole('button', { name: 'Retry now' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop retrying' })).toBeVisible()
})

test('jump-host failure names the hop on the disconnect banner', async ({ page }) => {
  await boot(page)
  await page.locator('.host-main').filter({ hasText: 'Loopback' }).first().click()
  await expect(page.locator('.xterm-helper-textarea').first()).toBeAttached()
  await expect(page.locator('.host.selected .led.connected, .tab.active .led.connected').first()).toBeVisible()
  await page.evaluate(() => {
    const id = (window as unknown as { fixtureSessions: string[] }).fixtureSessions[0]
    ;(window as unknown as { emitFixture: (event: unknown) => void }).emitFixture({
      kind: 'closed', sessionId: id, reason: '跳板机 bastion：无法访问该主机，请检查网络', code: 'SSH_JUMP_UNREACHABLE', hop: 'bastion',
    })
  })
  await expect(page.locator('.disconnect')).toContainText('bastion')
  await expect(page.locator('.disconnect-tips')).toContainText('跳板机')
})
