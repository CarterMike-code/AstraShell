import {readFile,writeFile} from 'node:fs/promises'
const packages = [
  'react', 'react-dom', 'scheduler', 'marked', 'diff', 'ssh2', 'asn1', 'safer-buffer', 'bcrypt-pbkdf', 'tweetnacl',
  '@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-webgl', '@xterm/addon-unicode-graphemes', '@xterm/addon-web-links', 'jsonc-parser', 'smol-toml', 'fflate', '@xterm/addon-search', '@xterm/addon-unicode11',
  'lucide-react', 'simple-icons', '@fontsource-variable/inter', '@fontsource-variable/cascadia-mono', '@fontsource-variable/jetbrains-mono',
  'codemirror', '@codemirror/state', '@codemirror/view', '@codemirror/language', '@codemirror/commands',
  '@codemirror/search', '@codemirror/autocomplete', '@codemirror/lint', '@codemirror/lang-javascript',
  '@codemirror/lang-json', '@codemirror/lang-python', '@codemirror/lang-xml', '@codemirror/legacy-modes',
  '@lezer/common', '@lezer/highlight', '@lezer/lr', '@lezer/javascript', '@lezer/json', '@lezer/python',
  '@lezer/xml', 'crelt', 'style-mod', 'w3c-keyname',
]
const components=[]
const contents = [
  'AstraShell  |  Third-party software notices',
  'Electron & Chromium license information is distributed with the desktop runtime.',
  'Operating system and product names and logos are trademarks of their respective owners. They identify remote systems or applications and do not imply endorsement.',
]
for (const name of packages) {
  const dir = 'node_modules/'+name+'/'
  const { version,license:licenseId } = JSON.parse(await readFile(dir+'package.json','utf8'))
  components.push({type:'library',name,version,purl:'pkg:npm/'+name.replace('@','%40')+'@'+version,
    ...(typeof licenseId==='string'?{licenses:[{license:{name:licenseId}}]}:{})})
  const file = name === 'simple-icons' || name === 'jsonc-parser' ? 'LICENSE.md' : 'LICENSE'
  const license = await readFile(dir+file,'utf8')
  contents.push('\n'+'-'.repeat(72)+'\n'+name+' '+version+'\n\n'+license.trim()+'\n')
}
for (const [label, ver, file] of [
  ['Newsreader', 'variable', 'src/assets/fonts/OFL-Newsreader.txt'],
  ['LXGW WenKai', '1.530', 'src/assets/fonts/OFL-LXGWWenKai.txt'],
]) {
  const license = await readFile(file, 'utf8')
  components.push({ type: 'library', name: label, version: ver, licenses: [{ license: { name: 'OFL-1.1' } }] })
  contents.push('\n' + '-'.repeat(72) + '\n' + label + ' ' + ver + '\n\n' + license.trim() + '\n')
}
await writeFile('public/THIRD_PARTY_NOTICES.txt', contents.join('\n'))


const app=JSON.parse(await readFile('package.json','utf8'))
const electron=JSON.parse(await readFile('node_modules/electron/package.json','utf8'))
components.push({type:'framework',name:'electron',version:electron.version,purl:'pkg:npm/electron@'+electron.version})
await writeFile('public/SBOM.cdx.json',JSON.stringify({bomFormat:'CycloneDX',specVersion:'1.5',version:1,
  metadata:{component:{type:'application',name:app.productName,version:app.version}},components},null,2)+'\n')
