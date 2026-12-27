import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LlmService } from '../electron/llm-service.ts'

// Deliberately disposable test codec. The hidden Electron test verifies the OS backend separately.
const codec={available:()=>true,encrypt:(s:string)=>Buffer.from(s).toString('base64'),decrypt:(s:string)=>Buffer.from(s,'base64').toString('utf8')}
const token=()=>randomBytes(24).toString('base64url')
async function fixture(t:TestContext) {
  const dir=await mkdtemp(join(tmpdir(),'as-provider-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return join(dir,'llm-secrets.json')
}
async function endpoint(t:TestContext,secret:string) {
  let count=0,authorized=0
  const server=createServer((req,res)=>{
    count++
    if(req.headers.authorization==='Bearer '+secret)authorized++
    res.setHeader('Content-Type','application/json')
    res.end(JSON.stringify(req.method==='GET'?{data:[{id:'test-model'}]}:{choices:[{message:{role:'assistant',content:'ok'}}]}))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.closeAllConnections();server.close()})
  const address=server.address()
  assert.ok(address && typeof address!=='string')
  const provider={id:'fixture',name:'Fixture',protocol:'openai-chat' as const,baseUrl:'http://127.0.0.1:'+address.port+'/v1',models:['test-model']}
  return {provider,count:()=>count,authorized:()=>authorized}
}
test('a provider key works on its saved endpoint, is never forwarded to an edited port or base path and survives restart',async t=>{
  const path=await fixture(t)
  const key=token()
  const a=await endpoint(t,key),b=await endpoint(t,key)
  const llm=new LlmService(path,codec)
  await llm.setKey(a.provider.id,key,a.provider.baseUrl+'/')
  const next=new LlmService(path,codec)
  assert.ok(!(await readFile(path,'utf8')).includes(key))
  assert.deepEqual(await next.fetchModels(a.provider),['test-model'])
  const req={provider:a.provider,model:'test-model',messages:[{role:'user' as const,content:'test'}]}
  assert.equal((await next.complete(req,'one')).content,'ok')
  assert.equal(a.authorized(),2)
  await assert.rejects(next.fetchModels(b.provider),/地址/)
  await assert.rejects(next.complete({...req,provider:b.provider},'two'),/地址/)
  await assert.rejects(next.fetchModels({...a.provider,baseUrl:a.provider.baseUrl+'/other'}),/地址/)
  assert.equal(b.count(),0)
  assert.equal(a.count(),2)
  await next.fetchModels(b.provider,token())
  assert.equal(b.authorized(),0)
  await next.removeKey(a.provider.id)
  assert.equal((await next.hasKeys([a.provider.id]))[a.provider.id],false)
})
test('legacy model keys require explicit endpoint approval and are migrated using the provided cipher',async t=>{
  const path=await fixture(t)
  const key=token()
  const a=await endpoint(t,key)
  await writeFile(path,JSON.stringify({encrypted:false,keys:{fixture:key}}))
  const denied=new LlmService(path,codec,async()=>false)
  await assert.rejects(denied.fetchModels(a.provider),/确认|授权|取消/)
  assert.equal(a.count(),0)
  assert.ok(!(await readFile(path,'utf8')).includes(key))
  let asked=0
  const accepted=new LlmService(path,codec,async(_,target)=>{asked++;return target===a.provider.baseUrl})
  await accepted.fetchModels(a.provider)
  await new LlmService(path,codec).fetchModels(a.provider)
  assert.equal(asked,1)
  assert.equal(a.authorized(),2)
})
test('provider storage preserves unrecognized files and concurrent updates',async t=>{
  const path=await fixture(t)
  const baseUrl='http://127.0.0.1:1234/v1'
  const service=new LlmService(path,codec)
  const ids=['aa','bb','cc','dd']
  await Promise.all(ids.map(id=>service.setKey(id,token(),baseUrl)))
  const next=new LlmService(path,codec)
  assert.ok(Object.values(await next.hasKeys(ids)).every(Boolean))
  await writeFile(path,'invalid')
  await assert.rejects(new LlmService(path,codec).setKey('aa',token(),baseUrl),/凭据|存储|读取/)
  assert.equal(await readFile(path,'utf8'),'invalid')
})
