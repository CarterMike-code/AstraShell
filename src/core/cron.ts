import { uiText } from './ui-text'
import { redactForChat } from './privacy'

/** Traditional numeric five-field cron. Compute dates in UTC, no dependency on the
 * workstation timezone, no eval, and no unbounded minute-by-minute iteration. */
export function cronPreview(input:string,now=new Date()){
  const parts=input.trim().split(/\s+/)
  if(parts.length!==5||input.length>128)throw Error(uiText('输入五段数字表达式，依次为分、时、日、月、星期'))
  const groups=parts.map((field,i)=>{
    const [low,high]=[[0,59],[0,23],[1,31],[1,12],[0,7]][i]
    const set=new Set<number>()
    for(const atom of field.split(',')){
      const match=/^(\*|\d{1,2})(?:-(\d{1,2}))?(?:\/([1-9]\d?))?$/.exec(atom)
      if(!match||match[1]==='*'&&match[2]||match[3]&&match[1]!=='*'&&!match[2])throw Error(uiText('仅支持数字、*、列表、范围和步长'))
      const start=match[1]==='*'?low:Number(match[1])
      const end=match[1]==='*'?high:Number(match[2]??match[1])
      if(start<low||end>high||start>end)throw Error(uiText('第 ')+(i+1)+uiText(' 段超出范围'))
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
  if(!next.length)throw Error(uiText('未找到可执行日期'))
  const [m,h,d,mo,w]=parts
  const summary=(mo==='*'?uiText('每月'):mo+uiText(' 月'))+(d==='*'&&w==='*'?uiText('每天'):(d==='*'?'':d+uiText(' 日'))+(!both?uiText('或'):'')+(w==='*'?'':uiText('星期 ')+w))+' · '+(h==='*'?uiText('每小时'):h+uiText(' 时'))+' · '+(m==='*'?uiText('每分钟'):m+uiText(' 分'))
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
  if (!trimmed || trimmed.length > 500 || /[\x00-\x1f\x7f%]/.test(trimmed) || redactForChat(trimmed, token) !== trimmed) {
    throw Error(uiText('请输入非敏感单行命令，暂不支持 %'))
  }
  return trimmed
}

/** Parse numeric 5-field cron tasks from raw crontab text while skipping comments and env lines. */
export function parseCrontab(raw: string, token = ''): CronEntry[] {
  if (/[\x00\r]/.test(raw) || raw.length > 12000) throw Error(uiText('crontab 内容格式不支持安全解析'))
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
  if (currentRaw !== expectedRaw) throw Error(uiText('crontab 已变化，请刷新后再修改'))
  if (/[\x00\r]/.test(currentRaw) || currentRaw.length > 12000) throw Error(uiText('无法安全修改现有 crontab'))
  cronPreview(nextExpr)
  const cleanCmd = validateCronCommand(nextCmd, token)
  const lines = currentRaw.split('\n')
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) throw Error(uiText('目标定时任务不存在'))
  const oldLine = lines[lineIndex]
  if (!oldLine.trim() || oldLine.trim().startsWith('#') || redactForChat(oldLine, token) !== oldLine) {
    throw Error(uiText('不能修改注释行或包含敏感信息的定时任务'))
  }
  const replacement = nextExpr.trim().split(/\s+/).join(' ') + ' ' + cleanCmd
  if (replacement === oldLine.trim()) throw Error(uiText('定时任务内容未变化'))
  const updated = [...lines]
  updated[lineIndex] = replacement
  const nextRaw = updated.join('\n').replace(/\n*$/, '\n')
  return { nextRaw, diff: '- ' + oldLine.trim() + '\n+ ' + replacement }
}

/** Delete a single cron task line with optimistic concurrency check against expectedRaw. */
export function deleteCronEntry(currentRaw: string, expectedRaw: string, lineIndex: number, token = '') {
  if (currentRaw !== expectedRaw) throw Error(uiText('crontab 已变化，请刷新后再删除'))
  if (/[\x00\r]/.test(currentRaw) || currentRaw.length > 12000) throw Error(uiText('无法安全修改现有 crontab'))
  const lines = currentRaw.split('\n')
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) throw Error(uiText('目标定时任务不存在'))
  const oldLine = lines[lineIndex]
  if (!oldLine.trim() || oldLine.trim().startsWith('#') || redactForChat(oldLine, token) !== oldLine) {
    throw Error(uiText('不能删除注释行或包含敏感信息的定时任务'))
  }
  const updated = lines.filter((_, i) => i !== lineIndex)
  const nextRaw = updated.filter((l, idx) => idx < updated.length - 1 || l.length > 0).join('\n')
  return { nextRaw: nextRaw ? nextRaw + '\n' : '', diff: '- ' + oldLine.trim() }
}
