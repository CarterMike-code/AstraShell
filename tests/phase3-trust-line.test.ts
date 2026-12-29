import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

test('Phase 3: SBOM.cdx.json and RUNTIME_DEPENDENCIES.json match package.json and zero-native-addon policy', async () => {
  const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string; productName: string; license: string }
  const sbom = JSON.parse(await readFile('public/SBOM.cdx.json', 'utf8')) as {
    bomFormat: string
    specVersion: string
    serialNumber: string
    metadata: { component: { name: string; version: string } }
    components: Array<{ name: string; version: string; type: string; purl?: string }>
  }
  assert.equal(sbom.bomFormat, 'CycloneDX')
  assert.equal(sbom.specVersion, '1.5')
  assert.match(sbom.serialNumber, /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(sbom.metadata.component.name, pkg.productName)
  assert.equal(sbom.metadata.component.version, pkg.version)
  for (const required of ['electron', 'ssh2', 'react', '@xterm/xterm', 'codemirror']) {
    assert.ok(sbom.components.some(c => c.name === required), `SBOM missing ${required}`)
  }

  const runtimeDeps = JSON.parse(await readFile('public/RUNTIME_DEPENDENCIES.json', 'utf8')) as {
    format: string
    schemaVersion: number
    product: string
    version: string
    targetPlatform: string
    targetArch: string
    nativeNodeAddons: unknown[]
    framework: { name: string; version: string; purl: string }
    mainProcessRuntime: Array<{ name: string; version: string; purl: string }>
    rendererBundled: Array<{ name: string; version: string }>
    fonts: Array<{ name: string; license: string }>
  }
  assert.equal(runtimeDeps.format, 'AstraShell-Runtime-Dependencies')
  assert.equal(runtimeDeps.schemaVersion, 1)
  assert.equal(runtimeDeps.product, pkg.productName)
  assert.equal(runtimeDeps.version, pkg.version)
  assert.equal(runtimeDeps.targetPlatform, 'win32')
  assert.equal(runtimeDeps.targetArch, 'x64')
  assert.deepEqual(runtimeDeps.nativeNodeAddons, [])
  assert.equal(runtimeDeps.framework.name, 'electron')
  for (const pkgName of ['ssh2', 'asn1', 'safer-buffer', 'bcrypt-pbkdf', 'tweetnacl']) {
    assert.ok(runtimeDeps.mainProcessRuntime.some(item => item.name === pkgName), `runtimeDeps missing ${pkgName}`)
  }
  assert.ok(runtimeDeps.rendererBundled.length >= 20)
  assert.equal(runtimeDeps.fonts.length, 2)
})

test('Phase 3: release-windows.yml attests Setup.exe, portable ZIP, SHA256SUMS.txt, SBOM, and runtime deps', async () => {
  const workflow = await readFile('.github/workflows/release-windows.yml', 'utf8')
  assert.match(workflow, /id-token:\s*write/)
  assert.match(workflow, /attestations:\s*write/)
  assert.match(workflow, /uses:\s*actions\/attest@v4/)
  assert.match(workflow, /sbom-path:\s*release-assets\/AstraShell-\$\{\{\s*steps\.meta\.outputs\.version\s*\}\}-SBOM\.cdx\.json/)
  assert.match(workflow, /AstraShell-\$\{\{\s*steps\.meta\.outputs\.version\s*\}\}-Setup\.exe/)
  assert.match(workflow, /AstraShell-\$\{\{\s*steps\.meta\.outputs\.version\s*\}\}-Windows-x64\.zip/)
  assert.match(workflow, /release-assets\/SHA256SUMS\.txt/)
  assert.match(workflow, /AstraShell-\$\{\{\s*steps\.meta\.outputs\.version\s*\}\}-SBOM\.cdx\.json/)
  assert.match(workflow, /AstraShell-\$\{\{\s*steps\.meta\.outputs\.version\s*\}\}-runtime-dependencies\.json/)
  assert.match(workflow, /gh attestation verify/)
  assert.doesNotMatch(workflow, /SignPath/i)
})

test('Phase 3: staged WinGet and Scoop manifests are well-formed and match current release version', async () => {
  const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string }
  const wingetDir = join('packaging', 'winget', 'manifests', 'c', 'CarterMike', 'AstraShell', pkg.version)
  const versionYaml = await readFile(join(wingetDir, 'CarterMike.AstraShell.yaml'), 'utf8')
  const installerYaml = await readFile(join(wingetDir, 'CarterMike.AstraShell.installer.yaml'), 'utf8')
  const enLocaleYaml = await readFile(join(wingetDir, 'CarterMike.AstraShell.locale.en-US.yaml'), 'utf8')
  const zhLocaleYaml = await readFile(join(wingetDir, 'CarterMike.AstraShell.locale.zh-CN.yaml'), 'utf8')

  assert.match(versionYaml, new RegExp(`PackageVersion:\\s*${pkg.version.replace(/\./g, '\\.')}`))
  assert.match(installerYaml, /InstallerType:\s*nullsoft/)
  assert.match(installerYaml, /Scope:\s*user/)
  assert.match(installerYaml, /Architecture:\s*x64/)
  assert.match(installerYaml, new RegExp(`https://github\\.com/CarterMike-code/AstraShell/releases/download/v${pkg.version.replace(/\./g, '\\.')}/AstraShell-${pkg.version.replace(/\./g, '\\.')}-Setup\\.exe`))
  assert.match(installerYaml, /InstallerSha256:\s*[0-9A-F]{64}/)
  assert.match(enLocaleYaml, /Builds are unsigned/)
  assert.match(enLocaleYaml, /roadmap without a promised date/)
  assert.match(zhLocaleYaml, /未签名/)

  const scoop = JSON.parse(await readFile('packaging/scoop/astrashell.json', 'utf8')) as {
    version: string
    license: string
    bin: string
    architecture: { '64bit': { url: string; hash: string; extract_dir: string } }
    autoupdate: { architecture: { '64bit': { hash: { url: string } } } }
  }
  assert.equal(scoop.version, pkg.version)
  assert.equal(scoop.license, 'MIT')
  assert.equal(scoop.bin, 'AstraShell.exe')
  assert.equal(scoop.architecture['64bit'].extract_dir, 'AstraShell-win32-x64')
  assert.match(scoop.architecture['64bit'].hash, /^[0-9a-f]{64}$/)
  assert.match(scoop.architecture['64bit'].url, new RegExp(`AstraShell-${pkg.version.replace(/\./g, '\\.')}-Windows-x64\\.zip$`))
  assert.match(scoop.autoupdate.architecture['64bit'].hash.url, /SHA256SUMS\.txt$/)
})

test('Phase 3: bilingual docs and i18n enforce unified unsigned + provenance + Windows x64 copy', async () => {
  const readmeEn = await readFile('README.md', 'utf8')
  const readmeZh = await readFile('README.zh-CN.md', 'utf8')
  const security = await readFile('SECURITY.md', 'utf8')
  const secEn = await readFile('docs/security.md', 'utf8')
  const secZh = await readFile('docs/security.zh-CN.md', 'utf8')
  const i18nEn = await readFile('src/core/i18n/en.ts', 'utf8')
  const i18nZh = await readFile('src/core/i18n/zh-CN.ts', 'utf8')

  for (const doc of [readmeEn, readmeZh]) {
    assert.match(doc, /gh attestation verify/)
    assert.match(doc, /Setup\.exe/)
    assert.match(doc, /Windows-x64\.zip/)
    assert.match(doc, /SHA256SUMS\.txt/)
    assert.match(doc, /SBOM\.cdx\.json/)
    assert.match(doc, /runtime-dependencies\.json/)
    assert.doesNotMatch(doc, /SignPath/i)
  }
  assert.match(readmeEn, /unsigned/i)
  assert.match(readmeEn, /roadmap without a promised date/i)
  assert.match(readmeZh, /未签名/)
  assert.match(readmeZh, /不承诺.*日期/)

  assert.doesNotMatch(security, /SignPath/i)
  assert.match(security, /gh attestation verify/)
  assert.match(secEn, /unsigned.*roadmap without a promised date/i)
  assert.match(secZh, /未签名.*不承诺日期/)
  assert.doesNotMatch(i18nEn, /Verify the signature before updating manually/)
  assert.doesNotMatch(i18nZh, /请核验签名后手动升级/)
})
