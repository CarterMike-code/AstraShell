import type { Terminal } from '@xterm/xterm'
import { siApple, siCentos, siDebian, siLinux, siUbuntu, siRockylinux } from 'simple-icons'
import type { SystemKind } from './types'

// Only the in-memory shell registers this marker. Remote data cannot select an image.
const marks = {
  ubuntu:[siUbuntu,'#d8d8d8'], debian:[siDebian,'#d8d8d8'], linux:[siLinux,'#d8d8d8'],
  centos:[siCentos,'#d8d8d8'], rocky:[siRockylinux,'#d8d8d8'], mac:[siApple,'#e5e5e5'],
} as const
export function registerDemoMark(term:Terminal,os:SystemKind) {
  const [icon,color] = marks[os as keyof typeof marks] || marks.linux
  term.parser.registerOscHandler(777, data => {
    if (data !== 'astra-demo-os') return false
    const marker = term.registerMarker()
    const decoration = term.registerDecoration({marker,x:0,width:14,height:7})
    decoration?.onRender(el => {
      el.style.opacity = term.cols < 53 ? '0' : '1'
      if (el.childElementCount) return
      const ns = 'http://www.w3.org/2000/svg'
      const svg = document.createElementNS(ns,'svg')
      svg.setAttribute('viewBox','-1 -1 26 26')
      svg.setAttribute('width','100%')
      svg.setAttribute('height','100%')
      svg.setAttribute('aria-hidden','true')
      svg.classList.add('fetch-symbol')
      const path = document.createElementNS(ns,'path')
      path.setAttribute('d',icon.path)
      path.setAttribute('fill',color)
      svg.append(path)
      el.append(svg)
    })
    return true
  })
}
