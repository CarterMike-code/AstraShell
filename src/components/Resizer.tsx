import {useRef} from 'react'
import {clamp} from '../core/shared'
import type { UI } from './common'

export type Control = 'side' | 'monitor' | 'drawer' | 'split'
function limits({screen,height}:UI['ws'],key:Exclude<Control,'split'>) {
  if(key==='side')return [224,Math.min(355,Math.max(224,screen*.32))]
  if(key==='monitor')return [268,Math.max(268,Math.floor(screen*.5))]
  return [Math.min(200,height*.35),Math.max(185,height-297)]
}
export function panelSize(ws:UI['ws'], key: Control) {
  if (key==='split')return 0
  const {screen,height,sideWidth,monitorWidth,drawerHeight}=ws
  const [min,max]=limits(ws,key)
  const size = key==='side'?sideWidth||screen*.175:key==='monitor'?monitorWidth||screen*.215:drawerHeight||height*.357
  return clamp(size,min,max)
}
export function Resizer({ws,kind}:UI & {kind:Control}) {
  const ref = useRef({x:0,y:0,initial:0})
  const split = kind === 'split'
  const verticalSplit = split && ws.splitLayout === 'vertical'
  const move = (val: number) => {
    if (split) ws.splitRatio = clamp(val, .25,.75)
    else {
      const [min,max]=limits(ws,kind)
      const size=clamp(val,min,max)
      if(kind==='side')ws.sideWidth=size
      else if(kind==='drawer')ws.drawerHeight=size
      else ws.monitorWidth=size
    }
    ws.update()
  }
  return <div className={'resizer resizer-'+kind+(verticalSplit?' resizer-split-vertical':'')} role="separator" aria-orientation={kind==='drawer'||verticalSplit?'horizontal':'vertical'}
    style={split ? (verticalSplit ? {top:(ws.splitRatio*100)+'%'} : {left:(ws.splitRatio*100)+'%'}):undefined}
    onDoubleClick={() => {
      if (split) ws.splitRatio = .5
      else if (kind === 'side') ws.sideWidth = 0
      else if (kind === 'drawer') ws.drawerHeight = 0
      else ws.monitorWidth = 0
      ws.saveSizes(); ws.update()
    }}
    onPointerDown={e => {
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      ref.current = {x:e.clientX,y:e.clientY,initial:split?ws.splitRatio:panelSize(ws,kind)}
      document.body.classList.add('dragging')
    }}
    onPointerMove={e => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
      const {x,y,initial} = ref.current
      if (verticalSplit) {
        move(initial + (e.clientY - y) / (e.currentTarget.parentElement?.clientHeight ?? 600))
      } else {
        const delta = kind === 'drawer' ? y-e.clientY : kind === 'monitor' ? x-e.clientX : e.clientX-x
        move(initial+(split ? delta/(e.currentTarget.parentElement?.clientWidth ?? 1000) : delta))
      }
    }}
    onLostPointerCapture={() => {document.body.classList.remove('dragging'); ws.saveSizes()}}/>
}
