import { readFile, writeFile } from 'node:fs/promises'
import {
  RELEASES_LATEST_URL, UPDATE_CHECK_TIMEOUT_MS, noticeFromRelease, shouldSkipNetwork,
  updateCheckDisabled, type ReleaseNotice, type UpdateCheckState,
} from '../src/core/update-check'

export async function readUpdateState(file: string): Promise<UpdateCheckState> {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as UpdateCheckState
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

async function writeUpdateState(file: string, state: UpdateCheckState) {
  try { await writeFile(file, JSON.stringify(state), { mode: 0o600 }) }
  catch { /* A missing cache must never block startup. */ }
}

export async function fetchLatestRelease(fetchFn: typeof fetch = fetch, timeoutMs = UPDATE_CHECK_TIMEOUT_MS): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchFn(RELEASES_LATEST_URL, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'AstraShell-update-check',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    })
    if (!response.ok) return
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

export async function checkForReleaseUpdate(options: {
  currentVersion: string
  stateFile: string
  env?: NodeJS.ProcessEnv
  argv?: readonly string[]
  now?: number
  fetchFn?: typeof fetch
}): Promise<ReleaseNotice | null> {
  if (updateCheckDisabled(options.env, options.argv)) return null
  const now = options.now ?? Date.now()
  const state = await readUpdateState(options.stateFile)
  if (shouldSkipNetwork(state, now)) {
    const cached = state.latest
    return cached && noticeFromRelease({ tag_name: cached.version, html_url: cached.url }, options.currentVersion) ? cached : null
  }
  const next: UpdateCheckState = { ...state, lastAttemptAt: now }
  try {
    const payload = await fetchLatestRelease(options.fetchFn)
    const notice = noticeFromRelease(payload, options.currentVersion)
    next.lastSuccessAt = now
    next.latest = notice
    await writeUpdateState(options.stateFile, next)
    return notice ?? null
  } catch {
    await writeUpdateState(options.stateFile, next)
    return null
  }
}
