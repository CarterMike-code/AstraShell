import { execFileSync } from 'node:child_process'
import { appendFileSync, globSync, readFileSync } from 'node:fs'
import { relative, sep } from 'node:path'

const baselinePath = '.github/coverage-baseline.json'
const metrics = ['lines', 'statements', 'branches', 'functions'] as const
type Metric = (typeof metrics)[number]
type Floors = Record<string, Record<Metric, number>>
type Coverage = Record<string, Record<Metric, { covered: number; total: number }>>

export const core = {
  Approvals: [
    'src/core/beginner.ts',
    'src/core/ai-agent.ts',
    'src/core/ai-app-control.ts',
    'src/core/ai-runbook.ts',
    'electron/agent-api.ts',
  ],
  'File operations': [
    'electron/files.ts',
    'electron/ai-edits.ts',
    'electron/remote-trash.ts',
    'src/core/file-removal.ts',
  ],
  Snapshots: [
    'src/core/file-backups.ts',
    'src/core/ai-edits.ts',
    'electron/undo-store.ts',
    'electron/undo-manager.ts',
  ],
  'IPC validation': ['electron/ipc-validate.ts'],
}

function previousFloors(): Floors | undefined {
  const sha = process.env.COVERAGE_BASE_SHA
  if (!sha && !process.env.GITHUB_ACTIONS) return
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('Missing or invalid coverage base commit')
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' })
  // Only the PR introducing this gate has no baseline on its base branch.
  if (!git('ls-tree', '--name-only', sha, '--', baselinePath).trim()) return
  return JSON.parse(git('show', sha + ':' + baselinePath))
}

export function checkCoverage(files: Coverage, sources: string[], floors: Floors, previous?: Floors) {
  const groups = { Overall: sources, ...core }
  const errors: string[] = []
  const rows = [
    '| Scope | Lines | Statements | Branches | Functions |',
    '| --- | ---: | ---: | ---: | ---: |',
  ]
  for (const scope of Object.keys(previous ?? {})) {
    if (!Object.hasOwn(groups, scope)) errors.push('Removed coverage gate: ' + scope)
  }
  for (const [scope, names] of Object.entries(groups)) {
    const values = metrics.map(metric => {
      let covered = 0
      let total = 0
      for (const name of names) {
        const count = files[name]?.[metric]
        if (
          !count ||
          !Number.isSafeInteger(count.total) ||
          !Number.isSafeInteger(count.covered) ||
          count.covered < 0 ||
          count.covered > count.total
        ) {
          throw new Error('Missing or invalid ' + metric + ' coverage for ' + name)
        }
        covered += count.covered
        total += count.total
      }
      if (!total) throw new Error('Empty ' + metric + ' report for ' + scope)
      // Match Istanbul's two decimal places, weighting by actual counts rather than per-file percentages.
      const actual = Math.floor((covered * 10000) / total) / 100
      const floor = floors[scope]?.[metric]
      const prior = previous?.[scope]?.[metric]
      const label = scope + ' ' + metric
      if (!Number.isFinite(floor) || floor < 0 || floor > 100) throw new Error('Invalid floor for ' + label)
      if (prior !== undefined && floor < prior)
        errors.push(label + ' floor lowered from ' + prior + ' to ' + floor)
      if (actual < floor) errors.push(label + ' fell below ' + floor + '%: ' + actual + '%')
      return actual.toFixed(2) + '% / ' + floor.toFixed(2) + '%'
    })
    rows.push('| ' + scope + ' | ' + values.join(' | ') + ' |')
  }
  return { errors, table: rows.join('\n') }
}

if (import.meta.main) {
  const tap = readFileSync('coverage/tests.tap', 'utf8')
  if (!/^# skipped 0$/m.test(tap) || !/^# todo 0$/m.test(tap) || !/^# pass [1-9]\d*$/m.test(tap)) {
    throw new Error(
      'Coverage requires the complete Windows suite. Enable TEST_SSH=1 and install the SSH fixture.',
    )
  }
  const report: Coverage = JSON.parse(readFileSync('coverage/coverage-summary.json', 'utf8'))
  const normalize = (name: string) => relative('.', name).split(sep).join('/')
  const files = Object.fromEntries(Object.entries(report).map(([name, counts]) => [normalize(name), counts]))
  const sources = globSync(['src/**/*.ts', 'src/**/*.tsx', 'electron/**/*.ts']).map(normalize)
  const floors: Floors = JSON.parse(readFileSync(baselinePath, 'utf8'))
  const { errors, table } = checkCoverage(files, sources, floors, previousFloors())
  const summary = '### Windows Node coverage (actual / floor)\n\n' + table + '\n'
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  for (const error of errors) console.error(error)
  if (errors.length) process.exitCode = 1
}
