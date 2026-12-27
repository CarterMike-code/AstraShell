import {TERMINAL_THEMES} from '../core/themes'
import { useEffect, useRef, useState } from 'react'
import {
  ChevronDown, Eye, EyeOff, Fingerprint, FlaskConical, KeyRound,
  Monitor, Pencil, Plus, Server, ShieldCheck, SquareTerminal,
} from 'lucide-react'
import { HOST_PRESETS, parseSshInput } from '../core/beginner'
import { errorMessage, id, resolveJumpChain, systemNames, target, validAddress, validHost } from '../core/shared'
import type { AuthMode, Credentials, Host, SshProxy, SystemKind } from '../core/types'
import { web, type Sheet } from '../core/workspace'
import { OSIcon, Tool, type UI } from './common'
import { Field, FormError, Frame, Segments, submit } from './DialogFrame'

function useLocalAuth(auth:AuthMode,host?:Host){
  const [available,setAvailable]=useState<boolean>()
  const [keys,setKeys]=useState<{id:string;name:string}[]>([])
  const [savedKey,setSaved]=useState(false)
  const keep=useRef('')
  useEffect(()=>{
    if(!window.astra)return
    let live=true
    const ids:string[]=[]
    if(auth==='agent')void window.astra.agentAvailable?.().then(ok=>{if(live)setAvailable(ok)},()=>{if(live)setAvailable(false)})
    if(auth==='key'){
      if(host)void window.astra.hasSavedKey?.(host).then(ok=>{if(live)setSaved(ok)},()=>{})
      void window.astra.listKeys?.().then(list=>{
        if(live){setKeys(list);ids.push(...list.map(k=>k.id))}
        else for(const k of list)window.astra?.releaseKey(k.id)
      },()=>{})
    }
    return ()=>{live=false;for(const id of ids)if(id!==keep.current)window.astra?.releaseKey(id)}
  },[auth,host])
  return {available,keys,savedKey,keep}
}
function AgentNotice({available}:{available?:boolean}){
  return <p className="form-note" role="status">{web?'请在桌面版使用系统 SSH Agent':available===undefined?'正在检测系统 SSH Agent…':available?'系统 SSH Agent 可用，请确保已加载密钥。':'未检测到系统 SSH Agent，请启动服务或选择其他认证方式。'}</p>
}
function LocalKeys({items,selected,onPick,saved}:{items:{id:string;name:string}[];selected?:string;onPick:(key:{id:string;name:string}|null)=>void;saved:boolean}){
  return <span className="select-wrap"><select aria-label="本机私钥" value={items.some(k=>k.id===selected)?selected:''} onChange={e=>onPick(items.find(k=>k.id===e.target.value)??null)}>
    <option value="">{saved?'已记住此主机的私钥':items.length?'选择 ~/.ssh 中的私钥':'手动选择私钥文件'}</option>
    {items.map(k=><option value={k.id} key={k.id}>{k.name}</option>)}
  </select><ChevronDown size={14}/></span>
}

const authChoices = [{value:'password',label:'密码'},{value:'key',label:'私钥'},{value:'agent',label:'SSH Agent'}] as const
export function HostDialog({ws,sheet}:UI & {sheet: Extract<Sheet,{type:'host'}>}) {
  const original = sheet.host
  const editing = original && !sheet.duplicate
  const existing = original?.proxy
  const [proxyType, setProxyType] = useState<SshProxy['type'] | 'auto'>(existing?.type ?? 'auto')
  const [proxyAddress, setProxyAddress] = useState(existing && existing.type !== 'direct' ? existing.address : '127.0.0.1')
  const [proxyPort, setProxyPort] = useState(existing && existing.type !== 'direct' ? String(existing.port) : '10808')
  const [proxyUsername, setProxyUsername] = useState(existing && existing.type !== 'direct' ? existing.username ?? '' : '')
  const [jumpHostId, setJumpHostId] = useState(original?.jumpHostId ?? '')
  const jumpChoices = ws.hosts.filter(h => h.id !== original?.id)
  const manualProxy = proxyType === 'socks5' || proxyType === 'http'
  const [data, set] = useState(() => ({
    id:editing ? original.id : id(), name:(original?.name??'')+(sheet.duplicate?' 副本':''),
    address: original?.address??'', user:original?.user??'root', port:String(original?.port??22),
    terminalPalette:original?.terminalPalette??'',production:original?.production??false, compression:original?.compression??false,
    encoding:original?.encoding??'utf-8', startupCommand:original?.startupCommand??'',
    keepalive:original?.keepalive??15, keepaliveCount:original?.keepaliveCount??3, timeout:original?.timeout,
    group: sheet.group || original?.group || ws.hosts[0]?.group || '我的主机',
    os:original?.os??'linux' as SystemKind, auth:original?.auth??'password' as AuthMode,
  }))
  const [error, fail] = useState('')
  const [smartHint, setSmartHint] = useState('')
  const groups = [...new Set(ws.allHosts.map(h => h.group).concat('我的主机'))]
  const secretInput=useRef<HTMLInputElement>(null)
  const [forwardAgent,forward]=useState(false)
  const [tags,tag]=useState(original?.tags?.join(', ')??'')
  const resetSecret=()=>{if(secretInput.current)secretInput.current.value='';forward(false)}
  const [remember,setRemember]=useState(true)
  const [key,pick]=useState<{id:string;name:string}|null>(null)
  const [advanced,expand]=useState(false)
  const local=useLocalAuth(data.auth,editing?original:undefined)
  const manual=useRef('')
  const available=local.available
  const selectKey=(item:typeof key)=>{
    if(manual.current)window.astra?.releaseKey(manual.current)
    manual.current=item&&!local.keys.some(k=>k.id===item.id)?item.id:''
    pick(item)
  }
  useEffect(()=>()=>{if(manual.current)window.astra?.releaseKey(manual.current)},[])
  const newAuth=(auth:AuthMode)=>{if(auth!==data.auth){resetSecret();selectKey(null)}change({auth})}
  const change = (patch:Partial<typeof data>) => {
    if((['address','user','port'] as const).some(k=>patch[k]!==undefined&&patch[k]!==data[k])){
      resetSecret()
      if(key)selectKey(null)
    }
    set(current => ({...current,...patch})); fail('')
  }
  const applySmartParse = (raw: string) => {
    const parsed = parseSshInput(raw)
    if(parsed.matched && parsed.address){
      if(parsed.auth && parsed.auth!==data.auth)newAuth(parsed.auth)
      change({
        address: parsed.address,
        ...(parsed.user ? { user: parsed.user } : {}),
        ...(parsed.port ? { port: parsed.port } : {}),
        ...(parsed.auth ? { auth: parsed.auth } : {}),
      })
      setSmartHint(parsed.summary ? '已自动识别：' + parsed.summary : '')
      return parsed
    }
    setSmartHint('')
    return parsed
  }
  const save = async (connect:boolean) => {
    const secret=secretInput.current?.value??''
    const parsed = {...data,tags:[...new Set(tags.split(/[,，]/).map(t=>t.trim()).filter(Boolean))],...parseSshInput(data.address)}
    const proxy: SshProxy | undefined = manualProxy
      ? { type: proxyType, address: proxyAddress.trim(), port: Number(proxyPort), ...(proxyUsername.trim() ? { username: proxyUsername.trim() } : {}) }
      : proxyType === 'direct' ? { type: 'direct' } : undefined
    if (manualProxy && !validAddress(proxyAddress.trim())) { fail('请填写有效的代理地址，不含协议和端口'); return }
    if (manualProxy && (!/^\d{1,5}$/.test(proxyPort) || Number(proxyPort) < 1 || Number(proxyPort) > 65535)) {
      fail('代理端口应为 1 到 65535 之间的整数'); return
    }
    if (manualProxy && proxyUsername.length > 255) { fail('代理用户名过长'); return }
    const host:Host = {
      ...(editing?original:{}), ...parsed, proxy, port:Number(parsed.port), user:parsed.user.trim(), name:parsed.name.trim() || parsed.address,
      group:data.group.trim() || '我的主机',
      ...(jumpHostId ? { jumpHostId } : { jumpHostId: undefined }),
    }
    if (host.jumpHostId) {
      try { resolveJumpChain(host, ws.hosts) }
      catch (e) { fail(errorMessage(e)); return }
    }
    if (host.user.includes(':') || /^(?:ssh:\/\/)?[^@/]+:[^@/]*@/i.test(host.address)) {fail('地址中不能包含密码，请在连接时单独输入');return}
    if (!validAddress(host.address)) { fail('请填写有效的 IP 地址或域名'); return }
    if (!Number.isInteger(host.port)||host.port<1||host.port>65535) {fail('端口应在 1 到 65535 之间');return}
    if (!host.user) {fail('请填写登录用户名');return}
    if (!validHost(host)) {fail('连接信息不完整或包含无效字符');return}
    if(connect && host.auth==='key' && !key && !local.savedKey){fail('请选择本机私钥或手动选择文件');return}
    if(connect && host.auth==='agent' && available===false){fail('系统 SSH Agent 不可用');return}
    try{
      if(editing&&(original.address!==host.address||original.user!==host.user||original.port!==host.port||original.auth!==host.auth)){
        await window.astra?.forgetSavedPassword?.(original.id)
        await window.astra?.forgetKey?.(original.id)
      }
      if(!connect && key && remember)await window.astra?.rememberKey(host,key.id)
      if(editing&&!remember&&host.auth==='key')await window.astra?.forgetKey(host.id)
      ws.setHost(host)
      if(!connect){ws.dismiss();ws.notify(editing?'已更新连接，下次连接时生效':'连接已保存到本机');return}
      const credentials:Credentials=host.auth==='key'?{keyId:key?.id,passphrase:secret,remember}:host.auth==='password'?{password:secret,remember}:{forwardAgent}
      if(key){manual.current='';local.keep.current=key.id}
      if(host.jumpHostId || (proxy&&proxy.type!=='direct'&&proxy.username) || host.auth==='password'&&!secret){
        const ticket=secret&&window.astra?.stageLogin?crypto.randomUUID():undefined
        if(ticket)window.astra?.stageLogin?.(ticket,host,credentials)
        ws.show({type:'login',host,initial:{ticket,remember,key}})
      }else{ws.dismiss();ws.connect(host,credentials)}
    }catch(e){fail(errorMessage(e))}
  }
  return <Frame ws={ws} title={editing?'编辑连接':'新建连接'} icon={editing?Pencil:Plus} className="host-dialog">
    <form onSubmit={submit(() => save(!web && !editing))} noValidate>
      <div className="form-body">
        <Field label="主机地址"><input autoFocus autoComplete="off" spellCheck={false} placeholder="IP、域名或整条 ssh 命令" value={data.address}
          onPaste={e=>{const raw=e.clipboardData.getData('text/plain');if(applySmartParse(raw).matched)e.preventDefault()}}
          onChange={e=>{
            const raw=e.target.value
            if((raw.length-data.address.length>1 || /^\s*ssh\s+.*@.+/i.test(raw))&&applySmartParse(raw).matched)return
            change({address:raw})
            setSmartHint('')
          }} onBlur={()=>{if(/[@\s]/.test(data.address))applySmartParse(data.address)}}/></Field>
        {smartHint&&<div className="smart-hint" role="status">{smartHint}</div>}
        <Field label="用户名"><input autoComplete="off" spellCheck={false} maxLength={64} value={data.user} placeholder="例如 ubuntu" onChange={e=>change({user:e.target.value})}/></Field>
        <div className="field auth-field"><span>认证方式</span>
          <Segments label="认证方式" value={data.auth} items={authChoices} onChange={newAuth}/>
          {data.auth==='agent'?<><AgentNotice available={available}/>{!editing&&<AgentForward on={forwardAgent} set={forward}/>}</>:!web&&(!editing||data.auth==='key')&&<>
            {data.auth==='key'&&<div className="key-pick-line">
              <LocalKeys items={local.keys} onPick={selectKey} selected={key?.id} saved={local.savedKey}/>
              <button type="button" className="small-button" onClick={()=>ws.run(async()=>{const item=await window.astra!.chooseKey();if(item)selectKey(item)})}>{manual.current?key?.name:'选择私钥文件'}</button>
            </div>}
            {!editing&&<input type="password" aria-label={data.auth==='key'?'私钥口令':'密码'} placeholder={data.auth==='key'?'私钥口令，可留空':'输入登录密码'} autoComplete="new-password" spellCheck={false} ref={secretInput}/>}
            <label className="save-choice"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>{data.auth==='key'?'记住私钥路径，不保存口令':'登录成功后在本机加密记住密码'}</label>
          </>}
        </div>
        <Field label="连接名称"><input maxLength={80} autoComplete="off" placeholder="留空使用主机地址" value={data.name} onChange={e=>change({name:e.target.value})}/></Field>
        <details className="advanced-settings" open={advanced} onToggle={e=>expand(e.currentTarget.open)}><summary>高级选项 <span>{data.port!=='22'?'端口 '+data.port+' · ':''}{proxyType==='auto'?'自动代理':proxyType==='direct'?'直连':proxyType.toUpperCase()}</span></summary>
        <div className="advanced-body">
        {!editing && <div className="preset-strip" role="group" aria-label="常用云主机预设">
          {HOST_PRESETS.map(preset => <button key={preset.id} type="button" className="preset-chip"
            title={preset.desc}
            onClick={() => {
              newAuth(preset.auth);change({ os: preset.os, user: preset.user, port: String(preset.port), auth: preset.auth })
              setSmartHint('已套用「' + preset.label + '」预设，只需填入服务器 IP')
            }}>
            <OSIcon kind={preset.os} size={18}/><span>{preset.label}</span>
          </button>)}
        </div>}
        <div className="form-grid">
          <Field label="端口"><input inputMode="numeric" maxLength={5} value={data.port} onChange={e => change({port:e.target.value})}/></Field>
          <Field label="分组"><input list="group-names" maxLength={100} placeholder="用 / 创建子分组" value={data.group} onFocus={e => e.target.select()} onChange={e => change({group:e.target.value})}/></Field>
          <datalist id="group-names">{groups.map(g => <option value={g} key={g}/>)}</datalist>
        </div>
        <div className="form-grid">
          <Field label="系统类型"><span className="select-wrap"><select value={data.os} onChange={e => change({os:e.target.value as SystemKind})}>
            {(Object.keys(systemNames) as SystemKind[]).map(k => <option key={k} value={k}>{systemNames[k]}</option>)}
          </select><ChevronDown size={14}/></span></Field>
          <Field label="SSH 代理"><span className="select-wrap">
            <select aria-label="SSH 代理" value={proxyType} onChange={e => { setProxyType(e.target.value as typeof proxyType); fail('') }}>
              <option value="auto">自动 · 本机 SSH 配置</option>
              <option value="direct">直连</option>
              <option value="socks5">SOCKS5</option>
              <option value="http">HTTP CONNECT</option>
            </select><ChevronDown size={14}/>
          </span></Field>
        </div>
        {manualProxy && <div className="form-grid address-line">
          <Field label="代理地址" hint="支持免认证入口或带用户名密码的代理">
            <input autoComplete="off" spellCheck={false} value={proxyAddress} onChange={e => { setProxyAddress(e.target.value); fail('') }}/>
          </Field>
          <Field label="代理端口"><input inputMode="numeric" maxLength={5} value={proxyPort} onChange={e => { setProxyPort(e.target.value); fail('') }}/></Field>
        </div>}
        {manualProxy && <div className="form-grid">
          <Field label="代理用户名（可选）" hint="密码不会保存，连接时单独输入">
            <input autoComplete="off" spellCheck={false} maxLength={255} value={proxyUsername} placeholder="留空表示免认证代理" onChange={e => { setProxyUsername(e.target.value); fail('') }}/>
          </Field>
        </div>}
        <div className="form-grid">
          <Field label="通过跳板机" hint="最多 3 级，逐跳在连接时输入凭据">
            <span className="select-wrap"><select aria-label="通过跳板机" value={jumpHostId} onChange={e => { setJumpHostId(e.target.value); fail('') }}>
              <option value="">不使用跳板机</option>
              {jumpChoices.map(h => <option key={h.id} value={h.id}>{h.name} · {h.user}@{h.address}:{h.port}</option>)}
            </select><ChevronDown size={14}/></span>
          </Field>
        </div>
        <Field label="标签"><input value={tags} maxLength={400} placeholder="逗号分隔，例如 hk, k8s" onChange={e=>tag(e.target.value)}/></Field>
        <label className="save-choice"><input type="checkbox" checked={data.production} onChange={e=>change({production:e.target.checked})}/>生产主机 · 标签与终端红色警示</label>
        <label className="save-choice"><input type="checkbox" checked={data.compression} onChange={e=>change({compression:e.target.checked})}/>协商 SSH 登录后压缩</label>
        <div className="form-grid">
          <Field label="此主机终端配色"><select value={data.terminalPalette} onChange={e=>change({terminalPalette:e.target.value})}>
            <option value="">跟随全局设置</option>{TERMINAL_THEMES.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
          </select></Field>
          <Field label="默认字符编码"><select aria-label="默认字符编码" value={data.encoding} onChange={e=>change({encoding:e.target.value as Host['encoding']})}>
            <option value="utf-8">UTF-8（默认）</option>
            <option value="gb18030">GB18030</option>
            <option value="gbk">GBK</option>
            <option value="shift-jis">Shift-JIS</option>
            <option value="windows-1252">Windows-1252</option>
          </select></Field>
          <Field label="心跳间隔（秒）"><input type="number" min="0" max="600" value={data.keepalive} onChange={e=>change({keepalive:Number(e.target.value)})}/></Field>
          <Field label="最大未响应次数"><input type="number" min="1" max="20" value={data.keepaliveCount} onChange={e=>change({keepaliveCount:Number(e.target.value)})}/></Field>
          <Field label="握手超时（秒）"><input type="number" min="5" max="300" placeholder="自动" value={data.timeout??''} onChange={e=>change({timeout:e.target.value?Number(e.target.value):undefined})}/></Field>
        </div>
        <Field label="连接后启动命令（可选）" hint="仅在真实 SSH 首次连上时执行一次，勿填密码或令牌">
          <input aria-label="连接后启动命令" maxLength={512} spellCheck={false} placeholder="例如 cd /var/www && ls -la" value={data.startupCommand} onChange={e=>change({startupCommand:e.target.value})}/>
        </Field>
        </div></details>
        {web&&<p className="form-note">浏览器预览只保存主机信息。请在桌面版连接真实服务器。</p>}
        <FormError message={error}/>
      </div>
      <footer className="dialog-actions">
        <button type="button" className="secondary" onClick={() => ws.dismiss()}>取消</button>
        {!web && !editing && <button type="button" className="secondary" onClick={() => save(false)}>仅保存</button>}
        <button type="submit" className="primary">{web||editing?'保存连接':'保存并连接'}</button>
      </footer>
    </form>
  </Frame>
}
function AgentForward({on,set}:{on:boolean;set:(v:boolean)=>void}){
  return <label className="save-choice"><input type="checkbox" checked={on} onChange={e=>set(e.target.checked)}/>仅此会话转发 SSH Agent。远端可借用本机身份签名，仅对可信主机开启。</label>
}
export function LoginDialog({ws,sheet}:UI & {sheet:Extract<Sheet,{type:'login'}>}) {
  const {host,replace,initial} = sheet
  const temporary=!ws.hosts.some(item=>item.id===host.id)
  const [route, setRoute] = useState<SshProxy | undefined>(host.proxy)
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState('')
  const [auth, setAuth] = useState(host.auth)
  const secretInput=useRef<HTMLInputElement>(null)
  const [filled,setFilled]=useState(false)
  const [forwardAgent,forward]=useState(false)
  const staged=useRef(initial?.ticket)
  const discard=()=>{if(staged.current)window.astra?.discardLogin?.(staged.current);staged.current=undefined}
  useEffect(()=>discard,[])
  const local=useLocalAuth(auth,host)
  const [visible, reveal] = useState(false)
  const [key, setKey] = useState<{id:string;name:string}|null>(initial?.key??null)
  const [error, fail] = useState('')
  const currentKey = useRef(initial?.key?.id??'')
  const hopKeys = useRef<Record<string, string>>({})
  const hops=useRef(new Map<string, HTMLInputElement|null>())
  const proxies=useRef(new Map<string, HTMLInputElement|null>())
  const [hopKeyNames, setHopKeyNames] = useState<Record<string, { id: string; name: string }>>({})
  const proxyInput=useRef<HTMLInputElement>(null)
  const [saved, setSaved] = useState<Record<string, boolean>>({})
  const [remember, setRemember] = useState(initial?.remember??!temporary)
  let chain: Host[] = []
  let chainError = ''
  try { chain = resolveJumpChain(host, ws.hosts) } catch (e) { chainError = errorMessage(e) }
  const chainIds = chain.map(hop => hop.id).join(',')
  useEffect(() => {
    if (!window.astra) return
    let live = true
    window.astra?.hasSavedPasswords?.([host.id, ...chain.map(h=>h.id)],[{...host,auth:'password'}, ...chain]).then(
      value => { if (live) setSaved(value ?? {}) },
      () => undefined,
    )
    return () => { live = false }
  }, [host.id, chainIds])
  const forgetSaved = async (id: string) => {
    try {
      await window.astra?.forgetSavedPassword?.(id)
      setSaved(current => ({ ...current, [id]: false }))
      ws.notify('已删除保存的密码', 'info')
    } catch (e) { fail(errorMessage(e)) }
  }
  const chooseHop = async (hopId: string) => {
    const selected = await window.astra!.chooseKey()
    if (!selected) return
    if (hopKeys.current[hopId]) window.astra?.releaseKey(hopKeys.current[hopId])
    hopKeys.current[hopId] = selected.id
    setHopKeyNames(current => ({ ...current, [hopId]: selected }))
    fail('')
  }
  useEffect(() => {
    if (!window.astra || host.proxy) return
    let live = true
    window.astra.resolveSshRoute(host).then(
      value => { if (live) setRoute(value) },
      error => { if (live) fail(errorMessage(error)) },
    )
    return () => { live = false }
  }, [host])
  const testConnection = async () => {
    if (!route || testing || !window.astra) return
    setTesting(true)
    setResult('')
    fail('')
    try {
      const data = await window.astra.probeSsh({ ...host, proxy: route })
      setResult('SSH 握手成功 · ' + data.elapsedMs + ' ms · ' + (data.verified ? '指纹匹配' : '首次连接，请核对指纹') + '（未登录）')
    } catch (e) { fail(errorMessage(e)) }
    finally { setTesting(false) }
  }
  useEffect(() => () => {
    if (currentKey.current) window.astra?.releaseKey(currentKey.current)
    for (const id of Object.values(hopKeys.current)) window.astra?.releaseKey(id)
  },[])
  const choose = async () => {
    const selected = await window.astra!.chooseKey()
    if (selected) {
      if (currentKey.current) window.astra?.releaseKey(currentKey.current)
      currentKey.current=selected.id; setKey(selected); fail('')
    }
  }
  const connect = () => {
    if (!route || testing) return
    const proxySecret=proxyInput.current?.value
    const secret=secretInput.current?.value
    if (chainError) { fail(chainError); return }
    if (auth === 'key' && !key && !local.savedKey) {fail('请先选择私钥文件');return}
    if(auth==='agent'&&local.available===false){fail('系统 SSH Agent 不可用');return}
    if (route.type !== 'direct' && route.username && !proxySecret) {fail('请输入代理密码'); return}
    const jump: Record<string, Credentials> = Object.create(null)
    for (const hop of chain) {
      if(hop.auth==='agent') jump[hop.id]={}
      else if (hop.auth === 'key') {
        const picked = hopKeyNames[hop.id]
        if (!picked) { fail('请为跳板机“' + hop.name + '”选择私钥文件'); return }
        jump[hop.id] = { keyId: picked.id, passphrase: hops.current.get(hop.id)?.value || '' }
      } else {
        if (!hops.current.get(hop.id)?.value && !saved[hop.id]) { fail('请输入跳板机“' + hop.name + '”的密码'); return }
        jump[hop.id] = { password: hops.current.get(hop.id)?.value || undefined, remember }
      }
      if (hop.proxy && hop.proxy.type !== 'direct' && hop.proxy.username) {
        if (!proxies.current.get(hop.id)?.value) { fail('请输入跳板机“' + hop.name + '”的代理密码'); return }
        jump[hop.id].proxyPassword = proxies.current.get(hop.id)?.value
      }
    }
    const credentials: Credentials = {
      ...(auth==='agent'?{forwardAgent}:auth === 'key' ? { keyId: key?.id, passphrase: secret,remember } : { password: secret || undefined, remember }),
      ...(route.type !== 'direct' && route.username ? { proxyPassword: proxySecret } : {}),
      ...(chain.length ? { jump } : {}),
    }
    if (key && auth === 'key') {currentKey.current = ''; local.keep.current=key.id}
    for (const id of Object.keys(hopKeys.current)) delete hopKeys.current[id]
    if(staged.current){
      if(secret)discard()
      else{credentials.ticket=staged.current;staged.current=undefined}
    }
    ws.connect({...host,auth,proxy:route}, credentials, replace, chain, sheet.splitFrom)
    ws.dismiss()
  }
  const password = auth==='password'
  return <Frame ws={ws} title={web?'使用桌面端连接':'连接主机'} icon={web?Monitor:Fingerprint} className="login-dialog">
    <form onSubmit={submit(() => !web && connect())}>
      <div className="form-body">
        <div className="host-profile"><OSIcon kind={host.os} size={42}/>
          <div><strong>{host.name}</strong><span>{host.user}@{target(host)}</span></div>
          <Tool icon={Pencil} label="编辑连接" onClick={() => ws.show({type:'host',host})}/>
        </div>
        {web ? <div className="help-text">
          <p>浏览器演示版不会连接外部主机，也不会收集登录凭据。使用 AstraShell 桌面端，可以从你的电脑直接发起 SSH 连接。</p>
          <p>在“设置 → 数据与安全”中导出主机配置，再从桌面端导入即可。</p>
        </div> : <>
          <div className="ssh-route">
            <div>
              <strong>{!route ? '读取连接方式…' : route.type === 'direct' ? '直连' :
                (route.type === 'socks5' ? 'SOCKS5' : 'HTTP CONNECT') + ' · ' + target(route)}</strong>
              <small>{host.proxy ? '此主机的连接设置' : route && route.type !== 'direct' ? '来自 ~/.ssh/config' : '未匹配本机代理规则'}</small>
            </div>
            <button type="button" className="secondary small-button" disabled={!route || testing}
              onClick={() => void testConnection()}>{testing ? '测试中…' : '测试连接'}</button>
          </div>
          {result && <div className="ssh-probe-result" role="status">{result}</div>}
          <Segments label="认证方式" items={authChoices} value={auth} onChange={value => { discard();forward(false);if(secretInput.current)secretInput.current.value='';setFilled(false);setAuth(value); reveal(false); fail('') }}/>
          {auth==='agent'?<><AgentNotice available={local.available}/><AgentForward on={forwardAgent} set={forward}/></>:<>
          {auth==='key' && <div className="key-pick-line"><LocalKeys items={local.keys} saved={local.savedKey} selected={key?.id} onPick={k=>{if(currentKey.current)window.astra?.releaseKey(currentKey.current);currentKey.current='';setKey(k)}}/><button type="button" className="file-pick" onClick={() => ws.run(choose)}><KeyRound size={16}/>{key?.name??'选择私钥文件'}</button></div>}
          <Field label={password?'密码':'私钥口令（可选）'}>
            <span className="password-row"><input autoFocus type={visible?'text':'password'} placeholder={staged.current?'已暂存，留空沿用':password?(saved[host.id]?'已保存密码，留空直接连接':'输入登录密码'):'未加密的私钥可留空'}
              autoComplete="off" spellCheck={false} ref={secretInput} onChange={e=>setFilled(!!e.target.value)}/>
              <Tool label={visible?'隐藏':'显示'} icon={visible?EyeOff:Eye} size={16} onClick={() => reveal(!visible)}/>
            </span>
          </Field>
          {password && !saved[host.id] && !filled&&!staged.current&&<small>仅使用交互验证的主机可留空，连接后按提示验证。</small>}
          {!temporary&&auth==='key'&&<label className="save-choice"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>记住私钥路径，不保存口令</label>}
          {password && !temporary && <div className="remember-row">
            <label><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)}/><span>记住密码（登录成功后用系统安全存储加密保存在本机）</span></label>
            {saved[host.id] && <button type="button" className="link" onClick={() => void forgetSaved(host.id)}>忘记已保存的密码</button>}
          </div>}
          </>}
          {route && route.type !== 'direct' && route.username && <Field label={'代理密码 · ' + route.username} hint="仅用于本次连接，不保存">
            <span className="password-row"><input type={visible?'text':'password'} autoComplete="off" spellCheck={false} ref={proxyInput}
              placeholder={'输入代理用户 ' + route.username + ' 的密码'}/></span>
          </Field>}
          {chainError && <FormError message={chainError}/>}
          {chain.map(hop => <div className="hop-auth" key={hop.id}>
            <div className="hop-title"><strong>跳板机 · {hop.name}</strong>
              <small>{hop.user}@{hop.address}:{hop.port} · {hop.auth==='agent'?'SSH Agent':hop.auth === 'key' ? '私钥' : '密码'}</small></div>
            {hop.auth==='agent'?null:hop.auth === 'key'
              ? <><button type="button" className="file-pick" onClick={() => void chooseHop(hop.id)}><KeyRound size={16}/>{hopKeyNames[hop.id]?.name ?? '选择跳板机私钥'}</button><input type="password" aria-label="跳板机私钥口令" placeholder="跳板机私钥口令，可留空" autoComplete="off" ref={el=>{hops.current.set(hop.id,el)}}/></>
              : <Field label={'跳板机密码 · ' + hop.name}>
                  <span className="password-row"><input type={visible?'text':'password'} autoComplete="off" spellCheck={false} ref={el=>{hops.current.set(hop.id,el)}}
                    placeholder={saved[hop.id] ? '已保存密码，留空直接连接' : '输入跳板机密码'}/></span>
                </Field>}
            {hop.proxy && hop.proxy.type !== 'direct' && hop.proxy.username && <Field label={'跳板机代理密码 · ' + hop.name}>
              <span className="password-row"><input type={visible?'text':'password'} autoComplete="off" spellCheck={false} ref={el=>{proxies.current.set(hop.id,el)}}
                placeholder={'代理用户 ' + hop.proxy.username}/></span>
            </Field>}
          </div>)}
          <p className="form-note"><ShieldCheck size={15}/>首次连接时，请核对服务器的 SHA256 指纹。勾选“记住密码”后，密码只在登录成功后加密保存到本机，不回填到界面、不随配置导出。</p>
          <FormError message={error}/>
        </>}
      </div>
      <footer className="dialog-actions">
        <button type="button" className="secondary" onClick={() => ws.dismiss()}>取消</button>
        {web?<button type="button" className="primary" onClick={() => ws.show({type:'settings',page:'privacy'})}>管理配置</button>
          :<button type="submit" className="primary" disabled={!route || testing}><SquareTerminal size={16}/>连接</button>}
      </footer>
    </form>
  </Frame>
}
export function DemoDialog({ws}:UI) {
  return <Frame ws={ws} title="演示模式" icon={FlaskConical} className="demo-dialog">
    <div className="form-body help-text">
      <p>当前是独立的示例主机。终端、监控和文件内容都由本机模拟，你可以输入 <code>help</code> 查看支持的命令。</p>
      <p>上传的示例文件只存放在内存中，刷新页面或退出后就会清空。请勿在示例中输入敏感信息。</p>
      {web && <p>真实 SSH 和 SFTP 连接需要桌面版。可以在这里创建配置，再从设置中导出。</p>}
    </div>
    <footer className="dialog-actions">
      <button className="secondary" onClick={() => ws.show({type:'settings',page:'privacy'})}>管理示例主机</button>
      <button className="primary" onClick={() => ws.show({type:'host'})}><Server size={15}/>新建连接</button>
    </footer>
  </Frame>
}
