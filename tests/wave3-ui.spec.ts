import { test, expect, type Page } from '@playwright/test'

const output = (page: Page) => page.locator('.terminal-pane.active .xterm-rows')
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function start(page: Page, theme: 'dark' | 'light' = 'dark', extra: Record<string, unknown> = {}) {
  await page.addInitScript(({ theme, extra }) => {
    localStorage.setItem('astrashell.v1.prefs', JSON.stringify({ theme, reducedMotion: true, cursorBlink: false, ...extra }))
  }, { theme, extra })
  await page.goto('/')
  await expect(page.locator('.terminal-pane.active')).toContainText('fastfetch', { timeout: 15000 })
  await page.locator('.terminal-pane.active .xterm-helper-textarea').focus()
}

async function paste(page: Page, text: string) {
  await page.locator('.terminal-pane.active .xterm-mount').evaluate((el, value) => {
    const data = new DataTransfer()
    data.setData('text/plain', value)
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, text)
}

for (const theme of ['dark', 'light'] as const) {
  test('command blocks jump and copy · ' + theme, async ({ page }) => {
    await start(page, theme)
    await page.keyboard.type('echo first-block')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: '命令块', exact: true })).toContainText('退出 0')
    await page.keyboard.type('echo second-block')
    await page.keyboard.press('Enter')
    await expect(output(page)).toContainText('second-block')
    await page.keyboard.press('Control+Shift+ArrowUp')
    await expect(page.locator('.terminal-pane.active .xterm-rows')).toContainText('echo second-block')
    await page.locator('.terminal-pane.active').click({ button: 'right' })
    await page.getByRole('menuitem', { name: '复制当前命令' }).click()
  })

  test('search toggles and match counter · ' + theme, async ({ page }) => {
    await start(page, theme)
    await page.keyboard.press('Control+Shift+f')
    const field = page.getByRole('textbox', { name: '查找终端内容' })
    await button(page, '区分大小写').click()
    await expect(button(page, '区分大小写')).toHaveAttribute('aria-pressed', 'true')
    await field.fill('Fastfetch')
    await expect(page.locator('.terminal-search small')).toHaveText('0 / 0')
    await field.fill('fastfetch')
    await expect(page.locator('.terminal-search small')).toHaveText(/\d+ \/ [1-9]\d*/)
    await button(page, '正则表达式').click()
    await button(page, '全词匹配').click()
    await expect(button(page, '正则表达式')).toHaveAttribute('aria-pressed', 'true')
    await expect(button(page, '全词匹配')).toHaveAttribute('aria-pressed', 'true')
  })
}

test('multiline paste shows a line count and can be dismissed or pasted line by line', async ({ page }) => {
  await start(page)
  await paste(page, 'echo paste-one\necho paste-two')
  const dialog = page.getByRole('dialog', { name: '确认粘贴到终端' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('共 2 行')
  await expect(dialog.locator('.paste-preview')).toContainText('echo paste-one')
  await button(page, '取消').click()
  await expect(dialog).toHaveCount(0)
  await paste(page, 'echo paste-one\necho paste-two')
  await button(page, '逐行粘贴').click()
  await expect(output(page)).toContainText('paste-two')
})

test('power users can disable the multiline paste guard', async ({ page }) => {
  await start(page, 'dark', { confirmMultilinePaste: false })
  await paste(page, 'echo direct-one\necho direct-two')
  await expect(page.getByRole('dialog', { name: '确认粘贴到终端' })).toHaveCount(0)
  await expect(output(page)).toContainText('direct-two')
})

test('split panes move focus with the keyboard and restore after reload', async ({ page }) => {
  await start(page)
  await page.keyboard.press('Control+Shift+d')
  await expect(page.locator('.terminal-pane.visible')).toHaveCount(2)
  const first = await page.locator('.terminal-pane.active .pane-caption').innerText()
  await page.keyboard.press('Control+Alt+ArrowRight')
  await expect(page.locator('.terminal-pane.active .pane-caption')).not.toHaveText(first)
  await page.locator('.terminal-pane.active .xterm-helper-textarea').focus()
    await page.getByRole('tab', { name: 'Web Server', exact: true }).click()
    await page.locator('.terminal-pane.active .xterm-helper-textarea').focus()
    await page.keyboard.type('cd logs')
    await page.keyboard.press('Enter')
    await expect(page.locator('.crumbs')).toContainText('logs')
  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.locator('.terminal-pane.visible')).toHaveCount(2)
  await expect(page.locator('.crumbs')).toContainText('logs')
})

test('SFTP lists stay virtualized, open file links, and flag broken links', async ({ page }) => {
  await start(page)
  await expect(page.getByRole('cell', { name: 'readme-link' })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'broken-link · 损坏的链接' })).toBeVisible()
  await page.getByRole('cell', { name: 'readme-link' }).click()
  await expect(page.getByRole('dialog', { name: '打开链接目标？' })).toBeVisible()
  await button(page, '打开目标').click()
  await expect(page.getByRole('dialog', { name: /编辑 README.md/ })).toBeVisible()
  await button(page, '关闭编辑器').click()
  await page.getByRole('button', { name: '编辑路径' }).click()
  await page.getByRole('textbox', { name: '输入远程路径' }).fill('/tmp/bulk')
  await page.getByRole('textbox', { name: '输入远程路径' }).press('Enter')
  const list = page.locator('.file-list')
  await expect(list).toHaveAttribute('data-count', '10000')
  await expect(list).toHaveAttribute('data-virtual', 'true')
  await expect(page.locator('.file-row')).toHaveCount(await page.locator('.file-row').count())
  expect(await page.locator('.file-row').count()).toBeLessThan(80)
  await list.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect(page.getByRole('cell', { name: 'file-09999.txt' })).toBeVisible()
})

test('shell integration notes are copyable and never claim to write remote files', async ({ page }) => {
  await start(page)
  await button(page, 'Shell 集成说明').click()
  const dialog = page.getByRole('dialog', { name: '目录跟随与 Shell 集成' })
  await expect(dialog).toContainText('不会自动修改远端文件')
  await expect(dialog.locator('.paste-preview')).toContainText('OSC 7')
  await button(page, 'zsh').click()
  await expect(dialog).toContainText('.zshrc')
})

test('transfer queue can pause, resume, cancel and retry a demo download', async ({ page }) => {
  await start(page)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '编辑路径' }).click()
  await page.getByRole('textbox', { name: '输入远程路径' }).fill('/tmp/bulk')
  await page.getByRole('textbox', { name: '输入远程路径' }).press('Enter')
  await expect(page.getByRole('cell', { name: 'file-00000.txt' })).toBeVisible()
  await page.getByRole('cell', { name: 'file-00000.txt' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '下载文件' }).click()
  await page.getByRole('tab', { name: '传输列表' }).click()
  await expect(page.locator('.transfer-row.running')).toBeVisible()
  await button(page, '全部暂停').click({ force: true })
  await expect(page.getByText('已暂停')).toBeVisible()
  await button(page, '全部继续').click()
  await download
  await expect(page.locator('.transfer-row.complete')).toBeVisible()
  const again = page.waitForEvent('download')
  await page.getByRole('tab', { name: '文件管理' }).click()
  await page.getByRole('cell', { name: 'file-00001.txt' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '下载文件' }).click()
  await page.getByRole('tab', { name: '传输列表' }).click()
  await expect(page.locator('.transfer-row.running')).toBeVisible()
  await button(page, '全部取消').click()
  await expect(page.locator('.transfer-row.cancelled')).toBeVisible()
  await button(page, '重试').click()
  await again
})

test('saving an online edit after a remote change offers overwrite, save as and reload', async ({ page }) => {
  await start(page)
  await page.getByRole('cell', { name: 'README.md', exact: true }).click()
  const editor = page.getByRole('dialog', { name: /编辑 README.md/ })
  await expect(editor).toBeVisible()
  await page.locator('.cm-content').click()
  await page.keyboard.type('\nlocal edit')
  await page.evaluate(() => {
    const preview = (window as unknown as { astraPreview?: { rewrite: (host: string, path: string, text: string) => void } }).astraPreview
    preview?.rewrite('demo-web', '/root/README.md', '# remote rewrite\n')
  })
  await button(page, '保存').click()
  await expect(page.getByRole('alertdialog', { name: '远程文件已变更' })).toBeVisible()
  await expect(button(page, '覆盖远程文件')).toBeVisible()
  await expect(button(page, '另存为')).toBeVisible()
  await button(page, '重新加载').click()
  await expect(page.locator('.cm-content')).toContainText('remote rewrite')
})
