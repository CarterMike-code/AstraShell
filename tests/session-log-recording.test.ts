import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {LogFilter,LogCache,LogEncoder,filteredLog} from '../src/core/session-log.ts'
import {SessionLogs} from '../electron/session-log.ts'

test('recording filters across every possible split, ANSI, control strings, private keys and incomplete tails',()=>{
  const data='公开\r\n\x1b[31mhealthy\x1b[0m\npas\x1b[31msword=hush\nAuthorization: Basic hush\npassword:\nhush\n-----BEGIN OPENSSH PRIVATE KEY-----\nhush\n-----END OPENSSH PRIVATE KEY-----\n\x1b]52;c;hush\x07\nabc-sample-id\nhush'
  for(let i=0;i<=data.length;i++){
    const f=new LogFilter(()=>'abc-sample-id')
    let result=''
    const line=(plain:string,ansi:string)=>{result+=plain+ansi}
    f.feed(data.slice(0,i),line); f.feed(data.slice(i),line)
    assert.doesNotMatch(result,/hush|sample-id|PRIVATE|52;c/)
    // oxlint-disable-next-line no-control-regex -- Verify that the recorded ANSI color and reset bytes survive filtering.
    assert.match(result,/公开公开healthy\x1b\[31mhealthy\x1b\[0m/)
  }
  assert.equal(filteredLog('x'.repeat(100000)+'hush\nnext\n'),'[敏感输出已隐藏]\nnext\n')
})
test('in-memory logs stay bounded, HTML escapes markup and casts never go backwards',()=>{
  const log=new LogCache()
  for(let i=0;i<150000;i++)log.add('example line '+i+'\n')
  assert.ok(log.length<=2*1024*1024)
  assert.equal(log.text().length,log.length)
  assert.ok(log.text().endsWith('149999\n'))
  log.clear(); assert.equal(log.text(),'')
  const html=new LogEncoder('html')
  assert.match(html.header(80,20),/default-src 'none'/)
  assert.match(html.line('<img src=x>&',''),/&lt;img src=x&gt;&amp;/)
  const cast=new LogEncoder('cast',1000)
  assert.equal(JSON.parse(cast.header(90,42)).height,42)
  assert.deepEqual(JSON.parse(cast.line('a','a',1500)),[0.5,'o','a\r\n'])
  assert.deepEqual(JSON.parse(cast.line('b','b',900)),[0.5,'o','b\r\n'])
  assert.match(new LogEncoder('log').line('OK','',1000),/1970-01-01T00:00:01.000Z.*OK/)
})
test('disk stream keeps >2 MiB of complete PTY lines and never overwrites existing output or writes unflushed secrets',async()=>{
  const root=await mkdtemp(join(tmpdir(),'log-r4-'))
  const output=join(root,'test.cast')
  const existing=join(root,'existing.log')
  await writeFile(existing,'unchanged')
  const events:string[]=[]
  const logs=new SessionLogs(()=>'fake-ticket',(id,fail)=>events.push(id+String(fail)))
  const size={cols:120,rows:50}
  await assert.rejects(logs.start('s',existing,'log',size,()=>true))
  await assert.rejects(logs.start('s',output,'log',size,()=>false))
  assert.equal(await readFile(existing,'utf8'),'unchanged')
  await logs.start('s',output,'cast',size,()=>true)
  await assert.rejects(logs.start('s',output,'log',size,()=>true))
  for(const byte of Buffer.from('中英 test\npass\x1b[0mword=hidden\nfake-ticket\n'))logs.output('s',Uint8Array.of(byte))
  const batch=Buffer.from(('hello '.repeat(162)+'\n').repeat(32))
  for(let i=0;i<72;i++)logs.output('s',batch)
  logs.output('s',Buffer.from('secret tail'))
  await logs.closeAll()
  assert.deepEqual(events,['sfalse'])
  const raw=await readFile(output,'utf8')
  assert.ok(raw.length>2*1024*1024)
  assert.doesNotMatch(raw,/fake-ticket|hidden|secret tail/)
  const rows=raw.trim().split('\n').map(x=>JSON.parse(x))
  assert.equal(rows[0].version,2)
  assert.equal(rows[1][2],'中英 test\r\n')
  assert.equal(rows.length,72*32+4)
})

import {OutputRules} from '../src/core/output-rules.ts'
import {stripAnsi} from '../src/core/highlight.ts'
test('slow fragments match once without replaying bytes or inspecting OSC, DCS or alternate screens',()=>{
  let result=''
  const hits:string[]=[]
  const stream=new OutputRules(s=>result+=s,action=>hits.push(String(action)))
  stream.configure([{pattern:'signal',regex:false,exact:false,foreground:'#a12345',alert:true,action:'diagnose'}],'x')
  const skip='\x1b]52;c;signal\x07\x1bPsignal\x1b\\\x1b[?1049hsignal\x1b[?1049l'
  for(const c of skip){stream.push(c);stream.flush()}
  assert.equal(result,skip)
  assert.deepEqual(hits,[])
  result=''
  stream.push('sig');stream.flush()
  stream.push('\x1b[31mna');stream.flush()
  stream.push('l\n');stream.flush()
  assert.equal(stripAnsi(result),'signal\n')
  assert.deepEqual(hits,['diagnose'])
  assert.ok(result.includes('\x1b[38;2;161;35;69ml'))
})
test('bulk terminal rules preserve bytes and do not amplify dense matches',()=>{
  const result:string[]=[]
  let hits=0
  const stream=new OutputRules(s=>result.push(s),()=>hits++)
  stream.configure([{pattern:'^error [0-9]',exact:false,regex:true,foreground:'#ab3120',alert:true}],'x')
  const text='error 1 output here\n'.repeat(100000)
  stream.push(text)
  stream.flush()
  assert.equal(hits,1)
  assert.equal(stripAnsi(result.join(''))===text,true)
  assert.ok(result.join('').length<text.length*1.01)
})

import {compareText,mergeChanges} from '../src/core/compare.ts'
test('hunk merge preserves folded context, inserted and removed lines and original endings',()=>{
  const middle='fixed\r\n'.repeat(200)
  const left='before\n'+middle+'old\n'
  const right='after\r\n'+middle+'new'
  const diff=compareText(left,right)
  assert.equal(mergeChanges(left,diff,new Set([1])),'before\n'+middle+'new')
  assert.equal(mergeChanges(left,diff,new Set([0,1])),right)
  for(const [a,b] of [['','test\n'],['hello',''],['a\nb\n','b\nc\n']]){
    const d=compareText(a,b)
    assert.equal(mergeChanges(a,d,new Set([0,1])),b)
    assert.equal(mergeChanges(a,d,new Set()),a)
  }
})
