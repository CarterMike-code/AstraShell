import { test, expect } from '@playwright/test'

test('SSH config import preview skips existing hosts by default and copies strictly redacted unsupported-directive feedback', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('astrashell.v1.prefs', JSON.stringify({
      locale: 'zh-CN', theme: 'light', showDemo: false, reducedMotion: true, cursorBlink: false,
    }))
    localStorage.setItem('astrashell.v1.hosts', JSON.stringify([
      { id: 'existing-1', name: 'loopback', sshAlias: 'loopback', group: 'Test', address: '192.0.2.10', port: 22, user: 'ops', auth: 'password', os: 'linux' },
    ]))
    localStorage.setItem('astrashell.v1.guideSeen', 'true')
    const copied: string[] = []
    const rememberedKeys: Array<{ hostId: string; keyId: string }> = []
    const bridge = {
      platform: 'win32',
      onEvent: () => () => {},
      aiStatus: async () => ({ running: false, enabled: false, token: '', port: 0, endpoint: '', configPath: '', mcpScriptPath: '', connectedClients: 0, policy: {} }),
      aiAudit: async () => [],
      hasSavedPasswords: async () => ({}),
      resolveSshRoute: async () => ({ type: 'direct' }),
      llmHasKeys: async () => ({}),
      listKeys: async () => [],
      control: () => {}, ack: () => {}, resize: () => {}, disconnect: () => {},
      input: () => {},
      writeClipboardText: async (text: string) => { copied.push(text) },
      releaseKey: () => {},
      rememberKey: async (host: { id: string }, keyId: string) => { rememberedKeys.push({ hostId: host.id, keyId }) },
      scanSshConfig: async () => ([
        {
          host: { id: 'tmp-existing', name: 'loopback', sshAlias: 'loopback', address: '192.0.2.10', port: 2222, user: 'ops', group: 'OpenSSH', os: 'linux', auth: 'key' },
          sourceAlias: 'loopback',
          unrecognized: ['CanonicalizeHostname'],
          key: { id: 'key-tok-1', name: 'id_ed25519' },
        },
        {
          host: { id: 'new-app', name: 'new-app', sshAlias: 'new-app', address: '192.0.2.55', port: 2200, user: 'deploy', group: 'OpenSSH', os: 'linux', auth: 'key' },
          sourceAlias: 'new-app',
          unrecognized: ['ControlPersist'],
          key: { id: 'key-tok-2', name: 'id_ed25519_app' },
        },
      ]),
    }
    Object.assign(window, { astra: bridge, copiedPayloads: copied, rememberedKeys })
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page.getByRole('button', { name: '导入外部主机' }).click()
  await expect(page.getByText('私钥仅引用本地路径')).toBeVisible()
  await page.getByRole('button', { name: '扫描 ~/.ssh/config' }).click()

  // Existing changed host is visible, labeled as skipped by default, and UNCHECKED
  await expect(page.getByText('已存在（默认跳过，勾选以覆盖）')).toBeVisible()
  const existingRow = page.locator('.import-list label', { hasText: 'loopback' })
  const newRow = page.locator('.import-list label', { hasText: 'new-app' })
  await expect(existingRow.locator('input[type="checkbox"]')).not.toBeChecked()
  await expect(newRow.locator('input[type="checkbox"]')).toBeChecked()

  // Unsupported directives banner offers redacted feedback copy
  await expect(page.getByText(/发现暂不支持的 SSH 配置指令/)).toBeVisible()
  await page.getByRole('button', { name: '复制脱敏片段反馈' }).click()
  const copied = await page.evaluate(() => (window as unknown as { copiedPayloads: string[] }).copiedPayloads[0] || '')
  expect(copied).toContain('canonicalizehostname <redacted>')
  expect(copied).toContain('controlpersist <redacted>')
  expect(copied).not.toContain('192.0.2.')
  expect(copied).not.toContain('deploy')
  expect(copied).not.toContain('loopback')

  // Importing default selection adds only new-app and does NOT overwrite existing loopback port 22
  await page.getByRole('button', { name: /导入所选 1/ }).click()
  const savedHosts = await page.evaluate(() => JSON.parse(localStorage.getItem('astrashell.v1.hosts') || '[]')) as Array<{ name: string; port: number }>
  expect(savedHosts.find(h => h.name === 'loopback')?.port).toBe(22)
  expect(savedHosts.find(h => h.name === 'new-app')?.port).toBe(2200)
})
