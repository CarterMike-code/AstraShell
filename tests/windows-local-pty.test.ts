import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,writeFile,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {LocalShellManager} from '../electron/local-shell.ts'

test('#3 Windows system PTY resizes, edits arrows, completes in cwd and interrupts a foreground job', {timeout:35000,skip:process.platform!=='win32'},async t=>{
  const base=await mkdtemp(join(tmpdir(),'as-pty-'))
  await mkdir(join(base,'sub'))
  await writeFile(join(base,'sub','uniquefile.txt'),'COMPLETION_OK')
  let out='',reason=''
  const manager=new LocalShellManager(e=>{
    if(e.kind==='output'){
      out+=Buffer.from(e.data).toString('utf8')
      manager.ack?.(e.sessionId,e.data.byteLength)
    }
    if(e.kind==='closed')reason=e.reason
  },base)
  t.after(async()=>{manager.closeAll();await delay(250);await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:300})})
  // oxlint-disable-next-line no-control-regex -- Strip OSC and CSI sequences before checking the Windows prompt.
  const plain=()=>out.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g,'').replace(/\x1b\[[\d;:?]*[ -/]*[@-~]/g,'')
  const until=async(pattern:RegExp,ms=3500)=>{
    const start=Date.now()
    while(!pattern.test(plain())&&!reason&&Date.now()-start<ms)await delay(30)
    assert.match(plain(),pattern,reason+' '+JSON.stringify(out.slice(-420)))
  }
  const send=(s:string)=>manager.write('test',s)
  assert.throws(()=>manager.open('test','unknown-shell'))
  manager.open('test','powershell',{cols:94,rows:27})
  await until(/PS .*?>/,12000)
  const dimensions="'SIZE' + $Host.UI.RawUI.WindowSize.Width + 'x' + $Host.UI.RawUI.WindowSize.Height\r"
  send(dimensions)
  await until(/SIZE94x27/)
  manager.resize('test',{cols:108,rows:36})
  await delay(130)
  send(dimensions)
  await until(/SIZE108x36/)
  send("Set-Location sub\r")
  await until(/sub>/)
  send("Get-Content uniqu\t")
  await delay(300)
  send("\r")
  await until(/COMPLETION_OK/)
  send("'ARROW' + 'A'\x1b[DB\r")
  await until(/ARROWAB/)
  send("'WORK' + 'ING'; Start-Sleep -Seconds 12\r")
  await until(/WORKING/)
  send('\x03')
  await delay(200)
  send("'RE' + 'ADY'\r")
  await until(/READY/,3000)
  send('exit\r')
  for(let i=0;i<100&&!reason;i++)await delay(30)
  assert.ok(reason)
})
