
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,rm,writeFile,mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join,basename } from 'node:path'
import { parseSshConfig,scanKeyFiles,scanConfig,browserUrl,agentPath } from '../electron/local-ssh.ts'
import { importMetadata } from '../src/core/host-import.ts'
import { directoryFromOsc,terminalColors,systemFromSample } from '../src/core/terminal-options.ts'
import { defaultPreferences } from '../src/core/shared.ts'
import { Challenges } from '../electron/challenges.ts'
import { resumePaths,localFileName } from '../electron/transfers.ts'
import type { DesktopEvent,Host } from '../src/core/types.ts'
import { KnownHosts } from '../electron/known-hosts.ts'

test('OpenSSH import binds local key handles and loopback proxy metadata, never interprets shell directives',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'as-ssh-'))
  t.after(()=>rm(temp,{recursive:true,force:true}))
  const dir=join(temp,'.ssh')
  await mkdir(dir)
  const text=[
    'Include anything','Host *','  ForwardAgent yes','Host machine alias',' HostName lab.example','User ubuntu','Port=2202',
    ' IdentityFile "~/.ssh/id_ed25519"','ProxyCommand "C:/Program Files/Git/mingw64/bin/connect.exe" -S 127.0.0.1:10808 %h %p',
    'Match exec "ignored"','Port 44','Host unsafe','  ProxyCommand custom %h','IdentityFile ../outside','Host invalid','Port 99999',
  ].join('\r\n')
  await writeFile(join(dir,'config'),text)
  for(const name of ['id_rsa','id_dsa.pub','id_ed25519','id_ecdsa','known_hosts','prod.pem','notes','config.bak','authorized_keys','id_rsa.pub'])await writeFile(join(dir,name),'SYNTHETIC CONTENT')
  const keys=await scanKeyFiles(dir)
  assert.deepEqual(keys.map(k=>basename(k)).sort(),['id_ecdsa','id_ed25519','id_rsa','prod.pem'])
  const parsed=parseSshConfig(text)
  assert.equal(parsed.length,3)
  assert.equal(parsed[0].host.port,2202)
  assert.equal(parsed[0].host.address,'lab.example')
  assert.equal(parsed[0].host.user,'ubuntu')
  assert.equal(parsed[0].host.auth,'key')
  assert.equal(parsed[1].host.name,'alias')
  assert.deepEqual(parsed[1].host.proxy,{type:'socks5',address:'127.0.0.1',port:10808})
  assert.ok(parsed[2].warning)
  const rows=await scanConfig(temp,p=>({id:'opaque',name:basename(p)}))
  assert.equal(rows[0].key?.name,'id_ed25519')
  assert.equal(rows[2].key,undefined)
  assert.doesNotMatch(JSON.stringify(rows),/SYNTHETIC|ProxyCommand|outside|anything/)
})
test('external session imports extract only known fields for FinalShell JSON, CSV, Xshell and MobaXterm',()=>{
  const examples=[
    ['export.json','{"connections":[{"name":"Example","host":"demo.invalid","port":2222,"user_name":"ops","password":"private","apiKey":"private","proxy":{"password":"private"}}]}'],
    ['export.csv','name,host,port,username,password\n"example, one",demo.invalid,2222,ops,private'],
    ['host.xsh','[CONNECTION]\nHost=demo.invalid\nPort=2222\nProtocol=SSH\n[CONNECTION:AUTHENTICATION]\nUserName=ops\nPassword=private'],
    ['host.mxtsessions','[Bookmarks]\nExample=#109#0%demo.invalid%2222%ops%private'],
  ]
  for(const [name,text] of examples){
    const result=importMetadata(text,name)
    assert.equal(result.length,1)
    assert.equal(result[0].user,'ops')
    assert.equal(result[0].port,2222)
    assert.equal(result[0].address,'demo.invalid')
    assert.doesNotMatch(JSON.stringify(result),/private|password":|apiKey/)
  }
  assert.deepEqual(importMetadata('[{"host":"invalid name","port":99999}]','invalid.json'),[])
})
test('keyboard-interactive replies are single-use, scoped, cancellable, expire and reject unexpected answers',async()=>{
  const events:DesktopEvent[]=[]
  const challenge=new Challenges(e=>events.push(e),25)
  const data={type:'keyboard' as const,target:'local',title:'',instructions:'',prompts:[{prompt:'OTP',echo:false}]}
  const ctrl=new AbortController()
  const result=challenge.keyboard(data,ctrl.signal)
  const first=events[0]
  assert.ok(first.kind==='challenge')
  challenge.answer('wrong',['bogus'])
  challenge.answer(first.request.id,['one-time'])
  challenge.answer(first.request.id,['second'])
  assert.deepEqual(await result,['one-time'])
  assert.doesNotMatch(JSON.stringify(events),/one-time|second/)
  const pending=challenge.keyboard(data,ctrl.signal)
  ctrl.abort()
  await assert.rejects(pending,/取消/)
  await assert.rejects(challenge.keyboard(data,new AbortController().signal),/超时/)
  assert.equal(agentPath('win32'),'\\\\.\\pipe\\openssh-ssh-agent')
  assert.equal(agentPath('linux','/test.sock'),'/test.sock')
  const incorrect=challenge.keyboard(data,new AbortController().signal)
  const last=events.at(-1)!
  assert.ok(last.kind==='challenge')
  challenge.answer(last.request.id,['one','two'])
  await assert.rejects(incorrect)
})
test('fingerprint changes signal the risk view but cannot be accepted through it',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'as-trust-'))
  t.after(()=>rm(temp,{recursive:true,force:true}))
  const known=new KnownHosts(join(temp,'test.json'))
  const key=Buffer.from([0,0,0,3,97,98,99,1])
  await known.verify('localhost',key,async()=>true)
  const next=Buffer.concat([key,Buffer.from([2])])
  let mismatch=false
  await assert.rejects(known.verify('localhost',next,async()=>{throw new Error('should not prompt')},(actual,old)=>{
    assert.notEqual(actual.fingerprint,old.fingerprint);mismatch=true
  }),/指纹发生变化/)
  assert.ok(mismatch)
})
test('safe OSC 7 paths, browser-only links, appearance and transfer scratch namespace',()=>{
  assert.equal(directoryFromOsc('file://host/home/%E7%94%A8%E6%88%B7%20docs'),'/home/用户 docs')
  for(const value of ['file:///tmp/%00','file:///bad%','http://example.com/','file:///bad%0Aline','relative'])assert.equal(directoryFromOsc(value),undefined)
  assert.equal(browserUrl('https://example.com/doc'),'https://example.com/doc')
  for(const link of ['file:///temp','javascript:alert(1)','ssh://host','https://user:password@example.com','data:text/plain,test'])assert.throws(()=>browserUrl(link))
  assert.equal(terminalColors(defaultPreferences,false).foreground,'#1f1e1d')
  assert.notEqual(terminalColors(defaultPreferences,false).foreground,terminalColors(defaultPreferences,true).foreground)
  assert.equal(systemFromSample('Ubuntu 24.04'),'ubuntu')
  const host:Host={id:'h',user:'tester',address:'localhost',port:22,auth:'password',os:'linux',name:'test',group:'fixture'}
  const files=resumePaths('resume',host,'/tmp/远端文件','D:/source/test','up',123,4)
  assert.match(files.tmp,/^\/tmp\/\.astra-[0-9a-f]{32}\.part$/)
  assert.match(files.meta,/^resume[\\/][a-f0-9]{64}\.meta$/)
  assert.deepEqual(files,resumePaths('resume',host,'/tmp/远端文件','D:/source/test','up',123,4))
  assert.notDeepEqual(files,resumePaths('resume',host,'/tmp/远端文件','D:/source/test','up',123,5))
  assert.notDeepEqual(files,resumePaths('resume',{...host,port:2222},'/tmp/远端文件','D:/source/test','up',123,4))
  assert.throws(()=>localFileName('..'))
  assert.throws(()=>localFileName('con.txt'))
  assert.equal(localFileName('a\\b:c'),'a_b_c')
})
