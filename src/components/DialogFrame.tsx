import { uiText } from '../core/ui-text'
import { useEffect, useLayoutEffect, useRef } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { AlertCircle, X } from 'lucide-react'
import { Tool, type UI } from './common'

interface Props extends UI {
  title: string
  children: ReactNode
  icon?: LucideIcon
  className?: string
  close?: () => void
  hideTitle?: boolean
  busy?: boolean
}
export function Frame({ws,title,children,icon:Icon,className='',close,hideTitle,busy}: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const cancel = () => {
    if (busy) return
    if (close) close()
    else ws.dismiss()
  }
  useLayoutEffect(() => {
    const el = ref.current
    if (el && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[data-initial]') ?? el).focus()
  },[])
  useEffect(() => {
    const keyboard = (e:KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || ws.menu || (ws.challenges.length && className!=='challenge-dialog')) return
      if (e.key==='Escape') { e.preventDefault(); cancel() }
      if (e.key==='Tab' && ref.current) {
        const controls = Array.from(ref.current.querySelectorAll<HTMLElement>('button:enabled, input:enabled, textarea:enabled, select:enabled, [tabindex="0"]'))
          .filter(el => !!el.offsetWidth && !el.hidden)
        const current = controls.indexOf(document.activeElement as HTMLElement)
        if (!controls.length) { e.preventDefault(); return }
        if (e.shiftKey && current<=0) { e.preventDefault(); controls.at(-1)!.focus() }
        if (!e.shiftKey && (current===-1 || current===controls.length-1)) { e.preventDefault(); controls[0].focus() }
      }
    }
    window.addEventListener('keydown',keyboard)
    return () => window.removeEventListener('keydown',keyboard)
  })
  return <div className="dialog-backdrop" onMouseDown={e => { if (e.target===e.currentTarget && !ws.menu) cancel() }}>
    <div className={'dialog glass '+className} role="dialog" aria-label={title} aria-modal="true" ref={ref} tabIndex={-1}>
      {!hideTitle && <header className="dialog-header">
        {Icon && <span className="dialog-symbol"><Icon size={19}/></span>}
        <h2>{title}</h2><span className="space"/>
        <Tool icon={X} label={uiText('dialog.closeDialog')} onClick={cancel} disabled={busy} size={17}/>
      </header>}
      {children}
    </div>
  </div>
}
export const FormError = ({message}:{message:string}) => message ?
  <div className="form-error" role="alert"><AlertCircle size={15}/><span>{message}</span></div> : null
export const submit = (fn:() => unknown) => (event:FormEvent) => {event.preventDefault(); fn()}
export function Field({label,children,hint,className=''}:{label:string;children:ReactNode;hint?:string;className?:string}) {
  return <div className={'field '+className}><label className="field-control"><span>{label}</span>{children}</label>{hint && <small>{hint}</small>}</div>
}
export function Segments<T extends string|number>({value,items,onChange,label}:{
  value:T;items:readonly {value:T;label:string;icon?:LucideIcon}[];onChange:(choice:T)=>void;label:string
}) {
  return <div className="segments" role="group" aria-label={label}>
    <div className="slider-track">
      <span style={{width:100/items.length+'%',transform:'translateX('+items.findIndex(i => i.value===value)*100+'%)'}}/>
    </div>
    {items.map(({value:v,label:name,icon:Icon}) => <button key={v} type="button" aria-pressed={v===value} onClick={() => onChange(v)}>
      {Icon && <Icon size={15}/>}{name}
    </button>)}
  </div>
}
