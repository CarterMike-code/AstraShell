import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getTrustedRoot } from '@sigstore/tuf'
import {
  ATTESTATIONS_API_PREFIX,
  EXPECTED_OIDC_ISSUER,
  expectedReleaseSignerSan,
  SLSA_PROVENANCE_PREDICATE_TYPE,
  verifyReleaseProvenance,
  verifySigstoreBundle,
} from '../electron/update-provenance.ts'
import { UpdateInstallerManager } from '../electron/update-check.ts'
import type { ReleaseNotice } from '../src/core/update-check.ts'

// Real GitHub Public Good Sigstore attestation bundles produced by
// CarterMike-code/AstraShell/.github/workflows/release-windows.yml (run 52250545089).
const REAL_SETUP_FILE = 'AstraShell-0.3.0-Setup.exe'
const REAL_SETUP_SHA256 = 'd5692bec32c073589090a48993038dec426c0a84c22da6a51fe7ab4de10d0c43'
const REAL_SIGNER_SAN =
  'https://github.com/CarterMike-code/AstraShell/.github/workflows/release-windows.yml@refs/heads/feat/phase3-trust-line'

async function loadFixtures() {
  const slsaBundle = JSON.parse(await readFile('tests/fixtures/real-slsa-bundle.json', 'utf8')) as Record<string, unknown>
  const sbomBundle = JSON.parse(await readFile('tests/fixtures/real-sbom-bundle.json', 'utf8')) as Record<string, unknown>
  return { slsaBundle, sbomBundle }
}

async function loadOfflineTrustedRoot(dir: string) {
  return getTrustedRoot({ cachePath: join(dir, 'tuf-offline'), forceCache: true })
}

test('Sigstore provenance verifies a genuine GitHub attestation bundle cryptographically (Fulcio + CT + Rekor + DSSE)', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-prov-ok-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { slsaBundle } = await loadFixtures()
  const trustedRoot = await loadOfflineTrustedRoot(dir)

  assert.equal(
    expectedReleaseSignerSan('0.3.1'),
    'https://github.com/CarterMike-code/AstraShell/.github/workflows/release-windows.yml@refs/tags/v0.3.1',
  )
  assert.throws(() => expectedReleaseSignerSan('bad-ver'), /版本号/)

  const result = verifySigstoreBundle({
    bundle: slsaBundle,
    expectedSha256: REAL_SETUP_SHA256,
    expectedFileName: REAL_SETUP_FILE,
    expectedSan: REAL_SIGNER_SAN,
    expectedIssuer: EXPECTED_OIDC_ISSUER,
    trustedRoot,
  })
  assert.equal(result.verified, true)
  assert.equal(result.sha256, REAL_SETUP_SHA256)
  assert.equal(result.fileName, REAL_SETUP_FILE)
  assert.equal(result.signerWorkflow, REAL_SIGNER_SAN)
  assert.equal(result.issuer, EXPECTED_OIDC_ISSUER)
  assert.equal(result.predicateType, SLSA_PROVENANCE_PREDICATE_TYPE)
})

test('Sigstore provenance rejects tampered digest, wrong repo/workflow/ref, wrong issuer, and tampered DSSE signature', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-prov-neg-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { slsaBundle, sbomBundle } = await loadFixtures()
  const trustedRoot = await loadOfflineTrustedRoot(dir)

  // 1) Tampered file digest (does not match attested subject digest)
  const tamperedDigest = '0'.repeat(64)
  assert.throws(
    () => verifySigstoreBundle({
      bundle: slsaBundle,
      expectedSha256: tamperedDigest,
      expectedFileName: REAL_SETUP_FILE,
      expectedSan: REAL_SIGNER_SAN,
      trustedRoot,
    }),
    /subject 摘要/,
  )

  // 2) Wrong file name for the attested digest
  assert.throws(
    () => verifySigstoreBundle({
      bundle: slsaBundle,
      expectedSha256: REAL_SETUP_SHA256,
      expectedFileName: 'AstraShell-0.3.1-Setup.exe',
      expectedSan: REAL_SIGNER_SAN,
      trustedRoot,
    }),
    /subject 摘要/,
  )

  // 3) Wrong repository identity
  assert.throws(
    () => verifySigstoreBundle({
      bundle: slsaBundle,
      expectedSha256: REAL_SETUP_SHA256,
      expectedFileName: REAL_SETUP_FILE,
      expectedSan: 'https://github.com/Attacker/AstraShell/.github/workflows/release-windows.yml@refs/heads/feat/phase3-trust-line',
      trustedRoot,
    }),
    /identity/i,
  )

  // 4) Wrong workflow path
  assert.throws(
    () => verifySigstoreBundle({
      bundle: slsaBundle,
      expectedSha256: REAL_SETUP_SHA256,
      expectedFileName: REAL_SETUP_FILE,
      expectedSan: 'https://github.com/CarterMike-code/AstraShell/.github/workflows/ci.yml@refs/heads/feat/phase3-trust-line',
      trustedRoot,
    }),
    /identity/i,
  )

  // 5) Wrong ref (e.g. requiring release tag v0.3.1 rejects branch-built bundle)
  assert.throws(
    () => verifySigstoreBundle({
      bundle: slsaBundle,
      expectedSha256: REAL_SETUP_SHA256,
      expectedFileName: REAL_SETUP_FILE,
      expectedSan: expectedReleaseSignerSan('0.3.1'),
      trustedRoot,
    }),
    /identity/i,
  )

  // 6) Wrong OIDC issuer
  assert.throws(
    () => verifySigstoreBundle({
      bundle: slsaBundle,
      expectedSha256: REAL_SETUP_SHA256,
      expectedFileName: REAL_SETUP_FILE,
      expectedSan: REAL_SIGNER_SAN,
      expectedIssuer: 'https://evil-oidc.example',
      trustedRoot,
    }),
    /identity|issuer/i,
  )

  // 7) Tampered DSSE signature fails cryptographic verification
  const tamperedSig = structuredClone(slsaBundle) as { dsseEnvelope: { signatures: Array<{ sig: string }> } }
  const sigBytes = Buffer.from(tamperedSig.dsseEnvelope.signatures[0].sig, 'base64')
  sigBytes[0] ^= 0xff
  tamperedSig.dsseEnvelope.signatures[0].sig = sigBytes.toString('base64')
  assert.throws(
    () => verifySigstoreBundle({
      bundle: tamperedSig,
      expectedSha256: REAL_SETUP_SHA256,
      expectedFileName: REAL_SETUP_FILE,
      expectedSan: REAL_SIGNER_SAN,
      trustedRoot,
    }),
    /signature|tlog|inclusion/i,
  )

  // 8) Non-SLSA bundle (e.g. CycloneDX SBOM only) is rejected for build provenance
  assert.throws(
    () => verifySigstoreBundle({
      bundle: sbomBundle,
      expectedSha256: REAL_SETUP_SHA256,
      expectedFileName: REAL_SETUP_FILE,
      expectedSan: REAL_SIGNER_SAN,
      trustedRoot,
    }),
    /predicateType/,
  )
})

test('verifyReleaseProvenance fetches repository attestations API, selects SLSA over SBOM, and fails closed on missing/404 bundles', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-prov-api-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { slsaBundle, sbomBundle } = await loadFixtures()
  const trustedRoot = await loadOfflineTrustedRoot(dir)

  // Returns both SBOM and SLSA bundles (exact GitHub API shape) -> picks and verifies SLSA
  const ok = await verifyReleaseProvenance({
    version: '0.3.0',
    fileName: REAL_SETUP_FILE,
    sha256: REAL_SETUP_SHA256,
    tufCacheDir: join(dir, 'tuf'),
    trustedRoot,
    expectedSan: REAL_SIGNER_SAN,
    fetchFn: async input => {
      assert.equal(String(input), `${ATTESTATIONS_API_PREFIX}${REAL_SETUP_SHA256}`)
      return new Response(JSON.stringify({
        attestations: [{ bundle: sbomBundle }, { bundle: slsaBundle }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    },
  })
  assert.equal(ok.verified, true)

  // 404 -> fail closed
  await assert.rejects(
    verifyReleaseProvenance({
      version: '0.3.0',
      fileName: REAL_SETUP_FILE,
      sha256: REAL_SETUP_SHA256,
      tufCacheDir: join(dir, 'tuf'),
      trustedRoot,
      expectedSan: REAL_SIGNER_SAN,
      fetchFn: async () => new Response('Not Found', { status: 404 }),
    }),
    /未找到该安装包的 GitHub 构建溯源证明/,
  )

  // Empty attestations array -> fail closed
  await assert.rejects(
    verifyReleaseProvenance({
      version: '0.3.0',
      fileName: REAL_SETUP_FILE,
      sha256: REAL_SETUP_SHA256,
      tufCacheDir: join(dir, 'tuf'),
      trustedRoot,
      expectedSan: REAL_SIGNER_SAN,
      fetchFn: async () => new Response(JSON.stringify({ attestations: [] }), { status: 200 }),
    }),
    /attestations 为空/,
  )
})

test('UpdateInstallerManager fails closed on missing or invalid provenance: deletes downloaded file and never falls back to SHA-only', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'astra-upd-prov-fail-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { slsaBundle } = await loadFixtures()
  const trustedRoot = await loadOfflineTrustedRoot(dir)

  const version = '0.3.1'
  const setupName = `AstraShell-${version}-Setup.exe`
  const base = `https://github.com/CarterMike-code/AstraShell/releases/download/v${version}`
  const installerBytes = Buffer.from('MZ-valid-sha256-but-no-or-wrong-provenance', 'utf8')
  const installerSha = createHash('sha256').update(installerBytes).digest('hex')
  const sumsText = `${installerSha.toUpperCase()}  ${setupName}\n`
  const notice: ReleaseNotice = {
    version,
    url: `https://github.com/CarterMike-code/AstraShell/releases/tag/v${version}`,
    installer: { name: setupName, url: `${base}/${setupName}`, size: installerBytes.length },
    checksums: { name: 'SHA256SUMS.txt', url: `${base}/SHA256SUMS.txt`, size: sumsText.length },
  }

  // Case A: SHA256SUMS matches, but GitHub attestations API returns 404 (no bundle) -> MUST delete file & refuse install!
  const launchedA: string[] = []
  const updatesA = join(dir, 'updates-no-bundle')
  const mgrNoBundle = new UpdateInstallerManager({
    updatesDir: updatesA,
    launchInstaller: async p => { launchedA.push(p) },
    verifyProvenance: opts => verifyReleaseProvenance({ ...opts, trustedRoot }),
    fetchFn: async input => {
      const url = String(input)
      if (url === `${base}/SHA256SUMS.txt`) return new Response(sumsText, { status: 200 })
      if (url === `${base}/${setupName}`) return new Response(installerBytes, { status: 200 })
      if (url === `${ATTESTATIONS_API_PREFIX}${installerSha}`) return new Response('Not Found', { status: 404 })
      return new Response('not found', { status: 404 })
    },
  })
  mgrNoBundle.rememberRelease(notice)
  await assert.rejects(mgrNoBundle.downloadUpdate(version), /构建溯源证明|attestation/)
  assert.deepEqual(await readdir(join(updatesA, 'v' + version)), [], 'failed download must leave zero files on disk')
  assert.equal(mgrNoBundle.getVerifiedPath(version), undefined)
  await assert.rejects(mgrNoBundle.installUpdate(version), /尚未下载/)
  assert.deepEqual(launchedA, [])

  // Case B: SHA256SUMS matches, but attestations API returns a bundle from a different workflow/tag -> MUST delete file & refuse!
  const launchedB: string[] = []
  const updatesB = join(dir, 'updates-wrong-workflow')
  const mgrWrongId = new UpdateInstallerManager({
    updatesDir: updatesB,
    launchInstaller: async p => { launchedB.push(p) },
    verifyProvenance: opts => verifyReleaseProvenance({ ...opts, trustedRoot }),
    fetchFn: async input => {
      const url = String(input)
      if (url === `${base}/SHA256SUMS.txt`) return new Response(sumsText, { status: 200 })
      if (url === `${base}/${setupName}`) return new Response(installerBytes, { status: 200 })
      if (url === `${ATTESTATIONS_API_PREFIX}${installerSha}`) {
        return new Response(JSON.stringify({ attestations: [{ bundle: slsaBundle }] }), { status: 200 })
      }
      return new Response('not found', { status: 404 })
    },
  })
  mgrWrongId.rememberRelease(notice)
  await assert.rejects(mgrWrongId.downloadUpdate(version), /构建溯源证明.*校验失败/)
  assert.deepEqual(await readdir(join(updatesB, 'v' + version)), [], 'wrong-workflow download must leave zero files on disk')
  await assert.rejects(mgrWrongId.installUpdate(version), /尚未下载/)
  assert.deepEqual(launchedB, [])
})
