import { uiNotice, uiText } from '../core/ui-text'

import { useState } from 'react'
import { Copy, Eye, EyeOff, RefreshCw } from 'lucide-react'
import { defaultAiPolicy, mcpSnippet, type AiAuditSource, type AiPolicy, type LocalMcpClient, type McpClientId, type McpFormat } from '../core/ai-types'
import { auditHosts, inferAuditSource } from '../core/audit-log'
import { web } from '../core/workspace'
import { errorMessage } from '../core/shared'
import { Switch, Tool, type UI } from './common'
import { Frame } from './DialogFrame'

const presets = {
  read:defaultAiPolicy,
  standard:{...defaultAiPolicy,allowExec:true,allowFileWrite:true,allowUiControl:true},
  full:{allowExec:true,allowTerminalInput:true,allowFileWrite:true,allowUiControl:true,requireConfirmDangerous:false},
} satisfies Record<string,AiPolicy>
type Preset = keyof typeof presets

export function AiBridgeDialog({ws}:UI){
  const presetTitles:Record<Preset,string>={
    read:uiText('ai.readOnly'), standard:uiText('ai.operations'), full:uiText('ai.fullAccess'),
  }
  const labels:Record<keyof AiPolicy,string>={
    allowExec:uiText('ai.runCommands'),allowTerminalInput:uiText('settings.terminalInput'),allowFileWrite:uiText('ai.modifyFiles'),allowUiControl:uiText('ai.connectionsAndUi'),requireConfirmDangerous:uiText('ai.alsoConfirmCautionLevelCommands'),
  }
  const formats:[McpFormat,string,string][]=[
    ['http','Streamable HTTP',uiText('ai.recommendedEnterTheUrlAndTokenIn')],
    ['command','Claude Code',uiText('ai.runInATerminalTheCommandContains')],
    ['codex','Codex',uiText('ai.mergeIntoCodexConfigTomlAndRestart')],
    ['cursor',uiText('ai.cursorAndOthers'),uiText('ai.chooseYourClientAndMergeIntoIts')],
    ['claude','Claude Desktop',uiText('ai.stdioRequiresNodeJs18OrLater')],
    ['curl','curl / OpenAPI',uiText('ai.runInPowershellTheLastCommandRetrieves')],
  ]
  const status=ws.aiStatus
  const [tab,setTab]=useState(0)
  const [flavor,setFlavor]=useState<McpFormat>('cursor')
  const [show,reveal]=useState(false)
  const [clients,detected]=useState<LocalMcpClient[]>()
  const [selected,select]=useState<McpClientId[]>([])
  const [feedback,report]=useState('')
  const [busy,wait]=useState(false)
  const [rotate,askRotate]=useState(false)
  const [port,setPort]=useState(String(status.port))
  const [auditHost,setAuditHost]=useState('')
  const [auditSource,setAuditSource]=useState<'all'|AiAuditSource>('all')
  const [format,,hint]=formats[tab]
  const chosen=format==='cursor'?flavor:format
  const valid=status.running&&!web
  const snippet=chosen==='claude'&&!status.mcpScriptPath?uiText('ai.openTheDesktopAppToGetThe'):mcpSnippet(chosen,{...status,token:valid?status.token:uiText('ai.localToken')})
  const preview=show||!valid?snippet:snippet.replaceAll(status.token,'••••••••••••')
  const current=Object.entries(presets).find(([,p])=>Object.keys(p).every(k=>p[k as keyof AiPolicy]===status.policy[k as keyof AiPolicy]))?.[0]
  const run=async(fn:()=>Promise<string>)=>{
    wait(true);report('')
    try{report(await fn())}catch(e){report(errorMessage(e))}finally{wait(false)}
  }
  const copy=(text:string)=>void ws.copy(text)
  return <Frame ws={ws} title={uiText('ai.connectViaMcp')} className="mcp-dialog">
    <div className="mcp-body">
      <section className="mcp-head">
        <div><strong><i className={'led '+(status.running?'connected':'')}/>{uiText('ai.localMcpServer')}</strong>
          <p>{web?uiText('ai.theBrowserPreviewDoesNotStartA'):status.running?uiText('ai.localAccessOnlyRestartsWithTheApp'):uiText('ai.enableTheServerToConnectWithoutA')}</p></div>
        <button className="small-button" disabled={!valid||busy} onClick={()=>void run(async()=>{const r=await window.astra!.aiProbe();return uiText('ai.connected')+r.count+uiText('ai.tools')+r.ms+' ms'})}>{uiText('ai.testMcp')}</button>
        <Switch label={uiText('ai.enableLocalMcpServer')} on={status.enabled} disabled={ws.aiBusy} toggle={on=>{report('');void ws.setAiEnabled(on,Number(port))}}/>
      </section>
      {status.error&&<p className="danger-text">{uiNotice(status.error)} {status.enabled&&!status.running&&<button className="link" disabled={ws.aiBusy} onClick={()=>void ws.setAiEnabled(true,Number(port))}>{uiText('ai.retry')}</button>}</p>}
      <section>
        <div className="mcp-title"><strong>{uiText('ai.permissions')}</strong><span>{current?presetTitles[current as Preset]:uiText('ai.custom')}</span></div>
        <div className="mcp-presets">{Object.entries(presets).map(([name,p])=><button key={name} aria-pressed={current===name} onClick={()=>ws.run(()=>ws.setAiPolicy(p))}>{presetTitles[name as Preset]}</button>)}</div>
        <p>{current==='read'?uiText('ai.clientsCanReadConnectedSessionsTerminalOutput'):uiText('ai.dangerousCommandsAndFileChangesAlwaysRequire')}</p>
        <details><summary>{uiText('ai.customPermissionsAndPort')}</summary>
          <div className="mcp-permissions">{(Object.keys(labels) as (keyof AiPolicy)[]).map(key=><div key={key}>{labels[key]}<Switch label={labels[key]} on={status.policy[key]} toggle={on=>ws.run(()=>ws.setAiPolicy({[key]:on}))}/></div>)}
          <label>{uiText('ai.port')}<input type="number" min="1024" max="65535" value={port} disabled={status.running} onChange={e=>setPort(e.target.value)}/></label></div>
        </details>
      </section>
      <section>
        <div className="mcp-title"><strong>{uiText('ai.clientSetup')}</strong>
          <button className="link" disabled={!valid||busy} onClick={()=>void run(async()=>{const list=await window.astra!.detectClients();detected(list);select([]);return list.some(c=>c.installed)?uiText('ai.selectTheClientsToConfigure'):uiText('ai.noSupportedClientsFound')})}>{uiText('ai.detectLocalClients')}</button>
        </div>
        {clients&&<div className="mcp-install">
          <div>{clients.map(c=><label title={c.path} key={c.id}><input type="checkbox" disabled={!c.installed} checked={selected.includes(c.id)} onChange={e=>select(e.target.checked?[...selected,c.id]:selected.filter(v=>v!==c.id))}/>{c.name}{!c.installed?uiText('ai.notFound'):''}</label>)}</div>
          <p>{uiText('ai.onlyTheAstrashellEntryChangesExistingConfigurati')}</p>
          <button className="small-button" disabled={!selected.length||busy||!valid} onClick={()=>void run(async()=>{const result=await window.astra!.writeClients(selected);select([]);return result.map(uiNotice).join(' · ')+uiText('ai.restartTheClientToApply')})}>{uiText('ai.backUpAndApply')}</button>
        </div>}
        <div className="mcp-tabs" role="tablist" aria-label={uiText('ai.configurationExamples')}>{formats.map(([id,label],i)=><button key={id} role="tab" aria-selected={i===tab} onClick={()=>{reveal(false);setTab(i)}}>{label}</button>)}</div>
        {format==='cursor'&&<div className="mcp-presets sub">{(['cursor','windsurf','cline'] as const).map(id=><button key={id} aria-pressed={id===flavor} onClick={()=>setFlavor(id)}>{id==='cursor'?'Cursor':id==='windsurf'?'Windsurf':'Cline'}</button>)}</div>}
        <p>{hint}</p>
        <div className="mcp-code">
          {format==='http'?<>
            <div><code>{status.endpoint}/mcp</code><Tool icon={Copy} label={uiText('ai.copyEndpoint')} onClick={()=>copy(status.endpoint+'/mcp')}/></div>
            <div><code>Bearer {show&&valid?status.token:'••••••••••••'}</code><Tool icon={show?EyeOff:Eye} label={show?uiText('ai.hideToken'):uiText('ai.showToken')} disabled={!valid} onClick={()=>reveal(!show)}/><Tool icon={Copy} label={uiText('ai.copyToken')} disabled={!valid} onClick={()=>copy(status.token)}/></div>
          </>:<pre>{preview}</pre>}
        </div>
        <div className="mcp-tools">
          {rotate?<><span>{uiText('ai.existingClientCredentialsWillStopWorkingImmediat')}</span><button className="link danger-text" onClick={()=>{askRotate(false);reveal(false);ws.run(()=>ws.rotateAiToken())}}>{uiText('ai.confirmRotation')}</button><button className="link" onClick={()=>askRotate(false)}>{uiText('settings.cancel')}</button></>:<button className="link" disabled={!valid} onClick={()=>askRotate(true)}><RefreshCw size={13}/>{uiText('ai.rotateToken')}</button>}
          <span className="space"/>
          {format!=='http'&&<Tool icon={show?EyeOff:Eye} label={show?uiText('ai.hideToken'):uiText('ai.showToken')} disabled={!valid} onClick={()=>reveal(!show)}/>}
          <button className="primary" disabled={!valid} onClick={()=>copy(snippet)}><Copy size={14}/>{format==='command'?uiText('ai.copyCommand'):uiText('ai.copyConfiguration')}</button>
        </div>
      </section>
      <details className="mcp-audit"><summary>{uiText('ai.auditLog')} {ws.aiAudit.length}</summary>
        <div className="mcp-tools">{ws.active?.demo&&<button className="link" onClick={()=>ws.runAiDemoCheck()}>{uiText('ai.simulateAHealthCheckInTheLocal')}</button>}<span className="space"/>
          <button className="link" disabled={!ws.aiAudit.length} onClick={()=>ws.exportAiAudit(auditHost, auditSource)}>{uiText('error.exportAuditLog')}</button>
          <button className="link" disabled={!ws.aiAudit.length} onClick={()=>ws.run(()=>ws.clearAiAudit())}>{uiText('ai.clearAuditLog')}</button></div>
        <div className="mcp-audit-filters">
          <label>{uiText('error.filterByHost')}
            <select aria-label={uiText('error.filterByHost')} value={auditHost} onChange={e=>setAuditHost(e.target.value)}>
              <option value="">{uiText('error.allHosts')}</option>
              {auditHosts(ws.aiAudit).map(name=><option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>{uiText('error.filterBySource')}
            <select aria-label={uiText('error.filterBySource')} value={auditSource} onChange={e=>setAuditSource(e.target.value as 'all'|AiAuditSource)}>
              <option value="all">{uiText('error.allSources')}</option>
              <option value="user">{uiText('error.user')}</option>
              <option value="ai">{uiText('error.builtInAi')}</option>
              <option value="mcp">{uiText('error.mcpClient')}</option>
            </select>
          </label>
        </div>
        {ws.filteredAudit(auditHost, auditSource).map(entry=><div className="mcp-log" key={entry.id}><time>{new Date(entry.time).toLocaleTimeString()}</time><span>{(entry.hostName?entry.hostName+' · ':'')+entry.summary}</span><span>{inferAuditSource(entry)}</span><span>{({ok:uiText('ai.done'),denied:uiText('ai.blocked'),pending:uiText('ai.pending'),error:uiText('ai.failed'),cancelled:uiText('ai.canceled')})[entry.status]}</span></div>)}
      </details>
      <details className="mcp-audit"><summary>{uiText('error.preEditBackups')} · {ws.aiBackups.length}</summary>
        {!ws.aiBackups.length && <p>{uiText('error.noFileBackupsYet')}</p>}
        {ws.aiBackups.map(backup=><div className="mcp-backup-row" key={backup.id}>
          <span>{backup.hostName} · {backup.path}</span>
          <button className="link" onClick={()=>ws.run(()=>ws.restoreAiBackup(backup.id))}>{uiText('error.restoreSnapshot')}</button>
        </div>)}
      </details>
    </div>
    <footer className="dialog-actions"><span role="status">{busy?uiText('ai.working'):feedback}</span><span className="space"/><button className="secondary" onClick={()=>ws.dismiss()}>{uiText('ai.done')}</button></footer>
  </Frame>
}
