import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'

const screenDir = process.env.ASTRA_PREVIEW_DIR || ''

test('R7 deep English i18n across Settings, Extensions, Monitor, Drawer, and Runbook + AI attachments', async ({ page }) => {
  if (screenDir) mkdirSync(screenDir, { recursive: true })
  await page.addInitScript(() => {
    localStorage.setItem('astrashell.v1.guideSeen', 'true')
    localStorage.setItem('astrashell.v1.llmProviders', JSON.stringify([{
      id: 'demo-llm',
      name: 'DemoLLM',
      protocol: 'openai-chat',
      baseUrl: 'http://127.0.0.1:11434/v1',
      models: ['qwen2.5-coder:7b'],
      hasKey: true,
    }]))
    localStorage.setItem('astrashell.v1.activeProviderId', 'demo-llm')
    localStorage.setItem('astrashell.v1.activeModel', 'qwen2.5-coder:7b')
  })

  await page.goto('/')
  await expect(page.getByRole('button', { name: '设置' })).toBeVisible()

  // Verify 1-click sidebar language switch works without opening Settings
  await page.getByRole('button', { name: '切换语言 (中 / EN)' }).click()
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Switch Language (ZH / EN)' }).click()
  await expect(page.getByRole('button', { name: '设置', exact: true })).toBeVisible()

  // Inspect Privacy & Extensions layout in Chinese first (capture before/after screenshots)
  await page.getByRole('button', { name: '设置' }).click()
  await page.getByRole('button', { name: '数据与安全', exact: true }).click()
  await page.waitForTimeout(200)
  if (screenDir) await page.screenshot({ path: `${screenDir}/r7-privacy-fixed.png` })

  await page.getByRole('button', { name: '扩展与协议', exact: true }).click()
  await page.getByRole('button', { name: '校验配置' }).scrollIntoViewIfNeeded()
  await page.waitForTimeout(200)
  if (screenDir) await page.screenshot({ path: `${screenDir}/r7-extensions-aligned.png` })

  // Switch to English inside Appearance and check deep panels
  await page.getByRole('button', { name: '外观', exact: true }).click()
  await page.getByRole('button', { name: 'English', exact: true }).click()
  await expect(page.getByText('Global Quake Hotkey')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Terminal', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Terminal', exact: true }).click()
  await expect(page.getByText('Font Size')).toBeVisible()
  await expect(page.getByText('WebGL Acceleration')).toBeVisible()

  await page.getByRole('button', { name: 'Extensions', exact: true }).click()
  await expect(page.getByText('Declarative Extensions & AI Skill Sandbox (Zero Code Execution)')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Install Sample Skill' })).toBeVisible()
  if (screenDir) await page.screenshot({ path: `${screenDir}/r7-en-extensions.png` })

  await page.getByRole('button', { name: 'Done' }).click()

  // Check Monitor and Drawer columns in English
  await expect(page.getByRole('heading', { name: 'Memory', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'System Info', exact: true })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Name' })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Modified' })).toBeVisible()
  await expect(page.getByText('Follow Terminal')).toBeVisible()

  // Check AI Usage & Multimodal attachment chips in English
  await page.getByRole('tab', { name: 'AI Assistant' }).click()
  await expect(page.getByRole('button', { name: 'Attach image or log' })).toBeVisible()

  const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64')
  const fileInput = page.locator('.ai-composer input[type="file"]')
  await fileInput.setInputFiles([
    { name: 'crash.log', mimeType: 'text/plain', buffer: Buffer.from('ERROR: upstream timed out\n') },
    { name: 'panel.png', mimeType: 'image/png', buffer: tinyPng },
  ])
  await expect(page.getByRole('region', { name: 'Selected attachments' })).toBeVisible()
  await expect(page.getByText('crash.log')).toBeVisible()
  await expect(page.getByText('panel.png')).toBeVisible()
  if (screenDir) await page.screenshot({ path: `${screenDir}/r7-en-ai-attach.png` })

  // Remove one attachment chip and verify sensitive file is rejected
  await page.getByRole('button', { name: 'Remove attachment panel.png' }).click()
  await expect(page.getByText('panel.png')).not.toBeVisible()
  await fileInput.setInputFiles([{ name: '.env', mimeType: 'text/plain', buffer: Buffer.from('SECRET=123\n') }])
  await expect(page.getByText(/Blocked a file that may contain credentials: \.env/)).toBeVisible()

  // Open Fleet Runbook dialog in English
  await page.getByRole('button', { name: 'Fleet Runbook' }).click()
  await expect(page.getByRole('heading', { name: 'Fleet Ops & Runbook' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add Step' })).toBeVisible()
  if (screenDir) await page.screenshot({ path: `${screenDir}/r7-en-runbook.png` })
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()

  // Verify minimal logo-only splash (no canvas, auto-dismisses within ~1.5s)
  await page.evaluate(() => window.dispatchEvent(new Event('astra:replay-splash')))
  const splash = page.locator('.splash-layer')
  await expect(splash).toBeVisible()
  await expect(splash.locator('canvas')).toHaveCount(0)
  await expect(splash.locator('.splash-logo')).toBeVisible()
  await page.waitForTimeout(280)
  if (screenDir) await page.screenshot({ path: `${screenDir}/r8-splash-warm.png` })
  await expect(splash).toBeHidden({ timeout: 3000 })

  // Capture warm Claude light & dark workbench with Newsreader + LXGW WenKai fonts
  await expect(page.locator('body')).toHaveCSS('font-family', /Newsreader.*LXGW WenKai/)
  const toDark = page.getByRole('button', { name: 'Switch to Dark' })
  if (await toDark.isVisible()) {
    await expect(page.locator('.stage')).toHaveCSS('background-color', 'rgb(249, 248, 246)')
    if (screenDir) await page.screenshot({ path: `${screenDir}/r8-claude-light.png` })
    await toDark.click()
    await page.waitForTimeout(200)
    await expect(page.locator('.stage')).toHaveCSS('background-color', 'rgb(33, 32, 30)')
    if (screenDir) await page.screenshot({ path: `${screenDir}/r8-claude-dark.png` })
  } else {
    await expect(page.locator('.stage')).toHaveCSS('background-color', 'rgb(33, 32, 30)')
    if (screenDir) await page.screenshot({ path: `${screenDir}/r8-claude-dark.png` })
    await page.getByRole('button', { name: 'Switch to Light' }).click()
    await page.waitForTimeout(200)
    await expect(page.locator('.stage')).toHaveCSS('background-color', 'rgb(249, 248, 246)')
    if (screenDir) await page.screenshot({ path: `${screenDir}/r8-claude-light.png` })
  }
})

test('R9 visual check: optical text centering, GPT-style Claude-warm AI dock, centered infinity slider, and chat layering', async ({ page }) => {
  if (screenDir) mkdirSync(screenDir, { recursive: true })
  await page.addInitScript(() => {
    localStorage.setItem('astrashell.v1.guideSeen', 'true')
    localStorage.setItem('astrashell.v1.prefs', JSON.stringify({ theme: 'dark', reducedMotion: true, showDemo: false }))
    localStorage.setItem('astrashell.v1.monitorWidth', '396')
    localStorage.setItem('astrashell.v1.llmProviders', JSON.stringify([{
      id: 'demo-llm', name: 'DeepSeek', protocol: 'openai-chat',
      baseUrl: 'http://127.0.0.1:11434/v1', models: ['deepseek-chat'], hasKey: true,
    }]))
    localStorage.setItem('astrashell.v1.activeProviderId', 'demo-llm')
    localStorage.setItem('astrashell.v1.activeModel', 'deepseek-chat')
    localStorage.setItem('astrashell.v1.agentMaxTurns', '0')
    localStorage.setItem('astrashell.v1.aiChatTurns', JSON.stringify([
      { id: 'u1', role: 'user', time: Date.now() - 120000, content: '检查一下这台服务器的负载和磁盘，重点告诉我有没有风险。' },
      { id: 'b1', role: 'assistant', time: Date.now() - 110000, effort: 'high', content: '**结论：整体运行健康，但 `/var/log` 增长较快需关注。**\n\n### 关键指标\n- **CPU 使用率 24.1%**，4 核负载正常。\n- **内存 3.39 / 8.00 GiB（42%）**，无 OOM 风险。\n- **根分区 `/` 已用 48%**，剩余 `52 GiB`。\n\n> **建议操作**：配置 `logrotate` 按周轮转 Nginx 日志，避免磁盘占满。' },
      { id: 'u2', role: 'user', time: Date.now() - 30000, content: '好的，帮我列出 `/etc/nginx` 下的配置。' },
    ]))
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  // Right-side monitor collapses by default when disconnected; open AI Assistant from TopBar.
  await page.getByRole('button', { name: 'AI 助手', exact: true }).click()
  await page.waitForTimeout(200)
  if (screenDir) await page.screenshot({ path: `${screenDir}/r9-chat-and-buttons.png` })

  await page.getByRole('button', { name: '运行选项' }).click()
  await expect(page.locator('.effort-thumb').last()).toHaveText('∞')
  await page.waitForTimeout(200)
  if (screenDir) await page.screenshot({ path: `${screenDir}/r9-dials-card.png` })

  await page.getByRole('button', { name: /按风险确认/ }).click()
  await expect(page.getByRole('menu', { name: '批准模式' })).toBeVisible()
  await page.waitForTimeout(150)
  if (screenDir) await page.screenshot({ path: `${screenDir}/r9-perm-popover.png` })

  // Click outside closes permission popover immediately
  await page.locator('.stage').click({ position: { x: 40, y: 40 } })
  await expect(page.getByRole('menu', { name: '批准模式' })).toHaveCount(0)

  // Switch to English via sidebar button and verify zero stray Chinese on welcome + AI panel
  await page.getByRole('button', { name: '切换语言 (中 / EN)' }).click()
  await expect(page.getByText('Open a Terminal')).toBeVisible()
  await expect(page.getByText('Quick Connect')).toBeVisible()
  await expect(page.getByText('Connect to browse remote files')).toBeVisible()
  await expect(page.getByText('No host connected')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ask by Risk' })).toBeVisible()
  await page.waitForTimeout(200)
  if (screenDir) await page.screenshot({ path: `${screenDir}/r10-full-english.png` })
})

test('R10: sidebar onboarding guide, collapsible mini live monitor, and MCP status strip', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 1440, height: 900 })

  // 1) Multi-host state (>3 demo hosts): onboarding hides; mini monitor shows live telemetry while AI tab is open
  await page.goto('/')
  await expect(page.locator('.side-quick-guide')).toHaveCount(0)
  await page.getByRole('tab', { name: 'AI 助手' }).click()
  const mini = page.locator('.mini-monitor')
  await expect(mini).toBeVisible()
  await expect(mini).toContainText('CPU')
  await expect(mini).toContainText('内存')
  await expect(mini).toContainText('磁盘')

  // Verify docked area stays compact within 110px ~ 150px when expanded
  const dockBox = await page.locator('.side-dock').boundingBox()
  expect(dockBox).not.toBeNull()
  expect(dockBox!.height).toBeGreaterThanOrEqual(110)
  expect(dockBox!.height).toBeLessThanOrEqual(150)

  const mcpStrip = page.locator('.side-mcp-strip')
  await expect(mcpStrip).toContainText('MCP Bridge')
  expect(await mcpStrip.getAttribute('title')).toContain('本地加密 · 零遥测')
  if (screenDir) await page.screenshot({ path: `${screenDir}/r10-sidebar-live-dark.png` })

  // Clicking mini monitor switches right inspector straight to System Monitor tab
  await mini.locator('.mini-mon-body').click()
  await expect(page.getByRole('tab', { name: '系统监控' })).toHaveAttribute('aria-selected', 'true')

  // Folding persists across reload
  await mini.getByRole('button', { name: '折叠迷你监控' }).click()
  await expect(mini.locator('.mini-mon-body')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.mini-monitor .mini-mon-body')).toHaveCount(0)
  await page.locator('.mini-monitor').getByRole('button', { name: '展开迷你监控' }).click()
  await expect(page.locator('.mini-monitor .mini-mon-body')).toBeVisible()

  // Switch to light mode & capture connected live sidebar
  await page.getByRole('button', { name: '切换到浅色' }).click()
  await page.getByRole('tab', { name: 'AI 助手' }).click()
  await page.waitForTimeout(150)
  if (screenDir) await page.screenshot({ path: `${screenDir}/r10-sidebar-live-light.png` })

  // 2) <=3 hosts & disconnected state: onboarding shows 3 subtle actions; mini monitor falls back to single line
  await page.evaluate(() => {
    localStorage.setItem('astrashell.v1.prefs', JSON.stringify({ showDemo: false, theme: 'dark', locale: 'zh-CN' }))
    localStorage.setItem('astrashell.v1.hosts', JSON.stringify([
      { id: 'la-1', name: '演示主机', group: '我的主机', address: '192.0.2.44', port: 22, user: 'root', auth: 'key', os: 'ubuntu' },
    ]))
  })
  await page.reload()
  await expect(page.locator('.side-quick-guide')).toBeVisible()
  await expect(page.locator('.side-guide-btn')).toHaveCount(3)
  await expect(page.locator('.side-quick-guide')).toContainText('导入 ~/.ssh/config')
  await expect(page.locator('.side-quick-guide')).toContainText('新建主机分组')
  await expect(page.locator('.side-quick-guide')).toContainText('配置 MCP 桥接')
  await expect(page.locator('.mini-monitor--idle')).toContainText('未连接远程主机')
  if (screenDir) await page.screenshot({ path: `${screenDir}/r10-sidebar-few-hosts-dark.png` })

  // Switch to light mode for 1-host onboarding visual check too
  await page.getByRole('button', { name: '切换到浅色' }).click()
  await page.waitForTimeout(150)
  if (screenDir) await page.screenshot({ path: `${screenDir}/r10-sidebar-few-hosts-light.png` })

  // Verify clicking MCP Bridge strip opens MCP config dialog
  await page.locator('.side-mcp-main').click()
  await expect(page.getByRole('dialog')).toBeVisible()
})
