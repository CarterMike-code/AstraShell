import { uiText } from '../core/ui-text'
import { Activity, ArrowDown, ArrowUp, Download } from 'lucide-react'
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
  return <Frame ws={ws} title={uiText('多机监控墙')} icon={Activity} className="fleet">
    <div className="fleet-bar"><span>{sessions.length} {uiText('台在线 ·')} {ws.prefs.monitorSeconds?uiText('后台每 10 秒采样'):uiText('已暂停')}</span><span className="space"/>
      <label>{uiText('告警线')} <select aria-label={uiText('告警阈值')} value={limit} onChange={e=>setLimit(Number(e.target.value))}>
        {[70,80,85,90,95].map(n=><option value={n} key={n}>{n}%</option>)}</select></label>
      <button className="small-button" disabled={!sessions.length} onClick={download}><Download size={14}/>{uiText('导出 JSON')}</button>
    </div>
    <div className="fleet-grid">
      {!sessions.length&&<p>{uiText('连接 SSH 主机后可在这里查看指标。')}</p>}
      {sessions.map(s=>{
        const m=s.latest
        const values=m?[m.cpu,m.memoryTotal?100*m.memory/m.memoryTotal:0,m.diskTotal?100*m.disk/m.diskTotal:0]:[]
        const warn=values.some(v=>v>=limit)
        return <button className="fleet-card" key={s.id} onClick={()=>{ws.dismiss();ws.activate(s)}}>
          <strong><span className={'led '+s.state}/>{s.host.name}<span className="space"/>
            {s.demo&&<small>{uiText('模拟')}</small>}{s.host.production&&<em className="prod-tag">{uiText('生产')}</em>}{warn&&<em className="prod-tag">{uiText('告警')}</em>}</strong>
          {s.monitorError?<small role="status">{uiText('采样失败 · 等待重试')}</small>:!m?<small>{uiText('等待采样')}</small>:<>
            {values.map((v,i)=><div className="fleet-row" key={i}><span>{['CPU',uiText('内存'),uiText('磁盘')][i]}</span>
              <span className="fleet-track"><span style={{width:Math.min(v,100)+'%',background:v>=limit?'var(--ui-error)':undefined}}/></span><span>{v.toFixed(1)}%</span></div>)}
            <small>{uiText('负载')} {m.load}</small>
            <small><ArrowDown size={12}/>{formatBytes(m.rx)}/s <ArrowUp size={12}/>{formatBytes(m.tx)}/s · {new Date(m.time).toLocaleTimeString()}</small>
          </>}
        </button>
      })}
    </div>
  </Frame>
}
