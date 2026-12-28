import {execFile} from 'node:child_process'
import {join} from 'node:path'
export function systemFonts(){
  const windows=process.platform==='win32'
  const file=windows?join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'):'/usr/bin/fc-list'
  const args=windows?['-NoProfile','-NonInteractive','-Command',
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families | ForEach-Object {$_.Name}']:['--format=%{family}\n']
  return new Promise<string[]>(resolve=>execFile(file,args,{windowsHide:true,timeout:8000,maxBuffer:2**20},(err,stdout)=>{
    // oxlint-disable-next-line no-control-regex -- Reject control characters in system font names.
    resolve(err?[]:[...new Set(stdout.split(/[,\n\r]/).map(s=>s.trim()).filter(s=>s&&s.length<=80&&!/["\\\x00-\x1f]/.test(s)))].sort().slice(0,3000))
  }))
}
