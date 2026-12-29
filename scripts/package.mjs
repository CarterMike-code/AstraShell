import {packager} from '@electron/packager'
import {getCurrentFuseWire,FuseState,flipFuses, FuseV1Options, FuseVersion} from '@electron/fuses'
import {listPackage, extractFile} from '@electron/asar'
import {mkdir, mkdtemp, writeFile, cp, rm, readFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {createRequire} from 'node:module'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const {name, productName, description, version, author, main, dependencies} = require('../package.json')
const [platform = process.platform, arch = process.arch] = process.argv.slice(2)
if (!['linux','win32','darwin'].includes(platform) || !['x64','arm64'].includes(arch)) {
  throw new Error('Usage: npm run pack -- [linux|win32|darwin] [x64|arm64]')
}

// An explicit allowlist keeps local files, test fixtures and build-host native modules out of app.asar.
// ssh2 supports a pure JS implementation on all three targets with Node's built-in crypto.
const runtime = {
  ssh2:['lib'], asn1:['lib'], 'safer-buffer':['safer.js','dangerous.js'],
  'bcrypt-pbkdf':['index.js'], tweetnacl:['nacl-fast.js'],
}
await mkdir('.cache',{recursive:true})
const stage = await mkdtemp(resolve('.cache/stage-'))
const mac = platform === 'darwin'
const win = platform === 'win32'
const crossMac = mac && process.platform !== 'darwin'
try {
  await writeFile(join(stage,'package.json'),JSON.stringify({
    name,productName,description,version,author,main,dependencies,private:true,
  },null,2))
  for (const directory of ['dist','desktop']) {
    await cp(directory,join(stage,directory),{recursive:true})
  }
  for (const [pkg, files] of Object.entries(runtime)) {
    const dir = join('node_modules',pkg)
    await mkdir(join(stage,dir),{recursive:true})
    for (const item of ['package.json','LICENSE',...files]) {
      const file=join(dir,item)
      await cp(file, join(stage,file), {recursive:true,filter:source=>!/(^|[/\\])(build|src)$|\.(node|gyp)$/.test(source)})
    }
  }
  const [output] = await packager({
    dir:stage, name:productName, platform, arch, appBundleId:'app.astrashell.desktop',
    appVersion:version, buildVersion:version, electronVersion:require('electron/package.json').version,
    asar:true, asarIntegrityDigest:!crossMac, overwrite:true, prune:false,
    out:process.env.ASTRA_PACK_OUT ? resolve(process.env.ASTRA_PACK_OUT) : resolve('artifacts',version),tmpdir:resolve('.cache'),
    icon:mac ? resolve('assets/app.icns') : win ? resolve('assets/app.ico') : undefined,
    appCategoryType:'public.app-category.developer-tools',
    win32metadata:{CompanyName:author,FileDescription:description,ProductName:productName},
    download:{
      ...(process.env.ELECTRON_CACHE ? {cacheRoot:process.env.ELECTRON_CACHE} : {}),
      checksums:require('electron/checksums.json'),
    },
  })
  const application = join(output,productName + (mac ? '.app':win ? '.exe' : ''))
  // Cross-built macOS runtimes cannot be re-signed on Linux. Preserve the original framework.
  if (!crossMac) {
    const count = await flipFuses(application,{
      version:FuseVersion.V1, resetAdHocDarwinSignature:mac,
      [FuseV1Options.RunAsNode]:false,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]:false,
      [FuseV1Options.EnableNodeCliInspectArguments]:false,
      [FuseV1Options.OnlyLoadAppFromAsar]:true,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]:win || mac,
    })
    assert(count>0, 'Electron runtime configuration failed')
    const wire=await getCurrentFuseWire(application)
    for(const option of [FuseV1Options.RunAsNode,FuseV1Options.EnableNodeOptionsEnvironmentVariable,FuseV1Options.EnableNodeCliInspectArguments])
      assert.equal(wire[option],FuseState.DISABLE)
    assert.equal(wire[FuseV1Options.OnlyLoadAppFromAsar],FuseState.ENABLE)
    if(win||mac)assert.equal(wire[FuseV1Options.EnableEmbeddedAsarIntegrityValidation],FuseState.ENABLE)
    console.log('Verified Electron Fuse wire for '+platform)
  }
  const archive = join(mac ? join(application,'Contents','Resources') : join(output,'resources'),'app.asar')
  const entries = listPackage(archive)
  assert(!entries.some(item=>/[/\\](tests?|\.cache|\.env|\.git)([/\\]|$)|\.(node|pem|map)$/.test(item)))
  for (const file of ['dist/index.html','dist/SBOM.cdx.json','dist/RUNTIME_DEPENDENCIES.json','dist/THIRD_PARTY_NOTICES.txt','desktop/main.cjs','desktop/preload.cjs','desktop/update-provenance.cjs',
    ...Object.keys(runtime).map(name=>'node_modules/'+name+'/package.json')]) {
    assert.deepEqual(extractFile(archive, join(...file.split('/'))), await readFile(file))
  }
  await cp('public/THIRD_PARTY_NOTICES.txt',join(output,'THIRD_PARTY_NOTICES.txt'))
  await cp('public/SBOM.cdx.json',join(output,'SBOM.cdx.json'))
  await cp('public/RUNTIME_DEPENDENCIES.json',join(output,'RUNTIME_DEPENDENCIES.json'))
  await cp('README.md',join(output,'README.md'))
  await cp('scripts/mcp-server.mjs',join(output,'mcp-server.mjs'))
  console.log('Verified '+entries.length+' archive entries in '+application)
} finally {
  await rm(stage,{recursive:true,force:true,maxRetries:3})
}

