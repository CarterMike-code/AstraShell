import { uiText } from '../core/ui-text'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, ReactNode, PointerEvent } from 'react'
import { AlertCircle, Check, CheckCircle2, Folder, Info, LoaderCircle, Server, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { siApple, siDebian, siRockylinux, siUbuntu } from 'simple-icons'
import type { SystemKind } from '../core/types'
import type { Workspace } from '../core/workspace'
import { systemNames } from '../core/shared'

export type UI = { ws: Workspace }
type ToolProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon; label: string; active?: boolean; size?: number; shortcut?: string; spinning?: boolean
}
export function Tool({ icon: Icon, label, size = 17, active, shortcut, spinning, className, ...rest }: ToolProps) {
  return <button type="button" className={['tool', active ? 'active' : '', className].filter(Boolean).join(' ')}
    aria-label={label} aria-pressed={active} data-tip={label} data-shortcut={shortcut} {...rest}>
    <Icon size={size} className={spinning ? 'spin' : ''} />
  </button>
}
export function Switch({ label, on, toggle, disabled }: { label: string; on: boolean; toggle: (on: boolean) => void; disabled?: boolean }) {
  return <button type="button" role="switch" className="switch" disabled={disabled} aria-label={label} aria-checked={on} onClick={() => toggle(!on)}>
    <span />
  </button>
}
export function Empty({icon: Icon, title, detail, children}: {icon: LucideIcon; title: string; detail?: string; children?: ReactNode}) {
  return <div className="empty">
    <Icon size={29} strokeWidth={1.55} />
    <strong>{title}</strong>
    {detail && <p>{detail}</p>}
    {children}
  </div>
}
export function Spinner() { return <LoaderCircle size={16} className="spin" /> }
const logos = {ubuntu: siUbuntu, debian: siDebian, rocky: siRockylinux, mac: siApple}
export function OSIcon({kind, size = 30}: {kind: SystemKind; size?: number}) {
  const mark = logos[kind as keyof typeof logos]
  return <span className={'os-icon os-' + kind} role="img" aria-label={systemNames[kind]} style={{width:size, height:size}}>
    {mark ? <svg viewBox="0 0 24 24" fill="currentColor"><path d={mark.path}/></svg>
      : kind === 'centos' ? <svg viewBox="0 0 28 28" fill="currentColor">
        {[0,1,2,3].map(i => <g key={i} transform={'rotate(' + i*90 + ' 14 14)'}>
          <path d="M13 2 8.5 6.5h4.5zm2 0v4.5h4.5zM7.5 7.5h5.5v5.5zM6.5 8.5l4.5 4.5H6.5z" opacity={0.62 + i * 0.1}/>
        </g>)}
      </svg> : kind === 'docker' ? <svg viewBox="0 0 28 23" fill="currentColor">
        <path d="M1.3 11.5h19c1.4 0 2-.4 2.5-.7-1.1-1.6-.9-3.4-.3-4.7 1.7.9 2.6 2.3 2.7 3.6 1.6-.5 2.6.1 2.8.3-.5 1.6-2.2 2.6-4.1 2.7-2.5 6.8-6.9 8.8-13.5 8.8-5.6 0-9.1-3-9.1-10Z"/>
        {[[1,8],[5,8],[9,8],[13,8],[17,8],[5,4],[9,4],[13,4],[13,0]].map(([x,y])=><rect key={x+'-'+y} x={x} y={y} width="3.3" height="2.9" rx=".3"/>)}
      </svg> : kind === 'windows' ? <svg viewBox="0 0 24 24" fill="currentColor"><path d="M1 1h10v10H1zM13 1h10v10H13zM1 13h10v10H1zM13 13h10v10H13z"/></svg>
        : <Server size={size*.58} />}
  </span>
}
export function FolderIcon() {
  return <Folder size={16} className="folder-glyph" aria-hidden="true" />
}
export function Definitions() {
  return null
}

export function Menu({ws}: UI) {
  const ref = useRef<HTMLDivElement>(null)
  const menu = ws.menu
  useLayoutEffect(() => {
    if (!ref.current || !menu) return
    const {anchor} = menu
    const el = ref.current
    const x = anchor.x - (anchor.right ? el.offsetWidth : 0)
    el.style.left = Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)) + 'px'
    el.style.top = Math.max(8, Math.min(anchor.y, innerHeight - el.offsetHeight - 8)) + 'px'
    el.querySelector<HTMLButtonElement>('button:enabled')?.focus({preventScroll:true})
    const outside = (e: Event) => { if (!el.contains(e.target as Node)) ws.dismissMenu() }
    const close = () => ws.dismissMenu()
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    window.addEventListener('wheel', outside, {capture: true, passive: true})
    return () => {
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('wheel', outside, true)
    }
  }, [menu, ws])
  if (!menu) return null
  return <div className="context-menu glass" ref={ref} role="menu" onKeyDown={e => {
    const list = Array.from(ref.current!.querySelectorAll<HTMLButtonElement>('button:enabled'))
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      list.at(e.key==='Home'?0:-1)?.focus()
    }
    if (e.key === 'Tab') {e.preventDefault(); ws.dismissMenu(); ws.refocus()}
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      list[(list.indexOf(e.target as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus()
    }
  }}>
    {menu.options.map(({label, icon:Icon, separate, danger, disabled, shortcut, active, run},i) =>
      <div key={label + i}>{separate && <hr/>}
        <button type="button" role="menuitem" className={danger ? 'danger-text' : ''} disabled={disabled}
          onClick={() => { ws.dismissMenu(); ws.run(run) }}>
          {Icon && <Icon size={16} />}<span>{label}</span>{shortcut && <kbd>{shortcut}</kbd>}{active && <Check size={15} />}
        </button>
      </div>)}
  </div>
}
export function Toast({ws}: UI) {
  if (!ws.toast) return null
  const Icon = ws.toast.kind === 'error' ? AlertCircle : ws.toast.kind === 'info' ? Info : CheckCircle2
  return <div className={'toast glass ' + ws.toast.kind} role="status">
    <Icon size={17}/>{ws.toast.message}
    <Tool label={uiText('common.dismissNotification')} icon={X} size={14} onClick={() => {ws.toast = null; ws.update()}} />
  </div>
}

export function Tooltips() {
  const [tip, set] = useState<{label:string; shortcut?:string; x:number; y:number; above:boolean} | null>(null)
  useEffect(() => {
    let timer: number
    let target: HTMLElement | null = null
    const hide = () => { clearTimeout(timer); set(null); target = null }
    const enter = (e: PointerEvent | globalThis.PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const next = (e.target as Element)?.closest<HTMLElement>('[data-tip]')
      if (next === target) return
      hide()
      if (!next?.dataset.tip) return
      target = next
      timer = window.setTimeout(() => {
        if (!next.isConnected || !next.matches(':hover')) return
        const rect = next.getBoundingClientRect()
        const above = rect.bottom > window.innerHeight - 62
        set({label: next.dataset.tip!, shortcut:next.dataset.shortcut, x:Math.max(85, Math.min(innerWidth-85, rect.left + rect.width / 2)), y:above ? rect.top - 7 : rect.bottom + 7,above})
      }, 520)
    }
    window.addEventListener('pointerover', enter)
    window.addEventListener('pointerdown', hide, true)
    window.addEventListener('keydown', hide, true)
    window.addEventListener('blur', hide)
    window.addEventListener('wheel', hide, {passive:true})
    document.documentElement.addEventListener('pointerleave', hide)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointerover', enter)
      window.removeEventListener('pointerdown', hide, true)
      window.removeEventListener('keydown', hide, true)
      window.removeEventListener('blur', hide)
      window.removeEventListener('wheel', hide)
      document.documentElement.removeEventListener('pointerleave', hide)
    }
  }, [])
  return tip && <div role="tooltip" className={'tooltip glass' + (tip.above?' above':'')} style={{left:tip.x,top:tip.y}}>
    {tip.label}{tip.shortcut && <kbd>{tip.shortcut}</kbd>}
  </div>
}
