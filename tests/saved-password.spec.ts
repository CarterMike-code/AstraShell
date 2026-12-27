import { test, expect } from '@playwright/test'

const host = { id: 'h1', name: '测试 VPS', address: '203.0.113.10', user: 'root', port: 22, group: '我的主机', os: 'linux', auth: 'password' }

async function setup(page: import('@playwright/test').Page, saved: boolean) {
  await page.addInitScript(({ saved, host }) => {
    localStorage.setItem('astrashell.v1.hosts', JSON.stringify([host]))
    Object.defineProperty(window, 'astra', {
      value: {
        platform: 'win32',
        onEvent: () => () => {},
        aiStatus: async () => ({ running: false }),
        aiAudit: async () => [],
        resolveSshRoute: async () => ({ type: 'direct' }),
        hasSavedPasswords: async (ids: string[]) => Object.fromEntries(ids.map(id => [id, saved])),
        connect: (...args: unknown[]) => {
          ;((window as unknown as { __connects: unknown[][] }).__connects ||= []).push(args)
          return new Promise(() => {})
        },
        disconnect: () => {},
      },
    })
  }, { saved, host })
  await page.goto('/')
}

test('clicking a host with a saved password connects directly without showing the login dialog', async ({ page }) => {
  await setup(page, true)
  await page.locator('.host', { hasText: '测试 VPS' }).click()
  await expect(page.locator('.login-dialog')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => ((window as unknown as { __connects: unknown[][] }).__connects || []).length)).toBe(1)
  const args = await page.evaluate(() => ((window as unknown as { __connects: unknown[][] }).__connects[0]) as unknown[])
  expect((args[1] as { id: string; auth: string }).id).toBe('h1')
  expect(args[2]).toMatchObject({ remember: true })
  expect((args[2] as { password?: string }).password).toBeUndefined()
})

test('double clicking a host with a saved password only opens one connection', async ({ page }) => {
  await setup(page, true)
  const tile = page.locator('.host', { hasText: '测试 VPS' })
  await tile.click()
  await tile.click({ force: true }).catch(() => {})
  await expect.poll(() => page.evaluate(() => ((window as unknown as { __connects: unknown[][] }).__connects || []).length)).toBe(1)
  await page.waitForTimeout(200)
  expect(await page.evaluate(() => ((window as unknown as { __connects: unknown[][] }).__connects || []).length)).toBe(1)
})

test('clicking a host without a saved password still opens the login dialog', async ({ page }) => {
  await setup(page, false)
  await page.locator('.host', { hasText: '测试 VPS' }).click()
  await expect(page.locator('.login-dialog')).toBeVisible()
})