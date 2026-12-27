export const RELEASES_LATEST_URL = 'https://api.github.com/repos/CarterMike-code/AstraShell/releases/latest'
export const RELEASES_PAGE_URL = 'https://github.com/CarterMike-code/AstraShell/releases'
export const UPDATE_CHECK_TIMEOUT_MS = 4000
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

export interface ReleaseNotice {
  version: string
  url: string
}

export interface UpdateCheckState {
  lastAttemptAt?: number
  lastSuccessAt?: number
  latest?: ReleaseNotice
}

const SEMVER = /^(?:v)?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/

export function parseSemver(input: unknown): [number, number, number] | undefined {
  if (typeof input !== 'string') return
  const match = SEMVER.exec(input.trim())
  if (!match) return
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])] as [number, number, number]
  if (parts.some(n => !Number.isSafeInteger(n) || n < 0)) return
  return parts
}

export function compareSemver(left: unknown, right: unknown): number | undefined {
  const a = parseSemver(left)
  const b = parseSemver(right)
  if (!a || !b) return
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return 0
}

export function isNewerVersion(latest: unknown, current: unknown): boolean {
  return compareSemver(latest, current) === 1
}

export function normalizeReleaseVersion(input: unknown): string | undefined {
  const parts = parseSemver(input)
  return parts ? parts.join('.') : undefined
}

export function releasePageUrl(htmlUrl: unknown, version: string): string {
  if (typeof htmlUrl === 'string') {
    try {
      const url = new URL(htmlUrl)
      if (url.protocol === 'https:' && url.hostname === 'github.com' &&
          url.pathname.startsWith('/CarterMike-code/AstraShell/releases')) {
        return url.href
      }
    } catch { /* fall through to the public releases page */ }
  }
  return RELEASES_PAGE_URL + '/tag/v' + version
}

export function updateCheckDisabled(env: NodeJS.ProcessEnv = process.env, argv: readonly string[] = process.argv): boolean {
  if (env.CI || env.NODE_ENV === 'test' || env.PLAYWRIGHT_TEST || env.ASTRA_DISABLE_UPDATE_CHECK) return true
  if (env.TEST_SSH || env.ELECTRON_RUN_AS_NODE) return true
  return argv.some(arg => /(?:playwright|headless\.cjs|desktop\.mjs)/i.test(arg))
}

export function shouldSkipNetwork(state: UpdateCheckState | undefined, now = Date.now()): boolean {
  const last = state?.lastAttemptAt
  return typeof last === 'number' && Number.isFinite(last) && now - last >= 0 && now - last < UPDATE_CHECK_INTERVAL_MS
}

export function noticeFromRelease(payload: unknown, currentVersion: string): ReleaseNotice | undefined {
  if (!payload || typeof payload !== 'object') return
  const record = payload as { tag_name?: unknown; html_url?: unknown; draft?: unknown; prerelease?: unknown }
  if (record.draft === true || record.prerelease === true) return
  const version = normalizeReleaseVersion(record.tag_name)
  if (!version || !isNewerVersion(version, currentVersion)) return
  return { version, url: releasePageUrl(record.html_url, version) }
}

export function dismissedVersion(stored: unknown): string | undefined {
  return normalizeReleaseVersion(stored)
}

export function shouldShowNotice(notice: ReleaseNotice | undefined, dismissed: unknown): notice is ReleaseNotice {
  if (!notice) return false
  const skipped = dismissedVersion(dismissed)
  return !skipped || isNewerVersion(notice.version, skipped)
}
