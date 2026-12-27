import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import type { Terminal } from '@xterm/xterm'
import type { WebglAddon } from '@xterm/addon-webgl'
import { ShellBlocks, blockOutput, cursorCandidates, fileLinks, publicCommand } from '../src/core/terminal-shell.ts'
import { TerminalRenderer, ligatureRanges } from '../src/core/terminal-renderer.ts'
import type { RemoteEntry } from '../src/core/types.ts'

const require = createRequire(import.meta.url)
const xterm = require('@xterm/xterm') as typeof import('@xterm/xterm')
const {UnicodeGraphemesAddon}=require('@xterm/addon-unicode-graphemes') as typeof import('@xterm/addon-unicode-graphemes')
function fixture() {
  const term = new xterm.Terminal({ allowProposedApi:true, cols:35, rows:10, scrollback:400 })
  term.loadAddon(new UnicodeGraphemesAddon())
  const blocks = new ShellBlocks(term,()=>{})
  term.parser.registerOscHandler(133,data=>blocks.handle(data))
  const write = (text:string)=>new Promise<void>(resolve=>term.write(text,resolve))
  return {term,blocks,write}
}
test('OSC 133 handles fragmented controls in xterm and reads only marked text',async()=>{
  const {term,blocks,write}=fixture()
  try {
    assert.equal(term.unicode.activeVersion,'15-graphemes')
    await write('\x1b]133;A\x07$ \x1b]133;')
    await write('B;untrusted=ignore\x07cat demo')
    assert.equal(blocks.prompt(),'cat demo')
    await write('\r\n\x1b]133;C\x1b\\输出 👩‍💻\r\n第二行\r\n\x1b]133;D;2;meta=0\x07\x1b]133;A\x07$ ')
    assert.equal(blocks.entries.length,1)
    const first=blocks.entries[0]
    assert.equal(first.code,2)
    assert.equal(blocks.command(first),'cat demo')
    assert.equal(blocks.outputText(first),'输出 👩‍💻\n第二行')
    assert.equal(blocks.prompt(),'')
    await write('\x1b]133;D;0\x07\x1b[?1049h\x1b]133;B\x07x\x1b]133;C\x07y\x1b]133;D;0\x07')
    assert.equal(blocks.entries.length,1)
    assert.equal(blocks.prompt(),'')
    await write('\x1b[?1049l')
    blocks.clear()
    assert.equal(term.markers.length,0)
  } finally {term.dispose()}
})
test('OSC 133 history is bounded, follows scrollback and never returns flagged text',async()=>{
  const {term,blocks,write}=fixture()
  try {
    const row=(cmd:string)=>'\x1b]133;A\x07$ \x1b]133;B\x07'+cmd+'\r\n\x1b]133;C\x07value\r\n\x1b]133;D\x07'
    await write(row('ls').repeat(55)+row('cat .env'))
    assert.equal(blocks.entries.length,40)
    assert.equal(term.markers.length,120)
    assert.equal(blocks.entries[0].code,undefined)
    assert.equal(blocks.command(blocks.entries[0]),'')
    assert.equal(blocks.outputText(blocks.entries[0]),undefined)
    assert.equal(blocks.command(blocks.entries[1]),'ls')
    await write('line\r\n'.repeat(500))
    assert.equal(blocks.command(blocks.entries[1]),'')
    assert.equal(term.markers.length,0)
  } finally {term.dispose()}
})
test('completion filters unsafe filenames, secrets, nonmatching paths and command separators',()=>{
  const names=['nginx.conf','nothing','n;echo','n\nbad','noise$(1)','n key','ns.key','.env']
  const files:RemoteEntry[]=names.map(name=>({name,type:'file',mtime:0,size:10,owner:'test',mode:0}))
  const matches=(query:string)=>cursorCandidates(query,['cat n;echo','cat n\ndate','cat never-send','cat n.data'],files,'/tmp','never-send').map(c=>c.value)
  assert.deepEqual(matches('cat n'),['cat n.data','cat nginx.conf ','cat nothing '])
  assert.deepEqual(matches('cat /tmp/ng'),['cat /tmp/nginx.conf '])
  assert.deepEqual(matches('cat /etc/ng'),[])
  assert.deepEqual(matches('cat .env'),[])
  assert.deepEqual(matches('docker co'),['docker compose ps','docker container ls'])
  assert.deepEqual(matches('ls;da'),[])
  assert.equal(publicCommand('cat ~/.ssh/id_ed25519'),'')
  assert.equal(publicCommand('echo testing','testing'),'')
  assert.doesNotMatch(blockOutput('one\npassword=synthetic\nnever-send','never-send'),/synthetic|never-send/)
})
test('terminal file locations handle POSIX paths, Unicode offsets and exclude URLs and sensitive files',()=>{
  assert.deepEqual(fileLinks('错误 src/test.ts:23:9 (foo.c:2) /tmp/日志.log'),[
    {path:'src/test.ts',raw:'src/test.ts:23:9',start:3,line:23,column:9},
    {path:'foo.c',raw:'foo.c:2',start:21,line:2,column:1},
    {path:'/tmp/日志.log',raw:'/tmp/日志.log',start:30,line:1,column:1},
  ])
  assert.deepEqual(fileLinks('https://example.test/file:1 /tmp/.env:1 ~/.ssh/id_ed25519:22'),[])
  assert.deepEqual(ligatureRanges('x => y !== z'),[[2,4],[7,10]])
})
test('WebGL activation, missing GPU, context loss, initialization error and stale load retain DOM', async()=>{
  let loss=()=>{}
  let disposals=0,loads=0
  const addon=()=>({onContextLoss:(callback:()=>void)=>{loss=callback},dispose:()=>disposals++} as unknown as WebglAddon)
  const terminal={element:{},loadAddon:()=>{loads++}} as unknown as Terminal
  const unavailable=new TerminalRenderer(terminal,()=>{},()=>false,async()=>addon())
  await unavailable.enable()
  assert.equal(loads,0)
  assert.equal(unavailable.mode,'DOM')
  const graphics=new TerminalRenderer(terminal,()=>{},()=>true,async()=>addon())
  await graphics.enable()
  assert.equal(graphics.mode,'WebGL')
  loss()
  assert.equal(graphics.mode,'DOM')
  assert.equal(disposals,1)
  await graphics.enable()
  assert.equal(loads,1)
  const stale=new TerminalRenderer(terminal,()=>{},()=>true,async()=>addon())
  const task=stale.enable()
  stale.dispose()
  await task
  assert.equal(stale.mode,'DOM')
  assert.equal(loads,1)
  assert.equal(disposals,2)
  terminal.loadAddon=()=>{ throw new Error('GPU init failed') }
  const failed=new TerminalRenderer(terminal,()=>{},()=>true,async()=>addon())
  await failed.enable()
  assert.equal(failed.mode,'DOM')
  assert.equal(disposals,3)
})
