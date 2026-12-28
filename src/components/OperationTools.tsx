import { uiLabel, uiText } from '../core/ui-text'
import {useState} from 'react'
import {cronPreview,deleteCronEntry,editCronEntry,parseCrontab,validateCronCommand} from '../core/cron'
import {changeCommand,type Inspection} from '../core/ops-catalog'
import {redactForChat} from '../core/privacy'
import {shQuote} from '../core/shared'
import type {Session} from '../core/session'
import type {UI} from './common'

type Props=UI&{s?:Session;mode:Inspection;disabled:boolean;data?:string;run:(command:string)=>Promise<void>;refresh?:()=>Promise<void>}
const controls:Partial<Record<Inspection,[string[],string,string?]>>={
  'Compose':[['查看服务','查看日志','启动','停止','重启'],'Compose 目录绝对路径'],
  '进程树':[['调整优先级'],'PID','nice 值 0–19'],
  '路由与邻居':[['MTR 报告'],'主机地址'],
  '防火墙':[['UFW 允许来源','UFW 撤销允许'],'来源 IPv4','TCP 端口'],
  '用户':[['新建无登录用户'],'新用户名'],
  '软件包':[['预览安装','安装软件包'],'APT 包名'],
}
export function OperationTools({s,ws,mode,disabled,data,run,refresh}:Props){
  const config=controls[mode]
  const [action,setAction]=useState(config?.[0][0]??'')
  const [a,edit]=useState('')
  const [b,change]=useState('')
  const [expression,update]=useState('0 9 * * 1-5')
  const [editLine,setEditLine]=useState<number|null>(null)
  if(!config&&mode!=='Cron')return null
  const confirm=(label:string,preview:string,apply:()=>Promise<void>)=>{
    if(!s)return
    const start=s.started
    ws.show({type:'confirm',title:label+' · '+s.label,message:preview,danger:true,confirm:uiText('ops.confirmChange'),action:async()=>{
      if(ws.active!==s||s.started!==start||s.state!=='connected'||s.reconnectingInfo)throw Error(uiText('ops.sessionChanged'))
      await apply()
    }})
  }
  if(mode==='Cron'){
    let hint=''
    try{const result=cronPreview(expression);hint=result.summary+uiText('ops.next3RunsInUtc')+result.next.join('、')}
    catch(e){hint=(e as Error).message}
    const readSafe=async()=>{
      if(!s)throw Error(uiText('ops.sshSessionUnavailable'))
      const res=await s.execCommand('crontab -l',10000)
      // oxlint-disable-next-line no-control-regex -- A NUL or CR makes the crontab unsafe to edit.
      if(res.exitCode!==0||res.stderr||res.stdout.length>12000||redactForChat(res.stdout,ws.aiStatus.token)!==res.stdout||/[\x00\r]/.test(res.stdout))throw Error(uiText('ops.cannotSafelyVerifyTheCurrentCrontabNothing'))
      return res.stdout
    }
    const applyUpdate=async(title:string,diff:string,expectedRaw:string,nextRaw:string)=>{
      confirm(title,diff+uiText('ops.runsInTheRemoteCronTimeZone'),async()=>{
        if(await readSafe()!==expectedRaw)throw Error(uiText('ops.crontabChangedRefreshToContinue'))
        const b64=btoa(unescape(encodeURIComponent(nextRaw)))
        await run('printf %s '+shQuote(b64)+' | base64 -d | crontab -')
        setEditLine(null)
        await refresh?.()
      })
    }
    const submit=async()=>{
      if(!s)return
      cronPreview(expression)
      const clean=validateCronCommand(a,ws.aiStatus.token)
      const current=await readSafe()
      if(editLine!==null){
        const {nextRaw,diff}=editCronEntry(current,current,editLine,expression,clean,ws.aiStatus.token)
        await applyUpdate(uiText('ops.editCronJob'),diff,current,nextRaw)
        return
      }
      const line=expression.trim().split(/\s+/).join(' ')+' '+clean
      if(current.split('\n').includes(line))throw Error(uiText('ops.thisJobAlreadyExists'))
      confirm(uiText('ops.addCronJob'),'+ '+line+uiText('ops.runsInTheRemoteCronTimeZone2'),async()=>{
        if(await readSafe()!==current)throw Error(uiText('ops.crontabChangedRefreshToContinue'))
        // Existing tasks may contain private data. Do not put the original
        // crontab in process arguments or forward it to another command host.
        await run("old=$(crontab -l) && printf '%s\\n%s\\n' \"$old\" "+shQuote(line)+' | crontab -')
        await refresh?.()
      })
    }
    const removeEntry=async(lineIndex:number)=>{
      const current=await readSafe()
      const {nextRaw,diff}=deleteCronEntry(current,current,lineIndex,ws.aiStatus.token)
      await applyUpdate(uiText('ops.deleteCronJob'),diff,current,nextRaw)
    }
    let parsed:ReturnType<typeof parseCrontab>=[]
    try{if(data)parsed=parseCrontab(data,ws.aiStatus.token)}catch{/* non-standard crontab output */}
    return <div className="ops-edit">
      <input aria-label={uiText('ops.cronExpression')} value={expression} maxLength={128} onChange={e=>update(e.target.value)}/>
      <input placeholder={editLine!==null?uiText('ops.updatedCommand'):uiText('ops.commandToAppend')} aria-label={uiText('ops.cronCommand')} value={a} autoComplete="off" onChange={e=>edit(e.target.value)}/>
      <button className="small-button" disabled={disabled||!a.trim()} onClick={()=>ws.run(submit)}>{editLine!==null?uiText('ops.previewChanges'):uiText('ops.previewAddition')}</button>
      {editLine!==null&&<button className="small-button" onClick={()=>{setEditLine(null);edit('')}}>{uiText('ops.cancelEditing')}</button>}
      <small>{hint}{uiText('ops.runsInTheRemoteTimeZone')}</small>
      {!!parsed.length&&<div className="cron-entries">
        {parsed.map(entry=><div className="container-row" key={entry.lineIndex}>
          <code>{entry.expression}</code><span>{entry.sensitive?uiText('ops.sensitiveContentHidden'):entry.command}</span>
          {!entry.sensitive&&<>
            <button className="small-button" disabled={disabled} onClick={()=>{setEditLine(entry.lineIndex);update(entry.expression);edit(entry.command)}}>{uiText('ai.edit2')}</button>
            <button className="small-button" disabled={disabled} onClick={()=>ws.run(()=>removeEntry(entry.lineIndex))}>{uiText('sftp.delete')}</button>
          </>}
        </div>)}
      </div>}
    </div>
  }
  const [actions,first,second]=config!
  return <div className="ops-edit">
    <select aria-label={uiText('ops.actionType')} value={action} onChange={e=>setAction(e.target.value)}>{actions.map(x=><option key={x} value={x}>{uiLabel(x)}</option>)}</select>
    <input aria-label={uiLabel(first)} placeholder={uiLabel(first)} maxLength={512} value={a} onChange={e=>edit(e.target.value)}/>
    {second&&<input aria-label={uiLabel(second)} placeholder={uiLabel(second)} maxLength={16} value={b} onChange={e=>change(e.target.value)}/>}
    <button className="small-button" disabled={disabled||!a||Boolean(second&&!b)} onClick={()=>ws.run(()=>{
      const {command,write}=changeCommand(action,a,b,s?.host.port)
      if(write)confirm(uiLabel(action),command,()=>run(command))
      else return run(command)
    })}>{uiText('ops.inspect')}</button>
  </div>
}
