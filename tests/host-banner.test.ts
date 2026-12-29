import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { HostBanner } from '../src/components/HostBanner.tsx'
import type { Session } from '../src/core/session.ts'
import type { Workspace } from '../src/core/workspace.ts'
import type { Host, ReconnectReview } from '../src/core/types.ts'
import { setUiLocale } from '../src/core/ui-text.ts'

const host: Host = {
  id: 'example', name: 'Orders', user: 'operator', address: '192.0.2.31', port: 2202,
  production: true, os: 'linux', auth: 'password', group: 'Example',
}
const request: ReconnectReview = {
  id: 'review', sessionId: 'session', type: 'production-reconnect', hostName: 'Confirmed target',
  target: 'operator@[2001:db8::8]:22', fingerprint: 'SHA256:' + 'A'.repeat(43),
}

function render(fields: Partial<Session>, saved = true) {
  const s = { id: 'session', state: 'connected', host, label: 'Renamed tab', ...fields } as Session
  const ws = { hosts: saved ? [host] : [], broadcastInput: false } as Workspace
  return renderToStaticMarkup(createElement(HostBanner, { s, ws }))
}

test('the review shows the handshake identity and startup warning without leaking the command', t => {
  setUiLocale('en-US')
  t.after(() => setUiLocale('zh-CN'))
  const review = render({
    host: { ...host, startupCommand: 'example-command' }, state: 'connecting',
    reconnectReview: { ...request, runsStartup: true },
    reconnectingInfo: { attempt: 1, delayMs: 2000 },
  })
  for (const value of [request.hostName, request.target, request.fingerprint, 'startup command', 'Confirm and sign in to production']) {
    assert.ok(review.includes(value), value)
  }
  assert.doesNotMatch(review, /Renamed tab|192\.0\.2\.31|example-command|autoFocus|Retry now/i)
  assert.doesNotMatch(render({ state: 'connecting', reconnectReview: request }), /startup command/)
})

test('directional control characters cannot reorder the visible SSH identity', () => {
  const markup = render({ host: { ...host, name: '<lab>\u202e', user: 'op\u2067erator' } })
  assert.doesNotMatch(markup, /[\u202e\u2067]|<lab>/)
  assert.ok(markup.includes('&lt;lab&gt;'))
  assert.ok(markup.includes('erator@192.0.2.31:2202'))
})

test('the current connection state takes precedence over the last successful reconnect', () => {
  const reconnectedAt = new Date(2026, 0, 2, 12, 34, 56).getTime()
  assert.match(render({ reconnectedAt }), /已重连.*12:34:56/)
  for (const state of ['connecting', 'disconnected'] as const) {
    const html = render({ state, reconnectedAt })
    assert.doesNotMatch(html, /已重连|12:34:56/)
    assert.match(html, /生产环境/)
  }
  const retry = render({ state: 'connecting', reconnectingInfo: { attempt: 1, delayMs: 2000, hop: 'Relay' } })
  assert.match(retry, /重连中.*Relay.*停止重连/)
  assert.match(render({ host: { ...host, production: false } }, false), /SSH.*operator@192\.0\.2\.31:2202.*保存/)
})
