import { expect, test, type Page } from '@playwright/test'

async function stubUpdateChannel(page: Page) {
  await page.addInitScript(() => {
    const listeners: Array<(ev: unknown) => void> = []
    let installCalls = 0
    ;(window as unknown as { __updateState?: { installCalls: number; downloadCalls: number } }).__updateState = {
      installCalls: 0,
      downloadCalls: 0,
    }
    const stubNotice = {
      version: '0.3.1',
      url: 'https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.1',
      installer: {
        name: 'AstraShell-0.3.1-Setup.exe',
        url: 'https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.1/AstraShell-0.3.1-Setup.exe',
        size: 1024,
      },
      checksums: {
        name: 'SHA256SUMS.txt',
        url: 'https://github.com/CarterMike-code/AstraShell/releases/download/v0.3.1/SHA256SUMS.txt',
        size: 120,
      },
    }
    ;(window as unknown as { astra?: Record<string, unknown> }).astra = {
      platform: 'win32',
      checkUpdate: async () => stubNotice,
      checkUpdateNow: async () => ({
        currentVersion: '0.3.0',
        checkedAt: Date.now(),
        latest: stubNotice,
        upToDate: false,
      }),
      downloadUpdate: async (version: string) => {
        ;(window as unknown as { __updateState: { downloadCalls: number } }).__updateState.downloadCalls++
        for (const fn of listeners) {
          fn({
            kind: 'update-progress',
            progress: { version, phase: 'downloading', downloadedBytes: 512, totalBytes: 1024, fileName: 'AstraShell-0.3.1-Setup.exe' },
          })
        }
        return {
          version,
          fileName: 'AstraShell-0.3.1-Setup.exe',
          sha256: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
          sizeBytes: 1024,
          releaseUrl: stubNotice.url,
          verified: true,
          provenanceVerified: true,
          signerWorkflow: 'https://github.com/CarterMike-code/AstraShell/.github/workflows/release-windows.yml@refs/tags/v0.3.1',
          issuer: 'https://token.actions.githubusercontent.com',
        }
      },
      cancelUpdateDownload: async () => true,
      installUpdate: async (version: string) => {
        installCalls++
        ;(window as unknown as { __updateState: { installCalls: number } }).__updateState.installCalls = installCalls
        return { launched: true, version, fileName: 'AstraShell-0.3.1-Setup.exe', sha256: 'a'.repeat(64) }
      },
      revealUpdate: async () => true,
      openHttp: async () => {},
      onEvent: (fn: (ev: unknown) => void) => {
        listeners.push(fn)
        return () => {
          const idx = listeners.indexOf(fn)
          if (idx >= 0) listeners.splice(idx, 1)
        }
      },
      control: () => {},
      listKeys: async () => [],
      agentAvailable: async () => false,
      knownHosts: async () => [],
      hasSavedPasswords: async () => ({}),
      llmHasKeys: async () => ({}),
      aiStatus: async () => ({ enabled: false, port: 0, token: '', host: '127.0.0.1', policy: { allowExec: false, allowWrite: false, allowDelete: false, productionRequiresApproval: true } }),
      aiAudit: async () => [],
      aiBackups: async () => [],
    }
  })
}

test('Phase 3: manual in-app update channel checks, downloads with SHA-256 verification, and installs only on explicit click', async ({ page }) => {
  await stubUpdateChannel(page)
  await page.goto('/')
  // Top notice banner appears with version 0.3.1 and manual Download button — NEVER auto-downloads or auto-installs!
  const banner = page.locator('.update-notice')
  await expect(banner).toBeVisible()
  await expect(banner).toContainText('0.3.1')
  const before = await page.evaluate(() => (window as unknown as { __updateState: { downloadCalls: number; installCalls: number } }).__updateState)
  expect(before.downloadCalls).toBe(0)
  expect(before.installCalls).toBe(0)

  // Explicit click downloads & verifies SHA-256, but STILL does not auto-install.
  await banner.getByRole('button', { name: /下载安装包|Download installer/ }).click()
  await expect(banner).toContainText('a1b2c3d4e5f60718')
  const afterDownload = await page.evaluate(() => (window as unknown as { __updateState: { downloadCalls: number; installCalls: number } }).__updateState)
  expect(afterDownload.downloadCalls).toBe(1)
  expect(afterDownload.installCalls).toBe(0)

  // Explicit click on Install now launches installer.
  await banner.getByRole('button', { name: /立即安装|Install now/ }).click()
  await expect(banner).toContainText(/已启动 v0\.3\.1 安装向导|Installer for v0\.3\.1 launched/)
  const afterInstall = await page.evaluate(() => (window as unknown as { __updateState: { installCalls: number } }).__updateState)
  expect(afterInstall.installCalls).toBe(1)
})

test('an open editor vetoes shutdown until the user closes it', async ({ page }) => {
  await page.goto('/')
  const vetoed = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
  await page.getByRole('cell', { name: 'nginx.conf' }).click()
  const editor = page.getByRole('dialog')
  await expect(editor.getByLabel('文件编码')).toBeVisible()
  expect(await vetoed()).toBe(true)
  await expect(editor).toBeVisible()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await expect(editor).toHaveCount(0)
  expect(await vetoed()).toBe(false)
})

for (const locale of ['en-US', 'zh-CN']) {
  test('in-place update reports errors and keeps manual recovery available in ' + locale, async ({ page }) => {
    const en = locale === 'en-US'
    await stubUpdateChannel(page)
    await page.addInitScript(value => {
      localStorage.setItem('astrashell.v1.prefs', JSON.stringify({ locale: value, reducedMotion: true }))
    }, locale)
    await page.goto('/')
    await page.evaluate(() => {
      window.astra!.installUpdate = async () => { throw new Error('[UPDATE_PREPARE_FAILED]') }
      window.astra!.revealUpdate = async () => { throw new Error('folder unavailable') }
      window.astra!.openHttp = async url => { document.body.dataset.release = url }
    })
    const ui = en ? page.locator('.update-notice') : page.getByRole('dialog')
    if (!en) {
      await page.locator('.settings-button').click()
      await ui.getByRole('button', { name: '关于与更新', exact: true }).click()
      await ui.getByRole('button', { name: /检查更新/ }).click()
    }
    await ui.getByRole('button', { name: /下载安装包|Download installer/ }).click()
    await expect(ui).toContainText(en ? 'restarts the app' : '原位更新并重启')
    const install = ui.getByRole('button', { name: /立即安装|Install now/ })
    await install.click()
    await expect(ui).toContainText(en ? 'Could not start the in-app update' : '无法启动应用内更新')
    await ui.getByRole('button', { name: /所在文件夹|Show in folder/ }).click()
    await expect(ui).toContainText(en ? 'Could not open the download folder' : '无法打开安装包所在文件夹')
    await ui.getByRole('button', { name: /查看发布|View release/ }).click()
    await expect(page.locator('body')).toHaveAttribute('data-release', /releases\/tag\/v0\.3\.1$/)
    await page.evaluate(() => {
      window.astra!.installUpdate = async () => { throw new Error('[UPDATE_CANCELLED]') }
    })
    await install.click()
    await expect(ui).toContainText(en ? 'Installation cancelled' : '已取消安装')
    await expect(install).toBeEnabled()
    await page.evaluate(() => {
      window.astra!.installUpdate = async () => { throw new Error('[UPDATE_UNVERIFIED]') }
    })
    await install.click()
    await expect(ui).toContainText(en ? 'Cannot verify this installer' : '无法确认安装包完整性')
    await expect(install).toHaveCount(0)
    await expect(ui.getByRole('button', { name: /下载安装包|Download installer/ })).toBeVisible()
  })
}
