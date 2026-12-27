import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { zhCN } from '../src/core/i18n/zh-CN.ts'
import { en } from '../src/core/i18n/en.ts'
import { setUiLocale, uiText } from '../src/core/ui-text.ts'

function placeholders(text: string) {
  return [...text.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(match => match[1]).sort()
}

test('zh-CN and en catalogs share the same keys, non-empty values, and placeholders', () => {
  const zhKeys = Object.keys(zhCN).sort()
  const enKeys = Object.keys(en).sort()
  assert.deepEqual(enKeys, zhKeys)
  assert.ok(zhKeys.length > 2500)
  for (const key of zhKeys) {
    const zh = zhCN[key as keyof typeof zhCN]
    const english = en[key as keyof typeof en]
    assert.equal(typeof zh, 'string')
    assert.equal(typeof english, 'string')
    assert.ok(zh.length > 0, key + ' zh empty')
    assert.ok(english.length > 0, key + ' en empty')
    assert.deepEqual(placeholders(zh), placeholders(english), key)
  }
})

test('uiText uses semantic keys and switches locale without Chinese lookup keys', () => {
  setUiLocale('zh-CN')
  assert.equal(uiText('chrome.connectToHost'), '连接主机')
  setUiLocale('en-US')
  assert.equal(uiText('chrome.connectToHost'), 'Connect to host')
  setUiLocale('zh-CN')
})

test('source call sites no longer look up uiText by raw Chinese sentences', () => {
  const roots = ['src', 'electron']
  const leftovers: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const text = readFileSync(path, 'utf8')
        for (const match of text.matchAll(/uiText\(\s*'((?:\\'|[^'])*)'/g)) {
          if (/\p{Script=Han}/u.test(match[1])) leftovers.push(path + ': ' + match[1])
        }
      }
    }
  }
  for (const root of roots) walk(root)
  assert.deepEqual(leftovers, [])
})
