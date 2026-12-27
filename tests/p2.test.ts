import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TERMINAL_THEMES, parseCustomTheme, registerCustomThemes, themeById } from '../src/core/themes.ts'
import { fillTemplate, templateParams } from '../src/components/CommandBar.tsx'
import { shQuote } from '../src/core/shared.ts'

test('at least 20 built-in terminal themes, each complete and with distinct ids', () => {
  assert.ok(TERMINAL_THEMES.length >= 20, 'themes: ' + TERMINAL_THEMES.length)
  const ids = new Set(TERMINAL_THEMES.map(t => t.id))
  assert.equal(ids.size, TERMINAL_THEMES.length)
  for (const t of TERMINAL_THEMES) {
    const theme = t.theme as unknown as Record<string, string>
    for (const key of ['background', 'foreground', 'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']) {
      assert.match(theme[key], /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/, t.id + ' ' + key)
    }
  }
  assert.ok(themeById('dracula'))
})

test('custom theme JSON is validated, imported and registered without accepting arbitrary fields', () => {
  const wt = {
    name: 'My Terminal', background: '#101010', foreground: '#eeeeee', cursorColor: '#ffcc00', selectionBackground: '#333333',
    black: '#000000', red: '#cc0000', green: '#00cc00', yellow: '#cccc00', blue: '#0000cc', purple: '#cc00cc', cyan: '#00cccc', white: '#cccccc',
    brightBlack: '#555555', brightRed: '#ff5555', brightGreen: '#55ff55', brightYellow: '#ffff55', brightBlue: '#5555ff', brightPurple: '#ff55ff', brightCyan: '#55ffff', brightWhite: '#ffffff',
    fancyCss: '<script>alert(1)</script>',
  }
  const parsed = parseCustomTheme(JSON.stringify(wt))
  assert.equal(parsed.name, 'My Terminal')
  const theme = parsed.theme as unknown as Record<string, string>
  assert.equal(theme.background, '#101010')
  assert.equal(theme.cursor, '#ffcc00')
  assert.equal(theme.magenta, '#cc00cc')
  assert.equal(theme.brightMagenta, '#ff55ff')
  assert.equal(theme.fancyCss, undefined)
  registerCustomThemes([parsed])
  assert.ok(themeById(parsed.id))
  assert.throws(() => parseCustomTheme('{"name":"x"}'), /缺少颜色字段/)
  assert.throws(() => parseCustomTheme('not json'), /不是有效/)
  assert.throws(() => parseCustomTheme(JSON.stringify({ ...wt, background: 'red;evil' })), /缺少颜色字段/)
  assert.throws(() => parseCustomTheme(' '.repeat(200 * 1024)), /过大/)
})

test('POSIX shell quoting escapes single quotes, newlines and failed command output', () => {
  assert.equal(shQuote("it's a file"), "'it'\\''s a file'")
  assert.equal(shQuote('a b\nc'), "'a b\nc'")
  assert.equal(shQuote('$(rm -rf /)'), "'$(rm -rf /)'")
})

test('snippet templates collect unique parameters and fill every occurrence', () => {
  assert.deepEqual(templateParams('systemctl restart {service} --user {user} {service}'), ['service', 'user'])
  assert.deepEqual(templateParams('uptime'), [])
  assert.equal(fillTemplate('systemctl restart {service}', { service: 'nginx' }), 'systemctl restart nginx')
  assert.equal(fillTemplate('echo {a} {b} {a}', { a: '1', b: '2' }), 'echo 1 2 1')
  assert.equal(fillTemplate('echo {unknown}', {}), 'echo {unknown}')
})
