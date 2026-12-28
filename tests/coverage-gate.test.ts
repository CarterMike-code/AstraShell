import assert from 'node:assert/strict'
import test from 'node:test'
import { checkCoverage, core } from '../scripts/check-coverage.ts'

function fixture() {
  const sources = Object.values(core).flat()
  const files = Object.fromEntries(
    sources.map(name => {
      const count = { covered: 1, total: 1 }
      return [name, { lines: count, statements: count, branches: count, functions: count }]
    }),
  )
  const floors = Object.fromEntries(
    ['Overall', ...Object.keys(core)].map(scope => [
      scope,
      { lines: 50, statements: 50, branches: 50, functions: 50 },
    ]),
  )
  return { files, sources, floors }
}

test('coverage weights actual counts and blocks a core regression even when the overall result passes', () => {
  const { files, sources, floors } = fixture()
  // Weight 4 snapshot files so combined lines = 4 / 10 (40.00%), below the 50% floor.
  files[core.Snapshots[0]].lines = { covered: 1, total: 7 }
  const { table, errors } = checkCoverage(files, sources, floors)
  assert.match(table, /Snapshots \| 40\.00%/)
  assert.deepEqual(errors, ['Snapshots lines fell below 50%: 40%'])
})

test('a passing report cannot lower or drop a committed floor', () => {
  const { files, sources, floors } = fixture()
  const prior = structuredClone(floors)
  floors.Overall.branches = 51
  assert.deepEqual(checkCoverage(files, sources, floors, prior).errors, [])
  floors.Approvals.branches = 49.99
  assert.deepEqual(checkCoverage(files, sources, floors, prior).errors, [
    'Approvals branches floor lowered from 50 to 49.99',
  ])
  delete floors.Snapshots
  assert.throws(() => checkCoverage(files, sources, floors, prior), /Invalid floor for Snapshots/)
})

test('coverage fails closed on unmeasured files, empty groups or invalid counters', () => {
  const { files, sources, floors } = fixture()
  assert.throws(() => checkCoverage(files, [...sources, 'src/new.ts'], floors), /src\/new.ts/)
  assert.throws(() => checkCoverage(files, [], floors), /Empty lines report/)
  files[core.Approvals[0]].functions = { total: 3, covered: 4 }
  assert.throws(() => checkCoverage(files, sources, floors), /invalid functions coverage/)
})
