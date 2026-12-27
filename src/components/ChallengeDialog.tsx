import { uiText } from '../core/ui-text'

import { useState } from 'react'
import type { ChallengeAnswer,ChallengeRequest } from '../core/types'
import { Frame } from './DialogFrame'
import type { UI } from './common'
export function ChallengeDialog({ws,request:r}:UI & {request:ChallengeRequest}){
  const [all,setAll]=useState(false)
  const [submitted,disable]=useState(false)
  const reply=(answer:ChallengeAnswer)=>{
    if(submitted)return
    disable(true)
    window.astra?.answerChallenge(r.id,answer)
  }
  const close=()=>reply(null)
  if(r.type==='legacy-provider')return <Frame ws={ws} title={uiText('challenge.verifyLegacyModelEndpoint')} className="challenge-dialog" close={close}>
    <div className="form-body"><strong>{r.provider}</strong><code>{r.url}</code><p>{uiText('challenge.thisOlderApiKeyHasNoSaved')}</p></div>
    <footer className="dialog-actions"><button className="secondary" data-initial onClick={close}>{uiText('settings.cancel')}</button><button className="primary" onClick={()=>reply(true)}>{uiText('challenge.confirmAndUse')}</button></footer>
  </Frame>
  if(r.type==='legacy-password')return <Frame ws={ws} title={uiText('challenge.verifyASavedPassword')} className="challenge-dialog" close={close}>
    <div className="form-body">
      <strong>{r.target}</strong>
      <p>{uiText('challenge.thisPasswordPredatesHostAndUserBinding')}</p>
    </div>
    <footer className="dialog-actions"><button data-initial className="secondary" onClick={close}>{uiText('settings.cancel')}</button>
      <button className="primary" onClick={()=>reply(true)}>{uiText('challenge.confirmAndUse')}</button>
    </footer>
  </Frame>
  if(r.type==='passphrase')return <Frame ws={ws} title={uiText('challenge.unlockLocalPrivateKey')} className="challenge-dialog" close={close}>
    <form autoComplete="off" onSubmit={e=>{
      e.preventDefault()
      const answer=String(new FormData(e.currentTarget).get('phrase')??'')
      e.currentTarget.reset()
      if(answer)reply([answer])
    }}>
      <div className="form-body">
        <strong>{r.target}</strong>
        <label className="field-control"><span>{uiText('hosts.keyPassphrase')}</span><input data-initial name="phrase" type="password" autoComplete="off" spellCheck={false} required maxLength={8192}/></label>
        <small>{uiText('challenge.thisPassphraseUnlocksTheKeyLocallyIt')}</small>
      </div>
      <footer className="dialog-actions"><button type="button" className="secondary" onClick={close}>{uiText('settings.cancel')}</button><button className="primary" disabled={submitted} type="submit">{uiText('challenge.unlockAndConnect')}</button></footer>
    </form>
  </Frame>
  if(r.type==='fingerprint')return <Frame ws={ws} title={r.previous?uiText('challenge.serverIdentityChanged'):uiText('challenge.verifyServerIdentity')} className="challenge-dialog" close={close}>
    <div className="form-body">
      {r.previous?<strong className="danger-text" role="alert">{uiText('challenge.theFingerprintChangedConnectionBlockedVerifyThe')}</strong>:<p>{uiText('challenge.thisHostKeyAlgorithmHasNotBeen')}</p>}
      <strong>{r.host.target} · {r.host.algorithm}</strong>
      <code>{r.host.fingerprint}</code>
      {r.previous&&<><span>{uiText('challenge.previousFingerprint')}</span><code>{r.previous.fingerprint}</code></>}
    </div>
    <footer className="dialog-actions"><button data-initial className="secondary" onClick={close}>{r.previous?uiText('palette.close'):uiText('settings.cancel')}</button>
      {!r.previous&&<button className="primary" onClick={()=>reply(true)}>{uiText('challenge.trustAndConnect')}</button>}
    </footer>
  </Frame>
  if(r.type==='sftp-guard')return <Frame ws={ws} title={r.kind==='recursive'?uiText('challenge.permanentlyDeleteThisDirectoryTree'):uiText('challenge.overwriteASharedFile')} close={close} className="challenge-dialog">
    <div className="form-body"><strong>{r.target}</strong><code>{r.path}</code>
      <p>{r.kind==='recursive'?uiText('challenge.total')+r.count+uiText('challenge.itemsIncludingNestedFilesAndFoldersOnly'):uiText('challenge.ownershipDiffersABackupAndAnIn')}</p>
    </div>
    <footer className="dialog-actions"><button className="secondary" data-initial onClick={close}>{uiText('settings.cancel')}</button>
      <button className="primary danger" disabled={submitted} onClick={()=>reply(true)}>{r.kind==='recursive'?uiText('challenge.permanentlyDeleteAll'):uiText('challenge.backUpAndOverwrite')}</button>
    </footer>
  </Frame>
  if(r.type==='conflict')return <Frame ws={ws} title={r.directory?uiText('challenge.folderAlreadyExists'):uiText('challenge.nameConflict')} close={close} className="challenge-dialog">
    <div className="form-body"><code>{r.path}</code>
    <p>{r.canReplace?r.directory?uiText('challenge.mergingPreservesNonConflictingFiles'):uiText('challenge.overwriteReplacesTheExistingFileKeepBoth'):uiText('challenge.typesDifferKeepBothOrSkip')}</p>
    <label><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/> {uiText('challenge.applyToRemainingConflictsOfThisType')}{r.directory?uiText('challenge.folders'):uiText('challenge.files')}</label></div>
    <footer className="dialog-actions"><button className="secondary" data-initial onClick={()=>reply({action:'skip',all})}>{uiText('challenge.skip')}</button>
      {r.canReplace&&<button className="secondary" onClick={()=>reply({action:'overwrite',all})}>{r.directory?uiText('challenge.merge'):uiText('challenge.overwrite')}</button>}
      <button className="primary" onClick={()=>reply({action:'both',all})}>{uiText('challenge.keepBoth')}</button>
    </footer>
  </Frame>
  return <Frame ws={ws} title={uiText('challenge.additionalAuthentication')} close={close} className="challenge-dialog">
    <form autoComplete="off" onSubmit={e=>{
      e.preventDefault()
      const fields=new FormData(e.currentTarget)
      e.currentTarget.reset()
      reply(r.prompts.map((_,i)=>String(fields.get(String(i))??'')))
    }}>
      <div className="form-body">
        <strong>{r.target}</strong>
        {(r.title||r.instructions)&&<p>{r.title} {r.instructions}</p>}
        {r.prompts.map((p,i)=><label key={i} className="field-control"><span>{p.prompt||uiText('challenge.verificationCode')}</span><input autoFocus={i===0} type={p.echo?'text':'password'} autoComplete="off" spellCheck={false} name={String(i)} maxLength={8192}/></label>)}
        <small>{uiText('challenge.responsesAreUsedOnlyForThisLogin')}</small>
      </div>
      <footer className="dialog-actions"><button type="button" className="secondary" onClick={close}>{uiText('settings.cancel')}</button><button type="submit" className="primary" disabled={submitted}>{uiText('challenge.continue')}</button></footer>
    </form>
  </Frame>
}
