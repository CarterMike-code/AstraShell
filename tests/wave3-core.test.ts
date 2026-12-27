import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { pasteLines, pasteNeedsGuard, pastePreview } from '../src/core/paste.ts'
import { visibleRange, shouldVirtualize } from '../src/core/file-list.ts'
import { parseLayout, remapTree, serializeLayout } from '../src/core/workspace-layout.ts'
import { neighbor, pair } from '../src/core/panes.ts'
import { SHELL_INTEGRATION } from '../src/core/shell-integration.ts'
import { ShellBlocks } from '../src/core/terminal-shell.ts'
import { listingLinkTarget } from '../electron/files.ts'
import { DemoFiles, sampleHosts } from '../src/core/demo.ts'

const require = createRequire(import.meta.url)
const xterm = require('@xterm/xterm') as typeof import('@xterm/xterm')

test('paste guard counts lines and can emit one command per line', () => {
  assert.equal(pasteNeedsGuard('echo hi'), false)
  assert.equal(pasteNeedsGuard('echo hi\necho there'), true)
  const preview = pastePreview('echo one\r\necho two\n')
  assert.equal(preview.lines, 3)
  assert.deepEqual(pasteLines('echo one\r\necho two\n'), ['echo one', 'echo two'])
})

test('directory virtualization keeps a small window over 10,000 rows', () => {
  assert.equal(shouldVirtualize(80), false)
  assert.equal(shouldVirtualize(10000), true)
  const range = visibleRange(2800, 280, 10000, 28)
  assert.ok(range.end - range.start < 40)
  assert.ok(range.start > 80)
})

test('layout snapshots restore split trees by tab index', () => {
  const tree = pair('horizontal', 'a', 'b')
  const saved = serializeLayout(
    [{ hostId: 'demo-web', path: '/root' }, { hostId: 'demo-db', path: '/home/admin/logs' }],
    tree, ['a', 'b'], 'b',
  )
  const parsed = parseLayout(saved)
  assert.equal(parsed?.active, 1)
  assert.deepEqual(remapTree(parsed!.tree, ['s1', 's2']), pair('horizontal', 's1', 's2'))
  assert.equal(parseLayout({ tabs: [{ hostId: '../x', path: '/' }] }), undefined)
})

test('split neighbor lookup prefers the pane in the requested direction', () => {
  const boxes = new Map([
    ['left', { x: 0, y: 0, w: 50, h: 100 }],
    ['right', { x: 50, y: 0, w: 50, h: 100 }],
  ])
  assert.equal(neighbor(boxes, 'left', 'right'), 'right')
  assert.equal(neighbor(boxes, 'right', 'left'), 'left')
  assert.equal(neighbor(boxes, 'left', 'up'), undefined)
})

test('OSC 133 jump walks command markers without reading untrusted shell strings', async () => {
  const term = new xterm.Terminal({ allowProposedApi: true, cols: 40, rows: 8, scrollback: 200 })
  const blocks = new ShellBlocks(term, () => {})
  term.parser.registerOscHandler(133, data => blocks.handle(data))
  const write = (text: string) => new Promise<void>(resolve => term.write(text, resolve))
  try {
    const row = (cmd: string) => '\x1b]133;A\x07$ \x1b]133;B\x07' + cmd + '\r\n\x1b]133;C\x07out\r\n\x1b]133;D;0\x07'
    await write(row('echo one') + row('echo two') + '\x1b]133;A\x07$ \x1b]133;B\x07')
    const previous = blocks.jump(-1)
    assert.equal(blocks.command(previous!), 'echo two')
    const earlier = blocks.jump(-1)
    assert.equal(blocks.command(earlier!), 'echo one')
  } finally { term.dispose() }
})

test('shell integration snippets stay local and cover bash zsh and fish', () => {
  for (const kind of ['bash', 'zsh', 'fish'] as const) {
    assert.match(SHELL_INTEGRATION[kind].snippet, /OSC 7/)
    assert.match(SHELL_INTEGRATION[kind].file, /bashrc|zshrc|config\.fish/)
  }
})

test('symlink listings expose targets and demo bulk directories stay virtualizable', () => {
  assert.equal(listingLinkTarget('lrwxrwxrwx 1 root root 9 Jan 1 00:00 readme-link -> README.md', 'readme-link'), 'README.md')
  const fs = new DemoFiles(sampleHosts[0])
  const home = fs.list('.')
  assert.equal(home.files.find(item => item.name === 'readme-link')?.target, 'README.md')
  assert.equal(home.files.find(item => item.name === 'broken-link')?.broken, true)
  assert.equal(fs.resolveDemoLink(fs.home + '/readme-link').path, fs.home + '/README.md')
  const bulk = fs.list('/tmp/bulk')
  assert.equal(bulk.files.length, 10000)
})
