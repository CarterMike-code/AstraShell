import { uiLabel, uiText } from '../core/ui-text'
import {useRef,useState} from 'react'
import {inspections,dockerRows,containerAction,processFiles,type Inspection} from '../core/ops-catalog'
import {redactForChat} from '../core/privacy'
import type {UI} from './common'
import type {Session} from '../core/session'
import {OperationTools} from './OperationTools'
import {ServicesPage} from './Ops'
export function Operations({ws,s}:UI&{s?:Session}){
  const [mode,choose]=useState<Inspection|'systemd'>('systemd')
  const [data,show]=useState('')
  const [extra,details]=useState('')
  const [filter,search]=useState('')
  const [pid,edit]=useState('')
  const [busy,wait]=useState(false)
  const seq=useRef(0)
  const ready=s&&s.state==='connected'&&!s.isLocal&&!s.demo
  async function fetchText(cmd:string,detail=false){
    if(!s||!ready||ws.active!==s||s.reconnectingInfo)throw Error(uiText('ops.sshSessionUnavailable'))
    const n=++seq.current
    wait(true)
    try{
      const result=await s.execCommand(cmd,15000)
      if(n!==seq.current||ws.active!==s)return
      const text=redactForChat(result.stdout+'\n'+result.stderr,ws.aiStatus.token).trim().slice(0,180000)
      if(result.exitCode!==0)throw Error(text.slice(0,350)||uiText('ops.remoteCommandFailedCheckToolsAndPermissions'))
      if(detail)details(text||uiText('ops.operationComplete'))
      else{show(text||uiText('ops.noRecords'));details('')}
    }finally{if(n===seq.current)wait(false)}
  }
  const containers=mode==='Docker'?dockerRows(data):[]
  const match=(line:string)=>line.toLowerCase().includes(filter.toLowerCase())
  return <div className="ops-console">
    <div className="ops-toolbar">
      <select aria-label={uiText('ops.operations')} value={mode} onChange={e=>{seq.current++;wait(false);choose(e.target.value as typeof mode);show('');details('');search('')}}>
        {['systemd',...Object.keys(inspections)].map(label=><option key={label} value={label}>{uiLabel(label)}</option>)}
      </select>
      {mode!=='systemd'&&<>
        <button className="small-button" disabled={!ready||busy} onClick={()=>ws.run(()=>fetchText(inspections[mode]))}>{busy?uiText('ops.reading'):uiText('ops.read')+uiLabel(mode)}</button>
        <input aria-label={uiText('ops.filterOperationResults')} value={filter} placeholder={uiText('ops.filterResults')} onChange={e=>search(e.target.value)}/>
        {mode==='进程树'&&<><input aria-label={uiText('ops.pid')} placeholder="PID" value={pid} onChange={e=>edit(e.target.value)}/>
          <button className="small-button" disabled={!ready||busy} onClick={()=>ws.run(()=>fetchText(processFiles(pid),true))}>{uiText('ops.openFiles')}</button></>}
      </>}
    </div>
    {mode!=='systemd'&&<OperationTools key={mode+s?.id} ws={ws} s={s} mode={mode} data={data} disabled={!ready||busy} run={cmd=>fetchText(cmd,true)} refresh={()=>fetchText(inspections[mode])}/>}
    {mode==='systemd'?<ServicesPage ws={ws} s={s}/>:<div className="ops-results">
      {!data&&<p>{ready?uiText('ops.clickReadToRunTheCommandBelow'):uiText('ops.requiresAnSshConnectionDisabledForDemo')}</p>}
      {extra&&<pre>{extra}</pre>}
      {!containers.length?<pre>{data?data.split('\n').filter(match).join('\n'):inspections[mode]}</pre>:
        containers.filter(row=>match(row.join(' '))).map(([id,name,image,status])=><div className="container-row" key={id}>
          <strong>{name}</strong><span>{image} · {status}</span>
          {([uiText('ops.logs'),uiText('sftp.start'),uiText('sftp.stop'),uiText('ops.restart')]).map((label,i)=>{
            const cmd=containerAction(id,['logs','start','stop','restart'][i])
            return <button className="small-button" disabled={busy} key={label} onClick={()=>{
              if(!i){ws.run(()=>fetchText(cmd,true));return}
              ws.show({type:'confirm',title:label+uiText('ops.container')+name+'？',message:s!.host.name+' · '+cmd,danger:true,confirm:label,action:async()=>{
                await fetchText(cmd,true);await fetchText(inspections.Docker)
              }})
            }}>{label}</button>
          })}
        </div>)}
    </div>}
  </div>
}
