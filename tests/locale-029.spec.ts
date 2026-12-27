import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const savedHost = {
  id: 'fixture-1', name: '演示主机', group: '我的主机', address: '192.0.2.44',
  user: 'tester', os: 'ubuntu', port: 22, auth: 'key',
}
async function start(page: Page, hosts: typeof savedHost[] = []) {
  await page.addInitScript(({ hosts }) => {
    const save = (name: string, value: unknown) => {
      const key = 'astrashell.v1.' + name
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value))
    }
    save('prefs', { locale: 'en-US', showDemo: !hosts.length, theme: 'dark', reducedMotion: true })
    save('guideSeen', true)
    save('hosts', hosts)
    save('monitorWidth', 360)
  }, { hosts })
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-US')
}
async function englishOnly(scope: Locator) {
  await expect(scope).toBeVisible()
  // Use only synthetic English fixtures in the scanned regions. User content is never translated.
  const found = await scope.evaluate(el => {
    const strings = [(el as HTMLElement).innerText]
    for (const item of el.querySelectorAll('[aria-label], [placeholder], [title], [data-tip], option')) {
      if (item.tagName === 'OPTION') strings.push(item.textContent ?? '')
      for (const attr of ['aria-label', 'placeholder', 'title', 'data-tip']) strings.push(item.getAttribute(attr) ?? '')
    }
    return [...new Set(strings.flatMap(s => s.split('\n')).filter(s => /\p{Script=Han}/u.test(s)))]
  })
  expect(found).toEqual([])
}
async function capture(scope: Locator, name: string) {
  const dir = process.env.ASTRA_PREVIEW_DIR
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await scope.screenshot({ path: join(dir, 'locale-' + name + '.png'), animations: 'disabled' })
}

test('English My Hosts shows the saved name and keeps the original path across switches and reloads', async ({ page }) => {
  await start(page, [savedHost])
  const list = page.locator('.host-list')
  const titles = list.locator('.host-description strong')
  await expect(list.locator('.group-title span').first()).toHaveText('My Hosts')
  await expect(titles).toHaveText([savedHost.name])
  await expect(titles.first()).toBeVisible()
  await capture(list, 'saved-host')
  await page.getByRole('button', { name: 'Switch Language (ZH / EN)' }).click()
  await expect(list.locator('.group-title span').first()).toHaveText(savedHost.group)
  await expect(titles).toHaveText([savedHost.name])
  await page.getByRole('button', { name: '切换语言 (中 / EN)' }).click()
  await page.reload()
  await expect(list.locator('.group-title span').first()).toHaveText('My Hosts')
  await expect(titles).toHaveText([savedHost.name])
  await list.getByRole('button', { name: 'New connection · My Hosts' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('input[list="group-names"]')).toHaveValue('My Hosts')
  await dialog.locator('input[autocomplete="off"][spellcheck="false"]').first().fill('192.0.2.55')
  await dialog.getByRole('button', { name: 'Save connection' }).click()
  await expect(titles).toHaveCount(2)
  const hosts = await page.evaluate(() => JSON.parse(localStorage.getItem('astrashell.v1.hosts')!))
  expect(hosts).toContainEqual(expect.objectContaining(savedHost))
  expect(hosts).toContainEqual(expect.objectContaining({ address: '192.0.2.55', group: savedHost.group }))
})

test('Nested groups and a literal English group retain distinct host membership', async ({ page }) => {
  const nested = { ...savedHost, id:'nested', name:'数据库', group:'我的主机/内部/Db', address:'192.0.2.45' }
  const custom = { ...savedHost, id:'custom', name:'Staging', group:'My Hosts', address:'192.0.2.46' }
  await start(page, [savedHost, nested, custom])
  const groups = page.locator('.host-list > .group')
  await expect(groups).toHaveCount(2)
  const source = groups.filter({hasText: savedHost.name})
  const other = groups.filter({hasText: custom.name})
  await expect(source.locator('.host-main')).toHaveCount(2)
  await expect(source.locator('.group-title span')).toHaveText(['My Hosts','内部','Db'])
  await expect(other.locator('.host-main')).toHaveCount(1)
  await expect(source.getByText(nested.name, {exact:true})).toBeVisible()
  const nestedTitle = source.locator('.group-title').filter({hasText:'Db'})
  await other.locator('.host').dragTo(nestedTitle)
  await expect(page.locator('.host-list .host-description strong')).toHaveCount(3)
  await expect.poll(() => page.evaluate(() => {
    const all = JSON.parse(localStorage.getItem('astrashell.v1.hosts')!)
    return all.find((h: { id: string }) => h.id === 'custom')?.group
  })).toBe(nested.group)
})

test('English monitoring, disk I/O and interface controls have localized labels', async ({page}) => {
  await start(page)
  await expect(page.locator('.host-list .host-main')).toHaveCount(7)
  await page.getByRole('tab',{name:'Monitor',exact:true}).click()
  const metrics = page.locator('.metric-list')
  await expect(metrics.locator('.health-head')).toContainText('Healthy')
  for (const label of ['4 cores','Peak','Total read','Total written','Received','Sent','All interfaces']) {
    await expect(metrics).toContainText(label)
  }
  await englishOnly(metrics)
  await capture(metrics, 'monitor')
  await metrics.getByText('All interfaces').click()
  await page.getByText('eth0', {exact:true}).click()
  await expect(metrics).toContainText('eth0')
  await englishOnly(metrics)
  await page.getByRole('button', { name: 'Switch Language (ZH / EN)' }).click()
  await expect(metrics).toContainText('运行健康')
  await expect(metrics).toContainText('累计读')
  await expect(page.locator('.drawer [aria-label="下载 backups"]')).toBeVisible()
  await page.getByRole('button', { name: '切换语言 (中 / EN)' }).click()
  await englishOnly(page.locator('.drawer'))
})

test('All five settings tabs, including detailed terminal and security options, use English', async ({page}) => {
  await start(page)
  await page.locator('.settings-button').click()
  const dialog = page.getByRole('dialog')
  for(const [name, check] of [['Appearance','Language'],['Terminal','Underline'],['Security','Show demo hosts'],['Extensions','Install Sample Skill'],['Shortcuts','Search hosts and actions']]) {
    await dialog.getByRole('button',{name,exact:true}).click()
    await expect(dialog).toContainText(check)
    await capture(dialog, name.toLowerCase())
    for (const item of await dialog.locator('details:not([open]) > summary').all()) await item.click()
    await englishOnly(dialog)
    expect(await dialog.locator('.pref-scroll').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
})

test('MCP labels, presets, permissions and client examples use English without changing policy IDs', async ({ page }) => {
  await start(page)
  await page.locator('.side-mcp-main').click()
  const dialog = page.locator('.mcp-dialog')
  await expect(dialog.getByRole('button',{name:'Read-only'})).toHaveAttribute('aria-pressed','true')
  await capture(dialog,'mcp')
  await dialog.getByRole('button',{name:'Operations',exact:true}).click()
  await expect(dialog.getByRole('button',{name:'Operations',exact:true})).toHaveAttribute('aria-pressed','true')
  await expect(dialog).toContainText('always require approval')
  for (const el of await dialog.locator('summary').all()) await el.click()
  await expect(dialog.locator('.mcp-permissions [role=switch]')).toHaveCount(5)
  const tabs = dialog.getByRole('tab')
  await expect(tabs).toHaveCount(6)
  for(const tab of await tabs.all()) {
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected','true')
    await englishOnly(dialog)
  }
  await dialog.getByRole('button',{name:'Read-only',exact:true}).click()
  await expect(dialog.getByRole('button',{name:'Read-only'})).toHaveAttribute('aria-pressed','true')
})

test('English drawer options and built-in snippet titles remain localized across tabs', async ({page}) => {
  await start(page)
  for (const name of ['Files','Transfers','Snippets','Tunnels','Services','Processes','Network']) {
    await page.getByRole('tab',{name,exact:true}).click()
    if (name === 'Snippets') {
      await expect(page.locator('.snippet-row').first()).toContainText('System information')
      await page.getByText('Starter library',{exact:false}).first().click()
      await expect(page.locator('.snippet-cats')).toContainText('System health')
    }
    if (name === 'Services') await expect(page.getByLabel('Operations',{exact:true})).toBeVisible()
    await englishOnly(page.locator('.drawer'))
  }
})
