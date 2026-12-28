import { test, expect, type Page } from '@playwright/test'

const gateway = 'http://127.0.0.1:19997/v1'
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
  test('unified approval card shows command, host, risk and reason · ' + theme, async ({ page }) => {
    await boot(page, theme)
    await page.route(gateway + '/chat/completions', async route => {
      const body = route.request().postDataJSON()
      const done = body.messages?.some((message: { role: string }) => message.role === 'tool')
      await route.fulfill({ json: done ? answer('已取消') : tool('run_command', { command: "sed -i 's/a/b/' /etc/nginx/nginx.conf" }) })
    })
    await button(page, 'AI 助手').click()
    await ask(page).fill('改一下 nginx 配置')
    await ask(page).press('Enter')
    const card = page.locator('.approval-card')
    await expect(card).toBeVisible()
    await expect(card).toContainText('Web Server')
    await expect(card).toContainText("sed -i 's/a/b/' /etc/nginx/nginx.conf")
    await expect(card).toContainText('高危')
    await expect(card).toContainText('sed -i')
    await expect(button(page, '执行')).toBeVisible()
    await expect(button(page, '填入终端')).toBeVisible()
    await expect(button(page, '复制')).toBeVisible()
    await expect(button(page, '拒绝')).toBeVisible()
    await button(page, '拒绝').click()
    await expect(card).toHaveCount(0)
  })
}

for (const recursive of [false, true]) {
  test('AI directory removal previews and executes the approved scope · recursive=' + recursive, async ({ page }) => {
    await boot(page)
    let result: string | undefined
    await page.route(gateway + '/chat/completions', async route => {
      const body = route.request().postDataJSON()
      result = body.messages.find((message: { role: string }) => message.role === 'tool')?.content
      await route.fulfill({ json: result ? answer('完成') : tool('manage_ops', {
        action: 'sftp_action', sftpOp: 'remove', path: 'logs', directory: true, ...(recursive ? { recursive } : {}),
      }) })
    })
    await button(page, 'AI 助手').click()
    await ask(page).fill('删除 logs')
    await ask(page).press('Enter')
    const card = page.locator('.approval-card.danger')
    await expect(card).toContainText(recursive
      ? '将目录 /root/logs 及其全部内容移入远程回收站（可恢复）'
      : '将 /root/logs 移入远程回收站（可恢复）')
    await button(page, '执行').click()
    await expect.poll(() => result).toContain(recursive ? '/root/logs' : 'recursive=true')
    await expect(page.getByRole('cell', { name: 'logs', exact: true })).toHaveCount(recursive ? 0 : 1)
  })
}

test('context inspector shows locally redacted terminal secrets', async ({ page }) => {
  await boot(page)
  await page.locator('.terminal-pane.active .xterm-helper-textarea').focus()
  await page.keyboard.type('echo -----BEGIN OPENSSH PRIVATE KEY-----')
  await page.keyboard.press('Enter')
  await page.keyboard.type('echo MIIBVgIBADANBgkqhkiG9w0BAQEFAASCAUgwgg')
  await page.keyboard.press('Enter')
  await page.keyboard.type('echo -----END OPENSSH PRIVATE KEY-----')
  await page.keyboard.press('Enter')
  await page.route(gateway + '/chat/completions', async route => {
    const body = route.request().postDataJSON()
    const done = body.messages?.some((message: { role: string }) => message.role === 'tool')
    await route.fulfill({ json: done ? answer('已检查屏幕') : tool('get_server_context', {}) })
  })
  await button(page, 'AI 助手').click()
  await ask(page).fill('看看屏幕')
  await ask(page).press('Enter')
  await expect(page.locator('.ai-msg-text').last()).toHaveText('已检查屏幕')
  await button(page, '查看本次发送内容').click()
  const dialog = page.getByRole('dialog', { name: '本次发送给模型的上下文' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('私钥已隐藏')
  await expect(dialog).not.toContainText('MIIBVgIBADANBgkqhkiG9w0BAQEFAASCAUgwgg')
})

test('production caution actions still require the approval card in auto mode', async ({ page }) => {
  await boot(page)
  await page.evaluate(() => {
    const preview = (window as unknown as { astraPreview?: { markProduction: (id: string) => void } }).astraPreview
    preview?.markProduction('demo-web')
  })
  await expect(page.locator('.prod-tag').first()).toBeVisible()
  await page.route(gateway + '/chat/completions', async route => {
    const body = route.request().postDataJSON()
    const done = body.messages?.some((message: { role: string }) => message.role === 'tool')
    await route.fulfill({ json: done ? answer('已处理') : tool('run_command', { command: 'chmod 644 /tmp/app' }) })
  })
  await button(page, 'AI 助手').click()
  await button(page, '运行选项').click()
  await page.getByRole('combobox', { name: '执行权限' }).selectOption('auto')
  await ask(page).fill('改权限')
  await ask(page).press('Enter')
  const card = page.locator('.approval-card')
  await expect(card).toBeVisible()
  await expect(card.locator('.prod-tag')).toHaveText('生产')
  await expect(card).toContainText('生产主机')
  await button(page, '拒绝').click()
})

test('AI file edits can be restored from the pre-edit snapshot', async ({ page }) => {
  await boot(page)
  await page.route(gateway + '/chat/completions', async route => {
    const body = route.request().postDataJSON()
    const done = body.messages?.some((message: { role: string }) => message.role === 'tool')
    await route.fulfill({
      json: done ? answer('已改配置') : tool('edit_file', { path: '/etc/nginx/nginx.conf', old_text: 'worker_processes auto;', new_text: 'worker_processes 2;' }),
    })
  })
  await button(page, 'AI 助手').click()
  await ask(page).fill('把 worker 改成 2')
  await ask(page).press('Enter')
  await expect(page.locator('.approval-card')).toBeVisible()
  await expect(page.locator('.agent-patch')).toContainText('worker_processes 2;')
  await button(page, '执行').click()
  await expect(page.locator('.ai-msg-text').last()).toHaveText('已改配置')
  await button(page, '一键还原').click()
  await page.getByRole('dialog', { name: '还原修改前的文件？' }).getByRole('button', { name: '一键还原' }).click()
  await page.locator('.terminal-pane.active .xterm-helper-textarea').focus()
  await page.keyboard.type('cat /etc/nginx/nginx.conf')
  await page.keyboard.press('Enter')
  await expect(page.locator('.terminal-pane.active .xterm-rows')).toContainText('worker_processes auto;')
})

test('MCP approval card and audit filters export by host and source', async ({ page }) => {
  await boot(page)
  await page.evaluate(() => {
    const preview = (window as unknown as {
      astraPreview?: {
        showApproval: (request: Record<string, unknown>) => void
        seedAudit: (entries: Record<string, unknown>[]) => void
      }
    }).astraPreview
    preview?.seedAudit([
      { id: 'a1', time: Date.now(), method: 'AGENT', path: '/', tool: 'run_command', summary: 'df -h', status: 'ok', hostName: 'Web Server', source: 'ai' },
      { id: 'a2', time: Date.now(), method: 'POST', path: '/mcp', tool: 'exec_command', summary: 'uptime', status: 'ok', hostName: 'Dev Server', source: 'mcp' },
      { id: 'a3', time: Date.now(), method: 'LOCAL', path: '/sandbox', tool: 'exec_command', summary: 'sandbox check', status: 'ok', hostName: 'Web Server', source: 'user' },
    ])
    preview?.showApproval({
      id: 'mcp-1', sessionId: 's', hostName: 'Web Server', hostUser: 'root', hostAddress: '192.168.1.100',
      production: true, tool: 'exec_command', command: 'iptables -F', reason: '将更改网络访问策略，可能导致连接中断',
      risk: 'danger', source: 'mcp', createdAt: Date.now(),
    })
  })
  const card = page.locator('.approval-card')
  await expect(card).toBeVisible()
  await expect(card).toContainText('iptables -F')
  await expect(card).toContainText('MCP')
  await expect(card.locator('.prod-tag')).toHaveText('生产')
  await button(page, '拒绝').click()
  await page.getByRole('button', { name: 'MCP Bridge' }).click()
  await page.getByText('操作审计').click()
  await page.getByLabel('按来源筛选').selectOption('mcp')
  await expect(page.locator('.mcp-log')).toHaveCount(1)
  await expect(page.locator('.mcp-log')).toContainText('uptime')
  await page.getByLabel('按主机筛选').selectOption('Web Server')
  await expect(page.locator('.mcp-log')).toHaveCount(0)
  await page.getByLabel('按来源筛选').selectOption('all')
  await expect(page.locator('.mcp-log')).toHaveCount(2)
  const download = page.waitForEvent('download')
  await button(page, '导出审计日志').click()
  const file = await download
  expect(file.suggestedFilename()).toBe('astrashell-audit.json')
})
