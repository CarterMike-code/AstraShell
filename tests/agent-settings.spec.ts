import { test, expect, type Page } from '@playwright/test'

const gateway = 'http://127.0.0.1:19998/v1'
const ask = (page: Page) => page.getByRole('textbox', { name: '向 AI 助手提问' })
const control = (page: Page, label: string) => page.getByRole(
  label === '多智能体协调' ? 'switch' : label === '命令超时' ? 'spinbutton' : ['思考强度','工具上限'].includes(label)?'slider':'combobox', { name: label, exact: true },
)
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const answer = (content: string) => ({ choices: [{ message: { content } }] })
const tool = (n: number, command = 'echo step-' + n) => ({
  choices: [{ message: { content: '', tool_calls: [{
    id: 'c' + n, type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command }) }
  }] } }]
})

test.beforeEach(async ({ page }) => {
  await page.addInitScript(baseUrl => {
    localStorage.setItem('astrashell.v1.llmProviders', JSON.stringify([
      { id: 'loopback', name: '测试网关', baseUrl, protocol: 'openai-chat', models: ['ops-one', 'ops-two'] }
    ]))
  }, gateway)
  await page.goto('/')
  await btn(page, 'AI 助手').click()
  await expect(page.locator('.model-selector')).toContainText('ops-one')
  await expect(btn(page,'运行选项')).toHaveAttribute('aria-expanded','false')
  await btn(page,'运行选项').click()
})

test('a task can run eight tool rounds and get a final response with the default budget', async ({ page }) => {
  let calls = 0
  await page.route(gateway + '/chat/completions', async route => {
    ++calls
    await route.fulfill({ json: calls <= 8 ? tool(calls) : answer('八项检查已完成') })
  })
  await ask(page).fill('分八轮检查')
  await ask(page).press('Enter')
  await expect(page.locator('.ai-msg-text')).toBeVisible()
  expect(calls).toBe(9)
  await expect(page.locator('.ai-msg-text')).toHaveText('八项检查已完成')
  await expect(page.locator('.agent-step.done')).toHaveCount(8)
  await expect(page.locator('.ai-turn-progress')).toContainText('8/40 轮')
  await expect(btn(page, '继续执行')).toHaveCount(0)
})

test('effort persists per model, budget persists, and continue preserves the last tool output', async ({ page }) => {
  const effort = control(page, '思考强度')
  const budget = control(page, '工具上限')
  await expect(effort).toHaveAttribute('aria-valuetext','默认')
  await expect(budget).toHaveAttribute('aria-valuetext','40 轮')
  await effort.fill('6')
  await control(page, '工具上限').press('Home')
  await btn(page, '选择大模型').click()
  await page.getByRole('menuitem', { name: /ops-two/ }).click()
  await btn(page, '运行选项').click()
  await expect(effort).toHaveAttribute('aria-valuetext','默认')
  await effort.fill('1')
  await btn(page, '选择大模型').click()
  await page.getByRole('menuitem', { name: /ops-one/ }).click()
  await page.reload()
  await btn(page, 'AI 助手').click()
  await btn(page, '运行选项').click()
  await expect(effort).toHaveAttribute('aria-valuetext','超高')
  await expect(budget).toHaveAttribute('aria-valuetext','1 轮')

  const requests: Record<string, any>[] = []
  await page.route(gateway + '/chat/completions', async route => {
    requests.push(route.request().postDataJSON())
    await route.fulfill({ json: [tool(1, 'df -h'), answer('已查磁盘，剩余内存检查。'), answer('已接着检查')][requests.length - 1] })
  })
  await ask(page).fill('检查磁盘和内存')
  await ask(page).press('Enter')
  await expect(btn(page, '继续执行')).toBeVisible()
  expect(requests).toHaveLength(2)
  expect(requests[1].tools).toBeUndefined()
  await expect(page.locator('.ai-turn-progress')).toContainText('1/1 轮')
  await btn(page, '继续执行').click()
  await expect(page.locator('.ai-msg-text').last()).toHaveText('已接着检查')
  expect(requests).toHaveLength(3)
  expect(requests.map(r => r.reasoning_effort)).toEqual(['xhigh', 'xhigh', 'xhigh'])
  const resumed = requests[2].messages
  expect(resumed.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1' })
  expect(resumed.at(-1).content).toContain('exitCode: 0')
  expect(resumed.at(-2).tool_calls[0].id).toBe('c1')
  expect(resumed.filter((m: {role: string}) => m.role === 'user')).toHaveLength(1)
  await expect(page.locator('.agent-step.done')).toHaveCount(1)
  await expect(btn(page, '继续执行')).toHaveCount(0)
  await btn(page, '清空对话').click()
  await expect(page.locator('.ai-turns')).toHaveCount(0)
})

test('stop cancels a pending completion, then an immediate new task is unaffected', async ({ page }) => {
  let first = true
  let firstRequest: (() => void) | undefined
  const pending = new Promise<void>(resolve => { firstRequest = resolve })
  let release: (() => void) | undefined
  const finish = new Promise<void>(resolve => { release = resolve })
  await page.route(gateway + '/chat/completions', async route => {
    if (first) {
      first = false
      firstRequest?.()
      await finish
      await route.fulfill({ json: tool(1) }).catch(() => {})
    } else {
      await route.fulfill({ json: answer('新任务回复') })
    }
  })
  await ask(page).fill('慢请求')
  await ask(page).press('Enter')
  await pending
  const cancelled = page.waitForEvent('requestfailed', { predicate: r => r.url().startsWith(gateway), timeout: 3000 })
  await btn(page, '停止生成').click()
  await ask(page).fill('新请求')
  await ask(page).press('Enter')
  try { await cancelled } finally { release?.() }
  await expect(page.locator('.ai-msg-text').last()).toHaveText('新任务回复')
  await expect(page.locator('.agent-step')).toHaveCount(0)
  await expect(page.locator('.ai-thinking')).toHaveCount(0)
})

test('a paused transcript cannot be sent to a different model or another host', async ({ page }) => {
  const requests: Record<string, any>[] = []
  await page.route(gateway + '/chat/completions', async route => {
    requests.push(route.request().postDataJSON())
    await route.fulfill({ json: requests.length === 1 ? tool(1) : answer('检查结果') })
  })
  await control(page, '工具上限').press('Home')
  await ask(page).fill('只供当前会话使用的说明')
  await ask(page).press('Enter')
  await expect(btn(page, '继续执行')).toBeEnabled()
  await page.getByRole('tab', { name: 'Database', exact: true }).click()
  await expect(btn(page, '继续执行')).toBeDisabled()
  await page.getByRole('tab', { name: 'Web Server', exact: true }).click()
  await expect(btn(page, '继续执行')).toBeEnabled()
  await btn(page, '选择大模型').click()
  await page.getByRole('menuitem', { name: /ops-two/ }).click()
  await expect(btn(page, '继续执行')).toBeDisabled()
  await ask(page).fill('新模型的问题')
  await ask(page).press('Enter')
  await expect(page.locator('.ai-msg-text')).toHaveCount(2)
  // 跨主机与模型不应携带上一个会话的对话消息。
  expect(JSON.stringify(requests.at(-1)?.messages?.filter((m: { role: string }) => m.role !== 'system') ?? [])).not.toContain('只供当前会话使用的说明')
  await expect(btn(page, '继续执行')).toHaveCount(0)
})

test('a pending approval is resolved safely when stopped', async ({ page }) => {
  await page.route(gateway + '/chat/completions', async route => {
    await route.fulfill({ json: tool(1, 'sudo uptime') })
  })
  await ask(page).fill('等待确认')
  await ask(page).press('Enter')
  await expect(page.locator('.approval-card')).toBeVisible()
  await expect(btn(page, '执行')).toBeVisible()
  await btn(page, '停止生成').click()
  await expect(page.locator('.approval-card')).toHaveCount(0)
  await expect(page.locator('.agent-step.done')).toHaveCount(0)
  await expect(page.locator('.ai-msg-error')).toContainText('已停止')
})

test('explicit auto permission skips approvals and applies globally across hosts and models', async ({ page }) => {
  const choice = control(page, '执行权限')
  await expect(choice).toHaveValue('ask')
  await expect(page.locator('.ai-guard-banner')).toHaveCount(0)
  await control(page, '执行权限').selectOption('auto')
  await expect(page.locator('.ai-guard-banner')).toContainText('自动执行已开启')
  await page.reload()
  await btn(page,'AI 助手').click()
  await btn(page,'运行选项').click()
  await expect(choice).toHaveValue('auto')
  let n = 0
  await page.route(gateway+'/chat/completions', route=>route.fulfill({json: n++ ? answer('ok') : tool(1,'sudo uptime')}))
  await ask(page).fill('检查运行时间')
  await ask(page).press('Enter')
  await expect(page.locator('.ai-msg-text')).toHaveText('ok')
  await expect(page.locator('.approval-card')).toHaveCount(0)
  await expect(page.locator('.agent-step.done')).toHaveCount(1)
  await page.getByRole('tab',{name:'Database',exact:true}).click()
  await btn(page,'运行选项').click()
  await expect(choice).toHaveValue('auto')
  await btn(page,'选择大模型').click()
  await page.getByRole('menuitem',{name:/ops-two/}).click()
  await btn(page,'运行选项').click()
  await expect(choice).toHaveValue('auto')
  await choice.selectOption('ask')
  await expect(choice).toHaveValue('ask')
  await expect(page.locator('.ai-guard-banner')).toHaveCount(0)
})

test('context length is configurable, persists, and the last turn reports estimated usage', async ({ page }) => {
  const context = control(page, '上下文')
  await expect(context).toHaveValue('0')
  await context.selectOption('32000') // 32K
  await page.reload()
  await btn(page, 'AI 助手').click()
  await btn(page, '运行选项').click()
  await expect(context).toHaveValue('32000')
  await page.route(gateway + '/chat/completions', route => route.fulfill({ json: answer('上下文已记录') }))
  await ask(page).fill('你好')
  await ask(page).press('Enter')
  await expect(page.locator('.ai-msg-text')).toHaveText('上下文已记录')
  await expect(page.locator('.ai-context-usage')).toContainText('上下文')
  await expect(page.locator('.ai-context-usage')).toContainText('/32K')
})

test('long-term memory distills durable facts, skips meta-chat, supports consolidation and multi-thread chats', async ({ page }) => {
  await btn(page, '长期记忆').click()
  await expect(page.locator('.ai-memory-panel')).toBeVisible()
  await expect(page.locator('.ai-memory-empty')).toBeVisible()
  await expect(page.locator('.ai-memory-panel input, .ai-memory-panel select')).toHaveCount(0)
  await btn(page, '返回对话').click()
  const requests: any[] = []
  await page.route(gateway + '/chat/completions', route => {
    const body = route.request().postDataJSON()
    requests.push(body)
    const prompt = String(body.messages.at(-1)?.content ?? '')
    if (prompt.includes('待整理记忆')) {
      return route.fulfill({ json: answer('[{"kind":"user","text":"修改 nginx 配置前先备份到 /root/backup"}]') })
    }
    return route.fulfill({ json: answer('以后改 nginx 配置前先备份到 /root/backup') })
  })
  await ask(page).fill('记一下：改 nginx 前都先备份')
  await ask(page).press('Enter')
  await expect(page.locator('.ai-msg-text')).toHaveText('以后改 nginx 配置前先备份到 /root/backup')
  await btn(page, '长期记忆').click()
  await expect(page.locator('.ai-memory-list li')).toHaveCount(1)
  await expect(page.locator('.ai-memory-list li')).not.toContainText('对话记录')
  await expect(page.locator('.ai-memory-list li')).toContainText('nginx')
  await page.reload()
  await btn(page, 'AI 助手').click()
  await btn(page, '长期记忆').click()
  await expect(page.locator('.ai-memory-list li')).toHaveCount(1)
  await btn(page, '返回对话').click()

  // Meta-recall question is injected with memory but does NOT pollute long-term memory with a duplicate chat log.
  await ask(page).fill('我刚才让你记住什么')
  await ask(page).press('Enter')
  await expect(page.locator('.ai-msg-text')).toHaveCount(2)
  const system = requests[1].messages[0]
  expect(system.role).toBe('system')
  expect(system.content).toContain('nginx')
  expect(system.content).toContain('AstraShell')
  await btn(page, '长期记忆').click()
  await expect(page.locator('.ai-memory-list li')).toHaveCount(1)

  // One-click smart consolidation works cleanly.
  await btn(page, '智能整理').click()
  await expect(page.locator('.ai-memory-list li')).toHaveCount(1)
  await expect(page.locator('.ai-memory-list li')).toContainText('修改 nginx 配置前先备份到 /root/backup')

  // Starting a new chat thread preserves the old conversation and allows switching back.
  await btn(page, '新建对话').click()
  await expect(page.locator('.ai-msg-text')).toHaveCount(0)
  await btn(page, '切换对话').click()
  await page.getByRole('menuitem', { name: /记一下：改 nginx/ }).click()
  await expect(page.locator('.ai-msg-text')).toHaveCount(2)

  await btn(page, '长期记忆').click()
  await page.getByRole('button', { name: /删除记忆/ }).first().click()
  await expect(page.locator('.ai-memory-list li')).toHaveCount(0)
})

test('single command timeout defaults to 45s, persists, and is locked while a task runs', async ({ page }) => {
  const timeout = control(page, '命令超时')
  await expect(timeout).toHaveValue('45')
  await timeout.fill('90')
  await timeout.press('ArrowUp')
  await expect(timeout).toHaveValue('180')
  await page.reload()
  await btn(page, 'AI 助手').click()
  await btn(page, '运行选项').click()
  await expect(timeout).toHaveValue('180')
  let release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route(gateway + '/chat/completions', async route => {
    await gate
    await route.fulfill({ json: answer('完成') }).catch(() => {})
  })
  await ask(page).fill('慢任务')
  await ask(page).press('Enter')
  await btn(page, '运行选项').click()
  await expect(timeout).toBeDisabled()
  release?.()
  await expect(page.locator('.ai-msg-text').last()).toHaveText('完成')
  await expect(timeout).toBeEnabled()
})

test('turn budget can be unlimited and the multi-agent coordination switch persists', async ({ page }) => {
  const budget = control(page, '工具上限')
  await budget.press('End')
  await expect(page.locator('.ai-dials')).toContainText('不限')
  const toggle = control(page, '多智能体协调')
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(page.locator('.ai-dials')).toContainText('已开启')
  await page.reload()
  await btn(page, 'AI 助手').click()
  await expect(btn(page, '运行选项')).toHaveAttribute('aria-expanded', 'false')
  await btn(page, '运行选项').click()
  await expect(toggle).toBeChecked()
  await expect(budget).toHaveAttribute('aria-valuetext','不限')
  await expect(page.locator('.ai-dials')).toContainText('不限')
})

test('compact options default collapsed, dismiss on outside click, and show auto-execute notice once', async ({page}) => {
  const toggle = btn(page, '运行选项')
  const chat = page.locator('.ai-chat-scroll')
  await control(page, '执行权限').selectOption('auto')
  await expect(toggle).toHaveAttribute('aria-expanded','true')
  await expect(page.locator('.ai-guard-banner')).toBeVisible()
  // Clicking outside closes the floating thinking/options popover immediately without shrinking chat
  await chat.click({ position: { x: 10, y: 10 } })
  await expect(toggle).toHaveAttribute('aria-expanded','false')
  await expect(control(page,'命令超时')).toHaveCount(0)
  await expect(chat).toBeVisible()
  // Reloading keeps options collapsed and does not permanently pin the auto banner
  await page.reload()
  await btn(page, 'AI 助手').click()
  await expect(toggle).toHaveAttribute('aria-expanded','false')
  await expect(page.locator('.ai-guard-banner')).toHaveCount(0)
  await toggle.click()
  await expect(control(page, '执行权限')).toHaveValue('auto')
  await control(page, '执行权限').selectOption('ask')
  await expect(control(page, '执行权限')).toHaveValue('ask')
  await expect(page.locator('.ai-dials select')).toHaveCount(2)
  await expect(page.locator('.ai-dials input[type=range]')).toHaveCount(2)
  await expect(page.locator('.ai-dials input[type=number]')).toHaveCount(1)
  await expect(page.locator('.ai-dials [role=switch]')).toHaveCount(1)
  await btn(page,'长期记忆').click()
  await expect(page.locator('.ai-settings')).toHaveCount(0)
  await btn(page,'返回对话').click()
  await expect(toggle).toBeVisible()
})

test('Markdown replies are structured and inert, with one model name and matching context limit', async ({page}) => {
  const content = ['## 检查结果','','- **磁盘** 正常','- `/var` 可用','','| 路径 | 大小 |','|----|----|','| / | 10G |','','```sh','echo "<test>"','```','','<img src=x onerror=alert(1)>','![外部图片](https://example.invalid/image)'].join('\n')
  await page.route(gateway + '/chat/completions', route => route.fulfill({json:answer(content)}))
  const ctx = control(page, '上下文')
  await expect(ctx.locator('option:checked')).toHaveText('自动 64K')
  await ask(page).fill('检查存储')
  await ask(page).press('Enter')
  const reply=page.locator('.ai-msg-text')
  await expect(reply.locator('h2')).toHaveText('检查结果')
  await expect(reply.locator('li')).toHaveCount(2)
  await expect(reply.locator('strong')).toHaveText('磁盘')
  await expect(reply.locator('td').last()).toHaveText('10G')
  await expect(reply.locator('pre code')).toHaveText('echo "<test>"')
  await expect(reply.locator('img,script,iframe')).toHaveCount(0)
  await expect(page.locator('.ai-msg--bot')).not.toContainText('ops-one')
  await expect(page.locator('.ai-context-usage')).toContainText('/64K')
  await btn(page, '运行选项').click()
  await ctx.selectOption('1000000')
  await ask(page).fill('继续')
  await ask(page).press('Enter')
  await expect(page.locator('.ai-context-usage').last()).toContainText('/1M')
  await expect(page.locator('.ai-context-usage').first()).toContainText('/64K')
})

test('#11 #19 returned summary is ephemeral and changing model or host visibly isolates context',async({page})=>{
  const requests:any[]=[]
  await page.route(gateway+'/chat/completions',route=>{
    requests.push(route.request().postDataJSON())
    return route.fulfill({json:answer('<think>Fixture summary</think>Reply '+requests.length)})
  })
  await ask(page).fill('记一下：hostA-unique-fixture，修改 nginx 前先备份')
  await ask(page).press('Enter')
  await expect(page.locator('.ai-msg-text').last()).toHaveText('Reply 1')
  const details=page.locator('.ai-reasoning').last()
  await expect(details).toBeVisible()
  await details.locator('summary').click()
  await expect(details).toContainText('Fixture summary')
  expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain('Fixture summary')
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem('astrashell.v1.aiMemories'))).toContain('hostA-unique-fixture')
  await btn(page,'选择大模型').click()
  await page.getByRole('menuitem',{name:/ops-two/}).click()
  await expect(page.locator('.ai-scope-note')).toContainText('上下文已隔离')
  await ask(page).fill('hostA-other-model')
  await ask(page).press('Enter')
  await expect(page.locator('.ai-msg-text').last()).toHaveText('Reply 2')
  expect(JSON.stringify(requests[1].messages)).not.toContain('hostA-unique-fixture')
  await page.getByRole('tab',{name:'Database',exact:true}).click()
  await expect(page.locator('.ai-scope-note')).toContainText('上下文已隔离')
  await ask(page).fill('hostB-question')
  await ask(page).press('Enter')
  await expect(page.locator('.ai-msg-text').last()).toHaveText('Reply 3')
  expect(JSON.stringify(requests[2].messages)).not.toMatch(/hostA-|Fixture summary/)
})

