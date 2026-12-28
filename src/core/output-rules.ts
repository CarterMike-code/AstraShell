import { uiText } from './ui-text'
import {redactForChat} from './privacy'
import {detectRisk} from './beginner'
export type OutputAction='review'|'diagnose'
export interface OutputRule{action?:OutputAction;reply?:string;pattern:string;regex:boolean;exact:boolean;foreground:string;background?:string;alert:boolean;hostId?:string}
const color=(value:string)=>[1,3,5].map(i=>parseInt(value.slice(i,i+2),16)).join(';')

/** Validate a controlled Expect reply template. Never permits secrets, multi-line
 * injections, control sequences or dangerous shell payloads. Always requires human confirmation. */
export function validateExpectReply(reply:string,token=''){
  if(typeof reply!=='string'||!reply.trim()||reply.length>120)throw Error(uiText('rules.responsesMustBe1120Characters'))
  // oxlint-disable-next-line no-control-regex -- Prevent a reply from injecting newlines or terminal controls.
  if(/[\x00-\x1f\x7f]/.test(reply))throw Error(uiText('rules.responsesCannotContainLineBreaksOrControl'))
  if(redactForChat(reply,token)!==reply||/\b(?:password|passphrase|secret|token|api[-_]?key|passwd)\b|密码|口令|密钥|令牌/i.test(reply))
    throw Error(uiText('rules.responsesCannotContainCredentialsOrSensitiveKeyw'))
  if(detectRisk(reply).level==='danger')throw Error(uiText('rules.responsesCannotContainHighRiskCommands'))
  return reply.trim()
}

/** The pattern language deliberately permits only fixed-width atoms and anchors.
 * Remote hosts control input. Never evaluate backreferences or repetitions here. */
export function compileRule(rule:OutputRule,token=''){
  const text=rule.pattern
  // oxlint-disable-next-line no-control-regex -- Reject control bytes in user-defined match patterns.
  if(!text?.trim()||text.length>80||/[\x00-\x1f\x7f]/.test(text)||redactForChat(text,token)!==text)throw Error(uiText('rules.enter180NonSensitiveCharacters'))
  if(!/^#[0-9a-f]{6}$/i.test(rule.foreground)||rule.background&&!/^#[0-9a-f]{6}$/i.test(rule.background))throw Error(uiText('rules.invalidColor'))
  if(rule.regex&&/[(){}*+?|]|\\[0-9]/.test(text))throw Error(uiText('rules.regexSupportsFixedWidthMatchesCharacterClasses'))
  if(rule.action!==undefined&&!['review','diagnose'].includes(rule.action))throw Error(uiText('rules.invalidTriggerAction'))
  const reply=rule.reply!==undefined&&rule.reply!==''?validateExpectReply(rule.reply,token):undefined
  if(reply&&rule.action!=='review')throw Error(uiText('rules.responsesRequireTheReplyPromptActionAnd'))
  const source=rule.regex?text:text.replace(/[.*+?^$()|[\]{}\\]/g,'\\$&')
  const re=new RegExp(source,rule.exact?'gm':'gmi')
  if(re.test(''))throw Error(uiText('rules.anEmptyMatchIsNotAllowed'))
  const start='\x1b[38;2;'+color(rule.foreground)+(rule.background?';48;2;'+color(rule.background):'')+'m'
  return {re,start,alert:rule.alert,action:rule.action,reply,end:rule.regex&&/(^|[^\\])\$$/.test(text)}
}
export class OutputRules {
  private rules:ReturnType<typeof compileRule>[]=[]
  private pending=''
  private carry=''
  private last=0
  private timer?:ReturnType<typeof setTimeout>
  private alt=false
  private ctrl:''|'esc'|'csi'|'string'|'st'=''
  private sequence=''
  constructor(private send:(s:string)=>void,private alert:(action?:OutputAction,reply?:string)=>void){}
  configure(rules:OutputRule[],hostId:string){
    this.flush()
    this.carry=''
    this.rules=[]
    if(!Array.isArray(rules))return
    for(const r of rules.slice(0,16)){
      try{if(!r.hostId||r.hostId===hostId)this.rules.push(compileRule(r))}catch{/* Ignore malformed imported rules. */}
    }
  }
  get active(){return this.rules.length>0}

  // Keep a matching suffix even after the latency timer has already painted
  // earlier characters. Never replay bytes, move the cursor or duplicate a hit.
  private highlight(text:string){
    if(!text||this.alt)return text
    const offset=this.carry.length
    const data=this.carry+text
    this.carry=data.slice(-81)
    const found:{from:number;to:number;start:string}[]=[]
    for(const {re,start,alert,action,reply,end} of this.rules){
      for(const match of data.matchAll(re)){
        if(!match[0])continue
        const to=match.index+match[0].length
        if(to<offset||to===offset&&(!end||!/^[\r\n]/.test(text))||end&&to===data.length)continue
        if((alert||action)&&Date.now()-this.last>=5000){this.last=Date.now();this.alert(action,reply)}
        if(to>offset)found.push({from:Math.max(0,match.index-offset),to:to-offset,start})
        if(found.length>128)break
      }
    }
    if(found.length>128||!found.length)return text
    let out='',pos=0
    for(const m of found.sort((a,b)=>a.from-b.from)){
      if(m.from<pos)continue
      out+=text.slice(pos,m.from)+m.start+text.slice(m.from,m.to)+'\x1b[39;49m'
      pos=m.to
    }
    return out+text.slice(pos)
  }
  private render(chunk:string){
    if(!chunk)return ''
    // oxlint-disable-next-line no-control-regex -- Fast path for output without ESC or C1 sequence introducers.
    if(!this.ctrl&&!/[\x1b\x90\x9b\x9d\x9e\x9f]/.test(chunk))return this.highlight(chunk)
    let out='',start=0
    for(let i=0;i<chunk.length;i++){
      const c=chunk[i]
      if(!this.ctrl){
        // oxlint-disable-next-line no-control-regex -- Locate the next ESC or C1 introducer in a split sequence.
        if(!/[\x1b\x90\x9b\x9d\x9e\x9f]/.test(c))continue
        out+=this.highlight(chunk.slice(start,i))
        start=i
        this.ctrl=c==='\x1b'?'esc':c==='\x9b'?'csi':'string'
        this.sequence=''
      }else if(this.ctrl==='esc'){
        this.ctrl=c==='['?'csi':']P^_X'.includes(c)?'string':''
      }else if(this.ctrl==='csi'){
        if(/[@-~]/.test(c)){
          if(/^\?(?:1049|1047|47)$/.test(this.sequence)&&/[hl]/.test(c))this.alt=c==='h'
          this.ctrl=''
        }else if(this.sequence.length<32)this.sequence+=c
      }else if(c==='\x07'||c==='\x9c'||this.ctrl==='st'&&c==='\\')this.ctrl=''
      else this.ctrl=c==='\x1b'?'st':'string'
      if(!this.ctrl){
        if(c!=='m'||!this.sequence.match(/^[0-9;:]*$/))this.carry=''
        out+=chunk.slice(start,i+1)
        start=i+1
      }
    }
    return out+(this.ctrl?chunk.slice(start):this.highlight(chunk.slice(start)))
  }
  push(text:string){
    if(!this.active){this.send(text);return}
    const data=this.pending+text
    const end=this.ctrl||this.alt||data.includes('\x1b')||data.length>=16384?data.length:Math.max(data.lastIndexOf('\n'),data.lastIndexOf('\r'))+1
    this.pending=data.slice(end)
    if(end){
      let output=''
      for(let i=0;i<end;i+=16384)output+=this.render(data.slice(i,Math.min(end,i+16384)))
      this.send(output)
    }
    if(this.pending&&!this.timer)this.timer=setTimeout(()=>this.flush(),32)
  }
  flush(){
    clearTimeout(this.timer);this.timer=undefined
    if(this.pending)this.send(this.render(this.pending))
    this.pending=''
  }
  reset(){
    this.flush()
    this.alt=false;this.ctrl='';this.carry='';this.sequence=''
  }
}
