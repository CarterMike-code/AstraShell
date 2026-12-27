import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LOCALES, normalizeLocale, t } from '../src/core/i18n.ts'
import { PROTOCOL_CAPABILITIES, validateProtocolEndpoint } from '../src/core/protocols.ts'
import { restoreWindowSet, saveWindowSet } from '../electron/window-state.ts'
import { ExtensionRegistry, validateExtensionPackage } from '../src/core/extensions.ts'

test('R5-P3: i18n dictionary resolves zh-CN/en-US with interpolation and safe fallback', () => {
  assert.equal(LOCALES.length, 2)
  assert.equal(normalizeLocale('en-US'), 'en-US')
  assert.equal(normalizeLocale('invalid'), 'zh-CN')
  assert.equal(t('zh-CN', 'settings.language'), '语言')
  assert.equal(t('en-US', 'settings.language'), 'Language')
  assert.equal(t('en-US', 'notice.localeChanged', { name: 'English' }), 'Display language switched to English')
})

test('R5-P3: Multi-protocol endpoint validator checks SSH, Serial, RDP, Telnet/VNC warnings and blocks unapproved natives', () => {
  assert.equal(PROTOCOL_CAPABILITIES.ssh.runtimeAvailable, true)
  assert.equal(PROTOCOL_CAPABILITIES.rdp.runtimeAvailable, false)
  assert.equal(PROTOCOL_CAPABILITIES.serial.runtimeAvailable, false)

  assert.equal(validateProtocolEndpoint({ protocol: 'ssh', address: '127.0.0.1', port: 22 }).ok, true)
  assert.equal(validateProtocolEndpoint({ protocol: 'ssh', address: '127.0.0.1', port: 70000 }).ok, false)

  const telnetRemote = validateProtocolEndpoint({ protocol: 'telnet', address: '192.0.2.10', port: 23 })
  assert.equal(telnetRemote.ok, true)
  assert.match(telnetRemote.warning ?? '', /明文/)

  const vncTunnel = validateProtocolEndpoint({ protocol: 'vnc', address: '192.0.2.10', port: 5900, viaSshTunnel: true })
  assert.equal(vncTunnel.ok, true)
  assert.equal(vncTunnel.warning, undefined)

  const serialOk = validateProtocolEndpoint({
    protocol: 'serial',
    serial: { device: 'COM3', baudRate: 115200, dataBits: 8, parity: 'none', stopBits: 1 },
  })
  assert.equal(serialOk.ok, true)
  assert.equal(validateProtocolEndpoint({
    protocol: 'serial',
    serial: { device: 'bad-device', baudRate: 115200, dataBits: 8, parity: 'none', stopBits: 1 },
  }).ok, false)
})

test('R5-P3: Multi-window geometry state restores, clamps to visible displays, and bounds window count', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'r5-winset-'))
  try {
    const file = join(dir, 'windows.json')
    const displays = [{ x: 0, y: 0, width: 1920, height: 1080 }]
    saveWindowSet(file, [
      { id: 'main', x: 100, y: 80, width: 1280, height: 800, maximized: false },
      { id: 'aux', x: 1200, y: 500, width: 1200, height: 900, maximized: true },
      { id: 'offscreen', x: 9999, y: 9999, width: 1000, height: 700, maximized: false },
    ])
    const restored = restoreWindowSet(file, displays)
    assert.equal(restored.length, 2)
    assert.equal(restored[0].id, 'main')
    assert.equal(restored[1].id, 'aux')
    // Clamped inside 1920x1080
    assert.ok(restored[1].x + restored[1].width <= 1920)
    assert.ok(restored[1].y + restored[1].height <= 1080)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('R5-P4: Declarative extension & AI Skill sandbox validates safe packages and blocks scripts/URLs/secrets', () => {
  const reg = new ExtensionRegistry()
  const hl = reg.install({
    id: 'ops.log-colors',
    name: 'Ops Log Highlights',
    version: '1.0.0',
    kind: 'highlight-pack',
    rules: [{ pattern: 'CRITICAL', regex: false, exact: true, foreground: '#ff4444', alert: true }],
  })
  assert.equal(hl.enabled, true)
  assert.equal(reg.activeRules().length, 1)

  const skill = reg.install({
    id: 'ops.disk-check',
    name: 'Disk Health Skill',
    version: '1.2.0',
    kind: 'runbook-skill',
    runbook: {
      id: 'disk-health',
      name: '磁盘巡检',
      steps: [{ id: 's1', title: '检查空间', command: 'df -h' }],
    },
  })
  assert.equal(reg.activeRunbooks().length, 1)
  reg.setEnabled(skill.id, false)
  assert.equal(reg.activeRunbooks().length, 0)

  // Block script fields, remote URLs, and credentials
  assert.throws(() => validateExtensionPackage(JSON.stringify({
    id: 'evil.script', name: 'Bad', version: '1.0.0', kind: 'theme', script: 'alert(1)',
    theme: { background: '#000000', foreground: '#ffffff', cursor: '#ffffff', selectionBackground: '#333333' },
  })))
  assert.throws(() => validateExtensionPackage(JSON.stringify({
    id: 'evil.url', name: 'Bad', version: '1.0.0', kind: 'theme', description: 'https://evil.example/payload',
    theme: { background: '#000000', foreground: '#ffffff', cursor: '#ffffff', selectionBackground: '#333333' },
  })))
  assert.throws(() => validateExtensionPackage({
    id: 'evil.secret', name: 'Bad', version: '1.0.0', kind: 'runbook-skill',
    runbook: { id: 'x', name: 'bad', steps: [{ id: 's1', title: 'leak', command: 'echo password=topsecretvalue' }] },
  }))
})

async function walkFiles(dir: string, out: string[] = []): Promise<string[]> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) await walkFiles(full, out)
    else if (/\.(ts|tsx|mjs|cjs|js|html)$/.test(entry.name)) out.push(full)
  }
  return out
}

test('R5-P4: Zero-telemetry and Electron security baseline static audit', async () => {
  const mainSrc = await readFile('electron/main.ts', 'utf8')
  const packSrc = await readFile('scripts/package.mjs', 'utf8')
  const htmlSrc = await readFile('index.html', 'utf8')
  const pkgJson = JSON.parse(await readFile('package.json', 'utf8')) as {
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }

  // 1) Electron BrowserWindow security invariants
  assert.match(mainSrc, /contextIsolation:\s*true/)
  assert.match(mainSrc, /sandbox:\s*true/)
  assert.match(mainSrc, /nodeIntegration:\s*false/)
  assert.match(mainSrc, /webSecurity:\s*true/)
  assert.match(mainSrc, /event\.senderFrame\.url\s*===\s*home/)

  // 2) Strict CSP without unsafe-eval
  assert.match(htmlSrc, /script-src 'self'/)
  assert.doesNotMatch(htmlSrc, /unsafe-eval/)

  // 3) Electron Fuses hardened in package.mjs
  assert.match(packSrc, /RunAsNode\]:\s*false/)
  assert.match(packSrc, /OnlyLoadAppFromAsar\]:\s*true/)
  assert.match(packSrc, /EnableEmbeddedAsarIntegrityValidation\]:\s*(?:true|win\s*\|\|\s*mac)/)
  assert.match(packSrc, /assert\.equal\(wire\[FuseV1Options\.EnableEmbeddedAsarIntegrityValidation\],\s*FuseState\.ENABLE\)/)

  // 4) Zero telemetry SDKs and zero native .node packages in dependencies
  const allDeps = { ...(pkgJson.dependencies ?? {}), ...(pkgJson.devDependencies ?? {}) }
  for (const dep of Object.keys(allDeps)) {
    assert.doesNotMatch(dep, /sentry|mixpanel|amplitude|posthog|segment|analytics|telemetry|node-pty|serialport|keytar/i)
  }

  // 5) No telemetry beacons in src/ or electron/
  const files = [...await walkFiles('src'), ...await walkFiles('electron')]
  for (const file of files) {
    const content = await readFile(file, 'utf8')
    assert.doesNotMatch(content, /google-analytics\.com|sentry\.io|mixpanel\.com|api\.segment\.io|posthog\.com/i, file)
  }
})
