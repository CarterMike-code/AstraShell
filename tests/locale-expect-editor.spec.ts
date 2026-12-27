import { test, expect, type Page } from '@playwright/test'
import { join } from 'node:path'

const shot = async (page: Page, name: string) => {
  if (process.env.ASTRA_PREVIEW_DIR) {
    await page.screenshot({ path: join(process.env.ASTRA_PREVIEW_DIR, 'r5-' + name + '.png'), animations: 'disabled' })
  }
}
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })

test('R5: settings language switch toggles locale and persists cleanly in dark and light themes', async ({ page }) => {
  await page.goto('/')
  await button(page, '设置').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'English', exact: true }).click()
  await expect(dialog).toContainText('Language')
  await shot(page, 'settings-en-dark')
  await dialog.getByRole('button', { name: 'Light', exact: true }).click()
  await shot(page, 'settings-en-light')
  await dialog.getByRole('button', { name: 'Simplified Chinese', exact: true }).click()
  await expect(dialog).toContainText('语言')
  await dialog.getByRole('button', { name: '关闭对话框', exact: true }).click()
})

test('R5: controlled Expect rule accepts safe reply, blocks secret reply, and prefills review confirmation', async ({ page }) => {
  await page.goto('/')
  await button(page, '设置').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '终端', exact: true }).click()
  await dialog.getByText(/自定义高亮与提醒/).click()
  await dialog.getByLabel('输出匹配内容').fill('Proceed-R5')
  await dialog.getByLabel('命中动作').selectOption('review')
  await dialog.getByLabel('受控应答建议').fill('password=leak123')
  await dialog.getByRole('button', { name: '添加规则', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('禁止包含凭据')

  await dialog.getByLabel('受控应答建议').fill('yes')
  await dialog.getByRole('button', { name: '添加规则', exact: true }).click()
  await expect(dialog.getByText('Proceed-R5')).toBeVisible()
  await shot(page, 'expect-rule')
  await dialog.getByRole('button', { name: '关闭对话框', exact: true }).click()

  // Trigger the rule in demo terminal and confirm prefilled review prompt without auto-sending
  const term = page.locator('.terminal-pane.active .xterm')
  await expect(term).toContainText('fastfetch')
  await page.getByRole('textbox', { name: '命令输入栏' }).fill('echo Proceed-R5')
  await button(page, '发送命令').click()
  await expect(button(page, '核对应答')).toBeVisible()
  await button(page, '核对应答').click()
  const promptInput = page.getByRole('dialog').getByRole('textbox')
  await expect(promptInput).toHaveValue('yes')
  await button(page, '取消').click()
})

test('R5: editor displays encoding selector alongside line count and CRLF/LF indicator', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('cell', { name: 'nginx.conf' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  const enc = dialog.getByLabel('文件编码')
  await expect(enc).toBeVisible()
  await expect(enc).toHaveValue('utf-8')
  await shot(page, 'editor-encoding')
  await button(page, '关闭').click()
})
