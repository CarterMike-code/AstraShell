import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  compareSemver, isNewerVersion, noticeFromRelease, parseSemver, releasePageUrl,
  shouldShowNotice, updateCheckDisabled,
} from '../src/core/update-check.ts'
import { checkForReleaseUpdate, fetchLatestRelease } from '../electron/update-check.ts'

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
