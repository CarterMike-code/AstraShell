import {existsSync,lstatSync,mkdirSync,realpathSync,readFileSync,writeFileSync,renameSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'

type Rect={x:number;y:number;width:number;height:number}
type State=Rect&{maximized:boolean}
export function portableRoot(dir:string){
  const marker=join(dir,'AstraShell.portable')
  if(!existsSync(marker))return
  if(!lstatSync(marker).isFile())throw Error('便携模式标记必须为普通文件')
  const root=join(realpathSync(dir),'AstraShell-data')
  if(!existsSync(root))mkdirSync(root,{mode:0o700})
  if(!lstatSync(root).isDirectory()||resolve(root)!==realpathSync(root))throw Error('便携数据目录不支持重定向')
  return root
}
export function restoreWindow(path:string,displays:Rect[]):State|undefined{
  try{
    const stat=lstatSync(path)
    if(!stat.isFile()||stat.size>1024)return
    const {x,y,width,height,maximized}=JSON.parse(readFileSync(path,'utf8'))
    if(![x,y,width,height].every(Number.isSafeInteger)||width<820||height<570||width>16384||height>16384)return
    const d=displays.find(d=>x+width>d.x+100&&x<d.x+d.width-100&&y>=d.y-10&&y<d.y+d.height-64)
    if(!d||d.width<820||d.height<570)return
    const w=Math.min(d.width,width),h=Math.min(d.height,height)
    return {x:Math.max(d.x,Math.min(x,d.x+d.width-w)),y:Math.max(d.y,Math.min(y,d.y+d.height-h)),width:w,height:h,maximized:maximized===true}
  }catch{return}
}
export function saveWindow(path:string,bounds:Rect,maximized:boolean){
  const tmp=path+'.'+randomUUID()+'.tmp'
  try{
    const {x,y,width,height}=bounds
    writeFileSync(tmp,JSON.stringify({x,y,width,height,maximized}),{flag:'wx',mode:0o600})
    renameSync(tmp,path)
  }catch{/* A read-only profile should not prevent window close. */}
}

export type WindowRecord = State & { id: string }

function clampState(raw: unknown, displays: Rect[]): State | undefined {
  if (!raw || typeof raw !== 'object') return
  const { x, y, width, height, maximized } = raw as Partial<State>
  if (![x, y, width, height].every(Number.isSafeInteger)) return
  if (width! < 820 || height! < 570 || width! > 16384 || height! > 16384) return
  const d = displays.find(disp => x! + width! > disp.x + 100 && x! < disp.x + disp.width - 100 && y! >= disp.y - 10 && y! < disp.y + disp.height - 64)
  if (!d || d.width < 820 || d.height < 570) return
  const w = Math.min(d.width, width!), h = Math.min(d.height, height!)
  return { x: Math.max(d.x, Math.min(x!, d.x + d.width - w)), y: Math.max(d.y, Math.min(y!, d.y + d.height - h)), width: w, height: h, maximized: maximized === true }
}

/** Restore up to 8 independent window geometries, clamping each to visible displays. */
export function restoreWindowSet(path: string, displays: Rect[]): WindowRecord[] {
  try {
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size > 16384) return []
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    if (!Array.isArray(parsed)) return []
    const out: WindowRecord[] = []
    const seen = new Set<string>()
    for (const item of parsed.slice(0, 8)) {
      if (!item || typeof item !== 'object' || typeof (item as { id?: unknown }).id !== 'string') continue
      const id = (item as { id: string }).id.trim().slice(0, 64)
      if (!id || seen.has(id)) continue
      const clamped = clampState(item, displays)
      if (!clamped) continue
      seen.add(id)
      out.push({ id, ...clamped })
    }
    return out
  } catch { return [] }
}

export function saveWindowSet(path: string, windows: WindowRecord[]) {
  const tmp = path + '.' + randomUUID() + '.tmp'
  try {
    const safe = windows.slice(0, 8).map(({ id, x, y, width, height, maximized }) => ({
      id: String(id).slice(0, 64), x, y, width, height, maximized: maximized === true,
    }))
    writeFileSync(tmp, JSON.stringify(safe), { flag: 'wx', mode: 0o600 })
    renameSync(tmp, path)
  } catch { /* ignore read-only profile */ }
}
