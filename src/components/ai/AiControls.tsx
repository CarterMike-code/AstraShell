import { useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { t, type Locale } from '../../core/i18n'
import { uiText } from '../../core/ui-text'
import { AGENT_COMMAND_TIMEOUT_OPTIONS } from '../../core/ai-agent'
import { effortLabel, type ReasoningEffort } from '../../core/llm-types'
import type { UI } from '../common'

export const tokenLabel = (tokens: number) =>
  tokens >= 1000000 ? +(tokens / 1000000).toFixed(2) + 'M'
    : tokens >= 1000 ? +(tokens / 1000).toFixed(1) + 'K'
      : String(tokens)

export const QUICK_PROMPTS = [
  { label: '检查负载与磁盘', text: '帮我检查这台服务器当前的 CPU、内存、磁盘使用率，并给出简明结论。' },
  { label: '查看监听端口与服务', text: '帮我查看当前服务器正在监听哪些端口和对应进程。' },
  { label: '分析当前目录文件', text: '列出并解读当前目录下的主要配置文件和作用。' },
  { label: '排查最近报错日志', text: '帮我排查最近的系统或 Web 服务报错日志，看看有没有异常。' },
]

export const QUICK_PROMPTS_EN = [
  { label: 'Check CPU, Memory & Disk', text: 'Check CPU, memory, and disk usage on this server and give a concise summary.' },
  { label: 'Inspect Listening Ports', text: 'List all listening network ports and their corresponding processes.' },
  { label: 'Analyze Current Directory', text: 'List and explain the key configuration files in the current directory.' },
  { label: 'Diagnose Recent Error Logs', text: 'Check recent system or web service error logs for anomalies.' },
]

const EFFORT_EN: Record<string, string> = {
  auto: 'Default', off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max',
}

export const effortText = (effort: string | undefined, loc?: Locale) =>
  loc === 'en-US' ? (EFFORT_EN[effort ?? 'auto'] ?? 'Default') : effortLabel(effort as ReasoningEffort)

export function InfinityMark() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 12c-2-2.7-4-4-6-4a4 4 0 0 0 0 8c2 0 4-1.3 6-4zm0 0c2 2.7 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.3-6 4z" />
  </svg>
}

export function OptionSlider<T extends string | number>({
  name, value, options, disabled, title, fullSpan, infinityValue, onChange,
}: {
  name: string
  value: T
  options: readonly { value: T; label: string }[]
  disabled: boolean
  title: string
  fullSpan?: boolean
  infinityValue?: T
  onChange: (next: T) => void
}) {
  const index = Math.max(0, options.findIndex(o => o.value === value))
  const last = Math.max(1, options.length - 1)
  const percent = index / last * 100 + '%'
  const isInf = value === 0
  const isMaxed = isInf || (options.length > 2 && index === last)
  const isHot = isMaxed || (options.length > 3 && index >= last - 1)
  return <label className={'agent-field agent-range' + (fullSpan ? ' full-span' : '') + (isHot ? ' hot' : '')} title={title}>
    <span>{name}<strong>{options[index]?.label}</strong></span>
    <span className="effort-row">
      <span className={'effort-track' + (isMaxed ? ' maxed' : '')}>
        <span aria-hidden="true" className="effort-rail">
          <i className="effort-fill" style={{ width: percent }} />
          {options.map((option, i) => <i className={'effort-tick' + (i <= index ? ' filled' : '')} key={option.value} style={{ left: i / last * 100 + '%' }} />)}
          <i className="effort-thumb" style={{ left: percent }}>
            {isInf ? <><span className="sr-only">∞</span><InfinityMark /></> : null}
          </i>
        </span>
        <input
          type="range" min={0} max={last} step={1} aria-label={name} aria-valuetext={options[index]?.label}
          value={index} disabled={disabled || options.length <= 1}
          onChange={e => { const next = options[+e.target.value]; if (next) onChange(next.value) }}
        />
      </span>
      {infinityValue !== undefined && (
        <button
          type="button" className={'effort-inf-btn' + (isInf ? ' on' : '')} disabled={disabled}
          aria-label={isInf ? uiText('ai.turnOffUnlimitedTurns') : uiText('ai.allowUnlimitedTurns')} aria-pressed={isInf}
          title={isInf ? uiText('ai.unlimitedTurnsClickToRestoreThe40') : uiText('ai.removeTheTurnLimit')}
          onClick={e => {
            e.preventDefault()
            onChange(isInf ? (options.find(o => o.value === 40)?.value ?? options[Math.min(4, last)].value) : infinityValue)
          }}
        >
          <InfinityMark />
        </button>
      )}
    </span>
  </label>
}

export function OptionSelect<T extends string | number>({
  name, value, options, disabled, title, onChange,
}: {
  name: string
  value: T
  options: readonly { value: T; label: string }[]
  disabled: boolean
  title: string
  onChange: (value: T) => void
}) {
  return <label className="agent-field" title={title}>
    <span>{name}</span>
    <span className="agent-select">
      <select aria-label={name} value={value} disabled={disabled} onChange={e => {
        const option = options[e.currentTarget.selectedIndex]
        if (option) onChange(option.value)
      }}>
        {options.map(o => <option value={o.value} key={o.value}>{o.label}</option>)}
      </select>
      <ChevronDown size={13} aria-hidden="true" />
    </span>
  </label>
}

export function CommandTimeout({ ws }: UI) {
  const options: readonly number[] = AGENT_COMMAND_TIMEOUT_OPTIONS
  const value = ws.agentCommandTimeout
  const loc = ws.prefs.locale
  const [draft, setDraft] = useState<string | null>(null)
  const title = uiText('ai.timeoutPerCommandChoose') + options.join('、') + uiText('ai.secondsRemoteCommandsMayContinueAfterA')
  const apply = (n: number) => {
    if (options.includes(n) && !ws.chatRunning) ws.setAgentCommandTimeout(n)
    setDraft(null)
  }
  const step = (offset: number) => apply(options[options.indexOf(value) + offset] ?? value)
  return <div className="agent-field" title={title}>
    <label htmlFor="command-timeout">{t(loc, 'ai.timeout')}</label>
    <div className="timeout-field">
      <input
        id="command-timeout" type="number" aria-label={uiText('ai.commandTimeout')} disabled={ws.chatRunning}
        min={options[0]} max={options.at(-1)} value={draft ?? value}
        aria-invalid={draft !== null && !options.includes(Number(draft))}
        onChange={e => {
          const next = e.currentTarget.value
          setDraft(next)
          if (options.includes(Number(next))) ws.setAgentCommandTimeout(Number(next))
        }}
        onBlur={() => {
          if (draft !== null && !options.includes(Number(draft))) ws.notify(uiText('ai.choose') + options.join('、') + uiText('ai.secondsPreviousValueRetained'))
          setDraft(null)
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            step(e.key === 'ArrowUp' ? 1 : -1)
          }
        }}
      />
      <span>{t(loc, 'ai.seconds')}</span>
      <div className="timeout-steps">
        <button type="button" aria-label={uiText('ai.increaseTimeout')} disabled={ws.chatRunning || value === options.at(-1)} onClick={() => step(1)}><ChevronUp size={12} /></button>
        <button type="button" aria-label={uiText('ai.decreaseTimeout')} disabled={ws.chatRunning || value === options[0]} onClick={() => step(-1)}><ChevronDown size={12} /></button>
      </div>
    </div>
  </div>
}
