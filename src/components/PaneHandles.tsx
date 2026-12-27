import { uiText } from '../core/ui-text'
import type { UI } from './common'
import { clamp } from '../core/shared'

export function PaneHandles({ws}:UI){
  return <>{ws.paneLayout.handles.map(({node,box,key})=>{
    const row=node.axis==='vertical'
    const move=(n:number)=>{node.ratio=clamp(n,.12,.88);ws.update()}
    return <div key={key} role="separator" aria-label={row?uiText('panes.resizeStackedPanes'):uiText('panes.resizeSideBySidePanes')} tabIndex={0}
      aria-orientation={row?'horizontal':'vertical'} aria-valuemin={12} aria-valuemax={88} aria-valuenow={Math.round(node.ratio*100)}
      className={'resizer resizer-split'+(row?' resizer-split-vertical':'')}
      style={{left:(box.x+(row?0:box.w*node.ratio))+'%',top:(box.y+(row?box.h*node.ratio:0))+'%',
        width:row?box.w+'%':7,height:row?7:box.h+'%',right:'auto',bottom:'auto',touchAction:'none'}}
      onDoubleClick={()=>move(.5)}
      onKeyDown={e=>{
        if(e.key===(row?'ArrowUp':'ArrowLeft'))move(node.ratio-.05)
        else if(e.key===(row?'ArrowDown':'ArrowRight'))move(node.ratio+.05)
        else if(e.key==='Home')move(.5)
        else return
        e.preventDefault()
      }}
      onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId)}}
      onPointerMove={e=>{
        if(!e.currentTarget.hasPointerCapture(e.pointerId))return
        const r=e.currentTarget.parentElement!.getBoundingClientRect()
        move(row?((e.clientY-r.top)*100/r.height-box.y)/box.h:((e.clientX-r.left)*100/r.width-box.x)/box.w)
      }}/>
  })}</>
}
