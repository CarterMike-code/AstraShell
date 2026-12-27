
import {randomUUID} from 'node:crypto'
import type { Challenge,ChallengeAnswer,DesktopEvent } from '../src/core/types'
export class Challenges{
  private pending=new Map<string,(answer:ChallengeAnswer)=>void>()
  constructor(private emit:(event:DesktopEvent)=>void,private timeout=120000){}
  request(challenge:Challenge,signal?:AbortSignal){
    if(signal?.aborted)return Promise.resolve(null)
    const id=randomUUID()
    return new Promise<ChallengeAnswer>(resolve=>{
      const cancel=()=>finish(null)
      const finish=(value:ChallengeAnswer)=>{
        if(!this.pending.delete(id))return
        clearTimeout(timer)
        signal?.removeEventListener('abort',cancel)
        this.emit({kind:'challenge-end',id})
        resolve(value)
      }
      const timer=setTimeout(cancel,this.timeout)
      this.pending.set(id,finish)
      signal?.addEventListener('abort',cancel,{once:true})
      this.emit({kind:'challenge',request:{...challenge,id}})
    })
  }
  answer(id:string,answer:ChallengeAnswer){this.pending.get(id)?.(answer)}
  cancelAll(){for(const finish of this.pending.values())finish(null)}
  async keyboard(data:Extract<Challenge,{type:'keyboard'}>,signal:AbortSignal){
    if(!data.prompts.length)return []
    if(data.prompts.length>16)throw new Error('验证问题过多')
    const answer=await this.request(data,signal)
    if(!Array.isArray(answer)||answer.length!==data.prompts.length||answer.some(a=>typeof a!=='string'||a.length>8192))throw new Error('二次验证已取消或超时')
    return answer
  }
}
