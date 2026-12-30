import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  compareSemver, isAllowedReleaseRedirectUrl, isGitHubReleaseDownloadUrl, isNewerVersion,
  noticeFromRelease, parseSemver, parseSha256Sums, releasePageUrl, shouldShowNotice,
  updateCheckDisabled, type UpdateDownloadProgress,
} from '../src/core/update-check.ts'
import {
  checkForReleaseUpdate, checkForReleaseUpdateManual, fetchLatestRelease, UpdateInstallerManager,
} from '../electron/update-check.ts'
import { validateIpcArgs } from '../electron/ipc-validate.ts'

test('semver comparison accepts v-prefixes and rejects newer, equal, older and invalid versions', () => {
  assert.deepEqual(parseSemver('v0.2.9'), [0, 2, 9])
  assert.equal(compareSemver('0.3.0', '0.2.9'), 1)
  assert.equal(compareSemver('v0.2.9', '0.2.9'), 0)
  assert.equal(compareSemver('0.2.8', '0.2.9'), -1)
  assert.equal(compareSemver('1.0.0', '0.9.9'), 1)
  assert.equal(isNewerVersion('0.2.10', '0.2.9'), true)
  assert.equal(isNewerVersion('0.2.9', '0.2.9'), false)
  assert.equal(isNewerVersion('nightly', '0.2.9'), false)
  assert.equal(parseSemver('1.2'), undefined)
})

test('release notices require a newer stable tag and a GitHub AstraShell URL', () => {
  const notice = noticeFromRelease({
    tag_name: 'v0.3.0',
    html_url: 'https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0',
  }, '0.2.9')
  assert.deepEqual(notice, { version: '0.3.0', url: 'https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0' })
  assert.equal(noticeFromRelease({ tag_name: 'v0.2.9', html_url: 'https://example.invalid' }, '0.2.9'), undefined)
  assert.equal(noticeFromRelease({ tag_name: 'v0.4.0', draft: true }, '0.2.9'), undefined)
  assert.equal(noticeFromRelease({ tag_name: 'v0.4.0', prerelease: true }, '0.2.9'), undefined)
  assert.equal(releasePageUrl('https://evil.example/phish', '0.3.0'), 'https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0')
})

test('dismissed versions stay hidden until a newer release appears', () => {
  const notice = { version: '0.3.0', url: 'https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0' }
  assert.equal(shouldShowNotice(notice, undefined), true)
  assert.equal(shouldShowNotice(notice, '0.3.0'), false)
  assert.equal(shouldShowNotice(notice, 'v0.3.0'), false)
  assert.equal(shouldShowNotice({ ...notice, version: '0.3.1' }, '0.3.0'), true)
  assert.equal(shouldShowNotice(undefined, '0.3.0'), false)
})

test('update checks stay disabled in CI, Playwright and desktop test launches', () => {
  assert.equal(updateCheckDisabled({ CI: '1' }, []), true)
  assert.equal(updateCheckDisabled({ NODE_ENV: 'test' }, []), true)
  assert.equal(updateCheckDisabled({ PLAYWRIGHT_TEST: '1' }, []), true)
  assert.equal(updateCheckDisabled({ ASTRA_DISABLE_UPDATE_CHECK: '1' }, []), true)
  assert.equal(updateCheckDisabled({}, ['electron', 'tests/headless.cjs']), true)
  assert.equal(updateCheckDisabled({}, ['electron', '.']), false)
})

test('offline, timeout and HTTP failures stay silent and never throw', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-update-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const stateFile = join(dir, 'update-check.json')
  const offline = await checkForReleaseUpdate({
    currentVersion: '0.2.9',
    stateFile,
    env: {},
    argv: ['electron', '.'],
    fetchFn: async () => { throw new Error('ENOTFOUND') },
  })
  assert.equal(offline, null)

  const timeout = await fetchLatestRelease(async (_url, init) => {
    await new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    })
    return new Response()
  }, 20).catch(error => error)
  assert.equal((timeout as Error).name, 'AbortError')

  const failed = await checkForReleaseUpdate({
    currentVersion: '0.2.9',
    stateFile: join(dir, 'http.json'),
    env: {},
    argv: ['electron', '.'],
    now: Date.now() + 1000,
    fetchFn: async () => new Response('nope', { status: 503 }),
  })
  assert.equal(failed, null)
})

test('successful checks return a newer release and honor the throttle window', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-update-ok-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const stateFile = join(dir, 'update-check.json')
  let calls = 0
  const fetchFn: typeof fetch = async () => {
    calls++
    return new Response(JSON.stringify({
      tag_name: 'v0.3.0',
      html_url: 'https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  const first = await checkForReleaseUpdate({
    currentVersion: '0.2.9', stateFile, env: {}, argv: ['electron', '.'], now: 1_000, fetchFn,
  })
  assert.deepEqual(first, { version: '0.3.0', url: 'https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.0' })
  const second = await checkForReleaseUpdate({
    currentVersion: '0.2.9', stateFile, env: {}, argv: ['electron', '.'], now: 2_000, fetchFn,
  })
  assert.deepEqual(second, first)
  assert.equal(calls, 1)
  const disabled = await checkForReleaseUpdate({
    currentVersion: '0.2.9', stateFile, env: { CI: '1' }, argv: ['electron', '.'], fetchFn,
  })
  assert.equal(disabled, null)
  assert.equal(calls, 1)
})

test('release asset extraction, checksum parsing, and URL allowlist guard manual updates', () => {
  const version = '0.3.1'
  const base = `https://github.com/CarterMike-code/AstraShell/releases/download/v${version}`
  const notice = noticeFromRelease({
    tag_name: `v${version}`,
    html_url: `https://github.com/CarterMike-code/AstraShell/releases/tag/v${version}`,
    assets: [
      { name: `AstraShell-${version}-Setup.exe`, browser_download_url: `${base}/AstraShell-${version}-Setup.exe`, size: 1024 },
      { name: `AstraShell-${version}-Windows-x64.zip`, browser_download_url: `${base}/AstraShell-${version}-Windows-x64.zip`, size: 2048 },
      { name: 'SHA256SUMS.txt', browser_download_url: `${base}/SHA256SUMS.txt`, size: 200 },
      { name: `AstraShell-${version}-SBOM.cdx.json`, browser_download_url: `${base}/AstraShell-${version}-SBOM.cdx.json`, size: 300 },
      { name: `AstraShell-${version}-runtime-dependencies.json`, browser_download_url: `${base}/AstraShell-${version}-runtime-dependencies.json`, size: 400 },
      { name: 'evil.exe', browser_download_url: 'https://evil.example/evil.exe', size: 10 },
    ],
  }, '0.3.0')
  assert.ok(notice)
  assert.equal(notice.installer?.name, `AstraShell-${version}-Setup.exe`)
  assert.equal(notice.portable?.name, `AstraShell-${version}-Windows-x64.zip`)
  assert.equal(notice.checksums?.name, 'SHA256SUMS.txt')
  assert.equal(notice.sbom?.name, `AstraShell-${version}-SBOM.cdx.json`)
  assert.equal(notice.runtimeDeps?.name, `AstraShell-${version}-runtime-dependencies.json`)

  assert.equal(isGitHubReleaseDownloadUrl(`${base}/AstraShell-${version}-Setup.exe`), true)
  assert.equal(isGitHubReleaseDownloadUrl('https://evil.example/AstraShell-0.3.1-Setup.exe'), false)
  assert.equal(isGitHubReleaseDownloadUrl('http://github.com/CarterMike-code/AstraShell/releases/download/v0.3.1/a'), false)
  assert.equal(isAllowedReleaseRedirectUrl('https://objects.githubusercontent.com/github-production-release-asset/foo'), true)
  assert.equal(isAllowedReleaseRedirectUrl('https://release-assets.githubusercontent.com/foo'), true)
  assert.equal(isAllowedReleaseRedirectUrl('https://evil.example/payload'), false)

  const parsed = parseSha256Sums(
    `${'A'.repeat(64)}  AstraShell-0.3.1-Setup.exe\n${'b'.repeat(64)} *AstraShell-0.3.1-Windows-x64.zip\ninvalid line\n`,
  )
  assert.equal(parsed['AstraShell-0.3.1-Setup.exe'], 'a'.repeat(64))
  assert.equal(parsed['AstraShell-0.3.1-Windows-x64.zip'], 'b'.repeat(64))
})

test('manual update check, SHA-256 verified download, tamper detection, redirect guard, and explicit-only install', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-manual-upd-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const stateFile = join(dir, 'update-check.json')
  const updatesDir = join(dir, 'updates')
  const version = '0.3.1'
  const setupName = `AstraShell-${version}-Setup.exe`
  const base = `https://github.com/CarterMike-code/AstraShell/releases/download/v${version}`
  const installerBytes = Buffer.from('MZ-synthetic-nsis-installer-payload-0.3.1', 'utf8')
  const installerSha = createHash('sha256').update(installerBytes).digest('hex')
  const sumsText = `${installerSha.toUpperCase()}  ${setupName}\n`

  // 1) Manual check bypasses throttle and returns up-to-date when on latest.
  const upToDate = await checkForReleaseUpdateManual({
    currentVersion: '0.3.1',
    stateFile,
    fetchFn: async () => new Response(JSON.stringify({ tag_name: 'v0.3.1', html_url: 'https://github.com/CarterMike-code/AstraShell/releases/tag/v0.3.1' }), { status: 200 }),
  })
  assert.equal(upToDate.upToDate, true)
  assert.equal(upToDate.latest, undefined)

  // 2) Manual check fetches newer release with installer & checksums.
  const newer = await checkForReleaseUpdateManual({
    currentVersion: '0.3.0',
    stateFile,
    fetchFn: async () => new Response(JSON.stringify({
      tag_name: `v${version}`,
      html_url: `https://github.com/CarterMike-code/AstraShell/releases/tag/v${version}`,
      assets: [
        { name: setupName, browser_download_url: `${base}/${setupName}`, size: installerBytes.length },
        { name: 'SHA256SUMS.txt', browser_download_url: `${base}/SHA256SUMS.txt`, size: sumsText.length },
      ],
    }), { status: 200 }),
  })
  assert.equal(newer.upToDate, false)
  assert.equal(newer.latest?.version, version)

  // 3) Download follows allowed GitHub CDN redirect, verifies SHA-256 + provenance, and NEVER auto-launches installer.
  const launched: string[] = []
  const launchArgs: string[][] = []
  const installDir = 'D:\\Apps & Tools\\终端 AstraShell'
  const phases: UpdateDownloadProgress['phase'][] = []
  const provenanceCalls: string[] = []
  const manager = new UpdateInstallerManager({
    updatesDir,
    execPath: installDir + '\\AstraShell.exe',
    verifyProvenance: async opts => {
      provenanceCalls.push(opts.sha256)
      return {
        verified: true,
        sha256: opts.sha256,
        fileName: opts.fileName,
        signerWorkflow: `https://github.com/CarterMike-code/AstraShell/.github/workflows/release-windows.yml@refs/tags/v${opts.version}`,
        issuer: 'https://token.actions.githubusercontent.com',
        predicateType: 'https://slsa.dev/provenance/v1',
      }
    },
    launchInstaller: async (filePath, plan) => {
      launched.push(filePath)
      launchArgs.push([...plan.args])
      assert.equal(plan.sha256, installerSha)
      assert.equal(plan.exe, installDir + '\\AstraShell.exe')
    },
    fetchFn: async input => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === `${base}/SHA256SUMS.txt`) {
        return new Response(sumsText, { status: 200 })
      }
      if (url === `${base}/${setupName}`) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://objects.githubusercontent.com/releases/setup.exe' },
        })
      }
      if (url === 'https://objects.githubusercontent.com/releases/setup.exe') {
        return new Response(installerBytes, {
          status: 200,
          headers: { 'content-length': String(installerBytes.length) },
        })
      }
      return new Response('not found', { status: 404 })
    },
  })
  manager.rememberRelease(newer.latest)

  // Installing before downloading must fail.
  await assert.rejects(manager.installUpdate(version), /尚未下载/)

  const downloaded = await manager.downloadUpdate(version, p => phases.push(p.phase))
  assert.equal(downloaded.verified, true)
  assert.equal(downloaded.provenanceVerified, true)
  assert.equal(downloaded.sha256, installerSha)
  assert.equal(downloaded.fileName, setupName)
  assert.deepEqual(provenanceCalls, [installerSha])
  assert.deepEqual(launched, [], 'downloading must NEVER auto-install')
  assert.ok(phases.includes('checksums'))
  assert.ok(phases.includes('downloading'))
  assert.ok(phases.includes('verifying'))
  assert.ok(phases.includes('provenance'))
  assert.ok(phases.includes('ready'))

  // 4) Explicit install re-verifies SHA-256 and launches the verified installer.
  const installed = await manager.installUpdate(version)
  assert.equal(installed.launched, true)
  assert.equal(launched.length, 1)
  assert.equal(launched[0], manager.getVerifiedPath(version))
  assert.deepEqual(launchArgs, [['/S', '/D=' + installDir]], 'NSIS requires an unquoted /D= argument last, even with spaces')
  assert.equal(installed.mode, 'silent')

  // 5) Tampering with staged installer after download is caught before launch.
  await writeFile(manager.getVerifiedPath(version)!, Buffer.from('tampered-bytes'))
  await assert.rejects(manager.installUpdate(version), /SHA-256/)
  assert.equal(launched.length, 1)
  assert.equal(manager.getVerifiedPath(version), undefined)
  assert.deepEqual(await readdir(join(updatesDir, 'v' + version)), [])

  // 6) SHA-256 mismatch on download deletes .part and fails closed.
  const badLaunched: string[] = []
  const badManager = new UpdateInstallerManager({
    updatesDir: join(dir, 'updates-bad'),
    launchInstaller: async filePath => { badLaunched.push(filePath) },
    fetchFn: async input => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.endsWith('SHA256SUMS.txt')) return new Response(sumsText, { status: 200 })
      return new Response(Buffer.from('corrupted-installer'), { status: 200 })
    },
  })
  badManager.rememberRelease(newer.latest)
  await assert.rejects(badManager.downloadUpdate(version), /SHA-256 校验失败/)
  const leftovers = await readdir(join(dir, 'updates-bad', 'v' + version))
  assert.deepEqual(leftovers, [])
  await assert.rejects(badManager.installUpdate(version), /尚未下载/)
  assert.deepEqual(badLaunched, [])

  // 7) Redirect to untrusted third-party host is blocked.
  const evilManager = new UpdateInstallerManager({
    updatesDir: join(dir, 'updates-evil'),
    launchInstaller: async () => assert.fail('Untrusted redirects must not reach setup'),
    fetchFn: async input => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.endsWith('SHA256SUMS.txt')) return new Response(sumsText, { status: 200 })
      return new Response(null, { status: 302, headers: { location: 'https://evil.example/malware.exe' } })
    },
  })
  evilManager.rememberRelease(newer.latest)
  await assert.rejects(evilManager.downloadUpdate(version), /白名单/)

  // 8) IPC validation strictly guards all manual update channels.
  assert.equal(validateIpcArgs('update:check-now', []).ok, true)
  assert.equal(validateIpcArgs('update:check-now', ['extra']).ok, false)
  assert.equal(validateIpcArgs('update:cancel', []).ok, true)
  assert.equal(validateIpcArgs('update:download', ['0.3.1']).ok, true)
  assert.equal(validateIpcArgs('update:download', ['../evil.exe']).ok, false)
  assert.equal(validateIpcArgs('update:install', ['0.3.1']).ok, true)
  assert.equal(validateIpcArgs('update:install', ['0.3.1', '/D=D:\\other']).ok, false)
  assert.equal(validateIpcArgs('update:install', ['C:\\Windows\\System32\\cmd.exe']).ok, false)
  assert.equal(validateIpcArgs('update:reveal', ['0.3.1']).ok, true)
  assert.equal(validateIpcArgs('update:reveal', ['v0.3.1']).ok, false)
})
