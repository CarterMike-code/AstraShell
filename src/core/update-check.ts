export const RELEASES_LATEST_URL = 'https://api.github.com/repos/CarterMike-code/AstraShell/releases/latest'
export const RELEASES_PAGE_URL = 'https://github.com/CarterMike-code/AstraShell/releases'
export const RELEASES_DOWNLOAD_PREFIX = 'https://github.com/CarterMike-code/AstraShell/releases/download/'
export const UPDATE_CHECK_TIMEOUT_MS = 4000
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
])

export interface ReleaseAssetInfo {
  name: string
  url: string
  size?: number
}

export interface ReleaseNotice {
  version: string
  url: string
  installer?: ReleaseAssetInfo
  portable?: ReleaseAssetInfo
  checksums?: ReleaseAssetInfo
  sbom?: ReleaseAssetInfo
  runtimeDeps?: ReleaseAssetInfo
}

export interface UpdateCheckResult {
  currentVersion: string
  checkedAt: number
  latest?: ReleaseNotice
  upToDate: boolean
  error?: string
}

export interface UpdateDownloadProgress {
  version: string
  phase: 'checksums' | 'downloading' | 'verifying' | 'provenance' | 'ready' | 'error' | 'cancelled'
  downloadedBytes: number
  totalBytes?: number
  sha256?: string
  fileName?: string
  message?: string
}

export interface DownloadedUpdate {
  version: string
  fileName: string
  sha256: string
  sizeBytes: number
  releaseUrl: string
  verified: true
  provenanceVerified: true
  signerWorkflow: string
  issuer: string
}

export interface UpdateInstallResult {
  launched: true
  mode?: 'silent'
  version: string
  fileName: string
  sha256: string
}

export function installErrorKey(error: unknown) {
  const message = String(error)
  if (message.includes('[UPDATE_UNVERIFIED]')) return 'update.unverified'
  if (message.includes('[UPDATE_BUSY]')) return 'update.busy'
  if (message.includes('[UPDATE_CANCELLED]')) return 'update.cancelled'
  return 'update.prepareFailed'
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

export function isGitHubReleaseDownloadUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false
  try {
    const url = new URL(rawUrl)
    return url.protocol === 'https:'
      && url.hostname === 'github.com'
      && url.href.startsWith(RELEASES_DOWNLOAD_PREFIX)
  } catch {
    return false
  }
}

export function isAllowedReleaseRedirectUrl(rawUrl: unknown): boolean {
  if (typeof rawUrl !== 'string') return false
  try {
    const url = new URL(rawUrl)
    return url.protocol === 'https:' && ALLOWED_DOWNLOAD_HOSTS.has(url.hostname.toLowerCase())
  } catch {
    return false
  }
}

export function parseSha256Sums(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([0-9a-fA-F]{64})\s+\*?([^\r\n]+?)\s*$/.exec(line)
    if (match) out[match[2]] = match[1].toLowerCase()
  }
  return out
}

function extractReleaseAssets(assets: unknown, version: string): Partial<Pick<ReleaseNotice, 'installer' | 'portable' | 'checksums' | 'sbom' | 'runtimeDeps'>> {
  if (!Array.isArray(assets)) return {}
  const wanted: Record<string, keyof Pick<ReleaseNotice, 'installer' | 'portable' | 'checksums' | 'sbom' | 'runtimeDeps'>> = {
    [`AstraShell-${version}-Setup.exe`]: 'installer',
    [`AstraShell-${version}-Windows-x64.zip`]: 'portable',
    'SHA256SUMS.txt': 'checksums',
    [`AstraShell-${version}-SBOM.cdx.json`]: 'sbom',
    [`AstraShell-${version}-runtime-dependencies.json`]: 'runtimeDeps',
  }
  const found: Partial<Pick<ReleaseNotice, 'installer' | 'portable' | 'checksums' | 'sbom' | 'runtimeDeps'>> = {}
  for (const item of assets) {
    if (!item || typeof item !== 'object') continue
    const rec = item as { name?: unknown; browser_download_url?: unknown; size?: unknown }
    if (typeof rec.name !== 'string') continue
    const key = wanted[rec.name]
    if (!key || !isGitHubReleaseDownloadUrl(rec.browser_download_url)) continue
    found[key] = {
      name: rec.name,
      url: rec.browser_download_url as string,
      ...(typeof rec.size === 'number' && Number.isFinite(rec.size) && rec.size > 0 ? { size: rec.size } : {}),
    }
  }
  return found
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
  const record = payload as {
    tag_name?: unknown
    html_url?: unknown
    draft?: unknown
    prerelease?: unknown
    assets?: unknown
  }
  if (record.draft === true || record.prerelease === true) return
  const version = normalizeReleaseVersion(record.tag_name)
  if (!version || !isNewerVersion(version, currentVersion)) return
  const extra = extractReleaseAssets(record.assets, version)
  return { version, url: releasePageUrl(record.html_url, version), ...extra }
}

export function dismissedVersion(stored: unknown): string | undefined {
  return normalizeReleaseVersion(stored)
}

export function shouldShowNotice(notice: ReleaseNotice | undefined, dismissed: unknown): notice is ReleaseNotice {
  if (!notice) return false
  const skipped = dismissedVersion(dismissed)
  return !skipped || isNewerVersion(notice.version, skipped)
}
