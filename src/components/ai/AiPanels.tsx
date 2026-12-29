import { Download, LoaderCircle, Sparkles, Trash2, Upload } from 'lucide-react'
import { t } from '../../core/i18n'
import { uiText } from '../../core/ui-text'
import { MEMORY_KINDS, type AiMemoryKind } from '../../core/ai-memory'
import type { UI } from '../common'
import { tokenLabel } from './AiControls'

export function AiUsagePanel({ ws, onClose }: UI & { onClose: () => void }) {
  const summary = ws.aiUsageSummary
  const models = Object.entries(summary.byModel)
  const loc = ws.prefs.locale
  return (
    <div className="ai-memory-panel" role="region" aria-label={uiText('ai.aiUsageAndCost')}>
      <div className="ai-memory-head">
        <strong>{t(loc, 'ai.usage')}</strong>
        <div className="ai-memory-actions">
          {summary.requests > 0 && <button type="button" className="link" onClick={() => ws.clearAiUsage()}>{t(loc, 'ai.usageReset')}</button>}
          <button type="button" className="link" onClick={onClose}>{t(loc, 'ai.backToChat')}</button>
        </div>
      </div>
      <p className="ai-memory-lead">{t(loc, 'ai.usageLead')}</p>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, margin: '8px 0', fontSize: 12 }}>
        <div style={{ padding: 8, border: '1px solid var(--ui-line)', borderRadius: 8 }}>{t(loc, 'ai.usageRequests')}：<strong>{summary.requests}</strong></div>
        <div style={{ padding: 8, border: '1px solid var(--ui-line)', borderRadius: 8 }}>{t(loc, 'ai.usageCost')}：<strong>${summary.estimatedUsd.toFixed(4)}</strong></div>
        <div style={{ padding: 8, border: '1px solid var(--ui-line)', borderRadius: 8 }}>{t(loc, 'ai.usageInput')}：<strong>{tokenLabel(summary.promptTokens)}</strong></div>
        <div style={{ padding: 8, border: '1px solid var(--ui-line)', borderRadius: 8 }}>{t(loc, 'ai.usageOutput')}：<strong>{tokenLabel(summary.completionTokens)}</strong></div>
      </div>
      {models.length === 0 ? <p className="ai-memory-lead">{t(loc, 'ai.usageEmpty')}</p> : models.map(([mName, m]) => (
        <div key={mName} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '6px 0', borderBottom: '1px solid var(--ui-line)' }}>
          <span><strong>{mName}</strong> ({m.requests})</span>
          <span>{tokenLabel(m.promptTokens + m.completionTokens)} · ${m.estimatedUsd.toFixed(4)}</span>
        </div>
      ))}
    </div>
  )
}

export function AiMemoryPanel({
  ws, memorySearch, memoryFilter, onSearch, onFilter, onEdit, onClose,
}: UI & {
  memorySearch: string
  memoryFilter: 'all' | AiMemoryKind
  onSearch: (next: string) => void
  onFilter: (next: 'all' | AiMemoryKind) => void
  onEdit: (item?: { id: string; text: string; kind: string }) => void
  onClose: () => void
}) {
  const visibleMemories = [...ws.aiMemories]
    .filter(m => m.text.toLowerCase().includes(memorySearch.toLowerCase()))
    .filter(m => memoryFilter === 'all' || m.kind === memoryFilter)
    .sort((a, b) => b.updatedAt - a.updatedAt)

  return (
    <div className="ai-memory-panel" role="region" aria-label={uiText('ai.longTermMemory')}>
      <div className="ai-memory-head">
        <strong>{t(ws.prefs.locale, 'ai.memory')}{ws.aiMemories.length ? ` (${ws.aiMemories.length})` : ''}</strong>
        <div className="ai-memory-actions">
          {ws.aiMemories.length > 0 && (
            <button
              type="button"
              className="link ai-memory-consolidate"
              disabled={ws.memoryConsolidating || ws.chatRunning}
              onClick={() => void ws.consolidateMemories()}
              title={uiText('ai.mergeDuplicatesAndRemoveIrrelevantChatHistory')}
            >
              {ws.memoryConsolidating ? <LoaderCircle size={12} className="spin" /> : <Sparkles size={12} />}
              <span>{ws.memoryConsolidating ? uiText('ai.organizing') : t(ws.prefs.locale, 'ai.memoryConsolidate')}</span>
            </button>
          )}
          <button type="button" className="link" onClick={onClose}>{t(ws.prefs.locale, 'ai.backToChat')}</button>
        </div>
      </div>
      <p className="ai-memory-lead">{t(ws.prefs.locale, 'ai.memoryLead')}</p>
      <div style={{ display: 'flex', gap: 10, marginBottom: 8 }}>
        <button type="button" className="link" onClick={() => {
          const text = ws.exportMemoriesText()
          const a = document.createElement('a')
          a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
          a.download = 'astrashell-memories.json'
          a.click()
          window.setTimeout(() => URL.revokeObjectURL(a.href), 15000)
          ws.notify(uiText('ai.exportedRedactedMemoriesForThisScopeAs'))
        }}><Download size={12} /> <span>{t(ws.prefs.locale, 'ai.exportMemory')}</span></button>
        <button type="button" className="link" onClick={() => {
          const el = document.createElement('input')
          el.type = 'file'; el.accept = '.json,application/json'
          el.onchange = async () => {
            const file = el.files?.[0]; if (!file) return
            try { const n = ws.importMemoriesText(await file.text()); ws.notify(uiText('ai.importedP0MemoriesIntoThisScope', n)) }
            catch (e) { ws.notify(e instanceof Error ? e.message : String(e), 'error') }
          }
          el.click()
        }}><Upload size={12} /> <span>{t(ws.prefs.locale, 'ai.importMemory')}</span></button>
      </div>
      {!!ws.unboundMemories.length && <details className="ai-reasoning">
        <summary>{uiText('ai.unassignedLegacyMemories')} {ws.unboundMemories.length} {uiText('ai.entriesLocalOnly')}</summary>
        {ws.unboundMemories.map(item => <p key={item.id}>{item.text} <button type="button" className="link" onClick={() => ws.assignMemory(item.id)}>{uiText('ai.useWithThisHostAndModel')}</button></p>)}
      </details>}
      {ws.aiMemories.length > 0 && (
        <div className="ai-memory-filters" role="group" aria-label={uiText('ai.filterMemoriesByCategory')}>
          <button
            type="button"
            className={memoryFilter === 'all' ? 'active' : ''}
            onClick={() => onFilter('all')}
          >
            {t(ws.prefs.locale, 'ai.memoryAll')}
          </button>
          {MEMORY_KINDS.map(k => (
            <button
              key={k.value}
              type="button"
              className={memoryFilter === k.value ? 'active' : ''}
              onClick={() => onFilter(k.value)}
            >
              {k.label}
            </button>
          ))}
        </div>
      )}
      <div className="ops-edit">
        {ws.aiMemories.length > 0 && <input aria-label={uiText('ai.searchMemories')} value={memorySearch} placeholder={uiText('ai.searchMemories')} onChange={e => onSearch(e.target.value)} />}
        <button className="small-button" onClick={() => onEdit()}>{t(ws.prefs.locale, 'ai.memoryAdd')}</button>
      </div>
      {ws.aiMemories.length === 0 ? (
        <p className="ai-memory-empty">{uiText('ai.noLongTermMemoriesYetOnlyPreferences')}</p>
      ) : visibleMemories.length === 0 ? (
        <p className="ai-memory-empty">{uiText('ai.noMemoriesInThisCategory')}</p>
      ) : (
        <ul className="ai-memory-list">
          {visibleMemories.map(m => (
            <li key={m.id}>
              <span className="ai-memory-kind">{MEMORY_KINDS.find(k => k.value === m.kind)?.label ?? uiText('ai.note')}</span>
              <p>{m.text}</p>
              <button className="link" onClick={() => onEdit(m)}>{uiText('ai.edit2')}</button>
              <button type="button" className="ai-memory-del" aria-label={uiText('ai.deleteMemory') + m.text} title={uiText('ai.deleteThisMemory')} onClick={() => ws.forgetMemory(m.id)}>
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
