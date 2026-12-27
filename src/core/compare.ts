import { uiText } from './ui-text'
import { diffLines } from 'diff'

export interface FileLine { number:number; text:string; ending:string }
export type DiffRow =
  | {kind:'skip';count:number}
  | {kind:'same';left:FileLine;right:FileLine}
  | {kind:'change';left?:FileLine;right?:FileLine;group:number}
export interface Comparison {rows:DiffRow[];groups:number;removed:number;added:number}

const sizeWarning = () => uiText('demo.diffTooLargeDownloadTheFilesAnd')
const lines = (text:string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? []
function line(text:string,number:number):FileLine {
  const ending = text.endsWith('\r\n')?'CRLF':text.endsWith('\n')?'LF':uiText('demo.noNewline')
  return {number,text:text.replace(/\r?\n$/,''),ending}
}

// A bounded read-only line diff. Keep context near edits and compact identical runs.
export function compareText(left:string,right:string):Comparison {
  const result:Comparison={rows:[],groups:0,removed:0,added:0}
  if (left===right) return result
  if ((left.match(/\n/g)?.length??0)>20000 || (right.match(/\n/g)?.length??0)>20000) throw new Error(sizeWarning())
  const pieces=diffLines(left,right,{timeout:120,maxEditLength:900})
  if (!pieces) throw new Error(sizeWarning())
  let l=1,r=1
  for(let i=0;i<pieces.length;) {
    const chunk=pieces[i]
    if (chunk.added || chunk.removed) {
      const previous:string[]=[],next:string[]=[]
      while (i<pieces.length && (pieces[i].added||pieces[i].removed)) {
        const edit=pieces[i++]
        const target=edit.removed?previous:next
        target.push(...lines(edit.value))
      }
      const group=result.groups++
      result.removed+=previous.length
      result.added+=next.length
      for(let n=0;n<Math.max(previous.length,next.length);n++){
        result.rows.push({kind:'change',group,
          left:n<previous.length ? line(previous[n],l++) : undefined,
          right:n<next.length ? line(next[n],r++) : undefined,
        })
      }
      continue
    }
    const identical=lines(chunk.value)
    const before=i===0?0:4, after=i===pieces.length-1?0:4
    for(let k=0;k<identical.length;k++){
      const skipped=identical.length-before-after
      if (skipped>2 && k===before) {
        result.rows.push({kind:'skip',count:skipped})
        k+=skipped-1; l+=skipped; r+=skipped
        continue
      }
      result.rows.push({kind:'same',left:line(identical[k],l++),right:line(identical[k],r++)})
    }
    i++
  }
  return result
}


/** Apply selected groups to the left snapshot, retaining all folded context. */
export function mergeChanges(source:string,diff:Comparison,groups:ReadonlySet<number>){
  const original=lines(source)
  const result:string[]=[]
  let i=0
  for(const row of diff.rows){
    if(row.kind==='skip'){result.push(...original.slice(i,i+row.count));i+=row.count;continue}
    if(row.kind==='same'){result.push(original[i++]);continue}
    if(groups.has(row.group)){
      if(row.right)result.push(row.right.text+(row.right.ending==='LF'?'\n':row.right.ending==='CRLF'?'\r\n':''))
    }else if(row.left)result.push(original[i])
    if(row.left)i++
  }
  if(!diff.groups)return source
  if(i!==original.length)throw Error(uiText('demo.thisDiffIsOutOfDateCompare'))
  return result.join('')
}
