/**
 * Scenario 1 End-to-End Verification (Real hidden Electron + Real disposable loopback SSH):
 * 1. Process 1 (Day 0): Connect to loopback SSH, perform approved Built-in AI edit AND MCP write,
 *    verify encrypted snapshots on disk contain zero plaintext, then exit the entire Electron app.
 * 2. Process 2 (Day +1 via controlled +25h clock offset within retention window): Launch brand-new
 *    Electron process with same isolated userData profile & same remote SSH host, verify yesterday's
 *    audit log & snapshots reload, reconnect with a NEW sessionId, deny restore (no write), then
 *    approve restore from the audit log for BOTH built-in AI and MCP edits and verify byte-for-byte
 *    restoration and restore audit entries.
 */
import { _electron as electron, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { join, resolve } from 'node:path'

await mkdir('.cache', { recursive: true })
const base = await mkdtemp(resolve('.cache/desktop-undo-'))
const remote = join(base, 'remote')
const profile = join(base, 'profile')
await mkdir(remote)
await mkdir(profile)

// Original files with distinctive multi-line content & synthetic non-secret markers.
const originalAiText = '# AstraShell AI config\nworker_processes auto;\nkeepalive_timeout 65;\n# marker-ai-orig-7741\n'
const originalMcpText = '# AstraShell MCP config\nlisten 8080;\nserver_name demo.example;\n# marker-mcp-orig-8829\n'
const originalAiBytes = Buffer.from(originalAiText, 'utf8')
const originalMcpBytes = Buffer.from(originalMcpText, 'utf8')
await writeFile(join(remote, 'ai-demo.conf'), originalAiBytes)
await writeFile(join(remote, 'mcp-demo.conf'), originalMcpBytes)

// Disposable loopback OpenAI-compatible mock LLM server for built-in AI.
const llmServer = createServer((req, res) => {
  const chunks = []
  req.on('data', c => chunks.push(c))
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    const hasTool = Array.isArray(body.messages) && body.messages.some(m => m.role === 'tool')
    const reply = hasTool
      ? { choices: [{ message: { content: '已更新 ai-demo.conf' } }] }
      : {
          choices: [{
            message: {
              content: '',
              tool_calls: [{
                id: 'call_ai_1',
                type: 'function',
                function: {
                  name: 'edit_file',
                  arguments: JSON.stringify({
                    path: '/ai-demo.conf',
                    old_text: 'worker_processes auto;',
                    new_text: 'worker_processes 4;',
                  }),
                },
              }],
            },
          }],
        }
    const payload = JSON.stringify(reply)
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) })
    res.end(payload)
  })
})
await new Promise(done => llmServer.listen(0, '127.0.0.1', done))
const llmPort = llmServer.address().port
const llmBaseUrl = `http://127.0.0.1:${llmPort}/v1`

// Disposable loopback AsyncSSH server.
const sshProc = spawn(process.env.PYTHON || 'python3', ['tests/fixture.py', remote], {
  stdio: ['pipe', 'pipe', 'inherit'],
  windowsHide: true,
})

function launchOptions(clockOffsetMs = 0) {
  return {
    args: [
      '--ozone-platform=headless', '--headless', '--disable-gpu',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows', '--disable-dev-shm-usage',
      '--user-data-dir=' + profile, 'tests/headless.cjs',
    ],
    env: {
      ...process.env,
      HOME: profile,
      USERPROFILE: profile,
      APPDATA: profile,
      LOCALAPPDATA: profile,
      SSH_AUTH_SOCK: '',
      ASTRASHELL_CONFIG: '',
      ASTRASHELL_API_URL: '',
      ASTRASHELL_API_TOKEN: '',
      ASTRA_DISPOSABLE_PROFILE: profile,
      ASTRA_TEST_CLOCK_OFFSET_MS: String(clockOffsetMs),
    },
    timeout: 25000,
  }
}

async function closeAppCleanly(app) {
  if (!app) return
  // Trigger normal app quit so will-quit flushes audit & stops MCP cleanly.
  await app.evaluate(({ app: electronApp, BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) w.removeAllListeners('close')
    electronApp.quit()
  }).catch(() => {})
  await app.close().catch(() => {})
}

let app1
let app2
try {
  const lines = createInterface({ input: sshProc.stdout })
  const first = await lines[Symbol.asyncIterator]().next()
  if (!first.value) throw new Error('Install asyncssh before running desktop-undo test')
  const { port, password, fingerprint } = JSON.parse(first.value)

  // =========================================================================
  // PROCESS 1 (Day 0): Approved Built-in AI edit + Approved MCP write
  // =========================================================================
  app1 = await electron.launch(launchOptions(0))
  const page1 = await app1.firstWindow({ timeout: 15000 })
  page1.setDefaultTimeout(20000)
  await app1.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1440, height: 900 })
  })
  const btn1 = name => page1.getByRole('button', { name, exact: true })
  const input1 = name => page1.getByRole('textbox', { name, exact: true })

  // Configure local mock LLM provider in localStorage and reload so Workspace picks it up.
  await page1.evaluate(url => {
    localStorage.setItem('astrashell.v1.llmProviders', JSON.stringify([
      { id: 'loopback-undo', name: 'LoopbackLLM', baseUrl: url, protocol: 'openai-chat', models: ['test-model'], hasKey: false },
    ]))
    localStorage.setItem('astrashell.v1.activeProviderId', JSON.stringify('loopback-undo'))
    localStorage.setItem('astrashell.v1.activeModel', JSON.stringify('test-model'))
  }, llmBaseUrl)
  await page1.reload()
  await expect(input1('一行极速连接')).toBeVisible()

  // Enable MCP bridge with file write enabled.
  const mcp1 = await page1.evaluate(async () => {
    await window.astra.aiUpdatePolicy({ allowFileWrite: true })
    const st = await window.astra.aiSetEnabled(true, 0)
    return { endpoint: st.endpoint, token: st.token }
  })

  // Connect to loopback SSH host and trust fingerprint.
  await btn1('新建连接 · 生产环境').click()
  await input1('连接名称').fill('Undo Loopback Host')
  await input1('主机地址').fill(`tester@127.0.0.1:${port}`)
  await page1.locator('input[type=password]').fill(password)
  await page1.getByRole('checkbox', { name: /记住密码/ }).uncheck()
  await btn1('保存并连接').click()
  await expect(page1.locator('.challenge-dialog')).toContainText(fingerprint)
  await btn1('信任并连接').click()
  await expect(page1.getByRole('cell', { name: 'ai-demo.conf' })).toBeVisible({ timeout: 25000 })

  const firstSessionId = await page1.evaluate(async () => {
    const res = await fetch((await window.astra.aiStatus()).endpoint + '/v1/sessions', {
      headers: { Authorization: 'Bearer ' + (await window.astra.aiStatus()).token },
    })
    const data = await res.json()
    return data.sessions.find(s => s.active).id
  })
  expect(firstSessionId).toBeTruthy()

  // 1A. Built-in AI edit_file on /ai-demo.conf with human approval.
  await btn1('AI 助手').click()
  const askBox = page1.getByRole('textbox', { name: '向 AI 助手提问' })
  await askBox.fill('请把 ai-demo.conf 的 worker_processes 改成 4')
  await askBox.press('Enter')
  await expect(page1.locator('.approval-card')).toBeVisible()
  await expect(page1.locator('.agent-patch')).toContainText('worker_processes 4;')
  await btn1('执行').click()
  await expect(page1.locator('.ai-msg-text').last()).toContainText('已更新 ai-demo.conf')
  expect(await readFile(join(remote, 'ai-demo.conf'), 'utf8')).toContain('worker_processes 4;')

  // 1B. MCP write_file on /mcp-demo.conf with human approval.
  const mcpReadRes = await fetch(mcp1.endpoint + '/v1/sessions/' + firstSessionId + '/file?path=' + encodeURIComponent('/mcp-demo.conf'), {
    headers: { Authorization: 'Bearer ' + mcp1.token },
  })
  const { revision: mcpBeforeRev } = await mcpReadRes.json()
  const mcpWritePromise = fetch(mcp1.endpoint + '/v1/sessions/' + firstSessionId + '/file', {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + mcp1.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path: '/mcp-demo.conf',
      text: '# AstraShell MCP config\nlisten 9090;\nserver_name demo.example;\n# marker-mcp-edited\n',
      revision: mcpBeforeRev,
    }),
  })
  const mcpCard = page1.locator('.approval-card')
  await expect(mcpCard).toBeVisible()
  await expect(mcpCard).toContainText('/mcp-demo.conf')
  await btn1('执行').click()
  const mcpWriteRes = await mcpWritePromise
  expect(mcpWriteRes.status).toBe(200)
  expect(await readFile(join(remote, 'mcp-demo.conf'), 'utf8')).toContain('listen 9090;')

  // Verify encrypted snapshot files exist on disk and NEVER contain plaintext!
  const snapDir = join(profile, 'undo-snapshots')
  const blobs = await readdir(join(snapDir, 'blobs'))
  expect(blobs.length).toBe(2)
  for (const file of [join(snapDir, 'master.key'), join(snapDir, 'index.enc'), ...blobs.map(b => join(snapDir, 'blobs', b))]) {
    const raw = (await readFile(file)).toString('utf8')
    expect(raw.includes('marker-ai-orig-7741')).toBe(false)
    expect(raw.includes('marker-mcp-orig-8829')).toBe(false)
    expect(raw.includes('/ai-demo.conf')).toBe(false)
    expect(raw.includes('/mcp-demo.conf')).toBe(false)
  }

  // Verify IPC ai:backups does NOT expose beforeText.
  const ipcBackups1 = await page1.evaluate(() => window.astra.aiBackups())
  expect(ipcBackups1.length).toBe(2)
  for (const b of ipcBackups1) {
    expect('beforeText' in b).toBe(false)
  }

  // Exit ENTIRE Electron Process 1 cleanly!
  await closeAppCleanly(app1)
  app1 = undefined

  // =========================================================================
  // PROCESS 2 (Day +1, +25 hours via controlled clock): Relaunch & Restore
  // =========================================================================
  const PLUS_25_HOURS_MS = 25 * 3600 * 1000
  app2 = await electron.launch(launchOptions(PLUS_25_HOURS_MS))
  const page2 = await app2.firstWindow({ timeout: 15000 })
  page2.setDefaultTimeout(20000)
  await app2.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setBounds({ x: 0, y: 0, width: 1440, height: 900 })
  })
  const btn2 = name => page2.getByRole('button', { name, exact: true })

  // Verify yesterday's audit entries and snapshots reloaded from encrypted storage.
  await expect.poll(async () => (await page2.evaluate(() => window.astra.aiBackups())).length).toBe(2)
  const reloadedBackups = await page2.evaluate(() => window.astra.aiBackups())
  const aiBackup = reloadedBackups.find(b => b.path === '/ai-demo.conf')
  const mcpBackup = reloadedBackups.find(b => b.path === '/mcp-demo.conf')
  expect(aiBackup?.status).toBe('available')
  expect(mcpBackup?.status).toBe('available')
  const reloadedAudit = await page2.evaluate(() => window.astra.aiAudit())
  expect(reloadedAudit.some(a => a.backupId === aiBackup.id && a.source === 'ai')).toBe(true)
  expect(reloadedAudit.some(a => a.backupId === mcpBackup.id && a.source === 'mcp')).toBe(true)

  // Attempting restore BEFORE reconnecting must be refused (no silent auto-connect).
  const preReconnectError = await page2.evaluate(async id => {
    try { await window.astra.aiRestoreBackup(id); return '' }
    catch (e) { return e.message || String(e) }
  }, aiBackup.id)
  expect(preReconnectError).toMatch(/重新连接|未连接/)

  // User actively reconnects to the SAME saved host -> gets a BRAND NEW sessionId!
  await page2.getByText('Undo Loopback Host').first().click()
  await expect(page2.locator('input[type=password]')).toBeVisible()
  await page2.locator('input[type=password]').fill(password)
  await btn2('连接').click()
  await expect(page2.getByRole('cell', { name: 'ai-demo.conf' })).toBeVisible({ timeout: 25000 })

  const secondSessionId = await page2.evaluate(async () => {
    const st = await window.astra.aiStatus()
    const res = await fetch(st.endpoint + '/v1/sessions', {
      headers: { Authorization: 'Bearer ' + st.token },
    })
    const data = await res.json()
    return data.sessions.find(s => s.active).id
  })
  expect(secondSessionId).toBeTruthy()
  expect(secondSessionId).not.toBe(firstSessionId)

  // Open Audit Log UI -> initiate restore for yesterday's Built-in AI edit -> DENY first!
  await page2.locator('.side-mcp-main').click()
  const dialog = page2.locator('.mcp-dialog')
  await dialog.getByText(/操作审计/).click()

  const aiAuditRow = dialog.locator('.mcp-log').filter({ hasText: '/ai-demo.conf' }).first()
  await expect(aiAuditRow).toBeVisible()
  await aiAuditRow.getByRole('button', { name: '恢复', exact: true }).click()

  // Note: AiBridgeDialog closes/yields or approval sheet replaces it -> approval card appears!
  const approveCard = page2.locator('.approval-card')
  await expect(approveCard).toBeVisible()
  await expect(approveCard).toContainText('/ai-demo.conf')
  await btn2('拒绝').click()
  await expect(approveCard).toHaveCount(0)
  // File must remain unchanged after denial!
  expect(await readFile(join(remote, 'ai-demo.conf'), 'utf8')).toContain('worker_processes 4;')

  // Re-open Audit Log -> initiate restore for /ai-demo.conf -> APPROVE!
  // (The newest /ai-demo.conf row is the denied undo_restore entry, which rightly has no Restore button.)
  await page2.locator('.side-mcp-main').click()
  await dialog.getByText(/操作审计/).click()
  const restorableAiRow = dialog.locator('.mcp-log', { hasText: '/ai-demo.conf' })
    .filter({ has: page2.getByRole('button', { name: '恢复', exact: true }) }).first()
  await restorableAiRow.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(approveCard).toBeVisible()
  await btn2('执行').click()
  await expect(approveCard).toHaveCount(0)

  // Verify byte-for-byte match with yesterday's original AI file!
  await expect.poll(async () => (await readFile(join(remote, 'ai-demo.conf'))).equals(originalAiBytes)).toBe(true)

  // Now restore yesterday's MCP edit (/mcp-demo.conf) from the Audit Log -> APPROVE!
  await page2.locator('.side-mcp-main').click()
  await dialog.getByText(/操作审计/).click()
  const restorableMcpRow = dialog.locator('.mcp-log', { hasText: '/mcp-demo.conf' })
    .filter({ has: page2.getByRole('button', { name: '恢复', exact: true }) }).first()
  await restorableMcpRow.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(approveCard).toBeVisible()
  await expect(approveCard).toContainText('/mcp-demo.conf')
  await btn2('执行').click()
  await expect(approveCard).toHaveCount(0)

  // Verify byte-for-byte match with yesterday's original MCP file!
  await expect.poll(async () => (await readFile(join(remote, 'mcp-demo.conf'))).equals(originalMcpBytes)).toBe(true)

  // Verify restore audit entries (1 denied + 2 ok) are recorded and linked via backupId & relatedAuditId!
  await expect.poll(async () => {
    const entries = await page2.evaluate(() => window.astra.aiAudit())
    const denied = entries.find(a => a.tool === 'undo_restore' && a.backupId === aiBackup.id && a.status === 'denied')
    const okAi = entries.find(a => a.tool === 'undo_restore' && a.backupId === aiBackup.id && a.status === 'ok')
    const okMcp = entries.find(a => a.tool === 'undo_restore' && a.backupId === mcpBackup.id && a.status === 'ok')
    return Boolean(denied && okAi?.relatedAuditId === aiBackup.auditId && okMcp?.relatedAuditId === mcpBackup.auditId)
  }).toBe(true)

  await closeAppCleanly(app2)
  app2 = undefined
  console.log('PASS Scenario 1: Full Electron exit & relaunch (+25h controlled clock), encrypted disk snapshots, new sessionId host-identity match, deny+approve audit-log restore for BOTH built-in AI and MCP edits verified byte-for-byte')
} finally {
  await closeAppCleanly(app1)
  await closeAppCleanly(app2)
  llmServer.close()
  sshProc.stdin.end()
  if (sshProc.exitCode === null) await once(sshProc, 'exit')
  await rm(base, { recursive: true, force: true, maxRetries: 5 })
}
