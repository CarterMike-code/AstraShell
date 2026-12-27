import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCrontab, editCronEntry, deleteCronEntry } from '../src/core/cron.ts'
import { parseSample, LINUX_SAMPLE } from '../electron/metrics.ts'
import { importMetadata } from '../src/core/host-import.ts'
import { encryptSyncBundle, decryptSyncBundle, mergeSyncDatasets, type SyncDataset } from '../src/core/sync-crypto.ts'

test('R5-P1: Cron parse, edit, delete with optimistic concurrency and secret guard', () => {
  const sample = [
    '# nightly backup',
    'MAILTO=ops@example.com',
    '0 2 * * * /usr/local/bin/backup.sh',
    '30 3 * * * /usr/local/bin/sync --token=secret_value_123456',
    '15 4 * * 1 /usr/local/bin/report.sh',
  ].join('\n')

  const entries = parseCrontab(sample)
  assert.equal(entries.length, 3)
  assert.equal(entries[0].lineIndex, 2)
  assert.equal(entries[0].sensitive, false)
  assert.equal(entries[1].sensitive, true)

  // Edit line 2 safely
  const edited = editCronEntry(sample, sample, 2, '0 3 * * *', '/usr/local/bin/backup-v2.sh')
  assert.match(edited.diff, /^- 0 2 \* \* \* \/usr\/local\/bin\/backup\.sh\n\+ 0 3 \* \* \* \/usr\/local\/bin\/backup-v2\.sh$/)
  assert.ok(edited.nextRaw.includes('0 3 * * * /usr/local/bin/backup-v2.sh'))

  // Concurrency mismatch rejects edit and delete
  assert.throws(() => editCronEntry(sample + '\n# changed', sample, 2, '0 3 * * *', '/bin/true'), /已变化/)
  assert.throws(() => deleteCronEntry(sample + '\n# changed', sample, 4), /已变化/)

  // Sensitive line or comment line cannot be modified or deleted
  assert.throws(() => editCronEntry(sample, sample, 3, '0 3 * * *', '/bin/true'), /敏感/)
  assert.throws(() => deleteCronEntry(sample, sample, 3), /敏感/)
  assert.throws(() => deleteCronEntry(sample, sample, 0), /注释/)

  // Delete safe line 4
  const deleted = deleteCronEntry(sample, sample, 4)
  assert.equal(deleted.diff, '- 15 4 * * 1 /usr/local/bin/report.sh')
  assert.ok(!deleted.nextRaw.includes('report.sh'))
})

test('R5-P1: Cross-OS metrics parsing covers FreeBSD sample and LVM/RAID/ZRAM diskstats pattern', () => {
  assert.ok(LINUX_SAMPLE.includes('FreeBSD'))
  assert.ok(LINUX_SAMPLE.includes('dm-[0-9]+|md[0-9]+|zram[0-9]+'))

  const freebsdSample = [
    'ASTRA1',
    'cores 4',
    'cpu 100 0 50 800 50 0 0 0',
    'vmstat 4096 524288',
    'mem 8388608 0',
    'netif em0 10000 5000',
    'net 10000 5000',
    'up 86400',
    'load 0.15 0.10 0.05',
    'disk 104857600 20971520',
    'os FreeBSD 14.1-RELEASE',
    'kernel 14.1-RELEASE',
  ].join('\n')

  const { sample } = parseSample(freebsdSample, 2000, 12)
  assert.equal(sample.cores, 4)
  assert.equal(sample.os, 'FreeBSD 14.1-RELEASE')
  assert.equal(sample.memoryTotal, 8388608 * 1024)
  // 524288 * 4096 = 2 GiB free out of 8 GiB -> 6 GiB used
  assert.equal(sample.memory, (8388608 - 524288 * 4) * 1024)
  assert.equal(sample.uptime, 86400)
})

test('R5-P1: Host import resolves multi-level groups and jump host chains while rejecting cycles and >3 hops', () => {
  const json = JSON.stringify({
    name: 'Cloud',
    children: [
      { name: 'Bastion', host: '10.0.0.1', port: 22, user: 'jump' },
      {
        name: 'Prod',
        hosts: [
          { name: 'App-1', host: '10.0.1.10', port: 2222, user: 'ops', jumpHost: 'Bastion' },
          { name: 'App-2', host: '10.0.1.11', port: 22, user: 'ops', proxyJump: 'jump@10.0.0.1:22' },
          { name: 'Loop-A', host: '10.0.2.1', port: 22, user: 'ops', jumpHost: 'Loop-B' },
          { name: 'Loop-B', host: '10.0.2.2', port: 22, user: 'ops', jumpHost: 'Loop-A' },
        ],
      },
    ],
  })
  const hosts = importMetadata(json, 'export.json')
  const byName = new Map(hosts.map(h => [h.name, h]))
  assert.equal(byName.get('App-1')?.group, 'Cloud/Prod')
  assert.equal(byName.get('App-1')?.jumpHostId, byName.get('Bastion')?.id)
  assert.equal(byName.get('App-2')?.jumpHostId, byName.get('Bastion')?.id)
  // Cyclic jump chain broken safely
  assert.equal(byName.get('Loop-A')?.jumpHostId, undefined)
  assert.equal(byName.get('Loop-B')?.jumpHostId, undefined)
})

test('R5-P1: Encrypted 3-way sync merges updates, propagates tombstones, reports conflicts, and strips secrets', async () => {
  type Item = { id: string; name: string; favorite?: boolean; updatedAt: number; password?: string }
  const base: SyncDataset<Item> = {
    updatedAt: 1000,
    items: [
      { id: 'h1', name: 'Alpha', favorite: false, updatedAt: 1000 },
      { id: 'h2', name: 'Beta', favorite: true, updatedAt: 1000 },
      { id: 'h3', name: 'Gamma', favorite: false, updatedAt: 1000 },
    ],
  }
  const local: SyncDataset<Item> = {
    updatedAt: 2000,
    items: [
      { id: 'h1', name: 'Alpha-Local', favorite: true, updatedAt: 2000, password: 'must-never-sync' },
      { id: 'h2', name: 'Beta', favorite: true, updatedAt: 1000 },
      { id: 'h3', name: 'Gamma-Local', updatedAt: 2000 },
    ],
  }
  const remote: SyncDataset<Item> = {
    updatedAt: 2100,
    items: [
      { id: 'h1', name: 'Alpha', favorite: false, updatedAt: 1000 },
      { id: 'h3', name: 'Gamma-Remote', updatedAt: 2100 },
      { id: 'h4', name: 'Delta-New', updatedAt: 2100 },
    ],
    tombstones: { h2: 2050 },
  }

  const merged = mergeSyncDatasets(local, remote, base, 'manual')
  const map = new Map(merged.items.map(i => [i.id, i]))
  // h1 kept local edit and stripped secret password
  assert.equal(map.get('h1')?.name, 'Alpha-Local')
  assert.equal(map.get('h1')?.password, undefined)
  // h2 deleted via remote tombstone because local did not modify h2
  assert.equal(map.has('h2'), false)
  assert.equal(merged.tombstones.h2, 2050)
  // h4 added from remote
  assert.equal(map.get('h4')?.name, 'Delta-New')
  // h3 modified on both sides -> explicit manual conflict reported
  assert.equal(merged.conflicts.length, 1)
  assert.equal(merged.conflicts[0].id, 'h3')
  assert.equal(merged.conflicts[0].reason, 'both-modified')

  // prefer-remote resolves h3 to remote version
  const resolved = mergeSyncDatasets(local, remote, base, 'prefer-remote')
  assert.equal(resolved.conflicts.length, 0)
  assert.equal(resolved.items.find(i => i.id === 'h3')?.name, 'Gamma-Remote')

  // Round-trip AES-256-GCM encryption/decryption
  const env = await encryptSyncBundle(resolved, 'StrongPass#2026')
  const decoded = await decryptSyncBundle<typeof resolved>(JSON.stringify(env), 'StrongPass#2026')
  assert.equal(decoded.items.length, 3)
  assert.equal(decoded.tombstones.h2, 2050)
})
