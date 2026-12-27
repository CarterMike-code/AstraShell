import { uiText } from './ui-text'
import type { FileWindow } from './types'

export const PAGE_SIZE = 32 * 1024
export const IMAGE_LIMIT = 8 * 1024 * 1024

export function imageType(bytes:Uint8Array) {
  const starts=(signature:number[])=>signature.every((v,i)=>bytes[i]===v)
  if(starts([137,80,78,71,13,10,26,10]))return 'image/png'
  if(starts([255,216,255]))return 'image/jpeg'
  if(starts([71,73,70,56]) && (bytes[4]===55||bytes[4]===57) && bytes[5]===97)return 'image/gif'
  if(starts([82,73,70,70]) && String.fromCharCode(...bytes.slice(8,12))==='WEBP')return 'image/webp'
  throw new Error(uiText('只支持 PNG、JPEG、GIF 或 WebP 图片。可切换为十六进制查看。'))
}

export function hexDump(data:FileWindow) {
  const result:string[]=[]
  for(let i=0;i<data.bytes.length;i+=16){
    const block=Array.from(data.bytes.subarray(i,i+16))
    const chars=block.map(b=>b>=32&&b<=126?String.fromCharCode(b):'.').join('')
    result.push((data.offset+i).toString(16).padStart(8,'0')+'   '+block.map(b=>b.toString(16).padStart(2,'0')).join(' ').padEnd(47)+'   '+chars)
  }
  return result.join('\n')
}

export function combineTail(old:FileWindow|undefined, next:FileWindow) {
  if(!old || next.offset!==old.offset+old.bytes.length)return next
  const keep=Math.min(old.bytes.length,PAGE_SIZE*2-next.bytes.length)
  const bytes=new Uint8Array(keep+next.bytes.length)
  bytes.set(old.bytes.subarray(old.bytes.length-keep))
  bytes.set(next.bytes,keep)
  return {...next,offset:next.offset-keep,bytes}
}

// A split UTF-8 codepoint belongs to the page where it starts.
export function textChunk(raw:FileWindow,start:number,length:number,encoding:string) {
  const utf8=encoding==='utf-8'
  let first=Math.max(0,start-raw.offset)
  let end=Math.min(raw.bytes.length,first+length)
  if(utf8) {
    while(first<end && (raw.bytes[first]&192)===128)first++
    while(end<raw.bytes.length && (raw.bytes[end]&192)===128)end++
  }
  return new TextDecoder(encoding).decode(raw.bytes.subarray(first,end))
}
