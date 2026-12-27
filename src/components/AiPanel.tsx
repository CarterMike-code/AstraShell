
import { useState } from 'react'
import { Copy, Eye, EyeOff, RefreshCw } from 'lucide-react'
import { defaultAiPolicy, mcpSnippet, type AiPolicy, type LocalMcpClient, type McpClientId, type McpFormat } from '../core/ai-types'
import { web } from '../core/workspace'
import { errorMessage } from '../core/shared'
import { Switch, Tool, type UI } from './common'
import { Frame } from './DialogFrame'

const presets:Record<string,AiPolicy>={
  '只读排查':defaultAiPolicy,
  '常规运维':{...defaultAiPolicy,allowExec:true,allowFileWrite:true,allowUiControl:true},
  '全部开放':{allowExec:true,allowTerminalInput:true,allowFileWrite:true,allowUiControl:true,requireConfirmDangerous:false},
}
const labels:Record<keyof AiPolicy,string>={
  allowExec:'执行命令',allowTerminalInput:'终端输入',allowFileWrite:'更改文件',allowUiControl:'连接与界面',requireConfirmDangerous:'可疑命令也确认',
}
const formats:[McpFormat,string,string][]=[
  ['http','Streamable HTTP','推荐 · 无需安装 Node.js。将地址和令牌填入支持 HTTP 的客户端。'],
  ['command','Claude Code','复制后在终端执行。命令包含令牌，请留意终端历史。'],
  ['codex','Codex','合并到 ~/.codex/config.toml 后重启 Codex。'],
  ['cursor','Cursor 等','选择客户端，把配置合并到现有 mcpServers 中。'],
  ['claude','Claude Desktop','Stdio 兼容模式 · 需要 Node.js 18 或更高版本及下方脚本。'],
  ['curl','curl / OpenAPI','在 PowerShell 中执行，最后一行获取 OpenAPI 文档。'],
]
export function AiBridgeDialog({ws}:UI){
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
  const [format,,hint]=formats[tab]
  const chosen=format==='cursor'?flavor:format
  const valid=status.running&&!web
  const snippet=chosen==='claude'&&!status.mcpScriptPath?'请在桌面版获取脚本的绝对路径':mcpSnippet(chosen,{...status,token:valid?status.token:'<本机令牌>'})
  const preview=show||!valid?snippet:snippet.replaceAll(status.token,'••••••••••••')
  const current=Object.entries(presets).find(([,p])=>Object.keys(p).every(k=>p[k as keyof AiPolicy]===status.policy[k as keyof AiPolicy]))?.[0]
  const run=async(fn:()=>Promise<string>)=>{
    wait(true);report('')
    try{report(await fn())}catch(e){report(errorMessage(e))}finally{wait(false)}
  }
  const copy=(text:string)=>void ws.copy(text)
  return <Frame ws={ws} title="通过 MCP 接入已有 Agent" className="mcp-dialog">
    <div className="mcp-body">
      <section className="mcp-head">
        <div><strong><i className={'led '+(status.running?'connected':'')}/>本机 MCP 服务</strong>
          <p>{web?'浏览器预览不启动本机服务':status.running?'仅限本机访问 · 下次启动自动恢复':'开启后即可接入，无需大模型 API Key'}</p></div>
        <button className="small-button" disabled={!valid||busy} onClick={()=>void run(async()=>{const r=await window.astra!.aiProbe();return '连接成功 · '+r.count+' 个工具 · '+r.ms+' ms'})}>测试 MCP 连通</button>
        <Switch label="启用 AI 操控接口" on={status.enabled} disabled={ws.aiBusy} toggle={on=>{report('');void ws.setAiEnabled(on,Number(port))}}/>
      </section>
      {status.error&&<p className="danger-text">{status.error} {status.enabled&&!status.running&&<button className="link" disabled={ws.aiBusy} onClick={()=>void ws.setAiEnabled(true,Number(port))}>重试启动</button>}</p>}
      <section>
        <div className="mcp-title"><strong>访问权限</strong><span>{current||'自定义'}</span></div>
        <div className="mcp-presets">{Object.entries(presets).map(([name,p])=><button key={name} aria-pressed={current===name} onClick={()=>ws.run(()=>ws.setAiPolicy(p))}>{name}</button>)}</div>
        <p>{current==='只读排查'?'可读取已连接会话、终端和文件。仅将令牌提供给信任的客户端。':'高危命令和文件更改始终需要确认。常规运维也会询问可疑命令。'}</p>
        <details><summary>自定义权限与端口</summary>
          <div className="mcp-permissions">{(Object.keys(labels) as (keyof AiPolicy)[]).map(key=><div key={key}>{labels[key]}<Switch label={labels[key]} on={status.policy[key]} toggle={on=>ws.run(()=>ws.setAiPolicy({[key]:on}))}/></div>)}
          <label>端口<input type="number" min="1024" max="65535" value={port} disabled={status.running} onChange={e=>setPort(e.target.value)}/></label></div>
        </details>
      </section>
      <section>
        <div className="mcp-title"><strong>接入配置</strong>
          <button className="link" disabled={!valid||busy} onClick={()=>void run(async()=>{const list=await window.astra!.detectClients();detected(list);select([]);return list.some(c=>c.installed)?'请选择要写入的客户端':'未检测到支持的本机客户端'})}>检测本机 Agent</button>
        </div>
        {clients&&<div className="mcp-install">
          <div>{clients.map(c=><label title={c.path} key={c.id}><input type="checkbox" disabled={!c.installed} checked={selected.includes(c.id)} onChange={e=>select(e.target.checked?[...selected,c.id]:selected.filter(v=>v!==c.id))}/>{c.name}{!c.installed?'（未检测到）':''}</label>)}</div>
          <p>仅更新 astrashell，已有配置会先备份为 .bak。所选客户端将保存本机令牌。</p>
          <button className="small-button" disabled={!selected.length||busy||!valid} onClick={()=>void run(async()=>{const result=await window.astra!.writeClients(selected);select([]);return result.join(' · ')+'。重启客户端后生效。'})}>备份并写入所选配置</button>
        </div>}
        <div className="mcp-tabs" role="tablist" aria-label="接入示例">{formats.map(([id,label],i)=><button key={id} role="tab" aria-selected={i===tab} onClick={()=>{reveal(false);setTab(i)}}>{label}</button>)}</div>
        {format==='cursor'&&<div className="mcp-presets sub">{(['cursor','windsurf','cline'] as const).map(id=><button key={id} aria-pressed={id===flavor} onClick={()=>setFlavor(id)}>{id==='cursor'?'Cursor':id==='windsurf'?'Windsurf':'Cline'}</button>)}</div>}
        <p>{hint}</p>
        <div className="mcp-code">
          {format==='http'?<>
            <div><code>{status.endpoint}/mcp</code><Tool icon={Copy} label="复制接口地址" onClick={()=>copy(status.endpoint+'/mcp')}/></div>
            <div><code>Bearer {show&&valid?status.token:'••••••••••••'}</code><Tool icon={show?EyeOff:Eye} label={show?'隐藏令牌':'显示令牌'} disabled={!valid} onClick={()=>reveal(!show)}/><Tool icon={Copy} label="复制令牌" disabled={!valid} onClick={()=>copy(status.token)}/></div>
          </>:<pre>{preview}</pre>}
        </div>
        <div className="mcp-tools">
          {rotate?<><span>旧配置将立即失效</span><button className="link danger-text" onClick={()=>{askRotate(false);reveal(false);ws.run(()=>ws.rotateAiToken())}}>确认重置</button><button className="link" onClick={()=>askRotate(false)}>取消</button></>:<button className="link" disabled={!valid} onClick={()=>askRotate(true)}><RefreshCw size={13}/>重置令牌</button>}
          <span className="space"/>
          {format!=='http'&&<Tool icon={show?EyeOff:Eye} label={show?'隐藏令牌':'显示令牌'} disabled={!valid} onClick={()=>reveal(!show)}/>}
          <button className="primary" disabled={!valid} onClick={()=>copy(snippet)}><Copy size={14}/>{format==='command'?'复制命令':'复制配置'}</button>
        </div>
      </section>
      <details className="mcp-audit"><summary>操作审计 · {ws.aiAudit.length}</summary>
        <div className="mcp-tools">{ws.active?.demo&&<button className="link" onClick={()=>ws.runAiDemoCheck()}>模拟巡检（仅本地沙盒）</button>}<span className="space"/><button className="link" disabled={!ws.aiAudit.length} onClick={()=>ws.run(()=>ws.clearAiAudit())}>清空审计记录</button></div>
        {ws.aiAudit.map(entry=><div className="mcp-log" key={entry.id}><time>{new Date(entry.time).toLocaleTimeString()}</time><span>{entry.summary}</span><span>{({ok:'完成',denied:'已拦截',pending:'处理中',error:'失败',cancelled:'已取消'})[entry.status]}</span></div>)}
      </details>
    </div>
    <footer className="dialog-actions"><span role="status">{busy?'正在处理…':feedback}</span><span className="space"/><button className="secondary" onClick={()=>ws.dismiss()}>完成</button></footer>
  </Frame>
}
