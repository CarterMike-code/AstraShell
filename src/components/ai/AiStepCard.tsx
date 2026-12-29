import { useState } from 'react'
import { Check, ChevronDown, ChevronRight, LoaderCircle, ShieldAlert, X } from 'lucide-react'
import { t } from '../../core/i18n'
import { uiText } from '../../core/ui-text'
import { sessionFsUndos } from '../../core/ai-edits'
import { inferToolRecoverability } from '../../core/ai-agent'
import type { AgentStepRecord } from '../../core/llm-types'
import { ApprovalCard } from '../ApprovalCard'
import type { UI } from '../common'

export function StepCard({
  ws, step, getFsUndos = sessionFsUndos,
}: UI & { step: AgentStepRecord; getFsUndos?: typeof sessionFsUndos }) {
  const [open, setOpen] = useState(false)
  const hasOutput = Boolean(step.output?.trim())
  const undo = step.undo
  const fsUndo = step.fsUndo
  const [restoring, setRestoring] = useState(false)

  const restoreFs = () => {
    const s = ws.active
    if (!s || s.id !== fsUndo?.sessionId || !fsUndo || ws.chatRunning || restoring) return
    if (!s.demo && window.astra?.aiRestoreBackup) {
      setRestoring(true)
      void ws.restoreAiBackup(fsUndo.key).then(() => {
        delete step.fsUndo
        step.output = uiText('undo.restoredNotice')
        ws.update()
      }, e => {
        ws.notify(e instanceof Error ? e.message : String(e), 'error')
      }).finally(() => setRestoring(false))
      return
    }
    const desc = fsUndo.op === 'mkdir'
      ? uiText('ai.deleteEmptyDirectoryP0', fsUndo.path)
      : fsUndo.op === 'rename'
        ? uiText('ai.renameP0BackToP1', fsUndo.target, fsUndo.path)
        : uiText('ai.restorePermissionsOnP0ToP1', fsUndo.path, fsUndo.previousMode?.toString(8).padStart(3, '0'))
    ws.show({
      type: 'confirm', title: uiText('ai.undoSftpChange'), danger: true, confirm: uiText('ai.confirmUndo'),
      message: uiText('ai.p0P1UndoWillStopIfAnother', s.host.name, desc),
      action: async () => {
        if (ws.active !== s || s.state !== 'connected' || ws.chatRunning || step.fsUndo !== fsUndo) throw new Error(uiText('ai.theSessionOrTaskChanged'))
        setRestoring(true)
        try {
          const msg = await getFsUndos(s).undo(fsUndo.key, a => s.change(a))
          delete step.fsUndo
          step.output = msg
          ws.update()
          ws.notify(msg)
        } finally { setRestoring(false) }
      },
    })
  }

  const restore = () => {
    const s = ws.active
    if (!s || s.id !== undo?.sessionId || !undo || ws.chatRunning || restoring) return
    if (!s.demo && window.astra?.aiRestoreBackup) {
      setRestoring(true)
      void ws.restoreAiBackup(undo.key).then(() => {
        delete step.undo
        step.output = uiText('ai.undoneByUser') + undo.path
        ws.update()
      }, e => {
        ws.notify(e instanceof Error ? e.message : String(e), 'error')
      }).finally(() => setRestoring(false))
      return
    }
    ws.show({
      type: 'confirm', title: uiText('error.restoreTheFileFromBeforeThisChange'), danger: true, confirm: uiText('error.restoreSnapshot'),
      message: s.host.name + ' · ' + (undo.created ? uiText('ai.deleteTheNewlyCreatedFile') : uiText('ai.restoreThePreviousVersionOf')) + undo.path + uiText('ai.undoWillStopIfTheFileHas'),
      action: async () => {
        if (ws.active !== s || s.state !== 'connected' || ws.chatRunning || step.undo !== undo) throw new Error(uiText('ai.theSessionOrTaskChanged'))
        setRestoring(true)
        try {
          await ws.restoreAiBackup(undo.key)
          delete step.undo
          step.output = uiText('ai.undoneByUser') + undo.path
          ws.update()
        } finally { setRestoring(false) }
      },
    })
  }

  return (
    <div className={'agent-step ' + step.state}>
      <div className="agent-step-head">
        <span className="agent-step-icon">
          {step.state === 'running' ? (
            <LoaderCircle size={13} className="spin" />
          ) : step.state === 'awaiting' ? (
            <ShieldAlert size={13} />
          ) : step.state === 'done' ? (
            <Check size={13} />
          ) : (
            <X size={13} />
          )}
        </span>
        <button
          type="button"
          className="agent-step-toggle"
          disabled={!hasOutput}
          onClick={() => hasOutput && setOpen(!open)}
        >
          <strong>{step.label}</strong>
          <code>{step.detail}</code>
          {step.durationMs !== undefined && <small>{step.durationMs}ms</small>}
          {hasOutput && (open ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}
        </button>
      </div>

      {step.state === 'awaiting' && (
        <div className="agent-step-confirm">
          <ApprovalCard
            model={{
              source: 'ai',
              hostName: step.hostName || ws.active?.host.name || '',
              hostUser: ws.active?.host.user,
              hostAddress: ws.active?.host.address,
              production: step.production || ws.active?.host.production,
              action: step.detail,
              risk: step.risk,
              reason: step.reason || uiText('ai.thisActionMayChangeSystemStateOr'),
              recoverability: step.recoverability ?? inferToolRecoverability(step.call),
              preview: step.preview?.patch,
              created: step.preview?.created,
              canFill: step.call.name === 'run_command' || step.call.name === 'send_terminal_input',
            }}
            onReject={() => ws.resolveStepConfirm(step.id, false)}
            onCopy={() => void ws.copy(step.detail)}
            onFill={() => ws.fillStepCommand(step)}
            onExecute={() => ws.resolveStepConfirm(step.id, true)}
          />
          {step.preview && <span>{uiText('ai.onlyTheLast8ChangesForThis')}</span>}
        </div>
      )}

      {undo && <button
        className="link agent-undo" type="button" onClick={restore}
        disabled={ws.chatRunning || restoring || ws.activeId !== undo.sessionId || ws.active?.state !== 'connected'}
        title={uiText('ai.onlyTheLast8FileChangesOn')}
      >{restoring ? uiText('ai.undoing') : uiText('error.restoreSnapshot')}</button>}
      {fsUndo && <button
        className="link agent-undo" type="button" onClick={restoreFs}
        disabled={ws.chatRunning || restoring || ws.activeId !== fsUndo.sessionId || ws.active?.state !== 'connected'}
        title={uiText('ai.onlyTheLast8SftpDirectoryRename')}
      >{restoring ? uiText('ai.undoing') : t(ws.prefs.locale, 'ai.undoFs')}</button>}
      {open && hasOutput && <pre className="agent-step-out">{step.output}</pre>}
    </div>
  )
}
