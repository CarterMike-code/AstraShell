import { uiText } from './ui-text'
import type {Host} from './types'
import {id, safeHost, target, validHost, resolveJumpChain} from './shared'

export function exportProfiles(hosts:Host[]) {
  return JSON.stringify({format:'AstraShell',version:1,hosts:hosts.filter(h => !h.demo).map(safeHost)},null,2)
}
export function importProfiles(text:string, existing:Host[]) {
  let data:unknown
  try {data = JSON.parse(text)} catch { throw new Error(uiText('文件不是有效的 JSON')) }
  const envelope = data as {format?:string;version?:number;hosts?:Host[]}
  if (!envelope || envelope.format!=='AstraShell' || envelope.version!==1 || !Array.isArray(envelope.hosts)) throw new Error(uiText('请选择 AstraShell 导出的配置文件'))
  if (envelope.hosts.length > 1000) throw new Error(uiText('每次最多导入 1000 台主机'))
  const key = (h:Host) => JSON.stringify([target(h),h.user,h.name])
  const known = new Map(existing.map(h=>[key(h),h.id]))
  const destinations=new Map<string,string>()
  const profiles:Host[] = []
  for (const raw of envelope.hosts) {
    if (!validHost(raw) || raw.demo) throw new Error(uiText('连接信息不完整，请检查配置文件'))
    const existingId=known.get(key(raw))
    const newId=existingId??id()
    if(destinations.has(raw.id)&&destinations.get(raw.id)!==newId)throw new Error(uiText('导入配置存在冲突的主机 ID'))
    destinations.set(raw.id,newId)
    if (!existingId) {
      known.set(key(raw),newId)
      profiles.push({...safeHost(raw),id:newId})
    }
  }
  const existingIds = new Set(existing.map(h => h.id))
  for(const host of profiles){
    if(!host.jumpHostId)continue
    const mapped=destinations.get(host.jumpHostId)
    if(mapped) host.jumpHostId=mapped
    else if(host.jumpHostId===host.id) throw new Error(uiText('跳板机配置出现循环引用，请检查连接配置'))
    else if(!existingIds.has(host.jumpHostId) && envelope.hosts.length > 1) {
      throw new Error(uiText('导入配置缺少对应跳板机，请同时导出跳板机'))
    }
  }
  const all=[...existing,...profiles]
  const allIds = new Set(all.map(h => h.id))
  for(const host of profiles){
    if(host.jumpHostId && allIds.has(host.jumpHostId)) resolveJumpChain(host,all)
  }
  return profiles
}
