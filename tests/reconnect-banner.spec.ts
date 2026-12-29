import { expect, test, type Page } from '@playwright/test'
import type { DesktopEvent } from '../src/core/types'

const prod = 'Orders'
const lab = 'Preview'
const fingerprint = 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

type BrowserWindow = Window & {
  reconnectFixture: {
    sessions: { id: string; mode?: string }[]
    inputs: { id: string; text: string }[]
    answers: [string, unknown][]
    emit: (event: DesktopEvent) => void
  }
}

async function boot(page: Page, english = false) {
  await page.addInitScript(({ prod, lab, english }) => {
    localStorage.setItem('astrashell.v1.prefs', JSON.stringify({
      locale: english ? 'en-US' : 'zh-CN', theme: english ? 'light' : 'dark',
      reducedMotion: true, showDemo: false, showCommandBar: true, cursorBlink: false,
    }))
    const common = { user: 'operator', group: 'Example', auth: 'password', os: 'linux' }
    localStorage.setItem('astrashell.v1.hosts', JSON.stringify([
      { ...common, id: 'prod', name: prod, address: '192.0.2.31', port: 2202, production: true },
      { ...common, id: 'lab', name: lab, address: '2001:db8::8', port: 22 },
    ]))
    localStorage.setItem('astrashell.v1.guideSeen', 'true')
    const fixture: BrowserWindow['reconnectFixture'] = { sessions: [], answers: [], inputs: [], emit: () => {} }
    Object.assign(window, {
      reconnectFixture: fixture,
      astra: {
        platform: 'win32',
        onEvent: (listener: typeof fixture.emit) => { fixture.emit = listener; return () => {} },
        aiStatus: async () => ({ running: false, enabled: false, token: '', policy: {} }),
        aiAudit: async () => [], llmHasKeys: async () => ({}), listKeys: async () => [],
        hasSavedPasswords: async () => ({ prod: true, lab: true }),
        resolveSshRoute: async () => ({ type: 'direct' }),
        connect: async (id: string, _host: unknown, _auth: unknown, _size: unknown, _chain: unknown, mode?: string) => {
          fixture.sessions.push({ id, mode })
          fixture.emit({ kind: 'output', sessionId: id, data: new TextEncoder().encode('Example session\r\n$ ') })
        },
        list: async () => ({ path: '/sample', files: [] }),
        metrics: async () => { throw Error('fixture') },
        input: (id: string, text: string) => fixture.inputs.push({ id, text }),
        answerChallenge: (id: string, answer: unknown) => fixture.answers.push([id, answer]),
        control() {}, ack() {}, resize() {}, disconnect() {}, retryNow() {},
      },
    })
  }, { prod, lab, english })
  await page.goto('/')
}

async function open(page: Page, name: string) {
  await page.locator('.host-main').filter({ hasText: name }).first().click()
  await expect(page.locator('.tab.active .led.connected')).toBeVisible()
  await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true')
  return page.evaluate(() => (window as unknown as BrowserWindow).reconnectFixture.sessions.at(-1)!.id)
}

const banner = (page: Page) => page.locator('.terminal-pane.active .host-banner')
const emit = (page: Page, event: DesktopEvent) => page.evaluate(
  value => (window as unknown as BrowserWindow).reconnectFixture.emit(value), event,
)
const inspect = (page: Page) => page.evaluate(() => {
  const { sessions, answers, inputs } = (window as unknown as BrowserWindow).reconnectFixture
  return { sessions, answers, inputs }
})

async function review(page: Page, sessionId: string, id: string) {
  await emit(page, { kind: 'reconnecting', sessionId, attempt: 1, delayMs: 2000 })
  await emit(page, { kind: 'challenge', request: {
    id, sessionId, type: 'production-reconnect', hostName: prod, target: 'operator@192.0.2.31:2202', fingerprint,
  } })
}

test('production banner keeps the SSH identity visible and accepts only an explicit decision for this retry', async ({ page }) => {
  await boot(page)
  const sessionId = await open(page, prod)
  const bar = banner(page)
  await expect(bar).toContainText('生产环境')
  await expect(bar).toContainText(prod)
  await expect(bar).toContainText('operator@192.0.2.31:2202')
  await page.locator('.command-input').fill('stale draft')
  await review(page, sessionId, 'first')
  await expect(bar).toContainText(fingerprint)
  await expect(page.locator('.command-input')).toHaveCount(0)
  await page.locator('.terminal-pane.active .xterm-helper-textarea').focus()
  await page.keyboard.type('discard')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Space')
  expect((await inspect(page)).inputs).toEqual([])
  expect((await inspect(page)).answers).toEqual([])
  await bar.getByRole('button', { name: '确认并登录生产主机' }).click()
  expect((await inspect(page)).answers).toEqual([['first', true]])
  await emit(page, { kind: 'challenge-end', id: 'first' })
  await emit(page, { kind: 'reconnected', sessionId })
  await expect(bar).toContainText(/已重连\s*\d\d:\d\d:\d\d/)
  await expect(bar).toContainText('生产环境')
  await expect(page.locator('.command-input')).toHaveValue('')
  await page.locator('.command-input').fill('pwd')
  await page.locator('.command-input').press('Enter')
  expect((await inspect(page)).inputs).toEqual([{ id: sessionId, text: 'pwd\r' }])
  await review(page, sessionId, 'second')
  await emit(page, { kind: 'challenge-end', id: 'first' })
  await bar.getByRole('button', { name: '取消重连' }).click()
  expect((await inspect(page)).answers).toEqual([['first', true], ['second', false]])
})

test('ordinary reconnect retains a full IPv6 target in a light English banner and needs no approval', async ({ page }) => {
  await boot(page, true)
  const sessionId = await open(page, lab)
  const bar = banner(page)
  await expect(bar).toContainText('operator@[2001:db8::8]:22')
  await expect(bar).not.toContainText(/production|test environment/i)
  await emit(page, { kind: 'reconnecting', sessionId, attempt: 2, delayMs: 4000 })
  await expect(bar.getByRole('button', { name: 'Retry now' })).toBeVisible()
  await emit(page, { kind: 'reconnected', sessionId })
  await expect(bar).toContainText(/Reconnected\s*\d\d:\d\d:\d\d/)
  await expect(bar).toContainText('operator@[2001:db8::8]:22')
  expect((await inspect(page)).answers).toEqual([])
})

test('a background production retry stays in its pane and drops out of keyboard broadcast', async ({ page }) => {
  await boot(page, true)
  const sessionId = await open(page, prod)
  const other = await open(page, lab)
  await page.keyboard.press('Control+Shift+d')
  await expect(page.locator('.terminal-pane.visible .host-banner')).toHaveCount(2)
  for (const name of [prod, lab]) await page.getByRole('tab', { name, exact: true }).click({ modifiers: ['Control'] })
  await page.locator('.command-bar [aria-pressed=false]').click()
  await expect(page.locator('.terminal-pane.broadcast-target')).toHaveCount(2)
  const textarea = page.locator('.terminal-pane.active .xterm-helper-textarea')
  await textarea.focus()
  await review(page, sessionId, 'other-pane')
  const dangerBar = page.locator('.production-pane .host-banner')
  await expect(dangerBar).toContainText('Production')
  await expect(dangerBar).toContainText(fingerprint)
  await expect(banner(page)).toContainText('operator@[2001:db8::8]:22')
  await expect(page.locator('.terminal-pane.broadcast-target')).toHaveCount(0)
  await expect(textarea).toBeFocused()
  await page.keyboard.type('x')
  expect((await inspect(page)).inputs).toEqual([{ id: other, text: 'x' }])
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await dangerBar.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
})

test('manual production reconnect requests verification for the replacement session and retains the target', async ({ page }) => {
  await boot(page)
  const sessionId = await open(page, prod)
  await emit(page, { kind: 'closed', sessionId, reason: '连接已断开' })
  await page.getByRole('button', { name: '重新连接', exact: true }).click()
  await expect.poll(async () => (await inspect(page)).sessions.length).toBe(2)
  const replacement = (await inspect(page)).sessions[1]
  expect(replacement.id).not.toBe(sessionId)
  expect(replacement.mode).toBe('reconnect')
  await expect(banner(page)).toContainText('operator@192.0.2.31:2202')
  await expect(banner(page)).toContainText('已重连')
})

test('opening a disconnected production profile again from the sidebar still requires a review', async ({ page }) => {
  await boot(page)
  const sessionId = await open(page, prod)
  expect((await inspect(page)).sessions[0].mode).toBeUndefined()
  await emit(page, { kind: 'closed', sessionId, reason: '连接已断开' })
  await page.locator('.host-main').filter({ hasText: prod }).first().click()
  await expect.poll(async () => (await inspect(page)).sessions.length).toBe(2)
  expect((await inspect(page)).sessions[1].mode).toBe('reconnect')
})

test('a paused pane cannot join a new keyboard broadcast until a fresh selection after sign-in', async ({ page }) => {
  await boot(page, true)
  const sessionId = await open(page, prod)
  await open(page, lab)
  await review(page, sessionId, 'paused')
  const production = page.getByRole('tab', { name: prod, exact: true })
  await expect(production).toContainText('Review')
  await page.getByRole('tab', { name: lab, exact: true }).click({ modifiers: ['Control'] })
  await production.click({ modifiers: ['Control'] })
  await expect(page.locator('.production-tab')).not.toHaveClass(/batch-selected/)
  await production.click({ modifiers: ['Shift'] })
  await expect(page.locator('.production-tab')).not.toHaveClass(/batch-selected/)
  await production.click()
  await banner(page).getByRole('button', { name: 'Confirm and sign in to production' }).click()
  await emit(page, { kind: 'challenge-end', id: 'paused' })
  await emit(page, { kind: 'reconnected', sessionId })
  await expect(page.locator('.production-tab')).not.toHaveClass(/batch-selected/)
  await production.click({ modifiers: ['Control'] })
  await expect(page.locator('.production-tab')).toHaveClass(/batch-selected/)
})

test('editing a saved destination cannot silently retarget a disconnected terminal', async ({ page }) => {
  await boot(page)
  const sessionId = await open(page, prod)
  await emit(page, { kind: 'closed', sessionId, reason: '连接已断开' })
  await page.locator('.disconnect').getByRole('button', { name: '编辑连接' }).click()
  await page.getByLabel('主机地址', { exact: true }).fill('192.0.2.68')
  await page.getByRole('button', { name: '保存连接', exact: true }).click()
  await page.getByRole('button', { name: '重新连接', exact: true }).click()
  const warning = page.getByRole('dialog', { name: '连接目标已变更' })
  await expect(warning).toContainText('operator@192.0.2.31:2202')
  await expect(warning).toContainText('operator@192.0.2.68:2202')
  await warning.getByRole('button', { name: '取消', exact: true }).click()
  expect((await inspect(page)).sessions).toHaveLength(1)
  await expect(banner(page)).toContainText('operator@192.0.2.31:2202')
})
