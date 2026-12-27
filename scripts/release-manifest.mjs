import { createHash } from 'node:crypto'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'

const [artifactArg, outArg, channel = 'stable'] = process.argv.slice(2)
if (!artifactArg || !outArg) {
  console.error('Usage: node scripts/release-manifest.mjs <artifact-zip-path> <output-json-path> [channel]')
  process.exit(1)
}

const pkg = JSON.parse(await readFile(resolve('package.json'), 'utf8'))
const targetPath = resolve(artifactArg)
const bytes = await readFile(targetPath)
const info = await stat(targetPath)
const sha256 = createHash('sha256').update(bytes).digest('hex')

const manifest = {
  format: 'AstraShell-Release-Manifest',
  schemaVersion: 1,
  product: pkg.productName,
  version: pkg.version,
  channel,
  platform: process.platform,
  arch: process.arch,
  fileName: basename(targetPath),
  sizeBytes: info.size,
  sha256,
  signed: false,
  generatedAt: new Date().toISOString(),
}

await writeFile(resolve(outArg), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
console.log(`Wrote release manifest for ${manifest.fileName} (${sha256.slice(0, 16)}...)`)
