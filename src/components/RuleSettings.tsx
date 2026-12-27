import { uiText } from '../core/ui-text'
import {useState} from 'react'
import type {UI} from './common'
import {compileRule,type OutputRule} from '../core/output-rules'
const empty:OutputRule={pattern:'',foreground:'#df8035',exact:false,regex:false,alert:false}
export function RuleSettings({ws}:UI){
  const [rule,edit]=useState(empty)
  const [err,fail]=useState('')
  const rules=Array.isArray(ws.prefs.outputRules)?ws.prefs.outputRules:[]
  return <details className="rule-settings"><summary>{uiText('rules.highlightsAndAlerts')} {rules.length}/16</summary>
    <p>{uiText('rules.matchPlainOutputToOverrideBuiltIn')}</p>
    {rules.map((item,i)=><div key={i}><code style={{color:item.foreground,background:item.background}}>{item.pattern}</code>
      <span>{item.hostId?uiText('rules.selectedHost'):uiText('rules.allHosts')}{item.action==='diagnose'?uiText('rules.draftDiagnosis'):item.action==='review'?uiText('rules.reply'):item.alert?uiText('rules.alert'):''}</span>
      <button className="link" onClick={()=>ws.preference('outputRules',rules.filter((_,j)=>j!==i))}>{uiText('rules.remove')}</button></div>)}
    <form onSubmit={e=>{
      e.preventDefault()
      try{
        compileRule(rule,ws.aiStatus.token)
        if(rules.length>=16)throw Error(uiText('rules.upTo16Rules'))
        ws.preference('outputRules',[...rules,rule]);edit(empty);fail('')
      }catch(e){fail((e as Error).message)}
    }}>
      <input aria-label={uiText('rules.outputToMatch')} placeholder={uiText('rules.keywordOrFixedWidthRegex')} value={rule.pattern} maxLength={80} onChange={e=>edit({...rule,pattern:e.target.value})}/>
      <input type="color" aria-label={uiText('rules.textColor')} value={rule.foreground} onChange={e=>edit({...rule,foreground:e.target.value})}/>
      <label><input type="checkbox" checked={!!rule.background} onChange={e=>edit({...rule,background:e.target.checked?'#333333':undefined})}/>{uiText('rules.background')}</label>
      {rule.background&&<input type="color" aria-label={uiText('rules.highlightBackground')} value={rule.background} onChange={e=>edit({...rule,background:e.target.value})}/>}
      {(['regex','exact','alert'] as const).map((k,i)=><label key={k}><input type="checkbox" checked={rule[k]} onChange={e=>edit({...rule,[k]:e.target.checked})}/>{[uiText('rules.regex'),uiText('rules.caseSensitive'),uiText('rules.alert2')][i]}</label>)}
      {ws.active&&<label><input type="checkbox" checked={!!rule.hostId} onChange={e=>edit({...rule,hostId:e.target.checked?ws.active?.host.id:undefined})}/>{uiText('rules.activeHostOnly')}</label>}
      <select aria-label={uiText('rules.onMatch')} value={rule.action??''} onChange={e=>{const next=e.target.value as OutputRule['action']||undefined;edit({...rule,action:next,reply:next==='review'?rule.reply:undefined})}}>
        <option value="">{uiText('rules.highlightOnly')}</option><option value="review">{uiText('rules.suggestReply')}</option><option value="diagnose">{uiText('rules.askAiToInvestigate')}</option>
      </select>
      {rule.action==='review'&&<input aria-label={uiText('rules.suggestedReply')} placeholder={uiText('rules.optionalReplyRequiresApprovalNoCredentials')} maxLength={120} value={rule.reply??''} onChange={e=>edit({...rule,reply:e.target.value||undefined})}/>}
      <button className="small-button">{uiText('rules.addRule')}</button>
    </form>{err&&<small role="alert">{err}</small>}
  </details>
}
