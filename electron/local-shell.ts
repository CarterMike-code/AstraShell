import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { windowsConsole, unixConsole } from './system-pty'
import type { DesktopEvent, Dimensions, LocalShellOption } from '../src/core/types'

interface ActiveLocalShell {
  proc: ChildProcessWithoutNullStreams
  framed: boolean
  unacked: number
}

function dimensions(size?: Dimensions) {
  const clamp = (n: number | undefined, fallback:number, max:number) =>
    Number.isSafeInteger(n) ? Math.min(max,Math.max(2,n!)) : fallback
  return {cols:clamp(size?.cols,80,1000),rows:clamp(size?.rows,24,600)}
}

export function detectLocalShells(platform = process.platform, env = process.env): LocalShellOption[] {
  const out: LocalShellOption[] = []
  if (platform === 'win32') {
    const sysRoot = env.SystemRoot || 'C:\\Windows'
    const sys32 = join(sysRoot, 'System32')
    const ps = join(sys32, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    if (existsSync(ps)) out.push({ id: 'powershell', name: 'PowerShell', command: ps })
    const cmd = join(sys32, 'cmd.exe')
    if (existsSync(cmd)) out.push({ id: 'cmd', name: '命令提示符 (CMD)', command: cmd })
    const wsl = join(sys32, 'wsl.exe')
    if (existsSync(wsl)) out.push({ id: 'wsl', name: 'WSL Linux', command: wsl })
    const programFiles = env.ProgramFiles || 'C:\\Program Files'
    const drive = env.SystemDrive || 'C:'
    const optional = [
      ['pwsh','PowerShell 7',join(programFiles,'PowerShell','7','pwsh.exe')],
      ['git-bash','Git Bash',join(programFiles,'Git','bin','bash.exe')],
      ['msys','MSYS2',join(drive+'\\','msys64','usr','bin','bash.exe')],
      ['cygwin','Cygwin',join(drive+'\\','cygwin64','bin','bash.exe')],
      ['nu','Nushell',join(programFiles,'nu','bin','nu.exe')],
    ]
    for (const [id,name,command] of optional) if (existsSync(command)) out.push({id,name,command})
    return out
  }
  const candidates: Array<[string, string, string]> = [
    ...(env.SHELL ? [['default', env.SHELL.split('/').pop() || 'Shell', env.SHELL] as [string, string, string]] : []),
    ['zsh', 'Zsh', '/bin/zsh'],
    ['bash', 'Bash', '/bin/bash'],
    ['sh', 'SH', '/bin/sh'],
  ]
  const seen = new Set<string>()
  for (const [id, name, command] of candidates) {
    if (!isAbsolute(command) || !/^[\w./+-]+$/.test(command) || seen.has(command) || !existsSync(command)) continue
    seen.add(command)
    out.push({ id, name, command })
  }
  return out
}

export class LocalShellManager {
  get size(){return this.shells.size}
  has(id:string){return this.shells.has(id)}
  private shells = new Map<string, ActiveLocalShell>()

  constructor(private emit: (event: DesktopEvent) => void, private cwd: string) {}

  private distros = new Set<string>()

  async list(): Promise<LocalShellOption[]> {
    const shells = detectLocalShells()
    const wsl = shells.find(s=>s.id==='wsl')
    if (wsl) {
      const names = await new Promise<string[]>(resolve=>execFile(wsl.command,['--list','--quiet'],{
        windowsHide:true,timeout:3000,encoding:'buffer',maxBuffer:65536,
      },(err,out)=>resolve(err?[]:out.toString('utf16le').replace(/^\uFEFF/,'').split(/\r?\n/).map(n=>n.trim()).filter(n=>/^[\w.-]{1,100}$/.test(n)))))
      this.distros = new Set(names)
      for (const name of this.distros) shells.push({id:'wsl:'+name,name:'WSL · '+name,command:wsl.command})
    }
    return shells
  }

  open(sessionId: string, shellId: string, size?:Dimensions) {
    if (typeof sessionId!=='string' || !sessionId || sessionId.length>128 || typeof shellId!=='string') throw new Error('本地会话参数无效')
    if (this.shells.has(sessionId)) throw new Error('本地终端会话已存在')
    const distro=shellId.startsWith('wsl:') && this.distros.has(shellId.slice(4)) ? shellId.slice(4) : ''
    const options = detectLocalShells()
    const chosen = options.find(o => o.id === (distro?'wsl':shellId))
    if (!chosen) throw new Error('未找到指定的本机终端程序')
    const {cols,rows}=dimensions(size)
    const env:NodeJS.ProcessEnv = {...process.env,TERM:'xterm-256color',TERM_PROGRAM:'AstraShell'}
    for (const key of Object.keys(env)) {
      if (/^(?:ASTRA|ELECTRON_|NODE_OPTIONS$|NODE_EXTRA_CA_CERTS$|OPENAI_API_KEY$|ANTHROPIC_API_KEY$|GEMINI_API_KEY$)/i.test(key)) delete env[key]
    }
    const opts = {cwd:this.cwd,windowsHide:true,env}
    let proc:ChildProcessWithoutNullStreams
    let framed=true
    if (process.platform === 'win32') {
      const system=options.find(o=>o.id==='powershell')
      if (!system) throw new Error('需要 Windows PowerShell 与系统控制台组件')
      const args:Record<string,string>={
        powershell:'-NoLogo -NoProfile -NoExit -Command "if (Get-Module PSReadLine) { Set-PSReadLineOption -HistorySaveStyle SaveNothing }"',
        pwsh:'-NoLogo -NoProfile -NoExit -Command "if (Get-Module PSReadLine) { Set-PSReadLineOption -HistorySaveStyle SaveNothing }"',
        cmd:'/D /K chcp 65001>nul',
        wsl:distro?'--distribution '+distro:'',
        'git-bash':'--login -i',msys:'--login -i',cygwin:'--login -i',
      }
      Object.assign(env,{ASTRA_PTY_COMMAND:chosen.command,ASTRA_PTY_ARGS:args[chosen.id]??'',ASTRA_PTY_COLS:String(cols),ASTRA_PTY_ROWS:String(rows)})
      proc=spawn(system.command,['-NoLogo','-NoProfile','-NonInteractive','-Command',windowsConsole],opts)
    } else if (existsSync('/usr/bin/python3')) {
      proc=spawn('/usr/bin/python3',['-I','-S','-c',unixConsole,String(cols),String(rows),chosen.command],opts)
    } else {
      framed=false
      if (!existsSync('/usr/bin/script')) throw new Error('本地 PTY 需要系统 Python 3 或 script')
      const args=process.platform==='darwin'?['-q','/dev/null',chosen.command,'-i']:['-q','-c',chosen.command+' -i','/dev/null']
      proc=spawn('/usr/bin/script',args,opts)
    }

    const entry:ActiveLocalShell={proc,framed,unacked:0}
    this.shells.set(sessionId,entry)
    const close=(reason:string)=>{
      if (this.shells.get(sessionId)!==entry) return
      this.shells.delete(sessionId)
      this.emit({kind:'closed',sessionId,reason})
    }
    const output=(data:Buffer)=>{
      if (this.shells.get(sessionId)!==entry) return
      entry.unacked+=data.byteLength
      if (entry.unacked>512*1024) { proc.stdout.pause();proc.stderr.pause() }
      this.emit({kind:'output',sessionId,data:new Uint8Array(data)})
    }
    if (!framed) output(Buffer.from('系统未安装 Python 3，当前终端无法动态调整尺寸。\r\n'))
    proc.stdin.on('error',()=>{})
    proc.stdout.on('data',output)
    proc.stderr.on('data',output)
    proc.once('error',err=>close('本地终端启动失败：'+err.message))
    proc.once('close',code=>close(code===71?'控制台宿主签名验证失败，已停止启动':'本地终端已退出（代码 '+(code??0)+'）'))
  }
  ack(sessionId:string,bytes:number) {
    const entry=this.shells.get(sessionId)
    if (!entry || !Number.isSafeInteger(bytes) || bytes<=0) return
    entry.unacked=Math.max(0,entry.unacked-bytes)
    if (entry.unacked<128*1024) {entry.proc.stdout.resume(); entry.proc.stderr.resume()}
  }
  write(sessionId:string,data:string) {
    const entry=this.shells.get(sessionId)
    if (!entry || !entry.proc.stdin.writable || typeof data!=='string' || !data || data.length>1048576) return
    const bytes=Buffer.from(data)
    if (!entry.framed) {entry.proc.stdin.write(bytes);return}
    const size=Buffer.alloc(4)
    size.writeInt32LE(bytes.length)
    entry.proc.stdin.write(Buffer.concat([size,bytes]))
  }
  resize(sessionId:string,size:Dimensions) {
    const entry=this.shells.get(sessionId)
    if (!entry?.framed || !entry.proc.stdin.writable) return
    const {cols,rows}=dimensions(size)
    const frame=Buffer.alloc(8)
    frame.writeInt32LE(-1)
    frame.writeUInt16LE(cols,4)
    frame.writeUInt16LE(rows,6)
    entry.proc.stdin.write(frame)
  }

  close(sessionId: string) {
    const entry = this.shells.get(sessionId)
    if (!entry) return
    this.shells.delete(sessionId)
    entry.proc.stdout.resume()
    entry.proc.stderr.resume()
    entry.proc.stdin.end()
    const timer=setTimeout(()=>{ if (entry.proc.exitCode===null) entry.proc.kill() },3000)
    timer.unref()
    entry.proc.once('close',()=>clearTimeout(timer))
  }

  closeAll() {
    // oxlint-disable-next-line unicorn/no-useless-spread -- Snapshot IDs before close mutates the map and can trigger reentrant cleanup.
    for (const id of [...this.shells.keys()]) this.close(id)
  }
}
