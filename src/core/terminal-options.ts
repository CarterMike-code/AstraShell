
import type { ITheme } from '@xterm/xterm'
import type { Preferences,SystemKind } from './types'
import { paths } from './shared'
import { themeById } from './themes'
export function directoryFromOsc(value:string){
  if(!/^file:\/\/[^/?#]*\//i.test(value)||value.length>16384)return
  try{
    const u=new URL(value)
    if(u.protocol!=='file:'||u.username||u.password||u.search||u.hash)return
    const decoded=decodeURIComponent(u.pathname)
    // oxlint-disable-next-line no-control-regex -- Reject decoded OSC paths containing control characters.
    if(!decoded.startsWith('/')||/[\x00-\x1f\x7f]/.test(decoded)||decoded.length>8192)return
    return paths.normalize(decoded)
  }catch{return}
}
export function systemFromSample(os:string):SystemKind{
  if(/ubuntu/i.test(os))return 'ubuntu'
  if(/debian/i.test(os))return 'debian'
  if(/centos/i.test(os))return 'centos'
  if(/rocky/i.test(os))return 'rocky'
  if(/darwin|macos/i.test(os))return 'mac'
  return 'linux'
}
export function terminalColors(prefs:Preferences,dark:boolean):ITheme {
  const automatic=prefs.terminalTheme==='midnight' || !themeById(prefs.terminalTheme)
  const base=themeById(prefs.terminalTheme)??themeById('midnight')!
  if(!automatic)return {...base,...(prefs.bgImage?{background:'#00000000'}:{})}
  return dark?{...base,background:'#00000000'}:{
    ...themeById('claude-light'),background:'#00000000',foreground:'#1f1e1d',cursor:'#d97757',cursorAccent:'#f9f8f6',
    selectionBackground:'#d9775730',selectionInactiveBackground:'#6b6a6826',
    scrollbarSliderBackground:'#1f1e1d26',scrollbarSliderHoverBackground:'#1f1e1d42',scrollbarSliderActiveBackground:'#1f1e1d60',
  }
}
