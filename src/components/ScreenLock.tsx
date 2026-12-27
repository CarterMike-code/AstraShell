import { uiText } from '../core/ui-text'
import {useRef,useState} from 'react'
import {LockKeyhole} from 'lucide-react'
import type {LockState} from '../core/types'
export function Locked({state}:{state:LockState}){
  const [error,fail]=useState('')
  const [busy,set]=useState(false)
  return <div className="screen-lock" role="dialog" aria-label={uiText('AstraShell 已锁定')} aria-modal="true">
    <form onSubmit={async e=>{
      e.preventDefault()
      if(busy)return
      const input=e.currentTarget.elements.namedItem('current') as HTMLInputElement
      const result=window.astra!.unlock!(input.value)
      input.value=''
      set(true)
      if(!await result.catch(()=>false))fail(uiText('解锁失败，请稍后重试'))
      set(false)
      input.focus()
    }}>
      <LockKeyhole size={24}/><h2>{uiText('AstraShell 已锁定')}</h2>
      {state.broken?<p role="alert">{uiText('无法读取锁屏配置，请检查用户目录权限和备份。')}</p>:<>
        <input name="current" autoFocus required maxLength={512} type="password" placeholder={uiText('主密码')} aria-label={uiText('解锁主密码')} autoComplete="off"/>
        <button disabled={busy} className="primary">{uiText('解锁')}</button>
        <span role="alert">{error}</span>
      </>}
      <button type="button" className="link" onClick={()=>window.astra?.control('minimize')}>{uiText('最小化')}</button>
      <button type="button" className="link" onClick={()=>{if(confirm(uiText('退出会结束所有会话和前台任务，未保存的数据会丢失。')))window.astra?.control('confirm-close')}}>{uiText('退出')}</button>
    </form>
  </div>
}
export function LockSettings(){
  const [state,update]=useState<LockState>()
  const [msg,set]=useState('')
  const [busy,wait]=useState(false)
  const form=useRef<HTMLFormElement>(null)
  if(!window.astra?.lockStatus)return null
  async function save(remove=false){
    if(!form.current||busy)return
    const field=(key:string)=>(form.current!.elements.namedItem(key) as HTMLInputElement)?.value??''
    if(!remove&&(field('next').length<10||field('repeat')!==field('next'))){set(uiText('请输入两次相同的主密码，至少 10 个字符'));return}
    wait(true)
    try{
      const result=window.astra!.setLock!(field('old'),remove?'':field('next'),Number(field('idle')))
      form.current.reset()
      if(!await result){set(uiText('未更改，请检查当前主密码或稍后重试'));return}
      update(await window.astra!.lockStatus!())
      set(remove?uiText('已停用应用锁'):uiText('已保存。重启、系统锁屏或休眠时会锁定工作区。'))
    }catch{set(uiText('无法更新应用锁'))}finally{wait(false)}
  }
  return <section className="lock-prefs"><h3>{uiText('工作区锁屏')}</h3>
    {!state?<button className="small-button" onClick={async()=>update(await window.astra!.lockStatus!())}>{uiText('管理应用锁')}</button>:<>
      <p>{uiText('锁定后隐藏界面并暂停本机 MCP，已有连接和文件传输继续。主密码无法找回，请妥善保存。此功能不加密工作区文件。')}</p>
      <form ref={form} key={String(state.enabled)} onSubmit={e=>{e.preventDefault();void save()}}>
        {state.enabled&&<input name="old" type="password" placeholder={uiText('当前主密码')} autoComplete="off" maxLength={512}/>}
        <input name="next" type="password" placeholder={uiText('新主密码（至少 10 字符）')} autoComplete="new-password" maxLength={512}/>
        <input name="repeat" type="password" placeholder={uiText('确认新主密码')} autoComplete="new-password" maxLength={512}/>
        <select name="idle" aria-label={uiText('闲置自动锁屏')} defaultValue={state.minutes}>
          {[0,1,5,15,30,60].map(n=><option key={n} value={n}>{n?uiText('闲置 ')+n+uiText(' 分钟锁定'):uiText('仅手动或系统锁屏')}</option>)}
        </select>
        <button className="small-button" disabled={busy}>{state.enabled?uiText('更新主密码与时限'):uiText('启用锁屏')}</button>
        {state.enabled&&<><button type="button" className="small-button" onClick={()=>window.astra?.lockNow?.()}>{uiText('立即锁定')}</button>
        <button type="button" disabled={busy} className="link" onClick={()=>void save(true)}>{uiText('停用锁屏')}</button></>}
      </form><small role="status">{msg}</small>
    </>}
  </section>
}
