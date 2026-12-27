import { uiText } from './ui-text'
import type {Host} from './types'
import {id, safeHost, target, validHost, resolveJumpChain} from './shared'

export function exportProfiles(hosts:Host[]) {
  return JSON.stringify({format:'AstraShell',version:1,hosts:hosts.filter(h => !h.demo).map(safeHost)},null,2)
}
export function importProfiles(text:string, existing:Host[]) {
  let data:unknown
  try {data = JSON.parse(text)} catch { throw new Error(uiText('theme.invalidJsonFile')) }
  const envelope = data as {format?:string;version?:number;hosts?:Host[]}
  if (!envelope || envelope.format!=='AstraShell' || envelope.version!==1 || !Array.isArray(envelope.hosts)) throw new Error(uiText('config.chooseAnAstrashellConfigurationExport'))
  if (envelope.hosts.length > 1000) throw new Error(uiText('config.importUpTo1000HostsAt'))
  const key = (h:Host) => JSON.stringify([target(h),h.user,h.name])
  const known = new Map(existing.map(h=>[key(h),h.id]))
  const destinations=new Map<string,string>()
  const profiles:Host[] = []
  for (const raw of envelope.hosts) {
    if (!validHost(raw) || raw.demo) throw new Error(uiText('config.missingConnectionDetailsCheckTheFile'))
    const existingId=known.get(key(raw))
    const newId=existingId??id()
    if(destinations.has(raw.id)&&destinations.get(raw.id)!==newId)throw new Error(uiText('config.conflictingHostIdsInTheImport'))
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
    else if(host.jumpHostId===host.id) throw new Error(uiText('shared.jumpHostsFormACycleCheckThe'))
    else if(!existingIds.has(host.jumpHostId) && envelope.hosts.length > 1) {
      throw new Error(uiText('config.missingJumpHostIncludeItInThe'))
    }
  }
  const all=[...existing,...profiles]
  const allIds = new Set(all.map(h => h.id))
  for(const host of profiles){
    if(host.jumpHostId && allIds.has(host.jumpHostId)) resolveJumpChain(host,all)
  }
  return profiles
}
