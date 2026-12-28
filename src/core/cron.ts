import { uiText } from './ui-text'
import { redactForChat } from './privacy'

/** Traditional numeric five-field cron. Compute dates in UTC, no dependency on the
 * workstation timezone, no eval, and no unbounded minute-by-minute iteration. */
export function cronPreview(input:string,now=new Date()){
  const parts=input.trim().split(/\s+/)
  if(parts.length!==5||input.length>128)throw Error(uiText('cron.enterFiveNumericFieldsForMinuteHour'))
  const groups=parts.map((field,i)=>{
    const [low,high]=[[0,59],[0,23],[1,31],[1,12],[0,7]][i]
    const set=new Set<number>()
    for(const atom of field.split(',')){
      const match=/^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/([1-9]\d?))?$/.exec(atom)
      if(!match||match[1]==='*'&&match[2]||match[3]&&match[1]!=='*'&&!match[2])throw Error(uiText('cron.useNumbersListsRangesAndStepsOnly'))
      const start=match[1]==='*'?low:Number(match[1])
      const end=match[1]==='*'?high:Number(match[2]??match[1])
      if(start<low||end>high||start>end)throw Error(uiText('cron.field')+(i+1)+uiText('cron.isOutOfRange'))
      for(let v=start;v<=end;v+=Number(match[3]??1))set.add(i===4&&v===7?0:v)
    }
    return Array.from(set).sort((a,b)=>a-b)
  })
  const [mins,hours,days,months,weekdays]=groups
  const next:string[]=[]
  const base=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())
  const both=parts[2].startsWith('*')||parts[4].startsWith('*')
  for(let i=0;i<366*16&&next.length<3;i++){
    const date=new Date(base+i*86400000)
    if(!months.includes(date.getUTCMonth()+1))continue
    const day=days.includes(date.getUTCDate()),weekday=weekdays.includes(date.getUTCDay())
    if(!(both?day&&weekday:day||weekday))continue
    for(const h of hours)for(const m of mins){
      const t=date.getTime()+(h*60+m)*60000
      if(t>now.getTime()&&next.length<3)next.push(new Date(t).toISOString().slice(0,16).replace('T',' '))
    }
  }
  if(!next.length)throw Error(uiText('cron.noMatchingDate'))
  const [m,h,d,mo,w]=parts
  const summary=(mo==='*'?uiText('cron.everyMonth'):mo+uiText('cron.month'))+(d==='*'&&w==='*'?uiText('cron.everyDay'):(d==='*'?'':d+uiText('cron.day'))+(!both?uiText('cron.or'):'')+(w==='*'?'':uiText('cron.weekday')+w))+' · '+(h==='*'?uiText('cron.everyHour'):h+uiText('cron.hour'))+' · '+(m==='*'?uiText('cron.everyMinute'):m+uiText('cron.minute'))
  return {summary,next}
}

export interface CronEntry {
  lineIndex: number
  expression: string
  command: string
  raw: string
  sensitive: boolean
}

export function validateCronCommand(command: string, token = ''): string {
  const trimmed = command.trim()
  // oxlint-disable-next-line no-control-regex -- Reject line breaks and control bytes in a cron command.
  if (!trimmed || trimmed.length > 500 || /[\x00-\x1f\x7f%]/.test(trimmed) || redactForChat(trimmed, token) !== trimmed) {
    throw Error(uiText('cron.enterANonSensitiveSingleLineCommand'))
  }
  return trimmed
}

/** Parse numeric 5-field cron tasks from raw crontab text while skipping comments and env lines. */
export function parseCrontab(raw: string, token = ''): CronEntry[] {
  // oxlint-disable-next-line no-control-regex -- Refuse to parse crontabs with NUL or CR.
  if (/[\x00\r]/.test(raw) || raw.length > 12000) throw Error(uiText('cron.cannotParseThisCrontabSafely'))
  const entries: CronEntry[] = []
  const lines = raw.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line.startsWith('#') || /^[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line)) continue
    const match = /^(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.+)$/.exec(line)
    if (!match) continue
    const sensitive = redactForChat(line, token) !== line
    entries.push({ lineIndex: i, expression: match[1], command: match[2], raw: lines[i], sensitive })
  }
  return entries
}

/** Edit a single cron task line with optimistic concurrency check against expectedRaw. */
export function editCronEntry(currentRaw: string, expectedRaw: string, lineIndex: number, nextExpr: string, nextCmd: string, token = '') {
  if (currentRaw !== expectedRaw) throw Error(uiText('cron.crontabChangedRefreshBeforeEditing'))
  // oxlint-disable-next-line no-control-regex -- Check the current crontab for NUL or CR before editing.
  if (/[\x00\r]/.test(currentRaw) || currentRaw.length > 12000) throw Error(uiText('cron.cannotSafelyEditThisCrontab'))
  cronPreview(nextExpr)
  const cleanCmd = validateCronCommand(nextCmd, token)
  const lines = currentRaw.split('\n')
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) throw Error(uiText('cron.cronJobNotFound'))
  const oldLine = lines[lineIndex]
  if (!oldLine.trim() || oldLine.trim().startsWith('#') || redactForChat(oldLine, token) !== oldLine) {
    throw Error(uiText('cron.commentsAndJobsContainingSensitiveDataCannot'))
  }
  const replacement = nextExpr.trim().split(/\s+/).join(' ') + ' ' + cleanCmd
  if (replacement === oldLine.trim()) throw Error(uiText('cron.cronJobIsUnchanged'))
  const updated = [...lines]
  updated[lineIndex] = replacement
  const nextRaw = updated.join('\n').replace(/\n*$/, '\n')
  return { nextRaw, diff: '- ' + oldLine.trim() + '\n+ ' + replacement }
}

/** Delete a single cron task line with optimistic concurrency check against expectedRaw. */
export function deleteCronEntry(currentRaw: string, expectedRaw: string, lineIndex: number, token = '') {
  if (currentRaw !== expectedRaw) throw Error(uiText('cron.crontabChangedRefreshBeforeDeleting'))
  // oxlint-disable-next-line no-control-regex -- Reject NUL or CR before rewriting the current crontab.
  if (/[\x00\r]/.test(currentRaw) || currentRaw.length > 12000) throw Error(uiText('cron.cannotSafelyEditThisCrontab'))
  const lines = currentRaw.split('\n')
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) throw Error(uiText('cron.cronJobNotFound'))
  const oldLine = lines[lineIndex]
  if (!oldLine.trim() || oldLine.trim().startsWith('#') || redactForChat(oldLine, token) !== oldLine) {
    throw Error(uiText('cron.commentsAndJobsContainingSensitiveDataCannot2'))
  }
  const updated = lines.filter((_, i) => i !== lineIndex)
  const nextRaw = updated.filter((l, idx) => idx < updated.length - 1 || l.length > 0).join('\n')
  return { nextRaw: nextRaw ? nextRaw + '\n' : '', diff: '- ' + oldLine.trim() }
}
