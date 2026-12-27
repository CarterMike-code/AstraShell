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
  if(r.type==='legacy-provider')return <Frame ws={ws} title={uiText('确认旧版模型服务地址')} className="challenge-dialog" close={close}>
    <div className="form-body"><strong>{r.provider}</strong><code>{r.url}</code><p>{uiText('旧版密钥未绑定服务地址。请先核对以上地址。确认后，此密钥将绑定并发送至该接口。')}</p></div>
    <footer className="dialog-actions"><button className="secondary" data-initial onClick={close}>{uiText('取消')}</button><button className="primary" onClick={()=>reply(true)}>{uiText('确认使用')}</button></footer>
  </Frame>
  if(r.type==='legacy-password')return <Frame ws={ws} title={uiText('确认旧版密码的使用范围')} className="challenge-dialog" close={close}>
    <div className="form-body">
      <strong>{r.target}</strong>
      <p>{uiText('旧版保存的密码没有记录对应的地址和账号。请确认这是原来的主机和用户。登录成功后，记住的密码将仅用于这个地址、端口和用户。')}</p>
    </div>
    <footer className="dialog-actions"><button data-initial className="secondary" onClick={close}>{uiText('取消')}</button>
      <button className="primary" onClick={()=>reply(true)}>{uiText('确认使用')}</button>
    </footer>
  </Frame>
  if(r.type==='passphrase')return <Frame ws={ws} title={uiText('解锁本机私钥')} className="challenge-dialog" close={close}>
    <form autoComplete="off" onSubmit={e=>{
      e.preventDefault()
      const answer=String(new FormData(e.currentTarget).get('phrase')??'')
      e.currentTarget.reset()
      if(answer)reply([answer])
    }}>
      <div className="form-body">
        <strong>{r.target}</strong>
        <label className="field-control"><span>{uiText('私钥口令')}</span><input data-initial name="phrase" type="password" autoComplete="off" spellCheck={false} required maxLength={8192}/></label>
        <small>{uiText('口令仅用于在本机解锁此私钥，不会保存或发送给服务器。')}</small>
      </div>
      <footer className="dialog-actions"><button type="button" className="secondary" onClick={close}>{uiText('取消')}</button><button className="primary" disabled={submitted} type="submit">{uiText('解锁并连接')}</button></footer>
    </form>
  </Frame>
  if(r.type==='fingerprint')return <Frame ws={ws} title={r.previous?uiText('服务器身份发生变化'):uiText('确认服务器身份')} className="challenge-dialog" close={close}>
    <div className="form-body">
      {r.previous?<strong className="danger-text" role="alert">{uiText('指纹与上次不一致，连接已阻止。请通过可信渠道核对服务器身份。')}</strong>:<p>{uiText('此主机的该算法尚未受信任。请向管理员或在云控制台核对指纹，确认后本机会记住它。')}</p>}
      <strong>{r.host.target} · {r.host.algorithm}</strong>
      <code>{r.host.fingerprint}</code>
      {r.previous&&<><span>{uiText('原指纹')}</span><code>{r.previous.fingerprint}</code></>}
    </div>
    <footer className="dialog-actions"><button data-initial className="secondary" onClick={close}>{r.previous?uiText('关闭'):uiText('取消')}</button>
      {!r.previous&&<button className="primary" onClick={()=>reply(true)}>{uiText('信任并连接')}</button>}
    </footer>
  </Frame>
  if(r.type==='sftp-guard')return <Frame ws={ws} title={r.kind==='recursive'?uiText('永久删除目录树？'):uiText('覆盖共享文件？')} close={close} className="challenge-dialog">
    <div className="form-body"><strong>{r.target}</strong><code>{r.path}</code>
      <p>{r.kind==='recursive'?uiText('共 ')+r.count+uiText(' 项，包含全部子目录和文件。符号链接只删除链接本身。操作不可撤销。'):uiText('文件归属不同。将先备份再原位写入，以保留所有者与权限。中断时可能需要手动恢复备份。')}</p>
    </div>
    <footer className="dialog-actions"><button className="secondary" data-initial onClick={close}>{uiText('取消')}</button>
      <button className="primary danger" disabled={submitted} onClick={()=>reply(true)}>{r.kind==='recursive'?uiText('永久删除全部内容'):uiText('备份并覆盖')}</button>
    </footer>
  </Frame>
  if(r.type==='conflict')return <Frame ws={ws} title={r.directory?uiText('已有同名文件夹'):uiText('已有同名项目')} close={close} className="challenge-dialog">
    <div className="form-body"><code>{r.path}</code>
    <p>{r.canReplace?r.directory?uiText('合并后只处理同名项目，其余文件将保留。'):uiText('覆盖会替换原文件，保留两者会给新文件自动编号。'):uiText('项目类型不同，请保留两者或跳过。')}</p>
    <label><input type="checkbox" checked={all} onChange={e=>setAll(e.target.checked)}/> {uiText('应用于本批其余同名')}{r.directory?uiText('文件夹'):uiText('文件')}</label></div>
    <footer className="dialog-actions"><button className="secondary" data-initial onClick={()=>reply({action:'skip',all})}>{uiText('跳过')}</button>
      {r.canReplace&&<button className="secondary" onClick={()=>reply({action:'overwrite',all})}>{r.directory?uiText('合并'):uiText('覆盖')}</button>}
      <button className="primary" onClick={()=>reply({action:'both',all})}>{uiText('保留两者')}</button>
    </footer>
  </Frame>
  return <Frame ws={ws} title={uiText('服务器二次验证')} close={close} className="challenge-dialog">
    <form autoComplete="off" onSubmit={e=>{
      e.preventDefault()
      const fields=new FormData(e.currentTarget)
      e.currentTarget.reset()
      reply(r.prompts.map((_,i)=>String(fields.get(String(i))??'')))
    }}>
      <div className="form-body">
        <strong>{r.target}</strong>
        {(r.title||r.instructions)&&<p>{r.title} {r.instructions}</p>}
        {r.prompts.map((p,i)=><label key={i} className="field-control"><span>{p.prompt||uiText('验证码')}</span><input autoFocus={i===0} type={p.echo?'text':'password'} autoComplete="off" spellCheck={false} name={String(i)} maxLength={8192}/></label>)}
        <small>{uiText('回答仅用于本次登录，等待超过 2 分钟将自动取消。')}</small>
      </div>
      <footer className="dialog-actions"><button type="button" className="secondary" onClick={close}>{uiText('取消')}</button><button type="submit" className="primary" disabled={submitted}>{uiText('继续')}</button></footer>
    </form>
  </Frame>
}
