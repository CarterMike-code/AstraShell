import { uiText } from './ui-text'
import type { Metrics } from './types'

/** Only scalar samples leave the app. Per-process details, interface names,
 * hostnames and mount paths cannot appear here. */
export function metricHistory(samples:Metrics[], limit:unknown, demo=false) {
  const count=typeof limit==='number' && Number.isInteger(limit) ? Math.min(360,Math.max(2,limit)) : 120
  const data=samples.slice(-count)
  if (!data.length) throw new Error(uiText('demo.noSamplesYetEnableMonitoringAndWait'))
  const signals = {
    cpuPercent:(m:Metrics)=>m.cpu,
    memoryPercent:(m:Metrics)=>m.memoryTotal>0 ? 100*m.memory/m.memoryTotal : NaN,
    diskPercent:(m:Metrics)=>m.diskTotal>0 ? 100*m.disk/m.diskTotal : NaN,
    latencyMs:(m:Metrics)=>m.latency,
    rxBytesPerSec:(m:Metrics)=>m.rx,
    txBytesPerSec:(m:Metrics)=>m.tx,
    readBytesPerSec:(m:Metrics)=>m.diskRead,
    writeBytesPerSec:(m:Metrics)=>m.diskWrite,
  }
  const stats=Object.fromEntries(Object.entries(signals).map(([name,read])=>{
    const points=data.flatMap(m=>{
      const value=read(m)
      return typeof value==='number' && Number.isFinite(value) ? [{time:m.time,value}] : []
    })
    if (!points.length) return [name,null]
    const sorted=points.map(p=>p.value).sort((a,b)=>a-b)
    const percentile=(p:number)=>sorted[Math.ceil(p*sorted.length)-1]
    const peak=points.reduce((a,b)=>a.value>b.value ? a : b)
    return [name,{count:points.length,median:percentile(.5),p95:percentile(.95),peak,latest:points.at(-1)!.value,
      delta:points.at(-1)!.value-points[0].value}]
  }))
  return JSON.stringify({source:demo?'demo':'session',count:data.length,from:data[0].time,to:data.at(-1)!.time,stats,
    note:uiText('demo.currentSessionSamplesOnlyCheckTimingAnd')})
}
