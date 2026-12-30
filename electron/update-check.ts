import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve, win32 } from 'node:path'
import type { ProvenanceVerifyResult, VerifyReleaseProvenanceOptions } from './update-provenance'
import {
  isAllowedReleaseRedirectUrl,
  isGitHubReleaseDownloadUrl,
  normalizeReleaseVersion,
  noticeFromRelease,
  parseSha256Sums,
  RELEASES_LATEST_URL,
  shouldSkipNetwork,
  UPDATE_CHECK_TIMEOUT_MS,
  updateCheckDisabled,
  type DownloadedUpdate,
  type ReleaseNotice,
  type UpdateCheckResult,
  type UpdateCheckState,
  type UpdateDownloadProgress,
  type UpdateInstallResult,
} from '../src/core/update-check'

const MAX_CHECKSUMS_BYTES = 64 * 1024
const MAX_INSTALLER_BYTES = 512 * 1024 * 1024
const MAX_REDIRECTS = 5
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000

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

export async function checkForReleaseUpdateManual(options: {
  currentVersion: string
  stateFile: string
  now?: number
  fetchFn?: typeof fetch
  timeoutMs?: number
}): Promise<UpdateCheckResult> {
  const now = options.now ?? Date.now()
  const state = await readUpdateState(options.stateFile)
  const next: UpdateCheckState = { ...state, lastAttemptAt: now }
  try {
    const payload = await fetchLatestRelease(options.fetchFn, options.timeoutMs ?? 8000)
    if (!payload) {
      await writeUpdateState(options.stateFile, next)
      return {
        currentVersion: options.currentVersion,
        checkedAt: now,
        upToDate: false,
        error: '无法从 GitHub Releases 获取版本信息',
      }
    }
    const notice = noticeFromRelease(payload, options.currentVersion)
    next.lastSuccessAt = now
    next.latest = notice
    await writeUpdateState(options.stateFile, next)
    return {
      currentVersion: options.currentVersion,
      checkedAt: now,
      latest: notice,
      upToDate: !notice,
    }
  } catch (err) {
    await writeUpdateState(options.stateFile, next)
    return {
      currentVersion: options.currentVersion,
      checkedAt: now,
      upToDate: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

async function fetchReleaseAssetWithAllowlist(
  initialUrl: string,
  fetchFn: typeof fetch,
  signal: AbortSignal,
): Promise<Response> {
  if (!isGitHubReleaseDownloadUrl(initialUrl)) {
    throw new Error('拒绝下载非官方 GitHub Releases 链接')
  }
  let current = initialUrl
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetchFn(current, {
      method: 'GET',
      redirect: 'manual',
      signal,
      headers: { 'User-Agent': 'AstraShell-manual-update' },
    })
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location) throw new Error('下载重定向缺少目标地址')
      const resolved = new URL(location, current).href
      if (!isAllowedReleaseRedirectUrl(resolved)) {
        throw new Error('下载重定向目标不在允许的 GitHub 发行域名白名单内')
      }
      current = resolved
      continue
    }
    if (!res.ok) {
      throw new Error(`下载发行资产失败（HTTP ${res.status}）`)
    }
    return res
  }
  throw new Error('下载重定向次数过多')
}

export async function verifyStagedInstaller(filePath: string, sha256: string): Promise<void> {
  const hash = createHash('sha256')
  try {
    for await (const chunk of createReadStream(filePath)) hash.update(chunk)
    if (hash.digest('hex') === sha256) return
  } catch {
    // A missing or unreadable installer must be invalidated just like a digest mismatch.
  }
  try {
    await rm(filePath, { force: true })
  } catch {
    throw new Error('[UPDATE_UNVERIFIED] SHA-256 复核失败，无法清理安装包，已拒绝安装')
  }
  throw new Error('[UPDATE_UNVERIFIED] 安装前复核 SHA-256 失败，已拒绝安装')
}

interface VerifiedEntry {
  version: string
  filePath: string
  fileName: string
  sha256: string
  sizeBytes: number
  releaseUrl: string
  provenanceVerified: true
  signerWorkflow: string
  issuer: string
}

export type ProvenanceVerifierFn = (
  options: VerifyReleaseProvenanceOptions,
) => Promise<ProvenanceVerifyResult>

async function defaultVerifyProvenance(
  options: VerifyReleaseProvenanceOptions,
): Promise<ProvenanceVerifyResult> {
  // Lazy-load the Sigstore verifier chunk only when a user manually downloads an update (0 ms startup cost).
  const isCjsBundle = typeof __filename === 'string' && __filename.endsWith('.cjs')
  if (isCjsBundle) {
    const req = createRequire(__filename)
    const sibling = './update-provenance.cjs'
    const mod = req(sibling) as typeof import('./update-provenance')
    return mod.verifyReleaseProvenance(options)
  }
  const modPath = './update-provenance.ts'
  const mod = await import(modPath) as typeof import('./update-provenance')
  return mod.verifyReleaseProvenance(options)
}

export interface SilentInstallPlan {
  exe: string
  args: readonly ['/S', string]
  sha256: string
  version: string
}

type LaunchInstaller = (filePath: string, plan: SilentInstallPlan) => Promise<void>

export class UpdateInstallerManager {
  private readonly releases = new Map<string, ReleaseNotice>()
  private readonly verified = new Map<string, VerifiedEntry>()
  private activeController: AbortController | null = null
  private readonly updatesDir: string
  private readonly tufCacheDir: string
  private readonly fetchFn: typeof fetch
  private readonly verifyProvenance: ProvenanceVerifierFn
  private readonly launchInstaller: LaunchInstaller
  private readonly execPath: string
  private installing = false

  constructor(options: {
    updatesDir: string
    tufCacheDir?: string
    fetchFn?: typeof fetch
    verifyProvenance?: ProvenanceVerifierFn
    launchInstaller: LaunchInstaller
    execPath?: string
  }) {
    this.updatesDir = resolve(options.updatesDir)
    this.tufCacheDir = resolve(options.tufCacheDir ?? join(this.updatesDir, 'sigstore-tuf-cache'))
    this.fetchFn = options.fetchFn ?? fetch
    this.verifyProvenance = options.verifyProvenance ?? defaultVerifyProvenance
    this.launchInstaller = options.launchInstaller
    this.execPath = options.execPath ?? process.execPath
  }

  rememberRelease(notice: ReleaseNotice | null | undefined) {
    if (!notice) return
    const version = normalizeReleaseVersion(notice.version)
    if (!version) return
    this.releases.set(version, notice)
  }

  cancelDownload(): boolean {
    if (!this.activeController) return false
    this.activeController.abort()
    return true
  }

  getVerifiedPath(versionArg: string): string | undefined {
    const version = normalizeReleaseVersion(versionArg)
    if (!version) return undefined
    return this.verified.get(version)?.filePath
  }

  async downloadUpdate(
    versionArg: string,
    onProgress?: (progress: UpdateDownloadProgress) => void,
  ): Promise<DownloadedUpdate> {
    const version = normalizeReleaseVersion(versionArg)
    if (!version) throw new Error('更新版本号无效')
    const notice = this.releases.get(version)
    if (!notice) throw new Error('请先检查更新以获取该版本的官方发行信息')
    if (!notice.installer || !notice.checksums) {
      throw new Error('该发行版缺少 Windows 安装包或 SHA256SUMS.txt，请前往 GitHub Releases 页面手动下载')
    }
    const expectedName = `AstraShell-${version}-Setup.exe`
    if (notice.installer.name !== expectedName || notice.checksums.name !== 'SHA256SUMS.txt') {
      throw new Error('发行资产文件名不符合预期格式')
    }
    if (this.installing) throw new Error('[UPDATE_BUSY] 正在准备安装更新')
    if (this.activeController) {
      throw new Error('已有正在进行的更新下载，请先完成或取消')
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)
    this.activeController = controller
    const stageDir = join(this.updatesDir, 'v' + version)
    const partPath = join(stageDir, expectedName + '.part')
    const finalPath = join(stageDir, expectedName)

    const emit = (progress: UpdateDownloadProgress) => {
      try { onProgress?.(progress) } catch { /* ignore listener errors */ }
    }

    try {
      // A failed re-download must not leave an older file eligible for installation.
      this.verified.delete(version)
      await rm(finalPath, { force: true })
      emit({ version, phase: 'checksums', downloadedBytes: 0, fileName: expectedName })
      const sumsRes = await fetchReleaseAssetWithAllowlist(notice.checksums.url, this.fetchFn, controller.signal)
      const sumsBuf = Buffer.from(await sumsRes.arrayBuffer())
      if (sumsBuf.length === 0 || sumsBuf.length > MAX_CHECKSUMS_BYTES) {
        throw new Error('SHA256SUMS.txt 大小异常，已中止下载')
      }
      const sums = parseSha256Sums(sumsBuf.toString('utf8'))
      const expectedSha256 = sums[expectedName]
      if (!expectedSha256) {
        throw new Error(`SHA256SUMS.txt 中未找到 ${expectedName} 的校验值，已中止下载`)
      }

      await mkdir(stageDir, { recursive: true, mode: 0o700 })
      const binRes = await fetchReleaseAssetWithAllowlist(notice.installer.url, this.fetchFn, controller.signal)
      const totalHeader = Number(binRes.headers.get('content-length') || 0)
      const totalBytes = Number.isFinite(totalHeader) && totalHeader > 0
        ? totalHeader
        : notice.installer.size
      if (totalBytes && totalBytes > MAX_INSTALLER_BYTES) {
        throw new Error('安装包体积超出安全上限，已中止下载')
      }

      const hash = createHash('sha256')
      let downloadedBytes = 0
      const out = createWriteStream(partPath, { mode: 0o600 })
      try {
        if (binRes.body) {
          const reader = binRes.body.getReader()
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            const chunk = Buffer.from(value)
            downloadedBytes += chunk.length
            if (downloadedBytes > MAX_INSTALLER_BYTES) {
              throw new Error('安装包体积超出安全上限，已中止下载')
            }
            hash.update(chunk)
            await new Promise<void>((resolveWrite, rejectWrite) => {
              out.write(chunk, err => err ? rejectWrite(err) : resolveWrite())
            })
            emit({ version, phase: 'downloading', downloadedBytes, totalBytes, fileName: expectedName })
          }
        } else {
          const buf = Buffer.from(await binRes.arrayBuffer())
          if (buf.length > MAX_INSTALLER_BYTES) {
            throw new Error('安装包体积超出安全上限，已中止下载')
          }
          downloadedBytes = buf.length
          hash.update(buf)
          await new Promise<void>((resolveWrite, rejectWrite) => {
            out.write(buf, err => err ? rejectWrite(err) : resolveWrite())
          })
          emit({ version, phase: 'downloading', downloadedBytes, totalBytes: totalBytes ?? downloadedBytes, fileName: expectedName })
        }
        await new Promise<void>((resolveEnd, rejectEnd) => {
          out.end((err?: Error | null) => err ? rejectEnd(err) : resolveEnd())
        })
      } catch (err) {
        out.destroy()
        await rm(partPath, { force: true }).catch(() => {})
        throw err
      }

      emit({ version, phase: 'verifying', downloadedBytes, totalBytes: downloadedBytes, fileName: expectedName })
      const actualSha256 = hash.digest('hex').toLowerCase()
      if (actualSha256 !== expectedSha256) {
        await rm(partPath, { force: true }).catch(() => {})
        throw new Error('下载文件 SHA-256 校验失败，已删除临时文件并拒绝安装')
      }

      // Layer 1 (mandatory, fail-closed): cryptographically verify GitHub Sigstore build provenance.
      emit({ version, phase: 'provenance', downloadedBytes, totalBytes: downloadedBytes, sha256: actualSha256, fileName: expectedName })
      const provenance = await this.verifyProvenance({
        version,
        fileName: expectedName,
        sha256: actualSha256,
        tufCacheDir: this.tufCacheDir,
        fetchFn: this.fetchFn,
        signal: controller.signal,
      })

      if (provenance.verified !== true || provenance.sha256 !== actualSha256 || provenance.fileName !== expectedName) {
        throw new Error('构建溯源证明与安装包不一致，已拒绝安装')
      }
      controller.signal.throwIfAborted()
      await rename(partPath, finalPath)
      const info = await stat(finalPath)
      const entry: VerifiedEntry = {
        version,
        filePath: finalPath,
        fileName: expectedName,
        sha256: actualSha256,
        sizeBytes: info.size,
        releaseUrl: notice.url,
        provenanceVerified: true,
        signerWorkflow: provenance.signerWorkflow,
        issuer: provenance.issuer,
      }
      this.verified.set(version, entry)
      emit({
        version,
        phase: 'ready',
        downloadedBytes: info.size,
        totalBytes: info.size,
        sha256: actualSha256,
        fileName: expectedName,
      })
      return {
        version,
        fileName: expectedName,
        sha256: actualSha256,
        sizeBytes: info.size,
        releaseUrl: notice.url,
        verified: true,
        provenanceVerified: true,
        signerWorkflow: provenance.signerWorkflow,
        issuer: provenance.issuer,
      }
    } catch (err) {
      await rm(partPath, { force: true }).catch(() => {})
      const aborted = controller.signal.aborted
      emit({
        version,
        phase: aborted ? 'cancelled' : 'error',
        downloadedBytes: 0,
        fileName: expectedName,
        message: aborted ? '已取消更新下载' : (err instanceof Error ? err.message : String(err)),
      })
      if (aborted) throw new Error('已取消更新下载')
      throw err
    } finally {
      clearTimeout(timer)
      if (this.activeController === controller) this.activeController = null
    }
  }

  async installUpdate(versionArg: string): Promise<UpdateInstallResult> {
    if (this.activeController || this.installing) throw new Error('[UPDATE_BUSY]')
    const version = normalizeReleaseVersion(versionArg)
    if (!version) throw new Error('更新版本号无效')
    const entry = this.verified.get(version)
    if (!entry || !entry.provenanceVerified) {
      throw new Error('[UPDATE_UNVERIFIED] 尚未下载并完成 SHA-256 与构建溯源校验，请先手动下载')
    }
    this.installing = true
    try {
      try {
        await verifyStagedInstaller(entry.filePath, entry.sha256)
      } catch (error) {
        this.verified.delete(version)
        throw error
      }
      await this.launchInstaller(entry.filePath, {
        exe: this.execPath,
        args: ['/S', '/D=' + win32.dirname(this.execPath)],
        sha256: entry.sha256,
        version,
      })
      return { launched: true, mode: 'silent', version, fileName: entry.fileName, sha256: entry.sha256 }
    } finally {
      this.installing = false
    }
  }
}
