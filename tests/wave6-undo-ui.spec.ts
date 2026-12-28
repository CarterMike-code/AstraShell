import { test, expect, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

const gateway = 'http://127.0.0.1:19996/v1'
const ask = (page: Page) => page.getByRole('textbox', { name: '向 AI 助手提问' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function boot(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript(({ theme, gateway }) => {
    localStorage.setItem('astrashell.v1.prefs', JSON.stringify({ theme, reducedMotion: true, cursorBlink: false }))
    localStorage.setItem('astrashell.v1.llmProviders', JSON.stringify([
      { id: 'loopback', name: '测试网关', baseUrl: gateway, protocol: 'openai-chat', models: ['ops-one'] },
    ]))
  }, { theme, gateway })
  await page.goto('/')
  await expect(page.locator('.terminal-pane.active')).toContainText('fastfetch', { timeout: 15000 })
}

const tool = (name: string, args: object) => ({
  choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }],
})
const answer = (content: string) => ({ choices: [{ message: { content } }] })

for (const theme of ['dark', 'light'] as const) {
  test('Wave 6 remote trash move, audit-log restore, and separate danger purge UI · ' + theme, async ({ page }) => {
    await boot(page, theme)
    let callIdx = 0
    await page.route(gateway + '/chat/completions', async route => {
      const body = route.request().postDataJSON()
      const done = body.messages?.some((m: { role: string }) => m.role === 'tool')
      if (done) {
        await route.fulfill({ json: answer('已移入远程回收站') })
      } else {
        callIdx++
        await route.fulfill({
          json: tool('manage_ops', {
            action: 'sftp_action',
            sftpOp: 'remove',
            path: 'logs',
            directory: true,
            recursive: true,
          }),
        })
      }
    })

    // 1. Trigger AI directory removal -> danger approval clearly says remote trash (recoverable).
    await button(page, 'AI 助手').click()
    await ask(page).fill('清理 logs 目录')
    await ask(page).press('Enter')
    const card = page.locator('.approval-card.danger')
    await expect(card).toBeVisible()
    await expect(card).toContainText('移入远程回收站（可恢复）')
    await button(page, '执行').click()
    await expect(page.locator('.ai-msg-text').last()).toContainText('已移入远程回收站')
    expect(callIdx).toBe(1)
    await expect(page.getByRole('cell', { name: 'logs', exact: true })).toHaveCount(0)

    // 2. Open MCP / Audit / Remote Trash dialog -> verify audit log + remote trash entry visible!
    await page.getByRole('button', { name: 'MCP Bridge' }).click()
    const dialog = page.locator('.mcp-dialog')
    await dialog.getByText(/操作审计/).click()
    await dialog.getByText(/远程回收站/).click()

    await expect(dialog.locator('.mcp-log').filter({ hasText: '/root/logs' })).toBeVisible()
    const trashRow = dialog.locator('.mcp-backup-row').filter({ hasText: '/root/logs' })
    await expect(trashRow).toBeVisible()
    await expect(trashRow).toContainText('可恢复')
    await expect(trashRow.getByRole('button', { name: '恢复', exact: true })).toBeVisible()
    await expect(trashRow.getByRole('button', { name: '彻底删除', exact: true })).toBeVisible()

    if (process.env.ASTRA_SCREENSHOT_DIR) {
      await mkdir(process.env.ASTRA_SCREENSHOT_DIR, { recursive: true })
      await dialog.locator('.mcp-body').evaluate(el => { el.scrollTop = el.scrollHeight })
      await dialog.screenshot({
        path: join(process.env.ASTRA_SCREENSHOT_DIR, `wave6-undo-panel-${theme}.png`),
        animations: 'disabled',
      })
    }

    // 3. Restore from the audit log row -> requires explicit confirmation -> directory restored!
    await dialog.locator('.mcp-log').filter({ hasText: '/root/logs' }).getByRole('button', { name: '恢复', exact: true }).click()
    const confirmDialog = page.getByRole('dialog', { name: '还原修改前的文件？' })
    await expect(confirmDialog).toBeVisible()
    await confirmDialog.getByRole('button', { name: '恢复', exact: true }).click()
    await expect(page.getByRole('cell', { name: 'logs', exact: true })).toHaveCount(1)

    // 4. Verify status updated to 已恢复 and no false restore button remains.
    await page.getByRole('button', { name: 'MCP Bridge' }).click()
    await dialog.getByText(/远程回收站/).click()
    const restoredRow = dialog.locator('.mcp-backup-row').filter({ hasText: '/root/logs' })
    await expect(restoredRow).toContainText('已恢复')
    await expect(restoredRow.getByRole('button', { name: '恢复', exact: true })).toHaveCount(0)
    await expect(restoredRow.getByRole('button', { name: '彻底删除', exact: true })).toHaveCount(0)
  })
}
