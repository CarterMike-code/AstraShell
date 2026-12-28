import { uiText } from './ui-text'
import {shQuote,validAddress} from './shared'
export const inspections={
  'Docker':"docker ps -a --no-trunc --format '{{.ID}}\\t{{.Names}}\\t{{.Image}}\\t{{.Status}}'",
  'Compose':'docker compose ls',
  'Cron':'crontab -l',
  '防火墙':"if command -v ufw >/dev/null; then ufw status numbered; elif command -v firewall-cmd >/dev/null; then firewall-cmd --list-all; elif command -v nft >/dev/null; then nft list ruleset; else iptables -L -n; fi",
  '用户':"awk -F: '{print $1, $3, $4, $6, $7}' /etc/passwd",
  '软件包':"if command -v dpkg-query >/dev/null; then dpkg-query -W; elif command -v apk >/dev/null; then apk info -v; else rpm -qa; fi",
  '进程树':"ps -eo pid=,ppid=,user=,stat=,comm= --forest",
  '活跃连接':'ss -antup || netstat -ant',
  '路由与邻居':'ip route show && ip neigh show',
}
export type Inspection=keyof typeof inspections
export function dockerRows(data:string){
  return data.split(/\r?\n/).map(row=>row.split('\t')).filter(row=>row.length===4&&/^[a-f0-9]{64}$/.test(row[0]))
}
export function containerAction(id:string,action:string){
  if(!/^[a-f0-9]{64}$/.test(id)||!['start','stop','restart','logs'].includes(action))throw Error(uiText('ops.invalidContainerAction'))
  return action==='logs'?'docker logs --tail 120 '+id:'docker '+action+' '+id
}
export function processFiles(pid:string){
  if(!/^[1-9]\d{0,8}$/.test(pid))throw Error(uiText('ops.enterAValidProcessId'))
  return 'lsof -nP -p '+pid
}

export function changeCommand(action:string,a:string,b='',sshPort=22){
  const bad=()=>{throw Error(uiText('ops.checkParametersCommandFragmentsSystemAccountsAnd'))}
  // oxlint-disable-next-line no-control-regex -- Reject hidden controls in both command arguments.
  if(!a||a.length>512||/[\x00-\x1f\x7f\u202a-\u202e]/.test(a+b))return bad()
  const compose=new Map([['查看服务','ps'],['查看日志','logs --tail 120 --no-color'],['启动','start'],['停止','stop'],['重启','restart']])
  const cmd=compose.get(action)
  if(cmd){
    if(!/^\/[\w./ -]+$/.test(a)||a.split('/').includes('..'))return bad()
    return {command:'cd '+shQuote(a)+' && docker compose '+cmd,write:!cmd.startsWith('logs')&&cmd!=='ps'}
  }
  if(action==='调整优先级'&&/^[1-9]\d{0,8}$/.test(a)&&Number(a)>1&&/^(?:[0-9]|1[0-9])$/.test(b))
    return {command:'renice -n '+b+' -p '+a,write:true}
  if(action==='MTR 报告'&&validAddress(a)&&/^[a-z\d:][a-z\d.:-]*$/i.test(a))
    return {command:'mtr --report --no-dns --report-cycles 5 '+a,write:false}
  if(action==='新建无登录用户'&&/^[a-z_][a-z0-9_-]{0,30}$/.test(a)&&!['root','admin','daemon','nobody'].includes(a))
    return {command:'useradd --no-create-home --shell /usr/sbin/nologin '+a,write:true}
  if((action==='安装软件包'||action==='预览安装')&&/^[a-z0-9][a-z0-9.+-]{0,62}[a-z0-9]$/.test(a)){
    const write=action==='安装软件包'
    return {command:'apt-get '+(write?'-y':'--simulate')+' --no-remove install '+a,write}
  }
  if((action==='UFW 允许来源'||action==='UFW 撤销允许')&&a.split('.').length===4&&a.split('.').every(x=>/^(?:0|[1-9]\d{0,2})$/.test(x)&&Number(x)<256)&&Number(a.split('.')[0])>0&&Number(a.split('.')[0])<224&&/^[1-9]\d{0,4}$/.test(b)&&Number(b)<=65535&&![22,sshPort].includes(Number(b)))
    return {command:'ufw '+(action==='UFW 撤销允许'?'delete ':'')+'allow proto tcp from '+a+' to any port '+b,write:true}
  return bad()
}
