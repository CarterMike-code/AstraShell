import { uiText } from '../core/ui-text'
import { LayoutDashboard, ArrowDown, ArrowUp, Download } from 'lucide-react'
import {useState} from 'react'
import {formatBytes} from '../core/shared'
import {Frame} from './DialogFrame'
import type {UI} from './common'
export function Fleet({ws}:UI){
  const sessions=ws.connected.filter(s=>!s.isLocal)
  const [limit,setLimit]=useState(85)
  function download(){
    const data=sessions.map(s=>({name:s.host.name,simulated:!!s.demo,samples:s.metrics.map(({time,cpu,memory,memoryTotal,rx,tx,disk,diskTotal,load})=>({time,cpu,memory,memoryTotal,rx,tx,disk,diskTotal,load}))}))
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
    a.download='astrashell-metrics-'+Date.now()+'.json'
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
  }
  return <Frame ws={ws} title={uiText('palette.fleetMonitor')} icon={LayoutDashboard} className="fleet">
    <div className="fleet-bar"><span>{sessions.length} {uiText('fleet.online')} {ws.prefs.monitorSeconds?uiText('fleet.backgroundSamplesEvery10S'):uiText('sftp.paused')}</span><span className="space"/>
      <label>{uiText('fleet.alertLevel')} <select aria-label={uiText('fleet.alertThreshold')} value={limit} onChange={e=>setLimit(Number(e.target.value))}>
        {[70,80,85,90,95].map(n=><option value={n} key={n}>{n}%</option>)}</select></label>
      <button className="small-button" disabled={!sessions.length} onClick={download}><Download size={14}/>{uiText('fleet.exportJson')}</button>
    </div>
    <div className="fleet-grid">
      {!sessions.length&&<p>{uiText('fleet.connectAnSshHostToSeeMetrics')}</p>}
      {sessions.map(s=>{
        const m=s.latest
        const values=m?[m.cpu,m.memoryTotal>0?100*m.memory/m.memoryTotal:null,m.diskTotal>0?100*m.disk/m.diskTotal:null]:[]
        const warn=values.some(v=>v!==null&&v>=limit)
        return <button className="fleet-card" key={s.id} onClick={()=>{ws.dismiss();ws.activate(s)}}>
          <strong><span className={'led '+s.state}/><span className="fleet-host-name" title={s.host.name}>{s.host.name}</span><span className="space"/>
            {s.demo&&<small>{uiText('fleet.simulated')}</small>}{s.host.production&&<em className="prod-tag">{uiText('chrome.prod')}</em>}{warn&&<em className="prod-tag">{uiText('fleet.alert')}</em>}</strong>
          {s.monitorError?<small role="status">{uiText('fleet.sampleFailedRetryingSoon')}</small>:!m?<small>{uiText('fleet.waitingForData')}</small>:<>
            {values.map((v,i)=><div className="fleet-row" key={i}><span>{['CPU',uiText('fleet.memory'),uiText('fleet.disk')][i]}</span>
              <span className="fleet-track"><span style={{width:Math.min(v??0,100)+'%',background:v!==null&&v>=limit?'var(--ui-error)':undefined}}/></span><span className="fleet-reading">{v!==null&&v>=limit && <b aria-label={uiText('fleet.alert')}>!</b>}{v===null?'—':v.toFixed(1)+'%'}</span></div>)}
            <small>{uiText('fleet.load')} {m.load}</small>
            <small><ArrowDown size={12}/>{formatBytes(m.rx)}/s <ArrowUp size={12}/>{formatBytes(m.tx)}/s · {new Date(m.time).toLocaleTimeString()}</small>
          </>}
        </button>
      })}
    </div>
  </Frame>
}
