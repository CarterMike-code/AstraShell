import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Workspace, restoreLockLocale } from './core/workspace'
import '@xterm/xterm/css/xterm.css'
import '@fontsource-variable/cascadia-mono/index.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/chrome.css'
import './styles/terminal.css'
import './styles/monitor.css'
import './styles/drawer.css'
import './styles/dialogs.css'
import './styles/compare.css'
import './styles/polish.css'
import './styles/responsive.css'
import './styles/workbench.css'
import './styles/assistant.css'
import './styles/titlebar.css'
import './styles/sidebar.css'
import './styles/controls.css'
import './styles/splash.css'
import './styles/next.css'

import {Locked} from './components/ScreenLock'
import type {LockState} from './core/types'
const root = createRoot(document.getElementById('root')!)
let ws:Workspace|undefined
let current:LockState|undefined
const render=(state?:LockState)=>{
  current=state
  if(!state?.locked){
    ws??=new Workspace()
    if(!window.astra){
      const preview=ws
      Object.assign(window,{astraPreview:{
        rewrite:(hostId:string,path:string,text:string)=>{
          const session=preview.sessions.find(item=>item.host.id===hostId)
          session?.demo?.rewrite(path,text)
        },
        showApproval:(request: import('./core/ai-types').AiApprovalRequest)=>{
          preview.show({ type:'ai-approval', request })
        },
        seedAudit:(entries: import('./core/ai-types').AiAuditEntry[])=>{
          preview.aiAudit = entries
          preview.update()
        },
        markProduction:(hostId:string, production=true)=>{
          preview.hosts = preview.hosts.map(host => host.id===hostId ? { ...host, production } : host)
          for (const host of preview.examples) if (host.id===hostId) host.production = production
          preview.sessions.forEach(session => { if (session.host.id===hostId) session.host.production = production })
          preview.update()
        },
      }})
    }
  }
  else if (ws) ws.stopChat()
  else restoreLockLocale()
  root.render(<>
    <div className="desk-surface" inert={!!state?.locked} hidden={!!state?.locked}>
      {ws&&<App ws={ws}/>}
    </div>
    {state?.locked&&<Locked state={state}/>}
  </>)
}
const off=window.astra?.onLock?.(render)
if(window.astra?.lockStatus)void window.astra.lockStatus().then(s=>{if(!current)render(s)})
else render()
window.addEventListener('keydown',e=>{
  if(current?.locked){e.stopPropagation();return}
  if(current?.enabled&&e.ctrlKey&&e.shiftKey&&e.code==='KeyL'){
    e.preventDefault();e.stopImmediatePropagation();window.astra?.lockNow?.()
  }
},true)
if(import.meta.hot)import.meta.hot.dispose(()=>{off?.();root.unmount();ws?.dispose()})
