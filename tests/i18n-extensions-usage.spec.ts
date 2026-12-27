import { test, expect } from '@playwright/test'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'

async function snap(page: import('@playwright/test').Page, name: string) {
  if (!process.env.ASTRA_PREVIEW_DIR) return
  await mkdir(process.env.ASTRA_PREVIEW_DIR, { recursive: true })
  await page.screenshot({ path: join(process.env.ASTRA_PREVIEW_DIR, name + '.png'), animations: 'disabled' })
}

test('R6: full-app en-US i18n translates Settings, Sidebar, TopBar, Drawer, and Monitor', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.goto('/')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'English', exact: true }).click()

  // Settings dialog itself is now in English
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Appearance', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Terminal', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Security', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Extensions', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Shortcuts', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Light', exact: true })).toBeVisible()
  await snap(page, 'r6-en-settings')

  await dialog.getByRole('button', { name: 'Done', exact: true }).click()
  // Main workspace chrome, drawer, and monitor are also translated
  await expect(page.getByRole('button', { name: /Search hosts/ })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Files' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Transfers' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Monitor' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'AI Assistant' })).toBeVisible()
  await snap(page, 'r6-en-workspace')
})

test('R6: Extensions & Protocols tab installs declarative Skill, validates protocols, and launches Fleet Runbook', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.goto('/')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '扩展与协议', exact: true }).click()

  // Install declarative sample Skill
  await dialog.getByRole('button', { name: /装示例 Skill/ }).click()
  await expect(dialog.getByText('Nginx 快速巡检 Skill')).toBeVisible()

  // Validate protocol endpoint (Telnet plaintext warning when off-tunnel)
  await dialog.getByLabel('协议类型').selectOption('telnet')
  await dialog.getByLabel('协议主机地址').fill('192.168.1.50')
  await dialog.getByLabel('经隧道').uncheck()
  await dialog.getByRole('button', { name: '校验配置' }).click()
  await expect(dialog.getByRole('status')).toContainText(/明文协议/)
  await snap(page, 'r6-extensions-protocols')

  // Launch installed Runbook Skill and execute across connected demo hosts
  await dialog.getByRole('button', { name: /运行剧本/ }).click()
  await expect(page.getByRole('dialog', { name: '多机 Fleet Ops & Runbook' })).toBeVisible()
  await page.getByRole('button', { name: /开始执行/ }).click()
  await expect(page.getByRole('region', { name: '批量执行报告' })).toBeVisible()
  await expect(page.getByRole('region', { name: '批量执行报告' })).toContainText('全部批次完成')
  await snap(page, 'r6-runbook-report')
})

test('R6: AI Usage dashboard, Memory JSON export/import buttons, and Host override fields are live', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.goto('/')

  // AI Assistant Usage & Memory export/import UI
  await page.getByRole('tab', { name: 'AI 助手' }).click()
  await page.getByRole('button', { name: '用量与成本' }).click()
  await expect(page.getByRole('region', { name: 'AI 用量与成本统计' })).toBeVisible()
  await expect(page.getByText('估算费用：$0.0000')).toBeVisible()
  await snap(page, 'r6-ai-usage')

  await page.getByRole('button', { name: '长期记忆' }).click()
  await expect(page.getByRole('button', { name: /导出 JSON/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /导入 JSON/ })).toBeVisible()

  // Host advanced overrides (encoding + startupCommand)
  await page.getByRole('button', { name: '新建连接 · 生产环境' }).click()
  await page.locator('details.advanced-settings summary').click()
  await expect(page.getByLabel('默认字符编码')).toBeVisible()
  await expect(page.getByLabel('连接后启动命令')).toBeVisible()
})
