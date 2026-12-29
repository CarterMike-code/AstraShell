import { bundleFromJSON } from '@sigstore/bundle'
import { getTrustedRoot } from '@sigstore/tuf'
import { toSignedEntity, toTrustMaterial, Verifier, type VerifierOptions } from '@sigstore/verify'
import type { TrustedRoot } from '@sigstore/protobuf-specs'

export const ATTESTATIONS_API_PREFIX = 'https://api.github.com/repos/CarterMike-code/AstraShell/attestations/sha256:'
export const EXPECTED_OIDC_ISSUER = 'https://token.actions.githubusercontent.com'
export const EXPECTED_WORKFLOW_URL = 'https://github.com/CarterMike-code/AstraShell/.github/workflows/release-windows.yml'
export const SLSA_PROVENANCE_PREDICATE_TYPE = 'https://slsa.dev/provenance/v1'
export const IN_TOTO_STATEMENT_TYPE = 'https://in-toto.io/Statement/v1'

const MAX_ATTESTATION_RESPONSE_BYTES = 2 * 1024 * 1024
const ATTESTATION_TIMEOUT_MS = 15_000
const SHA256_HEX = /^[0-9a-f]{64}$/i
const SEMVER = /^\d+\.\d+\.\d+$/

export interface ProvenanceVerifyResult {
  verified: true
  sha256: string
  fileName: string
  signerWorkflow: string
  issuer: string
  predicateType: string
}

export interface VerifyBundleOptions {
  bundle: unknown
  expectedSha256: string
  expectedFileName: string
  expectedSan: string
  expectedIssuer?: string
  trustedRoot: TrustedRoot
  verifierOptions?: VerifierOptions
}

export interface VerifyReleaseProvenanceOptions {
  version: string
  fileName: string
  sha256: string
  tufCacheDir: string
  fetchFn?: typeof fetch
  signal?: AbortSignal
  trustedRoot?: TrustedRoot
  expectedSan?: string
  expectedIssuer?: string
  verifierOptions?: VerifierOptions
}

export function expectedReleaseSignerSan(version: string): string {
  if (!SEMVER.test(version)) throw new Error('更新版本号格式无效')
  return `${EXPECTED_WORKFLOW_URL}@refs/tags/v${version}`
}

function parseInTotoStatement(bundle: ReturnType<typeof bundleFromJSON>): {
  _type?: unknown
  predicateType?: unknown
  subject?: unknown
} {
  if (bundle.content.$case !== 'dsseEnvelope') {
    throw new Error('Sigstore 证明格式无效（缺少 DSSE 信封）')
  }
  const envelope = bundle.content.dsseEnvelope
  const rawPayload = Buffer.isBuffer(envelope.payload)
    ? envelope.payload.toString('utf8')
    : Buffer.from(envelope.payload).toString('utf8')
  const parsed = JSON.parse(rawPayload) as {
    _type?: unknown
    predicateType?: unknown
    subject?: unknown
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('in-toto 声明载荷无效')
  }
  return parsed
}

export function verifySigstoreBundle(options: VerifyBundleOptions): ProvenanceVerifyResult {
  const expectedSha = options.expectedSha256.toLowerCase()
  if (!SHA256_HEX.test(expectedSha)) {
    throw new Error('待验证文件的 SHA-256 摘要无效')
  }
  const expectedIssuer = options.expectedIssuer ?? EXPECTED_OIDC_ISSUER
  const parsedBundle = bundleFromJSON(options.bundle)
  const trustMaterial = toTrustMaterial(options.trustedRoot)
  const verifier = new Verifier(
    trustMaterial,
    options.verifierOptions ?? { ctlogThreshold: 1, tlogThreshold: 1, timestampThreshold: 1 },
  )
  const entity = toSignedEntity(parsedBundle)

  // Cryptographically verify Fulcio cert chain, transparency log proofs, DSSE signature,
  // certificate SAN workflow identity, and GitHub Actions OIDC issuer extension.
  const signer = verifier.verify(entity, {
    subjectAlternativeName: options.expectedSan,
    extensions: { issuer: expectedIssuer },
  })

  const statement = parseInTotoStatement(parsedBundle)
  if (statement._type !== IN_TOTO_STATEMENT_TYPE) {
    throw new Error('证明声明类型不受支持')
  }
  if (statement.predicateType !== SLSA_PROVENANCE_PREDICATE_TYPE) {
    throw new Error(`证明 predicateType 不匹配（期望 ${SLSA_PROVENANCE_PREDICATE_TYPE}）`)
  }
  if (!Array.isArray(statement.subject) || statement.subject.length === 0) {
    throw new Error('证明缺少 subject 列表')
  }
  const matched = statement.subject.some(item => {
    if (!item || typeof item !== 'object') return false
    const rec = item as { name?: unknown; digest?: unknown }
    if (typeof rec.name !== 'string' || rec.name !== options.expectedFileName) return false
    if (!rec.digest || typeof rec.digest !== 'object') return false
    const sha = (rec.digest as { sha256?: unknown }).sha256
    return typeof sha === 'string' && sha.toLowerCase() === expectedSha
  })
  if (!matched) {
    throw new Error(`构建溯源证明中的 subject 摘要与下载文件 ${options.expectedFileName} 不一致`)
  }

  return {
    verified: true,
    sha256: expectedSha,
    fileName: options.expectedFileName,
    signerWorkflow: signer.identity?.subjectAlternativeName ?? options.expectedSan,
    issuer: expectedIssuer,
    predicateType: SLSA_PROVENANCE_PREDICATE_TYPE,
  }
}

async function fetchAttestationBundles(
  sha256: string,
  fetchFn: typeof fetch,
  parentSignal?: AbortSignal,
): Promise<unknown[]> {
  const url = `${ATTESTATIONS_API_PREFIX}${sha256.toLowerCase()}`
  const controller = new AbortController()
  const onParentAbort = () => controller.abort()
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort()
    else parentSignal.addEventListener('abort', onParentAbort, { once: true })
  }
  const timer = setTimeout(() => controller.abort(), ATTESTATION_TIMEOUT_MS)
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'AstraShell-update-provenance',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    })
    if (res.status === 404) {
      throw new Error('未找到该安装包的 GitHub 构建溯源证明（attestation bundle），已拒绝安装')
    }
    if (!res.ok) {
      throw new Error(`获取 GitHub 构建溯源证明失败（HTTP ${res.status}），已拒绝安装`)
    }
    const rawBuf = Buffer.from(await res.arrayBuffer())
    if (rawBuf.length === 0 || rawBuf.length > MAX_ATTESTATION_RESPONSE_BYTES) {
      throw new Error('GitHub 构建溯源证明响应大小异常，已拒绝安装')
    }
    const json = JSON.parse(rawBuf.toString('utf8')) as { attestations?: unknown }
    if (!json || !Array.isArray(json.attestations) || json.attestations.length === 0) {
      throw new Error('该安装包缺少 GitHub 构建溯源证明（attestations 为空），已拒绝安装')
    }
    const bundles: unknown[] = []
    for (const entry of json.attestations) {
      if (entry && typeof entry === 'object' && 'bundle' in entry) {
        bundles.push((entry as { bundle: unknown }).bundle)
      }
    }
    if (bundles.length === 0) {
      throw new Error('GitHub 构建溯源响应中未包含有效的 Sigstore bundle，已拒绝安装')
    }
    return bundles
  } finally {
    clearTimeout(timer)
    if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort)
  }
}

function peekPredicateType(rawBundle: unknown): string | undefined {
  try {
    const parsed = bundleFromJSON(rawBundle)
    const stmt = parseInTotoStatement(parsed)
    return typeof stmt.predicateType === 'string' ? stmt.predicateType : undefined
  } catch {
    return undefined
  }
}

async function loadSigstoreTrustedRoot(tufCacheDir: string): Promise<TrustedRoot> {
  try {
    return await getTrustedRoot({ cachePath: tufCacheDir, timeout: 8000, retry: 1 })
  } catch {
    // Fall back to the signed embedded Sigstore Public Good TUF seed if the TUF CDN is unreachable;
    // full Fulcio + CT log + Rekor + DSSE cryptographic verification still runs with zero weakening.
    return await getTrustedRoot({ cachePath: tufCacheDir, forceCache: true })
  }
}

export async function verifyReleaseProvenance(
  options: VerifyReleaseProvenanceOptions,
): Promise<ProvenanceVerifyResult> {
  const sha = options.sha256.toLowerCase()
  if (!SHA256_HEX.test(sha)) {
    throw new Error('下载文件的 SHA-256 摘要无效，已拒绝安装')
  }
  const expectedSan = options.expectedSan ?? expectedReleaseSignerSan(options.version)
  const expectedIssuer = options.expectedIssuer ?? EXPECTED_OIDC_ISSUER
  const fetchFn = options.fetchFn ?? fetch

  const bundles = await fetchAttestationBundles(sha, fetchFn, options.signal)
  const trustedRoot = options.trustedRoot ?? await loadSigstoreTrustedRoot(options.tufCacheDir)

  // Prioritize SLSA build provenance bundles (skip CycloneDX SBOM attestations on the same digest).
  const slsaBundles = bundles.filter(b => peekPredicateType(b) === SLSA_PROVENANCE_PREDICATE_TYPE)
  const candidates = slsaBundles.length > 0 ? slsaBundles : bundles

  let lastError: unknown
  for (const bundle of candidates) {
    try {
      return verifySigstoreBundle({
        bundle,
        expectedSha256: sha,
        expectedFileName: options.fileName,
        expectedSan,
        expectedIssuer,
        trustedRoot,
        verifierOptions: options.verifierOptions,
      })
    } catch (err) {
      lastError = err
    }
  }

  const detail = lastError instanceof Error ? lastError.message : String(lastError ?? '未知校验错误')
  throw new Error(`构建溯源证明（Sigstore provenance）校验失败，已删除下载文件并拒绝安装：${detail}`)
}
