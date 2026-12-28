import { uiText } from './ui-text'
import { redactForChat } from './privacy'

export const logFormats = { get log() { return uiText('log.timestampedText') }, get ansi() { return uiText('log.ansiColors') }, get html() { return uiText('log.htmlDocument') }, get cast() { return uiText('log.asciinemaReplay') } } as const
export type LogFormat = keyof typeof logFormats
// oxlint-disable-next-line no-control-regex -- Recognize bounded SGR escape sequences.
const sgr = /\x1b\[[0-9;:]{0,64}m/g
const hidden = '[敏感输出已隐藏]'
const maxLine = 16384

// Process complete logical lines only. Arbitrary chunk boundaries, colour changes and
// carriage returns must not split a secret into separately exportable fragments.
export class LogFilter {
  private tail = ''
  private overflow = false
  private privateKey = false
  private continuation = false
  private skipFirst = false
  constructor(private token:()=>string=()=>'', opts?:{midStream?:boolean}) {
    this.skipFirst = opts?.midStream === true
  }

  feed(data:string, emit:(plain:string, ansi:string)=>void) {
    for (let start = 0; start < data.length;) {
      const lf=data.indexOf('\n',start)
      const end=lf<0?data.length:lf
      if(!this.overflow){
        const part=data.slice(start,Math.min(end,start+maxLine+1))
        this.tail+=part
        if(this.tail.length>maxLine) this.overflow=true
      }
      if(lf<0)break
      this.line(emit)
      start=lf+1
    }
  }
  // A partial final line may contain only the beginning of a marker or token.
  discardPartial() {
    this.tail=''
    this.overflow=false
  }
  private line(emit:(plain:string,ansi:string)=>void) {
    const raw=this.tail.replace(/\r$/,'')
    const large=this.overflow
    this.discardPartial()
    if (this.skipFirst) {
      this.skipFirst = false
      // oxlint-disable-next-line no-control-regex -- Strip control bytes before inspecting a log line.
      const stripped = raw.replace(sgr, '').replace(/[\x00-\x1f\x7f-\x9f]/g, '')
      if (/-----BEGIN [\w ]*PRIVATE KEY-----/i.test(stripped)) this.privateKey = true
      if (/-----END [\w ]*PRIVATE KEY-----/i.test(stripped)) this.privateKey = false
      if (raw.length > 0) emit(hidden, hidden)
      return
    }
    const text=raw.replace(sgr,'')
    // oxlint-disable-next-line no-control-regex -- Remove invisible characters that can disguise secrets.
    const visible=text.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,'')
    const wasKey=this.privateKey
    if(/-----BEGIN [\w ]*PRIVATE KEY-----/i.test(visible))this.privateKey=true
    const endKey=/-----END [\w ]*PRIVATE KEY-----/i.test(visible)
    const inKey=this.privateKey||wasKey||endKey
    if(endKey)this.privateKey=false
    const continued=this.continuation
    // oxlint-disable-next-line no-control-regex -- Treat embedded controls as a reason to redact the line.
    const sensitive=large||inKey||continued||/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(text)
      || /(?:^|\s)(?:[A-Za-z0-9+/]{48,}={0,2}|[A-Za-z0-9_-]{40,})(?:\s|$)/.test(text)
      || /\b(?:password|passphrase|authorization|cookie|secret|token|api[-_]?key|passwd|bearer)\b|密码|口令|令牌|密钥/i.test(text)
      || redactForChat(text,this.token())!==text
    this.continuation=sensitive&&(/\\\s*$/.test(text)||/(?:password|passphrase|authorization|cookie|secret|token|api[-_]?key|passwd|bearer|密码|口令|令牌|密钥)\s*[:=：]\s*$/i.test(text))
    if(inKey&&wasKey)return
    if(sensitive)emit(hidden,hidden)
    else emit(text,raw)
  }
}

export function filteredLog(text:string,token=''){
  const filter=new LogFilter(()=>token)
  let out=''
  filter.feed(text,(plain)=>{out+=plain+'\n'})
  return out
}

export class LogEncoder {
  private last=0
  constructor(readonly format:LogFormat,private start=Date.now()){}
  header(cols:number,rows:number){
    if(this.format==='cast'){
      const size=(n:number)=>Number.isInteger(n)&&n>0&&n<=1000?n:80
      return JSON.stringify({version:2,width:size(cols),height:size(rows),timestamp:Math.floor(this.start/1000)})+'\n'
    }
    if(this.format==='html')return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"><title>AstraShell</title><pre>\n'
    return ''
  }
  line(plain:string,ansi:string,now=Date.now()){
    this.last=Math.max(this.last,now-this.start)
    if(this.format==='cast')return JSON.stringify([this.last/1000,'o',ansi+'\r\n'])+'\n'
    if(this.format==='ansi')return ansi+'\x1b[0m\r\n'
    const text='['+new Date(now).toISOString()+'] '+plain+'\n'
    return this.format==='html'?text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'):text
  }
  end(){return this.format==='html'?'</pre>\n':''}
}

// Keep the in-memory log bounded even when the PTY sends millions of tiny lines.
export class LogCache {
  private chunks:string[]=[]
  length=0
  add(line:string){
    const last=this.chunks.length-1
    if(last>=0&&this.chunks[last].length<8192)this.chunks[last]+=line
    else this.chunks.push(line)
    this.length+=line.length
    while(this.length>2*1024*1024)this.length-=this.chunks.shift()!.length
  }
  clear(){this.chunks=[];this.length=0}
  text(){return this.chunks.join('')}
}
