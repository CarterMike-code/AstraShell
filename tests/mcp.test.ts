
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,writeFile,rm,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {parse} from 'smol-toml'
import {AgentApiServer,type AgentHostDeps} from '../electron/agent-api.ts'
import {McpClients,mergeClientConfig} from '../electron/mcp-clients.ts'
import {buildMcpConfigJson,defaultAiPolicy,mcpSnippet,type AiStatus} from '../src/core/ai-types.ts'
import {version} from '../electron/mcp.ts'

function mock(configPath:string) {
  let approved=false
  const actions:string[]=[]
  const base={id:'s1',hostId:'h1',hostName:'Dawn',address:'example.com',user:'ubuntu',port:22,active:true,path:'/home/ubuntu',rows:20,cols:70,state:'connected' as const,demo:false,os:'linux'}
  const deps:AgentHostDeps={
    configPath,
    getHosts:async()=>[{id:'h1',address:'example.com',group:'lab',port:22,user:'ubuntu',name:'Dawn',auth:'key',os:'linux',password:'NEVER_DISCLOSE'}],
    getSessions:async()=>[base,{...base,id:'s2',active:false,address:'test.example.com',hostName:'Dawn2'},{...base,id:'s3',active:false,state:'disconnected'}],
    connectHost:async hostId=>({sessionId:'s1',hostId}),
    getTerminalScreen:async (sessionId,lines)=>({sessionId,lines:['hello'],text:'screen '+lines}),
    performUiAction:async a=>a.drawer,exec:async (_,command)=>({exitCode:0,stdout:command,stderr:'',durationMs:1}),
    sendInput:async()=>{},metrics:async()=>{throw new Error('no sample')},
    listFiles:async(id,path)=>({id,path}),readFile:async()=>({text:'ok'}),changeFile:async(_,a)=>{actions.push(a.op)},
    trashRemove:async(_,a)=>{actions.push(a.op)},
    listTunnels:async()=>[],getSessionHostName:()=>base.hostName,requestApproval:async()=>approved,onStatus:()=>{},onAudit:()=>{},
  }
  return {deps,actions,approve:()=>{approved=true}}
}
test('MCP HTTP negotiates 2025, validates arguments, scopes sessions, prompts, resources and policy; stdio is a transparent loopback adapter',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'as-mcp-'))
  const m=mock(join(dir,'ai-bridge.json'))
  const api=new AgentApiServer(m.deps)
  t.after(async()=>{await api.stop();await rm(dir,{recursive:true,force:true})})
  const {endpoint,token}=await api.setEnabled(true,0)
  const url=endpoint+'/mcp'
  const headers={'X-API-Key':token,'Content-Type':'application/json',Accept:'application/json, text/event-stream'}
  const req=(method:string,params:object={},id:number|undefined=1)=>({jsonrpc:'2.0',id,method,params})
  const rpc=async(method:string,params:object={})=>(await fetch(url,{method:'POST',headers,body:JSON.stringify(req(method,params))})).json()
  const call=async(name:string,args:object={})=>rpc('tools/call',{name:'astrashell_'+name,arguments:args})
  const value=async(name:string,args:object={})=>JSON.parse((await call(name,args)).result.content[0].text)
  assert.equal((await fetch(url,{method:'POST'})).status,401)
  assert.equal((await fetch(url,{method:'POST',headers:{...headers,Origin:'null'}})).status,403)
  assert.equal((await fetch(url,{method:'POST',headers:{...headers,'MCP-Protocol-Version':'old'}})).status,400)
  assert.equal((await fetch(url,{headers})).status,405)
  const init=await rpc('initialize',{protocolVersion:'2025-06-18'})
  assert.equal(init.result.protocolVersion,'2025-06-18')
  assert.equal(init.result.serverInfo.version,version)
  assert.equal((await fetch(url,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})})).status,202)
  assert.deepEqual((await rpc('ping')).result,{})
  assert.equal((await rpc('not_here')).error.code,-32601)
  const tools=(await rpc('tools/list')).result.tools
  assert.equal(tools.length,16)
  const removal = tools.find((spec: {name: string}) => spec.name === 'astrashell_file_action').inputSchema
  assert.equal(removal.properties.recursive.type, 'boolean')
  assert.equal(removal.properties.recursive.default, false)
  assert.match(removal.properties.recursive.description, /递归/)
  assert.ok(!removal.required.includes('recursive'))
  assert.equal((await api.probe()).count,tools.length)
  assert.equal((await rpc('prompts/list')).result.prompts.length,3)
  assert.equal((await rpc('prompts/get',{name:'server_health_check'})).result.messages[0].role,'user')
  for(const {uri} of (await rpc('resources/list')).result.resources){
    const r=await rpc('resources/read',{uri})
    assert.equal(r.result.contents[0].uri,uri)
    assert.ok(!JSON.stringify(r).includes('NEVER_DISCLOSE'))
  }
  assert.equal((await value('list_files')).path,'/home/ubuntu')
  assert.equal((await value('list_files',{sessionId:'dawn2'})).id,'s2')
  assert.equal((await value('list_files',{sessionId:'ubuntu@test'})).id,'s2')
  assert.equal((await call('list_files',{sessionId:'Daw'})).result.isError,true)
  assert.equal((await call('list_files',{sessionId:'s3'})).result.isError,true)
  assert.equal((await call('exec_command',{command:'uptime'})).result.isError,true)
  assert.equal((await call('list_processes',{command:'unexpected'})).error.code,-32602)
  assert.equal((await call('file_action',{op:'rename',path:'/abc'})).error.code,-32602)
  assert.match((await value('list_processes')).stdout,/ps -eo/)
  assert.match((await value('list_ports')).stdout,/ss -lntu/)
  assert.deepEqual((await value('list_tunnels')).tunnels,[])
  const remove={op:'remove',path:'/file'}
  assert.equal((await call('file_action',remove)).result.isError,true)
  await api.updatePolicy({allowFileWrite:true,allowUiControl:true,allowExec:true,requireConfirmDangerous:false})
  assert.equal((await call('file_action',remove)).result.isError,true)
  assert.equal((await call('exec_command',{command:'rm -rf /tmp/fixture'})).result.isError,true)
  m.approve()
  assert.equal((await value('connect_host',{hostName:'Dawn'})).sessionId,'s1')
  for(const drawer of ['processes','network','tunnels'])assert.equal((await value('ui_action',{action:'switch_drawer',drawer})).result,drawer)
  for(const op of ['mkdir','rename','chmod','remove'])await value('file_action',{op,path:'/file',...(op==='chmod'?{mode:420}:op==='rename'?{target:'/new'}:{})})
  assert.deepEqual(m.actions,['mkdir','rename','chmod','remove'])
  await value('exec_command',{command:'echo NEVER_DISCLOSE'})
  assert.ok(!JSON.stringify(api.audit).includes('NEVER_DISCLOSE'))
  const child=spawn(process.execPath,[resolve('scripts/mcp-server.mjs')],{env:{...process.env,ASTRASHELL_API_URL:endpoint,ASTRASHELL_API_TOKEN:token},windowsHide:true})
  let out=''
  child.stdout.on('data',chunk=>out+=chunk)
  child.stdin.end(JSON.stringify(req('initialize'))+'\n'+JSON.stringify(req('tools/list',{},2))+'\n')
  const [code]=await once(child,'close')
  assert.equal(code,0)
  const replies=out.trim().split('\n').map(line=>JSON.parse(line))
  assert.equal(replies[0].result.serverInfo.version,version)
  assert.deepEqual(replies[1].result.tools,tools)
})
test('connect_host treats IDs and names separately, never picks a duplicate name or a demonstration host',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'as-mcp-hosts-'))
  const {deps}=mock(join(dir,'ai-bridge.json'))
  const [base]=await deps.getHosts()
  deps.getHosts=async()=>[base,{...base,id:'h2',name:'h1'},{...base,id:'Dawn',name:'lab'},{...base,id:'h3',name:'LAB'},{...base,id:'x',name:'demo',demo:true}]
  const api=new AgentApiServer(deps)
  t.after(async()=>{await api.stop();await rm(dir,{recursive:true,force:true})})
  const {endpoint,token}=await api.setEnabled(true,0)
  await api.updatePolicy({allowUiControl:true})
  const connect=async(args:object)=>{
    const res=await fetch(endpoint+'/v1/hosts/connect',{method:'POST',headers:{'X-API-Key':token,'Content-Type':'application/json'},body:JSON.stringify(args)})
    return res.ok ? (await res.json()).hostId : 'rejected'
  }
  assert.equal(await connect({hostName:'h1'}),'h2')
  assert.equal(await connect({hostId:'h1'}),'h1')
  assert.equal(await connect({hostName:'Dawn'}),'h1')
  assert.equal(await connect({hostId:'Dawn'}),'Dawn')
  for(const args of [{hostName:'LAB'},{hostId:'lab'},{hostName:'h2'},{hostId:'x'},{hostName:'  '},{hostId:'h1',hostName:'lab'}]){
    assert.equal(await connect(args),'rejected')
  }
})
test('stdio respects explicit configuration, refuses incomplete overrides and ignores stopped bridges',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'as-stdio-'))
  const path=join(dir,'ai-bridge.json')
  const api=new AgentApiServer(mock(path).deps)
  t.after(async()=>{await api.stop();await rm(dir,{recursive:true,force:true})})
  const {endpoint}=await api.setEnabled(true,0)
  const run=async(env:Record<string,string>)=>{
    const proc=spawn(process.execPath,[resolve('scripts/mcp-server.mjs')],{env:{...process.env,HOME:dir,USERPROFILE:dir,APPDATA:dir,XDG_CONFIG_HOME:dir,ASTRASHELL_CONFIG:path,ASTRASHELL_API_TOKEN:'',ASTRASHELL_API_URL:'',...env},windowsHide:true})
    let out=''
    proc.stdout.on('data',chunk=>out+=chunk)
    proc.stdin.end('{"jsonrpc":"2.0","id":1,"method":"ping"}\n')
    const [code]=await once(proc,'close')
    assert.equal(code,0)
    return JSON.parse(out).error?.code??0
  }
  assert.equal(await run({}),0)
  assert.equal(await run({ASTRASHELL_API_URL:endpoint}),-32000)
  assert.equal(await run({ASTRASHELL_API_TOKEN:api.status.token}),-32000)
  const saved=JSON.parse(await readFile(path,'utf8'))
  await writeFile(path,JSON.stringify({...saved,running:false}))
  assert.equal(await run({}),-32000)
  await writeFile(path,JSON.stringify({...saved,enabled:false}))
  assert.equal(await run({}),-32000)
})
test('ambiguous JSONC is preserved without a write, including duplicate nested keys',()=>{
  const status:AiStatus={running:true,enabled:true,port:17823,endpoint:'http://127.0.0.1:17823',token:'synthetic',policy:defaultAiPolicy,connectedClients:0,configPath:'',mcpScriptPath:resolve('scripts/mcp-server.mjs')}
  for(const text of ['{"mcpServers":{},"mcpServers":{}}','{"mcpServers":{"a":{},"a":{}}}','{"prefs":{"x":1,"x":2}}']){
    assert.throws(()=>mergeClientConfig(text,'cursor',status),/配置/)
  }
})
test('exit preserves MCP token and permission, restart rebinds, manual disable remains disabled',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'as-restart-'))
  const {deps}=mock(join(dir,'ai-bridge.json'))
  let api=new AgentApiServer(deps)
  t.after(async()=>{await api.stop();await rm(dir,{recursive:true,force:true})})
  const status=await api.setEnabled(true,0)
  await api.updatePolicy({allowFileWrite:true})
  await api.stop()
  const saved=JSON.parse(await readFile(deps.configPath,'utf8'))
  assert.equal(saved.running,false)
  assert.ok(saved.enabled && saved.autoStart)
  delete saved.enabled
  await writeFile(deps.configPath,JSON.stringify(saved))
  api=new AgentApiServer(deps)
  await api.loadSavedConfig()
  assert.ok(api.status.running)
  assert.equal(api.status.port,status.port)
  assert.equal(api.status.token,status.token)
  assert.ok(api.status.policy.allowFileWrite)
  assert.ok((await api.probe()).count)
  await api.setEnabled(false)
  await api.stop()
  api=new AgentApiServer(deps)
  await api.loadSavedConfig()
  assert.equal(api.status.running,false)
  assert.equal(api.status.token,status.token)
})
test('client merging preserves JSONC, TOML, independent sections, backups and original malformed files',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'as-clients-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const status:AiStatus={running:true,enabled:true,port:17823,endpoint:'http://127.0.0.1:17823',token:'synthetic',policy:defaultAiPolicy,connectedClients:0,configPath:join(dir,'config'),mcpScriptPath:resolve('scripts/mcp-server.mjs')}
  assert.throws(()=>buildMcpConfigJson(status.endpoint,status.token,'scripts/mcp-server.mjs'))
  assert.equal(JSON.parse(mcpSnippet('claude',status)).mcpServers.astrashell.args[0],status.mcpScriptPath)
  assert.equal(JSON.parse(mcpSnippet('cline',status)).mcpServers.astrashell.type,'streamableHttp')
  const files=new McpClients(dir,dir)
  const toml='# preserve\n[other]\nvalue=1\n[mcp_servers.old]\ncommand="node"\n[mcp_servers.astrashell]\nurl="old"\n[mcp_servers.astrashell.http_headers]\nx="y"\n[plugins]\ntest=true\n'
  const json='{\n// keep\n"mcpServers":{"other":{"command":"test"},}, "foo":1\n}'
  const fixture={cursor:json,codex:toml,claude:'{"preferences":{"keep":true}}'}
  for(const client of await files.detect()){
    await mkdir(join(client.path,'..'),{recursive:true})
    await writeFile(client.path,fixture[client.id])
  }
  await files.write(['codex','cursor','claude'],status)
  const clients=await files.detect()
  for(const client of clients){
    const folder=join(client.path,'..')
    const backup=(await readdir(folder)).find(name=>name.endsWith('.bak'))!
    assert.equal(await readFile(join(folder,backup),'utf8'),fixture[client.id])
    const next=await readFile(client.path,'utf8')
    assert.equal(mergeClientConfig(next,client.id,status),next)
    if(client.id==='codex'){assert.equal((parse(next).plugins as {test:boolean}).test,true);assert.ok(next.includes('# preserve'))}
    if(client.id==='cursor')assert.ok(next.includes('// keep'))
  }
  const file=clients[0].path
  await writeFile(file,'{malformed')
  await assert.rejects(files.write([clients[0].id],status))
  assert.equal(await readFile(file,'utf8'),'{malformed')
})
