import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

function deterministicUrnUuid(seed) {
  const bytes = createHash('sha256').update(seed).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

const mainProcessRuntimeFiles = {
  ssh2: ['lib'],
  asn1: ['lib'],
  'safer-buffer': ['safer.js', 'dangerous.js'],
  'bcrypt-pbkdf': ['index.js'],
  tweetnacl: ['nacl-fast.js'],
}

const mainRuntimeNames = new Set(Object.keys(mainProcessRuntimeFiles))

const mainProcessBundledNames = new Set([
  '@sigstore/verify',
  '@sigstore/bundle',
  '@sigstore/core',
  '@sigstore/protobuf-specs',
  '@sigstore/tuf',
  'tuf-js',
  '@tufjs/models',
  '@tufjs/canonical-json',
  '@gar/promise-retry',
])

const packages = [
  'react', 'react-dom', 'scheduler', 'marked', 'diff', 'ssh2', 'asn1', 'safer-buffer', 'bcrypt-pbkdf', 'tweetnacl',
  '@sigstore/verify', '@sigstore/bundle', '@sigstore/core', '@sigstore/protobuf-specs', '@sigstore/tuf',
  'tuf-js', '@tufjs/models', '@tufjs/canonical-json', '@gar/promise-retry',
  '@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-webgl', '@xterm/addon-unicode-graphemes', '@xterm/addon-web-links', 'jsonc-parser', 'smol-toml', 'fflate', '@xterm/addon-search', '@xterm/addon-unicode11',
  'lucide-react', 'simple-icons', '@fontsource-variable/inter', '@fontsource-variable/cascadia-mono', '@fontsource-variable/jetbrains-mono',
  'codemirror', '@codemirror/state', '@codemirror/view', '@codemirror/language', '@codemirror/commands',
  '@codemirror/search', '@codemirror/autocomplete', '@codemirror/lint', '@codemirror/lang-javascript',
  '@codemirror/lang-json', '@codemirror/lang-python', '@codemirror/lang-xml', '@codemirror/legacy-modes',
  '@lezer/common', '@lezer/highlight', '@lezer/lr', '@lezer/javascript', '@lezer/json', '@lezer/python',
  '@lezer/xml', 'crelt', 'style-mod', 'w3c-keyname',
]

const components = []
const mainProcessRuntime = []
const mainProcessBundled = []
const rendererBundled = []
const fonts = []

const contents = [
  'AstraShell  |  Third-party software notices',
  'Electron & Chromium license information is distributed with the desktop runtime.',
  'Operating system and product names and logos are trademarks of their respective owners. They identify remote systems or applications and do not imply endorsement.',
]

for (const name of packages) {
  const dir = 'node_modules/' + name + '/'
  const { version, license: licenseId } = JSON.parse(await readFile(dir + 'package.json', 'utf8'))
  const purl = 'pkg:npm/' + name.replace('@', '%40') + '@' + version
  const license = typeof licenseId === 'string' ? licenseId : 'MIT'
  components.push({
    type: 'library',
    name,
    version,
    purl,
    scope: 'required',
    ...(typeof licenseId === 'string' ? { licenses: [{ license: { name: licenseId } }] } : {}),
  })
  if (mainRuntimeNames.has(name)) {
    mainProcessRuntime.push({
      name,
      version,
      license,
      purl,
      bundledFiles: mainProcessRuntimeFiles[name],
    })
  } else if (mainProcessBundledNames.has(name)) {
    mainProcessBundled.push({ name, version, license, purl })
  } else {
    rendererBundled.push({ name, version, license, purl })
  }
  const licensePath = name === '@sigstore/verify'
    ? 'node_modules/@sigstore/core/LICENSE'
    : dir + (name === 'simple-icons' || name === 'jsonc-parser' ? 'LICENSE.md' : 'LICENSE')
  const licenseText = await readFile(licensePath, 'utf8')
  contents.push('\n' + '-'.repeat(72) + '\n' + name + ' ' + version + '\n\n' + licenseText.trim() + '\n')
}

for (const [label, ver, file] of [
  ['Newsreader', 'variable', 'src/assets/fonts/OFL-Newsreader.txt'],
  ['LXGW WenKai', '1.530', 'src/assets/fonts/OFL-LXGWWenKai.txt'],
]) {
  const licenseText = await readFile(file, 'utf8')
  components.push({
    type: 'library',
    name: label,
    version: ver,
    scope: 'required',
    licenses: [{ license: { name: 'OFL-1.1' } }],
  })
  fonts.push({ name: label, version: ver, license: 'OFL-1.1' })
  contents.push('\n' + '-'.repeat(72) + '\n' + label + ' ' + ver + '\n\n' + licenseText.trim() + '\n')
}

await writeFile('public/THIRD_PARTY_NOTICES.txt', contents.join('\n'))

const app = JSON.parse(await readFile('package.json', 'utf8'))
const electron = JSON.parse(await readFile('node_modules/electron/package.json', 'utf8'))
const electronPurl = 'pkg:npm/electron@' + electron.version
components.push({
  type: 'framework',
  name: 'electron',
  version: electron.version,
  purl: electronPurl,
  scope: 'required',
  licenses: [{ license: { name: 'MIT' } }],
})

const sbomMetadata = {
  component: {
    type: 'application',
    name: app.productName,
    version: app.version,
    licenses: [{ license: { id: app.license } }],
  },
}
const serialNumber = deterministicUrnUuid(JSON.stringify({ name: app.productName, version: app.version, components }))

await writeFile(
  'public/SBOM.cdx.json',
  JSON.stringify(
    {
      $schema: 'http://cyclonedx.org/schema/bom-1.5.schema.json',
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
      serialNumber,
      version: 1,
      metadata: sbomMetadata,
      components,
    },
    null,
    2,
  ) + '\n',
)

await writeFile(
  'public/RUNTIME_DEPENDENCIES.json',
  JSON.stringify(
    {
      format: 'AstraShell-Runtime-Dependencies',
      schemaVersion: 1,
      product: app.productName,
      version: app.version,
      license: app.license,
      targetPlatform: 'win32',
      targetArch: 'x64',
      nativeNodeAddons: [],
      framework: {
        name: 'electron',
        version: electron.version,
        license: 'MIT',
        purl: electronPurl,
      },
      mainProcessRuntime,
      mainProcessBundled,
      rendererBundled,
      fonts,
    },
    null,
    2,
  ) + '\n',
)
