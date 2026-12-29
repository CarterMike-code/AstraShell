import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
const packageVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string

test('About & updates page is reachable from Settings and shows version + check button', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.goto('/')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '关于与更新', exact: true }).click()
  await expect(dialog.getByText(`当前版本 v${packageVersion}`)).toBeVisible()
  await expect(dialog.getByRole('button', { name: /检查更新/ })).toBeVisible()
  await expect(dialog.getByText(/软件更新渠道与发行校验/)).toBeVisible()
  // The update block no longer lives at the bottom of Extensions & Protocols.
  await dialog.getByRole('button', { name: '扩展与协议', exact: true }).click()
  await expect(dialog.getByRole('button', { name: /检查更新/ })).toHaveCount(0)
})

test('update badge appears on the Settings entry when a new version is reported', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.goto('/')
  await expect(page.locator('.settings-button .update-dot')).toHaveCount(0)
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('astra:update-available', { detail: { version: '9.9.9' } }))
  })
  await expect(page.locator('.settings-button .update-dot')).toBeVisible()
  await expect(page.getByRole('img', { name: /有新版本 v9\.9\.9 可用/ })).toBeVisible()
})
