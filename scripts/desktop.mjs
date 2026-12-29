import { build } from 'esbuild'

await build({
  entryPoints: ['electron/main.ts', 'electron/preload.ts', 'electron/update-provenance.ts'],
  bundle: true, platform: 'node', format: 'cjs', target: 'node24',
  outdir: 'desktop', outExtension: { '.js': '.cjs' },
  // The UMD entry uses a dynamic require which would be missing inside app.asar.
  alias: { 'jsonc-parser': 'jsonc-parser/lib/esm/main.js' },
  external: ['electron', 'ssh2'],
  legalComments: 'eof',
})
