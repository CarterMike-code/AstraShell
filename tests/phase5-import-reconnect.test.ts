import assert from 'node:assert/strict'
import { createConnection } from 'node:net'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ssh2, { type Connection } from 'ssh2'
import {
  explain, isTransientFailure, RECONNECT_DELAYS, RECONNECT_LIMIT, reconnectDelaySeconds, RemoteConnection,
} from '../electron/connection.ts'
import { Challenges } from '../electron/challenges.ts'
import { scanConfig } from '../electron/local-ssh.ts'
import { applySessionContinuity } from '../electron/session-continuity.ts'
import { buildRedactedSshImportFeedback, defaultSelectedImportIds, diffImportedHosts, linkImportedJumps } from '../src/core/ssh-import.ts'
import { COMMON_DIRS, HOST_PRESETS, SNIPPET_LIBRARY } from '../src/core/beginner.ts'
import { setUiLocale } from '../src/core/ui-text.ts'
import { HostBanner } from '../src/components/HostBanner.tsx'
import type { Session } from '../src/core/session.ts'
import type { Workspace } from '../src/core/workspace.ts'
import type { DesktopEvent, Host } from '../src/core/types.ts'

async function until(check: () => boolean, message: string, maxSteps = 300) {
  for (let i = 0; i < maxSteps && !check(); i++) await wait(20)
  assert.ok(check(), message)
}

function makeHost(overrides: Partial<Host> = {}): Host {
  return {
    id: 'h-test',
    name: 'Test Host',
    address: '192.0.2.31',
    port: 22,
    user: 'ops',
    os: 'linux',
    auth: 'password',
    group: 'Lab',
    proxy: { type: 'direct' },
    ...overrides,
  }
}

test('Phase 5 SSH import: existing changed/unchanged hosts are never auto-selected and feedback snippet is strictly redacted', () => {
  const existing: Host[] = [
    makeHost({ id: 'saved-1', name: 'prod-api', sshAlias: 'prod-api', address: '192.0.2.10', port: 22, user: 'ops' }),
    makeHost({ id: 'saved-2', name: 'same-box', sshAlias: 'same-box', address: '192.0.2.11', port: 22, user: 'ops' }),
  ]
  const scanned = diffImportedHosts([
    {
      host: makeHost({ id: 'tmp-1', name: 'prod-api', sshAlias: 'prod-api', address: '192.0.2.10', port: 2222, user: 'ops' }),
      sourceAlias: 'prod-api',
      unrecognized: ['CanonicalizeHostname', 'ControlPersist'],
    },
    {
      host: makeHost({ id: 'tmp-2', name: 'same-box', sshAlias: 'same-box', address: '192.0.2.11', port: 22, user: 'ops' }),
      sourceAlias: 'same-box',
    },
    {
      host: makeHost({ id: 'tmp-3', name: 'brand-new', sshAlias: 'brand-new', address: '192.0.2.99', port: 2200, user: 'deploy' }),
      sourceAlias: 'brand-new',
      unrecognized: ['canonicalizehostname'],
    },
    {
      host: makeHost({ id: 'tmp-4', name: 'warn-host', sshAlias: 'warn-host', address: '192.0.2.88', port: 22, user: 'deploy' }),
      sourceAlias: 'warn-host',
      warning: '请手动选择私钥',
    },
  ], existing)

  assert.equal(scanned[0].status, 'changed')
  assert.equal(scanned[1].status, 'unchanged')
  assert.equal(scanned[2].status, 'new')

  // Only brand-new without warnings is pre-selected; existing changed/unchanged hosts are NOT auto-selected.
  assert.deepEqual(defaultSelectedImportIds(scanned), ['tmp-3'])

  const snippet = buildRedactedSshImportFeedback(scanned)
  assert.match(snippet, /canonicalizehostname <redacted> # seen 2x/)
  assert.match(snippet, /controlpersist <redacted> # seen 1x/)
  // Must NEVER leak hostnames, IPs, aliases, or usernames.
  assert.doesNotMatch(snippet, /192\.0\.2\.|prod-api|brand-new|deploy|ops/i)
  assert.equal(buildRedactedSshImportFeedback([scanned[1]]), '')

  // linkImportedJumps resolves jumpHostId against previously saved bastions without overwriting them.
  const existingBastion = makeHost({ id: 'saved-bastion', name: 'bastion', sshAlias: 'bastion', address: '192.0.2.5', user: 'jump' })
  const importedInner = makeHost({ id: 'new-inner', name: 'inner', sshAlias: 'inner', address: '192.0.2.6', jumpHostId: 'bastion' })
  const linked = linkImportedJumps([importedInner], [existingBastion])
  assert.equal(linked[0].jumpHostId, 'saved-bastion')
})

test('Phase 5 i18n: host presets, common directories, and snippet library expose clean bilingual labels', () => {
  try {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      setUiLocale(locale)
      for (const preset of HOST_PRESETS) {
        assert.ok(preset.label.length > 0 && preset.desc.length > 0)
        if (locale === 'en-US') assert.doesNotMatch(preset.label + preset.desc, /[\u4e00-\u9fff]/)
      }
      for (const dir of COMMON_DIRS) {
        assert.ok(dir.label.length > 0 && dir.hint.length > 0)
        if (locale === 'en-US') assert.doesNotMatch(dir.label + dir.hint, /[\u4e00-\u9fff]/)
      }
      for (const snip of SNIPPET_LIBRARY) {
        assert.ok(snip.name.length > 0 && snip.desc.length > 0 && snip.command.length > 0)
        if (locale === 'en-US') assert.doesNotMatch(snip.name + snip.desc, /[\u4e00-\u9fff]/)
      }
    }
  } finally {
    setUiLocale('zh-CN')
  }
})

test('Phase 5 SSH import: scanConfig binds IdentityFile by local path reference only and never exposes private key content', async t => {
  const home = await mkdtemp(join(tmpdir(), 'astra-p5-ssh-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const sshDir = join(home, '.ssh')
  await mkdir(sshDir, { recursive: true })
  const secretKeyBody = '-----BEGIN OPENSSH PRIVATE KEY-----\nSYNTHETIC_DO_NOT_COPY_KEY_CONTENT\n-----END OPENSSH PRIVATE KEY-----\n'
  const keyFile = join(sshDir, 'id_ed25519_lab')
  await writeFile(keyFile, secretKeyBody)
  await writeFile(join(sshDir, 'config'), [
    'Host staging-box',
    '  HostName 192.0.2.42',
    '  Port 2222',
    '  User deploy',
    '  IdentityFile ~/.ssh/id_ed25519_lab',
  ].join('\n'))

  const registeredPaths: string[] = []
  const rows = await scanConfig(home, path => {
    registeredPaths.push(path)
    return { id: 'tok-1', name: 'id_ed25519_lab' }
  })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].host.address, '192.0.2.42')
  assert.equal(rows[0].host.port, 2222)
  assert.equal(rows[0].host.user, 'deploy')
  assert.equal(rows[0].host.auth, 'key')
  assert.deepEqual(rows[0].key, { id: 'tok-1', name: 'id_ed25519_lab' })
  assert.equal(registeredPaths.length, 1)
  assert.equal(registeredPaths[0], keyFile)
  assert.doesNotMatch(JSON.stringify(rows), /SYNTHETIC_DO_NOT_COPY_KEY_CONTENT|BEGIN OPENSSH PRIVATE KEY/)
})

test('Phase 5 reconnect (network switch): classifies OS network-switch errors as transient, keeps auth/fingerprint fatal, and enforces bounded backoff', () => {
  assert.deepEqual(RECONNECT_DELAYS, [1, 2, 4, 8, 16, 30])
  assert.equal(RECONNECT_LIMIT, 10)
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 9].map(i => reconnectDelaySeconds(i)),
    [1, 2, 4, 8, 16, 30, 30, 30],
  )
  for (const code of ['ENETUNREACH', 'ENETDOWN', 'ENETRESET', 'ECONNABORTED', 'EADDRNOTAVAIL', 'EAI_AGAIN', 'ECONNRESET', 'ETIMEDOUT']) {
    const err = Object.assign(new Error('network changed'), { code })
    assert.equal(isTransientFailure(err), true, code)
  }
  assert.match(explain(Object.assign(new Error('net'), { code: 'ENETDOWN' })), /网络接口已切换/)
  assert.match(explain(Object.assign(new Error('net'), { code: 'ENETRESET' })), /网络接口已切换/)

  for (const fatal of [
    Object.assign(new Error('auth failed'), { level: 'client-authentication' }),
    new Error('[SSH_AUTH] 身份验证失败'),
    new Error('[SSH_FINGERPRINT] 主机指纹发生变化'),
    new Error('[SSH_JUMP_AUTH] 跳板机认证失败'),
    new Error('[SSH_JUMP_FINGERPRINT] 跳板机指纹变化'),
  ]) {
    assert.equal(isTransientFailure(fatal), false, fatal.message)
  }
})

async function createSshServer(t: TestContext, opts: { allowForward?: boolean } = {}) {
  const peers: Connection[] = []
  const logins: string[] = []
  const key = ssh2.utils.generateKeyPairSync('ed25519')
  const server = new ssh2.Server({ hostKeys: [key.private] }, client => {
    peers.push(client)
    client.on('error', () => {})
    client.on('authentication', ctx => { logins.push(ctx.username); ctx.accept() })
    if (opts.allowForward) {
      client.on('tcpip', (accept, _reject, info) => {
        const downstream = createConnection(info.destPort, info.destIP)
        downstream.once('connect', () => {
          const stream = accept()
          downstream.pipe(stream)
          stream.pipe(downstream)
          stream.on('close', () => downstream.destroy())
          downstream.on('close', () => stream.close())
        })
        downstream.on('error', () => {})
      })
    }
    client.on('session', accept => {
      const ch = accept()
      ch.on('pty', allow => allow?.())
      ch.on('exec', (allow, _reject, info) => {
        const stream = allow()
        if (info.command === 'exit 0') {
          stream.exit(0)
          stream.end()
        }
      })
      ch.on('shell', allow => {
        const stream = allow()
        stream.on('data', () => {})
      })
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
  const port = (server.address() as { port: number }).port
  t.after(async () => {
    for (const p of peers) p.end()
    await new Promise<void>(resolve => server.close(() => resolve()))
  })
  return { server, port, peers, logins, key }
}

test('Phase 5 reconnect (sleep/wake): probeLiveness detects dead post-sleep transport, pauses/resumes continuity, and preserves production review', async t => {
  const srv = await createSshServer(t)
  const events: DesktopEvent[] = []
  const continuityCalls: string[] = []
  const profile = makeHost({ id: 'sleep-prod', name: 'Prod-Sleep', address: '127.0.0.1', port: srv.port, production: true })
  const sessions = new Map<string, RemoteConnection>()
  const fakeLogs = {
    has: () => true,
    pause: () => continuityCalls.push('log:pause'),
    resume: () => continuityCalls.push('log:resume'),
    stop: async () => continuityCalls.push('log:stop'),
  } as unknown as Parameters<typeof applySessionContinuity>[2]
  const fakeWatch = {
    pause: () => continuityCalls.push('watch:pause'),
    resume: async () => continuityCalls.push('watch:resume'),
    stop: () => continuityCalls.push('watch:stop'),
  } as unknown as Parameters<typeof applySessionContinuity>[3]
  const fakeDrag = { clear: async () => {} } as unknown as Parameters<typeof applySessionContinuity>[4]

  const emit = (ev: DesktopEvent) => {
    events.push(ev)
    applySessionContinuity(ev, sessions, fakeLogs, fakeWatch, fakeDrag)
  }
  const conn = new RemoteConnection('sleep-s1', profile, emit, () => {})
  sessions.set(conn.id, conn)
  const challenges = new Challenges(emit, 10000)
  t.after(() => { challenges.cancelAll(); conn.disconnect() })

  const verify = async () => {}
  await conn.open({}, { cols: 80, rows: 24 }, verify, {
    confirmProductionReconnect: async (identity, signal) =>
      await challenges.request({
        type: 'production-reconnect', sessionId: conn.id, hostName: profile.name,
        target: profile.user + '@' + identity.target, fingerprint: identity.fingerprint,
      }, signal) === true,
  })
  assert.equal(srv.logins.length, 1)

  // Simulate OS wake-up finding a dead underlying socket: probeLiveness must trigger reconnect.
  const sock = (conn as unknown as { client: { _sock?: { destroy: () => void } } }).client._sock
  assert.ok(sock)
  sock.destroy()
  const alive = await conn.probeLiveness()
  assert.equal(alive, false)
  await until(() => events.some(e => e.kind === 'reconnecting'), 'expected reconnecting event on wake')
  assert.ok(continuityCalls.includes('log:pause'))
  assert.ok(continuityCalls.includes('watch:pause'))

  // Production host MUST pause at production-reconnect challenge before second login!
  await until(() => events.some(e => e.kind === 'challenge'), 'expected production review on wake reconnect')
  assert.equal(srv.logins.length, 1)
  const challenge = events.find(e => e.kind === 'challenge')!
  assert.equal(challenge.kind, 'challenge')
  challenges.answer(challenge.request.id, true)
  await until(() => events.some(e => e.kind === 'reconnected'), 'expected reconnected after approving production review')
  assert.equal(srv.logins.length, 2)
  assert.ok(continuityCalls.includes('log:resume'))
  assert.ok(continuityCalls.includes('watch:resume'))
})

test('Phase 5 reconnect (jump-host drop): bastion disconnect rebuilds chain and still enforces production destination review', async t => {
  const bastion = await createSshServer(t, { allowForward: true })
  const dest = await createSshServer(t)
  const events: DesktopEvent[] = []
  const emit = (ev: DesktopEvent) => { events.push(ev) }
  const bastionHost = makeHost({ id: 'bastion', name: 'Bastion', address: '127.0.0.1', port: bastion.port, user: 'jump', production: false })
  const destHost = makeHost({ id: 'prod-dest', name: 'Prod-Inner', address: '127.0.0.1', port: dest.port, user: 'ops', production: true })

  const conn = new RemoteConnection('jump-s1', destHost, emit, () => {})
  const challenges = new Challenges(emit, 10000)
  t.after(() => { challenges.cancelAll(); conn.disconnect() })

  await conn.open({}, { cols: 80, rows: 24 }, async () => {}, {
    chain: [{ host: bastionHost, logon: {} }],
    confirmProductionReconnect: async (identity, signal) =>
      await challenges.request({
        type: 'production-reconnect', sessionId: conn.id, hostName: destHost.name,
        target: destHost.user + '@' + identity.target, fingerprint: identity.fingerprint,
      }, signal) === true,
  })
  assert.equal(bastion.logins.length, 1)
  assert.equal(dest.logins.length, 1)

  // Drop the bastion jump connection (simulating jump-host disconnect)
  bastion.peers[0].end()
  await until(() => events.some(e => e.kind === 'reconnecting'), 'expected reconnecting after bastion drop')
  const reconnecting = events.find(e => e.kind === 'reconnecting')!
  assert.equal(reconnecting.kind, 'reconnecting')
  assert.match(reconnecting.reason ?? '', /跳板机|断开/)

  // Even after bastion reconnects, production destination MUST pause before authenticating!
  await until(() => events.some(e => e.kind === 'challenge'), 'expected production review after jump drop')
  assert.equal(dest.logins.length, 1)
  const challenge = events.find(e => e.kind === 'challenge')!
  assert.equal(challenge.kind, 'challenge')
  challenges.answer(challenge.request.id, true)
  await until(() => events.some(e => e.kind === 'reconnected'), 'expected reconnected after approving jump-chain production review')
  assert.equal(bastion.logins.length, 2)
  assert.equal(dest.logins.length, 2)
})

test('Phase 5 HostBanner renders attempt cap (N/10), failure reason, and reconnected boundary tooltip in both locales', () => {
  const h = makeHost({ name: 'Edge', production: false })
  const render = (fields: Partial<Session>) =>
    renderToStaticMarkup(createElement(HostBanner, {
      s: { id: 's1', state: 'connected', host: h, label: h.name, ...fields } as Session,
      ws: { hosts: [h], broadcastInput: false } as Workspace,
    }))
  try {
    setUiLocale('zh-CN')
    const retryZh = render({
      state: 'connecting',
      reconnectingInfo: { attempt: 2, delayMs: 4000, hop: 'Bastion', reason: '网络接口已切换或暂不可用，请检查网络连接' },
    })
    assert.match(retryZh, /2\/10/)
    assert.match(retryZh, /Bastion/)
    assert.match(retryZh, /原因：.*网络接口已切换/)
    const reconnectedZh = render({ reconnectedAt: new Date(2026, 0, 2, 9, 10, 11).getTime() })
    assert.match(reconnectedZh, /前台进程/)

    setUiLocale('en-US')
    const retryEn = render({
      state: 'connecting',
      reconnectingInfo: { attempt: 3, delayMs: 8000, reason: '网络接口已切换或暂不可用，请检查网络连接' },
    })
    assert.match(retryEn, /3\/10/)
    assert.match(retryEn, /Reason: .*Network interface changed/)
    const reconnectedEn = render({ reconnectedAt: new Date(2026, 0, 2, 9, 10, 11).getTime() })
    assert.match(reconnectedEn, /foreground processes/)
  } finally {
    setUiLocale('zh-CN')
  }
})

test('Phase 5 reconnect (sleep/wake while already backing off): probeLiveness expedites backoff and still requires production review', async t => {
  const srv = await createSshServer(t)
  const events: DesktopEvent[] = []
  const profile = makeHost({ id: 'wake-backoff', name: 'Prod-Wake', address: '127.0.0.1', port: srv.port, production: true })
  const emit = (ev: DesktopEvent) => { events.push(ev) }
  const conn = new RemoteConnection('wake-s2', profile, emit, () => {})
  const challenges = new Challenges(emit, 10000)
  t.after(() => { challenges.cancelAll(); conn.disconnect() })

  await conn.open({}, { cols: 80, rows: 24 }, async () => {}, {
    confirmProductionReconnect: async (identity, signal) =>
      await challenges.request({
        type: 'production-reconnect', sessionId: conn.id, hostName: profile.name,
        target: profile.user + '@' + identity.target, fingerprint: identity.fingerprint,
      }, signal) === true,
  })
  assert.equal(srv.logins.length, 1)

  // Drop transport -> enters backoff timer (1s+), then call probeLiveness() immediately as if OS woke from sleep.
  srv.peers[0].end()
  await until(() => events.some(e => e.kind === 'reconnecting'), 'expected reconnecting after drop')
  const stillAlive = await conn.probeLiveness()
  assert.equal(stillAlive, false)

  // Denying production review on wake MUST abort without authenticating a second time!
  await until(() => events.some(e => e.kind === 'challenge'), 'expected production review challenge')
  assert.equal(srv.logins.length, 1)
  const challenge = events.find(e => e.kind === 'challenge')!
  assert.equal(challenge.kind, 'challenge')
  challenges.answer(challenge.request.id, false)
  await until(() => events.some(e => e.kind === 'closed'), 'expected closed after declining production review')
  assert.equal(srv.logins.length, 1)
})
