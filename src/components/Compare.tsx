import { uiText } from '../core/ui-text'
import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, CheckCircle2, FileDiff, LockKeyhole, RefreshCw } from 'lucide-react'
import {diffWordsWithSpace} from 'diff'
import type {FileText} from '../core/types'
import { compareText,mergeChanges, type Comparison, type FileLine } from '../core/compare'
import { errorMessage } from '../core/shared'
import type { Sheet } from '../core/workspace'
import { Frame, FormError } from './DialogFrame'
import { Spinner, Tool, type UI } from './common'

function Cell({value,mark,showEnding,against}:{value?:FileLine;mark:string;showEnding?:boolean;against?:FileLine}){
  const words=against&&value&&value.text.length+against.text.length<2048?
    diffWordsWithSpace(against.text,value.text,{timeout:4,maxEditLength:80}):undefined
  return <div className={'diff-cell'+(!value?' blank':'')}>
    {value && <><span>{value.number}</span><i>{mark}</i><code>{words?words.map((w,i)=>w.removed?null:w.added?<mark key={i}>{w.value}</mark>:w.value):value.text}{showEnding && <small>{value.ending}</small>}</code></>}
  </div>
}
export function Compare({sheet,ws}:UI & {sheet:Extract<Sheet,{type:'compare'}>}) {
  const {session,other,path,otherPath,size}=sheet
  const [original,setOriginal]=useState<FileText>()
  const [words,setWords]=useState(false)
  const [groups,select]=useState(new Set<number>())
  const [refresh,reload]=useState(0)
  const [diff,setDiff]=useState<Comparison>()
  const [error,fail]=useState('')
  const [selected,pick]=useState(0)
  const container=useRef<HTMLDivElement>(null)
  useEffect(() => {
    let cancelled=false
    pick(0);select(new Set());setOriginal(undefined);setDiff(undefined);fail('')
    void Promise.all([session.read(path),sheet.local===undefined?other.read(otherPath):{text:sheet.local}])
      .then(([left,right])=>{if(!cancelled){setDiff(compareText(left.text,right.text));setOriginal(left)}})
      .catch(e=>{if(!cancelled) fail(errorMessage(e))})
    return ()=>{cancelled=true}
  },[refresh,session,other,path,otherPath,sheet.local])
  const total=diff?.groups??0
  const go=(step:number)=>{
    if (!total) return
    const target=(selected+step+total)%total
    pick(target)
    const node=container.current?.querySelector<HTMLElement>('div[data-group="'+target+'"]')
    if (node) node.scrollIntoView({block:'center',behavior:ws.prefs.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
  }
  return <Frame ws={ws} title={uiText('compare.fileDiff')} icon={FileDiff} className="diff-dialog">
    <div className="diff-controls">
      {diff && total>0 ? <>
        <strong>{selected+1} / {total} {uiText('compare.differences')}</strong>
        <Tool label={uiText('compare.previousDifference')} icon={ArrowUp} size={15} disabled={total<2} onClick={()=>go(-1)}/>
        <Tool label={uiText('compare.nextDifference')} icon={ArrowDown} size={15} disabled={total<2} onClick={()=>go(1)}/>
        <span className="diff-deletions">−{diff.removed}</span>
        <span className="diff-additions">+{diff.added}</span>
      </> : <span className="muted">UTF-8</span>}
      <span className="space"/>
      {!!total&&<button className="link" aria-pressed={words} onClick={()=>setWords(!words)}>{words?uiText('compare.hideWordHighlights'):uiText('compare.highlightWords')}</button>}
      <Tool label={uiText('compare.compareAgain')} icon={RefreshCw} size={15} disabled={!diff&&!error} onClick={()=>reload(n=>n+1)}/>
    </div>
    <div className="diff-columns">
      <div><b>{session.host.name}</b><span title={path}>{path}</span></div>
      <div><b>{sheet.local===undefined?other.host.name:uiText('compare.localFile')}</b><span title={otherPath}>{otherPath}</span></div>
    </div>
    <div className="diff-body" ref={container} role="region" aria-label={uiText('compare.fileDifferences')} tabIndex={0}>
      {error ? <FormError message={error}/> : !diff ? <div className="center"><Spinner/>{uiText('compare.comparingFiles')}</div> :
      !total ? <div className="center"><CheckCircle2 size={19}/>{uiText('compare.filesAreIdentical')}</div> :
        diff.rows.map((row,n)=>{
          if (row.kind==='skip') return <div className="diff-skip" key={n}>{uiText('compare.omitted')} {row.count} {uiText('compare.unchangedLines')}</div>
          const changed=row.kind==='change'
          const endings=changed && !!row.left && !!row.right && row.left.ending!==row.right.ending
          return <div key={n} className={changed?'diff-line changed'+(selected===row.group?' current':''):'diff-line'}
            onClick={()=>{if(changed)pick(row.group)}} data-accepted={changed&&groups.has(row.group)||undefined}
            data-group={changed?row.group:undefined}>
            <Cell against={words&&changed?row.right:undefined} value={row.left} mark={changed?'−':''} showEnding={endings}/>
            <Cell against={words&&changed?row.left:undefined} value={row.right} mark={changed?'+':''} showEnding={endings}/>
          </div>
        })}
    </div>
    <footer className="dialog-actions">
      <small><LockKeyhole size={13}/>{uiText('compare.noWritesUntilSaved')}</small><span className="space"/>
      {!!total&&diff&&original&&<>
        <button className="secondary" aria-pressed={groups.has(selected)} onClick={()=>{
          const next=new Set(groups)
          if(next.has(selected))next.delete(selected)
          else next.add(selected)
          select(next)
        }}>{groups.has(selected)?uiText('compare.deselectChange'):uiText('compare.useThisChangeFromTheRight')}</button>
        <button className="secondary" disabled={!groups.size} onClick={()=>ws.show({type:'editor',session,path,original,draft:mergeChanges(original.text,diff,groups)})}>{uiText('compare.previewMergeIntoLeft')}{groups.size})</button>
      </>}
      <button className="secondary" onClick={()=>ws.show({type:'relay',session,path,size,compare:true,same:sheet.local!==undefined||session===other})}>{uiText('compare.chooseAgain')}</button>
      <button className="primary" onClick={()=>ws.dismiss()}>{uiText('ai.done')}</button>
    </footer>
  </Frame>
}

