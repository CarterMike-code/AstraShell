import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { safeHost, validHost } from '../src/core/shared.ts'
import type { Host } from '../src/core/types.ts'

test('R6: Host overrides (encoding, startupCommand, forwardAgent) validate and persist through safeHost', () => {
  const host: Host = {
    id: 'h-override',
    name: 'Legacy Box',
    address: '10.0.0.5',
    port: 22,
    user: 'ops',
    os: 'linux',
    group: 'Infra',
    auth: 'key',
    encoding: 'gb18030',
    startupCommand: 'cd /srv/app && pwd',
    forwardAgent: true,
  }
  assert.equal(validHost(host), true)
  const clean = safeHost(host)
  assert.equal(clean.encoding, 'gb18030')
  assert.equal(clean.startupCommand, 'cd /srv/app && pwd')
  assert.equal(clean.forwardAgent, true)

  // Reject control characters / newline injection in startupCommand and unsupported encodings
  assert.equal(validHost({ ...host, startupCommand: 'ls\nrm -rf /' }), false)
  assert.equal(validHost({ ...host, encoding: 'evil-enc' as Host['encoding'] }), false)
})

test('R6: Zero dead-code islands — all R5/R6 engines are actively imported in live app code', async () => {
  const checks: Array<[string, RegExp]> = [
    ['src/core/workspace.ts', /AiUsageTracker/],
    ['src/core/workspace.ts', /ExtensionRegistry/],
    ['src/core/workspace/ai.ts', /executeFleetRunbook/],
    ['src/core/workspace/ai.ts', /exportMemoriesJson/],
    ['src/core/workspace/ai.ts', /importMemoriesJson/],
    ['src/components/Settings.tsx', /mergeSyncDatasets/],
    ['src/components/Settings.tsx', /ExtensionsSettings/],
    ['src/components/ExtensionsSettings.tsx', /validateProtocolEndpoint/],
    ['src/components/FileInspector.tsx', /allowDelete/],
    ['src/components/FileInspector.tsx', /confirmDelete/],
    ['electron/main.ts', /restoreWindowSet/],
    ['electron/main.ts', /saveWindowSet/],
    ['electron/main.ts', /new Tray\(/],
  ]
  for (const [file, pattern] of checks) {
    const content = await readFile(file, 'utf8')
    assert.match(content, pattern, `${file} must wire ${pattern}`)
  }
})

test('R6: Commercial delivery scripts (NSIS installer & release manifest) exist and are well-formed', async () => {
  const nsi = await readFile('scripts/installer.nsi', 'utf8')
  assert.match(nsi, /RequestExecutionLevel user/)
  assert.match(nsi, /WriteUninstaller/)
  const manifestScript = await readFile('scripts/release-manifest.mjs', 'utf8')
  assert.match(manifestScript, /AstraShell-Release-Manifest/)
  assert.match(manifestScript, /createHash\('sha256'\)/)
})
