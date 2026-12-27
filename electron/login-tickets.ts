import type { Credentials, Host } from '../src/core/types'
const account=(h:Host)=>JSON.stringify([h.id,h.address,h.port,h.user,h.auth])
export class LoginTickets {
  constructor(private now:()=>number=Date.now){}
  private items=new Map<string,{account:string;auth:Credentials;expires:number;timeout:NodeJS.Timeout}>()
  stage(ticket:string,host:Host,auth:Credentials){
    if(typeof ticket!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(ticket)||this.items.size>=64||this.items.has(ticket))return
    this.items.set(ticket,{account:account(host),auth,expires:this.now()+60000,timeout:setTimeout(()=>this.discard(ticket),60000).unref()})
  }
  discard(ticket:string){
    const record=this.items.get(ticket)
    if(record)clearTimeout(record.timeout)
    this.items.delete(ticket)
  }
  take(ticket:string,host:Host){
    const record=this.items.get(ticket)
    this.discard(ticket)
    if(!record||record.expires<=this.now()||record.account!==account(host))throw new Error('登录信息已过期，请重新输入')
    return record.auth
  }
  clear(){for(const ticket of this.items.keys())this.discard(ticket)}
}
