import { uiText } from '../core/ui-text'
import {useState} from 'react'
import type {UI} from './common'
import {compileRule,type OutputRule} from '../core/output-rules'
const empty:OutputRule={pattern:'',foreground:'#df8035',exact:false,regex:false,alert:false}
export function RuleSettings({ws}:UI){
  const [rule,edit]=useState(empty)
  const [err,fail]=useState('')
  const rules=Array.isArray(ws.prefs.outputRules)?ws.prefs.outputRules:[]
  return <details className="rule-settings"><summary>{uiText('自定义高亮与提醒 ·')} {rules.length}/16</summary>
    <p>{uiText('匹配纯文本输出。启用后取代本机对应主机的内置高亮，全屏程序与控制序列跳过。提醒仅在应用内显示。触发后请在终端确认，30 秒后自动取消。')}</p>
    {rules.map((item,i)=><div key={i}><code style={{color:item.foreground,background:item.background}}>{item.pattern}</code>
      <span>{item.hostId?uiText('指定主机'):uiText('所有主机')}{item.action==='diagnose'?uiText(' · 排查草稿'):item.action==='review'?uiText(' · 应答'):item.alert?uiText(' · 提醒'):''}</span>
      <button className="link" onClick={()=>ws.preference('outputRules',rules.filter((_,j)=>j!==i))}>{uiText('移除')}</button></div>)}
    <form onSubmit={e=>{
      e.preventDefault()
      try{
        compileRule(rule,ws.aiStatus.token)
        if(rules.length>=16)throw Error(uiText('最多 16 条'))
        ws.preference('outputRules',[...rules,rule]);edit(empty);fail('')
      }catch(e){fail((e as Error).message)}
    }}>
      <input aria-label={uiText('输出匹配内容')} placeholder={uiText('关键字或固定宽度正则')} value={rule.pattern} maxLength={80} onChange={e=>edit({...rule,pattern:e.target.value})}/>
      <input type="color" aria-label={uiText('高亮文字颜色')} value={rule.foreground} onChange={e=>edit({...rule,foreground:e.target.value})}/>
      <label><input type="checkbox" checked={!!rule.background} onChange={e=>edit({...rule,background:e.target.checked?'#333333':undefined})}/>{uiText('背景')}</label>
      {rule.background&&<input type="color" aria-label={uiText('高亮背景')} value={rule.background} onChange={e=>edit({...rule,background:e.target.value})}/>}
      {(['regex','exact','alert'] as const).map((k,i)=><label key={k}><input type="checkbox" checked={rule[k]} onChange={e=>edit({...rule,[k]:e.target.checked})}/>{[uiText('正则'),uiText('区分大小写'),uiText('提醒')][i]}</label>)}
      {ws.active&&<label><input type="checkbox" checked={!!rule.hostId} onChange={e=>edit({...rule,hostId:e.target.checked?ws.active?.host.id:undefined})}/>{uiText('仅当前主机')}</label>}
      <select aria-label={uiText('命中动作')} value={rule.action??''} onChange={e=>{const next=e.target.value as OutputRule['action']||undefined;edit({...rule,action:next,reply:next==='review'?rule.reply:undefined})}}>
        <option value="">{uiText('仅高亮')}</option><option value="review">{uiText('提醒应答')}</option><option value="diagnose">{uiText('提示 AI 排查')}</option>
      </select>
      {rule.action==='review'&&<input aria-label={uiText('受控应答建议')} placeholder={uiText('可选建议应答（仅确认后发送，禁止凭据）')} maxLength={120} value={rule.reply??''} onChange={e=>edit({...rule,reply:e.target.value||undefined})}/>}
      <button className="small-button">{uiText('添加规则')}</button>
    </form>{err&&<small role="alert">{err}</small>}
  </details>
}
