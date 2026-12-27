import type { Metrics } from '../src/core/types'
import { clamp } from '../src/core/shared'

// Fixed commands only. Neither terminal input nor a remote path is interpolated.
export const LINUX_SAMPLE = String.raw`export LC_ALL=C
if test -r /proc/meminfo && test -r /proc/stat; then
printf 'ASTRA1\n'
awk '/^cpu / {print "cpu",$2,$3,$4,$5,$6,$7,$8,$9} /^cpu[0-9]/ {n++} END {print "cores",n}' /proc/stat
awk '/^MemTotal:/ {t=$2} /^MemAvailable:/ {a=$2} /^MemFree:/ {f=$2} END {print "mem",t,a?a:f}' /proc/meminfo
if test -r /sys/fs/cgroup/cpu.max && test -r /sys/fs/cgroup/cpu.stat; then
  read -r q p < /sys/fs/cgroup/cpu.max && awk -v q="$q" -v p="$p" '$1=="usage_usec" {print "cgcpu",q,p,$2}' /sys/fs/cgroup/cpu.stat
elif test -r /sys/fs/cgroup/cpu/cpu.cfs_quota_us && test -r /sys/fs/cgroup/cpuacct/cpuacct.usage; then
  read -r q < /sys/fs/cgroup/cpu/cpu.cfs_quota_us && read -r p < /sys/fs/cgroup/cpu/cpu.cfs_period_us && awk -v q="$q" -v p="$p" '{printf "cgcpu %s %s %.0f\n",q,p,$1/1000}' /sys/fs/cgroup/cpuacct/cpuacct.usage
fi
if test -r /sys/fs/cgroup/memory.max && test -r /sys/fs/cgroup/memory.current; then
  read -r limit < /sys/fs/cgroup/memory.max && read -r usage < /sys/fs/cgroup/memory.current && printf 'cgmem %s %s\n' "$limit" "$usage"
elif test -r /sys/fs/cgroup/memory/memory.limit_in_bytes && test -r /sys/fs/cgroup/memory/memory.usage_in_bytes; then
  read -r limit < /sys/fs/cgroup/memory/memory.limit_in_bytes && read -r usage < /sys/fs/cgroup/memory/memory.usage_in_bytes && printf 'cgmem %s %s\n' "$limit" "$usage"
fi
awk -F '[: ]+' '/:/ && $0 !~ /^[[:space:]]*lo:/ {gsub(/^[ \t]+/,""); rx+=$2;tx+=$10; printf "netif %s %.0f %.0f\n",$1,$2,$10} END {printf "net %.0f %.0f\n",rx,tx}' /proc/net/dev
awk '$3 ~ /^(sd[a-z]+|vd[a-z]+|xvd[a-z]+|hd[a-z]+|nvme[0-9]+n[0-9]+|mmcblk[0-9]+|dm-[0-9]+|md[0-9]+|zram[0-9]+)$/ {r+=$6;w+=$10} END {printf "diskio %.0f %.0f\n",r*512,w*512}' /proc/diskstats 2>/dev/null
awk '{print "up",$1}' /proc/uptime
awk '{print "load",$1,$2,$3}' /proc/loadavg
df -Pk / | awk 'END {print "disk",$2,$3}'
df -Pk 2>/dev/null | awk 'NR>1 && $1 !~ /^(tmpfs|devtmpfs|overlay|squashfs|udev)$/ && $2+0 > 0 {printf "diskrow %s %s %s %s\n",$1,$2,$3,$6}'
ps -eo rss=,pid=,user=,comm= 2>/dev/null | sort -rn | awk 'NR<=10 {printf "memtop %s %s %s %s\n",$1,$2,$3,$4}'
printf 'os '; sed -n 's/^PRETTY_NAME=//p' /etc/os-release 2>/dev/null | head -n 1
printf '\nkernel '; uname -r
elif [ "$(uname -s 2>/dev/null)" = "Darwin" ]; then
printf 'ASTRA1\n'
cores=$(sysctl -n hw.ncpu 2>/dev/null || echo 1)
printf 'cores %s\n' "$cores"
idle=$(top -l 1 -n 0 2>/dev/null | awk -F'[, %]+' '/CPU usage:/ {for(i=1;i<=NF;i++) if($i=="idle") print $(i-1)}' | head -n 1)
printf 'cpupct %s\n' "$idle"
mtot=$(sysctl -n hw.memsize 2>/dev/null || echo 0)
vm_stat 2>/dev/null | awk '/page size of/ {for(i=1;i<NF;i++) if($i=="of") page=$(i+1)} /Pages free:|Pages inactive:|Pages speculative:/ {gsub(/\./,"",$NF); s+=$NF} END {printf "vmstat %.0f %.0f\n",page,s}'
printf 'mem %.0f 0\n' "$((mtot/1024))"
netstat -ibn 2>/dev/null | awk '/^Name/ {for(i=1;i<=NF;i++){if($i=="Ibytes") r=i;if($i=="Obytes") t=i}} /<Link#/ && $1 !~ /^lo/ && r && t {rx+=$r;tx+=$t;printf "netif %s %.0f %.0f\n",$1,$r,$t} END {printf "net %.0f %.0f\n",rx,tx}'
sysctl -n kern.boottime 2>/dev/null | awk -v now="$(date +%s)" '{for(i=1;i<NF;i++) if($i=="sec") print "up",now-$(i+2)}'
ps -axo rss=,pid=,user=,comm= 2>/dev/null | sort -nr | head -n 8 | awk '{$1=$1; print "memtop",$0}'
printf 'load %s\n' "$(sysctl -n vm.loadavg 2>/dev/null | tr -d '{}' | awk '{print $1,$2,$3}')"
df -Pk / | awk 'END {print "disk",$2,$3}'
printf 'os macOS %s\n' "$(sw_vers -productVersion 2>/dev/null)"
printf 'kernel %s\n' "$(uname -r)"
elif [ "$(uname -s 2>/dev/null)" = "FreeBSD" ]; then
printf 'ASTRA1\n'
printf 'cores %s\n' "$(sysctl -n hw.ncpu 2>/dev/null || echo 1)"
sysctl -n kern.cp_time 2>/dev/null | awk '{print "cpu",$1,$2,$3,$5,$4,0,0,0}'
mtot=$(sysctl -n hw.physmem 2>/dev/null || echo 0)
psize=$(sysctl -n hw.pagesize 2>/dev/null || echo 4096)
pfree=$(sysctl -n vm.stats.vm.v_free_count 2>/dev/null || echo 0)
pinact=$(sysctl -n vm.stats.vm.v_inactive_count 2>/dev/null || echo 0)
printf 'vmstat %.0f %.0f\n' "$psize" "$((pfree+pinact))"
printf 'mem %.0f 0\n' "$((mtot/1024))"
netstat -ibn 2>/dev/null | awk '/<Link#/ && $1 !~ /^lo/ {rx+=$8;tx+=$11;printf "netif %s %.0f %.0f\n",$1,$8,$11} END {printf "net %.0f %.0f\n",rx,tx}'
sysctl -n kern.boottime 2>/dev/null | awk -v now="$(date +%s)" '{for(i=1;i<NF;i++) if($i=="sec") print "up",now-$(i+2)}'
printf 'load %s\n' "$(sysctl -n vm.loadavg 2>/dev/null | tr -d '{}' | awk '{print $1,$2,$3}')"
df -Pk / | awk 'END {print "disk",$2,$3}'
printf 'os FreeBSD %s\n' "$(uname -r)"
printf 'kernel %s\n' "$(uname -r)"
else exit 42; fi`

export interface Counters {
  time: number
  idle: number
  total: number
  rx: number
  tx: number
  diskReadTotal?: number
  diskWriteTotal?: number
  cgUsage?:number
  cgLimit?:number
  ifaces?: Record<string, { rx: number; tx: number }>
}
export function parseSample(data: string, time: number, latency: number, previous?: Counters) {
  const start = data.lastIndexOf('ASTRA1\n')
  if (start === -1) throw new Error('系统监控需要 Linux /proc 或 macOS 系统接口')
  const fields = new Map<string, string>()
  const disks: NonNullable<Metrics['disks']> = []
  const topMemory: NonNullable<Metrics['topMemory']> = []
  const rawIfaces: Record<string, { rx: number; tx: number }> = Object.create(null)
  for (const line of data.slice(start).split('\n')) {
    if (line.startsWith('netif ')) {
      const parts = line.split(/\s+/)
      const irx = Number(parts[2]), itx = Number(parts[3])
      if (parts.length >= 4 && parts[1] && Number.isFinite(irx) && Number.isFinite(itx)) {
        rawIfaces[parts[1]] = { rx: irx, tx: itx }
      }
      continue
    }
    if (line.startsWith('diskrow ')) {
      const parts = line.split(' ')
      const total = Number(parts[2]) * 1024, used = Number(parts[3]) * 1024
      if (disks.length < 2048 && parts.length >= 5 && Number.isFinite(total) && Number.isFinite(used) && total > 0) {
        disks.push({ filesystem: parts[1], total, used, mount: parts.slice(4).join(' ') })
      }
      continue
    }
    if (line.startsWith('memtop ')) {
      const parts = line.split(' ')
      const rss = Number(parts[1]) * 1024, pid = Number(parts[2])
      if (topMemory.length < 64 && parts.length >= 5 && Number.isFinite(rss) && Number.isInteger(pid)) {
        topMemory.push({ rss, pid, user: parts[3], comm: parts.slice(4).join(' ') })
      }
      continue
    }
    const space = line.indexOf(' ')
    if (space > 0) fields.set(line.slice(0, space), line.slice(space + 1).trim())
  }
  const numbers = (key: string) => (fields.get(key) ?? '').split(/\s+/).map(Number)
  let [mem, freeKB] = numbers('mem')
  const [quota,consumed]=numbers('cgmem')
  if(Number.isSafeInteger(quota)&&quota>=1024&&quota<mem*1024&&Number.isSafeInteger(consumed)&&consumed>=0){
    mem=quota/1024; freeKB=Math.max(0,quota-consumed)/1024
  }
  const [pageSize, pages] = numbers('vmstat')
  if (fields.has('vmstat') && (!Number.isSafeInteger(pageSize) || pageSize < 1024 || pageSize > 1048576 || !Number.isSafeInteger(pages) || pages < 0)) throw new Error('无法读取主机内存页信息')
  const available = fields.has('vmstat') ? pageSize * pages / 1024 : freeKB
  const [disk, used] = numbers('disk')
  const [rx, tx] = numbers('net')
  const diskio = fields.has('diskio') ? numbers('diskio') : []
  const hasDiskIo = diskio.length >= 2 && diskio.every(Number.isFinite)
  const diskReadTotal = hasDiskIo ? diskio[0] : undefined
  const diskWriteTotal = hasDiskIo ? diskio[1] : undefined
  const [cores] = numbers('cores')
  const cpu = numbers('cpu')
  const cpupct = fields.has('cpupct') ? Number(fields.get('cpupct')) : NaN
  const [up] = numbers('up')
  const hasLinuxCpu = cpu.length >= 5 && cpu.every(Number.isFinite)
  if (!mem || !disk || !cores || (!hasLinuxCpu && !Number.isFinite(cpupct)) || ![available, used, rx, tx, up].every(Number.isFinite)) {
    throw new Error('未取得有效的系统监控数据')
  }
  const idle = hasLinuxCpu ? cpu[3] + cpu[4] : 0
  const total = hasLinuxCpu ? cpu.reduce((a, b) => a + b, 0) : 0
  const elapsed = previous && time > previous.time ? (time - previous.time) / 1000 : 0
  const old = previous && previous.total < total ? previous : undefined
  let busy = hasLinuxCpu
    ? 1 - (idle - (old?.idle ?? 0)) / Math.max(1, total - (old?.total ?? 0))
    : clamp((100 - cpupct) / 100, 0, 1)
  const [q,p,usage]=numbers('cgcpu')
  const fraction=q/p
  const limited=hasLinuxCpu&&[q,p,usage].every(Number.isSafeInteger)&&q>0&&p>0&&usage>=0&&fraction<=cores
  const scoped=limited&&elapsed>0&&previous?.cgLimit===fraction&&previous.cgUsage!==undefined&&usage>=previous.cgUsage
  if(scoped)busy=(usage-previous!.cgUsage!)/(elapsed*1e6*fraction)
  const prevDr = previous?.diskReadTotal
  const prevDw = previous?.diskWriteTotal
  const ifaceNames = Object.keys(rawIfaces)
  const interfaces = ifaceNames.length
    ? Object.fromEntries(ifaceNames.map(name => {
        const cur = rawIfaces[name]
        const prev = previous?.ifaces?.[name]
        return [name, {
          rx: elapsed && prev ? Math.max(0, cur.rx - prev.rx) / elapsed : 0,
          tx: elapsed && prev ? Math.max(0, cur.tx - prev.tx) / elapsed : 0,
          rxTotal: cur.rx,
          txTotal: cur.tx,
        }]
      }))
    : undefined
  const sample: Metrics = {
    time, latency, cores:scoped?fraction:cores,...(scoped?{cpuScope:"cgroup" as const}:{}), cpu: clamp(busy * 100, 0, 100),
    memoryTotal: mem * 1024, memory: clamp(mem - available, 0, mem) * 1024,
    diskTotal: disk * 1024, disk: used * 1024, uptime: Math.floor(up),
    rx: elapsed && previous ? Math.max(0, rx - previous.rx) / elapsed : 0,
    tx: elapsed && previous ? Math.max(0, tx - previous.tx) / elapsed : 0,
    rxTotal: rx,
    txTotal: tx,
    ...(interfaces ? { interfaces } : {}),
    ...(hasDiskIo ? {
      diskRead: elapsed && prevDr !== undefined ? Math.max(0, diskReadTotal! - prevDr) / elapsed : 0,
      diskWrite: elapsed && prevDw !== undefined ? Math.max(0, diskWriteTotal! - prevDw) / elapsed : 0,
      diskReadTotal,
      diskWriteTotal,
    } : {}),
    os: fields.get('os')?.replace(/^["']|["']$/g, '') || 'Linux',
    kernel: fields.get('kernel') || '—', load: fields.get('load') || '—',
    ...(disks.length ? { disks } : {}),
    ...(topMemory.length ? { topMemory } : {}),
  }
  return { sample, counters: { time, idle, total, ...(limited?{cgUsage:usage,cgLimit:fraction}:{}), rx, tx, ...(hasDiskIo ? { diskReadTotal, diskWriteTotal } : {}), ...(ifaceNames.length ? { ifaces: rawIfaces } : {}) } }
}
