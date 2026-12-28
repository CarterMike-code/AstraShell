import { uiText } from './ui-text'
// Controlled multi-host Fleet Ops & declarative Runbook engine.
// Enforces risk grading, canary batching, human confirmation on mutations/prod, and secret redaction.

import { detectRisk, type RiskLevel } from './beginner'
import { redactForChat } from './privacy'

export interface RunbookStep {
  id: string
  title: string
  command: string
  timeoutMs?: number
}

export interface OpsRunbook {
  id: string
  name: string
  description?: string
  canaryCount?: number
  stopOnCanaryFailure?: boolean
  steps: RunbookStep[]
}

export interface FleetTarget {
  sessionId: string
  hostId: string
  hostName: string
  production?: boolean
}

export interface FleetStepOutcome {
  stepId: string
  command: string
  risk: RiskLevel
  status: 'ok' | 'failed' | 'denied' | 'skipped'
  exitCode?: number | null
  output?: string
  durationMs: number
}

export interface FleetHostReport {
  target: FleetTarget
  batch: 'canary' | 'rollout'
  status: 'ok' | 'failed' | 'denied' | 'aborted'
  steps: FleetStepOutcome[]
}

export interface FleetRunReport {
  runbookId: string
  runbookName: string
  startedAt: number
  finishedAt: number
  abortedAfterCanary: boolean
  hosts: FleetHostReport[]
}

export function validateRunbook(runbook: OpsRunbook, token = ''): OpsRunbook {
  if (!runbook || typeof runbook.id !== 'string' || !runbook.id.trim() || typeof runbook.name !== 'string' || !runbook.name.trim()) {
    throw new Error(uiText('runbook.runbookRequiresAValidIdAndName'))
  }
  if (!Array.isArray(runbook.steps) || !runbook.steps.length || runbook.steps.length > 20) {
    throw new Error(uiText('runbook.runbooksRequire120Steps'))
  }
  const steps = runbook.steps.map((step, idx) => {
    const cmd = String(step.command ?? '').trim()
    // oxlint-disable-next-line no-control-regex -- Each command must be a single line without terminal controls.
    if (!cmd || cmd.length > 1000 || /[\x00-\x1f\x7f]/.test(cmd)) throw new Error(uiText('runbook.invalidCommandAtStepP0', idx + 1))
    if (redactForChat(cmd, token) !== cmd || /\b(?:password|passphrase|secret|api[-_]?key)\b/i.test(cmd)) {
      throw new Error(uiText('runbook.stepP0WasRejectedBecauseItsCommand', idx + 1))
    }
    return {
      id: String(step.id || `step-${idx + 1}`),
      title: String(step.title || uiText('runbook.stepP0', idx + 1)).slice(0, 120),
      command: cmd,
      timeoutMs: Math.min(60000, Math.max(1000, Number(step.timeoutMs) || 15000)),
    }
  })
  const canaryCount = runbook.canaryCount !== undefined ? Math.max(0, Math.min(10, Math.trunc(runbook.canaryCount))) : 1
  return {
    id: runbook.id.trim().slice(0, 64),
    name: runbook.name.trim().slice(0, 120),
    description: runbook.description ? redactForChat(String(runbook.description), token).slice(0, 300) : undefined,
    canaryCount,
    stopOnCanaryFailure: runbook.stopOnCanaryFailure !== false,
    steps,
  }
}

export function serializeRunbook(runbook: OpsRunbook, token = ''): string {
  const clean = validateRunbook(runbook, token)
  return JSON.stringify({ format: 'AstraShell-Runbook', version: 1, runbook: clean }, null, 2)
}

export function parseRunbookJson(raw: string, token = ''): OpsRunbook {
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { throw new Error(uiText('runbook.invalidRunbookJson')) }
  if (!parsed || typeof parsed !== 'object') throw new Error(uiText('runbook.invalidRunbookFormat'))
  const body = 'runbook' in parsed ? (parsed as { runbook: OpsRunbook }).runbook : (parsed as OpsRunbook)
  return validateRunbook(body, token)
}

export async function executeFleetRunbook(
  runbookInput: OpsRunbook,
  targets: FleetTarget[],
  deps: {
    token?: string
    exec: (sessionId: string, command: string, timeoutMs: number) => Promise<{ stdout: string; stderr: string; exitCode: number | null; durationMs: number }>
    approve: (req: { target: FleetTarget; step: RunbookStep; risk: RiskLevel; reason: string }) => Promise<boolean>
  },
): Promise<FleetRunReport> {
  const token = deps.token ?? ''
  const runbook = validateRunbook(runbookInput, token)
  if (!targets.length || targets.length > 50) throw new Error(uiText('runbook.select150Hosts'))
  const startedAt = Date.now()
  const canarySize = Math.min(targets.length, runbook.canaryCount ?? 1)
  const canaryTargets = targets.slice(0, canarySize)
  const rolloutTargets = targets.slice(canarySize)
  const hosts: FleetHostReport[] = []

  const runOnHost = async (target: FleetTarget, batch: 'canary' | 'rollout'): Promise<FleetHostReport> => {
    const outcomes: FleetStepOutcome[] = []
    let status: FleetHostReport['status'] = 'ok'
    for (const step of runbook.steps) {
      const risk = detectRisk(step.command)
      const needsConfirm = risk.level !== 'safe' || target.production === true
      if (needsConfirm) {
        const ok = await deps.approve({
          target,
          step,
          risk: risk.level,
          reason: target.production ? uiText('runbook.productionHostManualApprovalRequired') : (risk.reason || uiText('runbook.manualApprovalRequiredForChanges')),
        })
        if (!ok) {
          outcomes.push({ stepId: step.id, command: step.command, risk: risk.level, status: 'denied', durationMs: 0 })
          status = 'denied'
          break
        }
      }
      const res = await deps.exec(target.sessionId, step.command, step.timeoutMs ?? 15000)
      const output = redactForChat((res.stdout + '\n' + res.stderr).trim(), token).slice(0, 4000)
      if (res.exitCode !== 0) {
        outcomes.push({ stepId: step.id, command: step.command, risk: risk.level, status: 'failed', exitCode: res.exitCode, output, durationMs: res.durationMs })
        status = 'failed'
        break
      }
      outcomes.push({ stepId: step.id, command: step.command, risk: risk.level, status: 'ok', exitCode: 0, output, durationMs: res.durationMs })
    }
    return { target, batch, status, steps: outcomes }
  }

  let abortedAfterCanary = false
  for (const t of canaryTargets) {
    const report = await runOnHost(t, 'canary')
    hosts.push(report)
    if (report.status !== 'ok' && runbook.stopOnCanaryFailure) abortedAfterCanary = true
  }

  if (abortedAfterCanary) {
    for (const t of rolloutTargets) {
      hosts.push({
        target: t,
        batch: 'rollout',
        status: 'aborted',
        steps: runbook.steps.map(s => ({ stepId: s.id, command: s.command, risk: detectRisk(s.command).level, status: 'skipped', durationMs: 0 })),
      })
    }
  } else {
    for (const t of rolloutTargets) {
      hosts.push(await runOnHost(t, 'rollout'))
    }
  }

  return { runbookId: runbook.id, runbookName: runbook.name, startedAt, finishedAt: Date.now(), abortedAfterCanary, hosts }
}
