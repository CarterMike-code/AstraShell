import { uiText } from '../core/ui-text'
import {useRef,useState} from 'react'
import {LockKeyhole} from 'lucide-react'
import type {LockState} from '../core/types'
export function Locked({state}:{state:LockState}){
  const [error,fail]=useState('')
  const [busy,set]=useState(false)
  return <div className="screen-lock" role="dialog" aria-label={uiText('lock.astrashellIsLocked')} aria-modal="true">
    <form onSubmit={async e=>{
      e.preventDefault()
      if(busy)return
      const input=e.currentTarget.elements.namedItem('current') as HTMLInputElement
      const result=window.astra!.unlock!(input.value)
      input.value=''
      set(true)
      if(!await result.catch(()=>false))fail(uiText('lock.unlockFailedTryAgainLater'))
      set(false)
      input.focus()
    }}>
      <LockKeyhole size={24}/><h2>{uiText('lock.astrashellIsLocked')}</h2>
      {state.broken?<p role="alert">{uiText('lock.cannotLoadLockSettingsCheckYourProfile')}</p>:<>
        <input name="current" autoFocus required maxLength={512} type="password" placeholder={uiText('lock.masterPassword')} aria-label={uiText('lock.masterPasswordToUnlock')} autoComplete="off"/>
        <button disabled={busy} className="primary">{uiText('lock.unlock')}</button>
        <span role="alert">{error}</span>
      </>}
      <button type="button" className="link" onClick={()=>window.astra?.control('minimize')}>{uiText('chrome.minimize')}</button>
      <button type="button" className="link" onClick={()=>{if(confirm(uiText('lock.quittingClosesAllSessionsAndForegroundTasks')))window.astra?.control('confirm-close')}}>{uiText('lock.quit')}</button>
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
    if(!remove&&(field('next').length<10||field('repeat')!==field('next'))){set(uiText('lock.enterTheSameMasterPasswordTwiceUse'));return}
    wait(true)
    try{
      const result=window.astra!.setLock!(field('old'),remove?'':field('next'),Number(field('idle')))
      form.current.reset()
      if(!await result){set(uiText('lock.noChangesMadeCheckTheCurrentPassword'));return}
      update(await window.astra!.lockStatus!())
      set(remove?uiText('lock.appLockDisabled'):uiText('lock.savedYourWorkspaceLocksOnRestartSystem'))
    }catch{set(uiText('lock.couldNotUpdateAppLock'))}finally{wait(false)}
  }
  return <section className="lock-prefs"><h3>{uiText('lock.workspaceLock')}</h3>
    {!state?<button className="small-button" onClick={async()=>update(await window.astra!.lockStatus!())}>{uiText('lock.manageAppLock')}</button>:<>
      <p>{uiText('lock.lockingHidesTheWorkspaceAndPausesMcp')}</p>
      <form ref={form} key={String(state.enabled)} onSubmit={e=>{e.preventDefault();void save()}}>
        {state.enabled&&<input name="old" type="password" placeholder={uiText('lock.currentMasterPassword')} autoComplete="off" maxLength={512}/>}
        <input name="next" type="password" placeholder={uiText('lock.newPassword10Characters')} autoComplete="new-password" maxLength={512}/>
        <input name="repeat" type="password" placeholder={uiText('lock.confirmNewPassword')} autoComplete="new-password" maxLength={512}/>
        <select name="idle" aria-label={uiText('lock.autoLockWhenIdle')} defaultValue={state.minutes}>
          {[0,1,5,15,30,60].map(n=><option key={n} value={n}>{n?uiText('lock.lockAfter')+n+uiText('lock.minutesOfInactivity'):uiText('lock.manualOrSystemLockOnly')}</option>)}
        </select>
        <button className="small-button" disabled={busy}>{state.enabled?uiText('lock.updatePasswordAndTimeout'):uiText('lock.enableLock')}</button>
        {state.enabled&&<><button type="button" className="small-button" onClick={()=>window.astra?.lockNow?.()}>{uiText('lock.lockNow')}</button>
        <button type="button" disabled={busy} className="link" onClick={()=>void save(true)}>{uiText('lock.disableLock')}</button></>}
      </form><small role="status">{msg}</small>
    </>}
  </section>
}
