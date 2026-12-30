import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { UpdateInstallerManager } from '../electron/update-check.ts'
import { prepareSilentInstall } from '../electron/update-install.ts'
import { installErrorKey, releasePageUrl, RELEASES_DOWNLOAD_PREFIX } from '../src/core/update-check.ts'

const version = '0.3.4'
const fileName = 'AstraShell-0.3.4-Setup.exe'
const payload = 'synthetic update'
const sha256 = createHash('sha256').update(payload).digest('hex')
const base = RELEASES_DOWNLOAD_PREFIX + 'v' + version + '/'
const notice = {
  version,
  url: releasePageUrl(undefined, version),
  installer: { name: fileName, url: base + fileName },
  checksums: { name: 'SHA256SUMS.txt', url: base + 'SHA256SUMS.txt' },
}
const provenance = {
  verified: true as const, sha256, fileName,
  signerWorkflow: 'fixture', issuer: 'fixture', predicateType: 'https://slsa.dev/provenance/v1',
}
const fetchFn: typeof fetch = async url => new Response(String(url).endsWith('.txt') ? sha256 + '  ' + fileName : payload)

test('the update UI handles Electron error wrappers without exposing raw system messages', () => {
  assert.equal(installErrorKey(new Error("Error invoking remote method 'update:install': Error: [UPDATE_CANCELLED]")), 'update.cancelled')
  assert.equal(installErrorKey(new Error('[UPDATE_BUSY]')), 'update.busy')
  assert.equal(installErrorKey(new Error('[UPDATE_UNVERIFIED]')), 'update.unverified')
  assert.equal(installErrorKey(new Error('EACCES')), 'update.prepareFailed')
})

test('a failed repeat provenance check revokes the earlier download and cannot start setup', async t => {
  const updatesDir = await mkdtemp(join(tmpdir(), 'astra-reverify-'))
  t.after(() => rm(updatesDir, { recursive: true, force: true }))
  let launches = 0
  let valid = true
  const manager = new UpdateInstallerManager({
    updatesDir, fetchFn,
    verifyProvenance: async () => valid ? provenance : { ...provenance, sha256: '0'.repeat(64) },
    launchInstaller: async () => { launches++ },
  })
  manager.rememberRelease(notice)
  await manager.downloadUpdate(version)
  assert.ok(manager.getVerifiedPath(version))
  valid = false
  await assert.rejects(manager.downloadUpdate(version), /溯源/)
  await assert.rejects(manager.installUpdate(version), /尚未下载/)
  assert.equal(manager.getVerifiedPath(version), undefined)
  assert.deepEqual(await readdir(join(updatesDir, 'v' + version)), [])
  assert.equal(launches, 0)
})

test('only one window can request install, cancelling leaves the verified file for manual recovery', async t => {
  const updatesDir = await mkdtemp(join(tmpdir(), 'astra-update-cancel-'))
  t.after(() => rm(updatesDir, { recursive: true, force: true }))
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let attempts = 0
  const manager = new UpdateInstallerManager({
    updatesDir, fetchFn,
    verifyProvenance: async () => provenance,
    launchInstaller: async () => {
      attempts++
      if (attempts === 1) {
        await gate
        throw new Error('cancelled')
      }
    },
  })
  manager.rememberRelease(notice)
  await manager.downloadUpdate(version)
  const first = manager.installUpdate(version)
  const concurrent = manager.installUpdate(version)
  release()
  await Promise.all([assert.rejects(first, /cancelled/), assert.rejects(concurrent, /UPDATE_BUSY/)])
  assert.equal(attempts, 1)
  assert.ok(manager.getVerifiedPath(version))
  await manager.installUpdate(version)
  assert.equal(attempts, 2)
})

test('a change while windows close fails the final digest check and removes the staged file', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-update-change-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const setup = join(dir, fileName)
  await writeFile(setup, payload)
  const handoff = prepareSilentInstall(setup, {
    exe: 'D:\\Apps\\AstraShell.exe', version, sha256, args: ['/S', '/D=D:\\Apps'],
  })
  await writeFile(setup, 'modified')
  await assert.rejects(handoff.commit(), /UPDATE_UNVERIFIED/)
  assert.deepEqual(await readdir(dir), [])
})

if (process.platform === 'win32') {
  async function fixture(t: import('node:test').TestContext) {
    const dir = await mkdtemp(join(tmpdir(), 'astra-handoff-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const installDir = join(dir, "Apps & Tools (x64)", "AstraShell 更新's")
    await mkdir(installDir, { recursive: true })
    const setup = join(dir, 'Fake Setup.exe')
    const exe = join(installDir, 'AstraShell.exe')
    // A GUI process observes the raw Windows command line without installing anything.
    await writeFile(join(dir, 'marker.cs'), [
      'using System;',
      'using System.IO;',
      'class Marker { static void Main() {',
      ' var home = AppDomain.CurrentDomain.BaseDirectory;',
      ' var name = Path.GetFileNameWithoutExtension(Environment.GetCommandLineArgs()[0]);',
      ' File.AppendAllText(Path.Combine(home, name + ".txt"), Environment.CommandLine + Environment.NewLine);',
      '} }',
    ].join('\n'))
    const compiler = join(process.env.SystemRoot!, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
    execFileSync(compiler, ['/nologo', '/target:winexe', '/out:' + setup, join(dir, 'marker.cs')], { windowsHide: true })

    const plan = { exe, version, args: ['/S', '/D=' + installDir] as const, sha256: createHash('sha256').update(await readFile(setup)).digest('hex') }
    return { dir, installDir, setup, exe, plan }
  }

  test('Windows sends the exact raw NSIS command line only after a committed shutdown', async t => {
    const { dir, installDir, setup, plan } = await fixture(t)
    const setupLog = join(dir, 'Fake Setup.txt')
    const cancelled = prepareSilentInstall(setup, plan)
    cancelled.cancel()
    await cancelled.commit()
    await assert.rejects(readFile(setupLog), { code: 'ENOENT' })
    const shutdown = prepareSilentInstall(setup, plan)
    await shutdown.commit()
    await shutdown.commit()
    for (let i = 0; i < 100 && !(await readdir(dir)).includes('Fake Setup.txt'); i++) await delay(100)
    const args = (await readFile(setupLog, 'utf8')).trim().replace(/^"[^"]+" /, '')
    assert.equal(args, '/S /D=' + installDir)
  })

  // Exercise the real callbacks on machines with the release toolchain.
  const nsis = join(process.env['ProgramFiles(x86)']!, 'NSIS', 'makensis.exe')
  if (existsSync(nsis)) test('NSIS waits for parent exit, replaces the old file in place and restarts once', async t => {
    const { dir, installDir, exe, plan, setup: marker } = await fixture(t)
    const setup = join(dir, 'In App Setup.exe')
    const setupLog = join(dir, 'Fake Setup.txt')
    await writeFile(exe, 'previous version')
    const restartLog = join(installDir, 'AstraShell.txt')
    const script = join(dir, 'isolated.nsi')
    await writeFile(script, [
      'Unicode true', 'RequestExecutionLevel user', 'Name "Fixture"', 'OutFile "In App Setup.exe"',
      '!define APP_VERSION "0.3.4"', '!include "MUI2.nsh"',
      '!insertmacro MUI_PAGE_DIRECTORY', '!insertmacro MUI_PAGE_INSTFILES',
      '!insertmacro MUI_LANGUAGE "SimpChinese"', '!insertmacro MUI_LANGUAGE "English"',
      '!include "' + resolve('scripts/in-app-update.nsh') + '"',
      'Section', '  IfSilent +2', '  Abort', '  SetOutPath "$INSTDIR"',
      '  File /oname=AstraShell.exe "Fake Setup.exe"',
      '  FileOpen $0 "$EXEDIR\\Fake Setup.txt" w', '  FileWriteUTF16LE $0 "$INSTDIR"', '  FileClose $0',
      'SectionEnd',
    ].join('\n'))
    execFileSync(nsis, ['/V2', script], { windowsHide: true })
    plan.sha256 = createHash('sha256').update(await readFile(setup)).digest('hex')
    const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', [
      "import { prepareSilentInstall } from './electron/update-install.ts'",
      'const handoff = await prepareSilentInstall(...JSON.parse(process.argv[1]))',
      'await handoff.commit()',
      'process.stdout.write("committed")',
      'process.stdin.resume()',
    ].join('\n'), JSON.stringify([setup, plan])], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
    const exited = once(child, 'exit')
    try {
      const signal = await Promise.race([once(child.stdout, 'data'), exited])
      assert.equal(String(signal[0]), 'committed')
      await delay(250)
      assert.equal(await readFile(exe, 'utf8'), 'previous version')
      await assert.rejects(readFile(setupLog), { code: 'ENOENT' })
    } finally {
      child.stdin.end()
    }
    assert.equal((await exited)[0], 0)
    for (let i = 0; i < 100 && !(await readdir(installDir)).includes('AstraShell.txt'); i++) await delay(100)
    assert.equal(await readFile(setupLog, 'utf16le'), installDir)
    assert.deepEqual(await readFile(exe), await readFile(marker))
    assert.equal((await readFile(restartLog, 'utf8')).trim(), '"' + exe + '"')

    // An ordinary silent installation has no parent marker and must not launch the app.
    const separate = join(dir, 'Ordinary setup')
    const ordinary = spawn(setup, ['/S', '/D=' + separate], {
      argv0: '"' + setup + '"', windowsVerbatimArguments: true, windowsHide: true,
    })
    assert.equal((await once(ordinary, 'exit'))[0], 0)
    assert.deepEqual(await readdir(separate), ['AstraShell.exe'])
  })
}
