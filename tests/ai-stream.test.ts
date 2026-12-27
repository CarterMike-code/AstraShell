import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {completeLlm} from '../src/core/llm-protocol.ts'
import type {LlmProtocol} from '../src/core/llm-types.ts'
import {streamPreview} from '../src/core/ai-stream.ts'

const req = (protocol:LlmProtocol, baseUrl='http://127.0.0.1/v1') => ({
  provider:{id:'loopback', name:'Loopback', protocol, baseUrl, models:['mock']},model:'mock',
  messages:[{role:'user' as const, content:'status'}],
})
const frame = (obj:unknown) => 'data: '+JSON.stringify(obj)+'\r\n\r\n'
const chat = (delta:object) => ({choices:[{index:0,delta}]})
const responses = [
  {type:'reasoning', summary:[{text:'summary'}], encrypted_content:'opaque'},
  {type:'message',content:[{type:'output_text',text:'开始完成'}]},
  {type:'function_call', call_id:'a',name:'read_file',arguments:'{"path":"a"}'},
]
const cases: [LlmProtocol, object[], object[]][] = [
  ['openai-chat', [chat({content:'<thi'}),chat({content:'nk>summary</think>开始'})], [
    chat({content:'完成',tool_calls:[{index:0, id:'a', function:{name:'read_',arguments:'{"path"'}}]}),
    chat({tool_calls:[{index:0, function:{name:'file',arguments:':"a"}'}}]}),
    {choices:[{finish_reason:'tool_calls',delta:{}}]}, {choices:[],usage:{prompt_tokens:5,completion_tokens:9}},
  ]],
  ['openai-responses', [{type:'response.output_text.delta',delta:'开始'}], [
    {type:'response.output_text.delta',delta:'完成'},
    {type:'response.completed',response:{status:'completed',output:responses,usage:{input_tokens:5,output_tokens:9}}},
  ]],
  ['anthropic-messages', [
    {type:'message_start',message:{usage:{input_tokens:5}}},
    {type:'content_block_start',index:0,content_block:{type:'thinking',thinking:''}},
    {type:'content_block_delta',index:0,delta:{type:'thinking_delta',thinking:'summary'}},
    {type:'content_block_delta',index:0,delta:{type:'signature_delta',signature:'opaque'}},
    {type:'content_block_stop',index:0},
    {type:'content_block_start',index:1,content_block:{type:'text',text:''}},
    {type:'content_block_delta',index:1,delta:{type:'text_delta',text:'开始'}},
  ], [
    {type:'content_block_delta',index:1,delta:{type:'text_delta',text:'完成'}},
    {type:'content_block_stop',index:1},
    {type:'content_block_start',index:2,content_block:{type:'tool_use',id:'a',name:'read_file',input:{}}},
    {type:'content_block_delta',index:2,delta:{type:'input_json_delta',partial_json:'{"path":'}},
    {type:'content_block_delta',index:2,delta:{type:'input_json_delta',partial_json:'"a"}'}},
    {type:'content_block_stop',index:2},
    {type:'message_delta',delta:{stop_reason:'tool_use'},usage:{output_tokens:9}},
    {type:'message_stop'},
  ]],
  ['google-gemini',[{candidates:[{content:{parts:[{thought:true,text:'summary'},{text:'开始'}]}}]}],[
    {candidates:[{content:{parts:[{text:'完成'},{functionCall:{id:'a',name:'read_file',args:{path:'a'}},thoughtSignature:'opaque'}]},finishReason:'STOP'}],usageMetadata:{promptTokenCount:5,candidatesTokenCount:9}},
  ]],
]

for(const [protocol, first, rest] of cases)test('stream '+protocol+' publishes before EOF, preserves signed continuation, tools and usage',async()=>{
  const published:string[]=[]
  const encoder = new TextEncoder()
  let push!:ReadableStreamDefaultController<Uint8Array>
  const stream = new ReadableStream<Uint8Array>({start(controller){push=controller}})
  const fetcher:typeof fetch=async(url,init)=>{
    if(protocol==='google-gemini')assert.match(String(url),/:streamGenerateContent\?alt=sse/)
    else assert.equal(JSON.parse(String(init?.body)).stream,true)
    assert.equal(init?.redirect,'error')
    for(const byte of encoder.encode(': ping\r\n\r\n'+first.map(frame).join('')))push.enqueue(Uint8Array.of(byte))
    return new Response(stream,{headers:{'Content-Type':'text/event-stream; charset=utf-8'}})
  }
  const result=completeLlm(req(protocol),fetcher,undefined,text=>{
    published.push(text)
    if(published.length===1){
      assert.equal(text,'开始')
      push.enqueue(encoder.encode(rest.map(frame).join('')+'data: [DONE]\n\n'))
      push.close()
    }
  })
  const res=await result
  assert.equal(res.content,'开始完成')
  assert.equal(res.displayReasoning ?? res.reasoning,'summary')
  assert.equal(res.toolCalls.length,1)
  assert.equal(res.toolCalls[0].name,'read_file')
  assert.deepEqual(res.toolCalls[0].arguments,{path:'a'})
  assert.deepEqual(res.usage,{inputTokens:5,outputTokens:9})
  assert.deepEqual(published,['开始','开始完成'])
  if(protocol!=='openai-chat')assert.match(JSON.stringify(res.providerItems),/opaque/)
})

test('loopback HTTP stream yields early and cancels a pending response',async t=>{
  const server=createServer((_req,res)=>{
    res.writeHead(200,{'Content-Type':'text/event-stream'})
    res.write(frame(chat({content:'first'})))
  })
  server.listen(0,'127.0.0.1')
  t.after(()=>{server.closeAllConnections();server.close()})
  await once(server,'listening')
  const address=server.address()
  assert.ok(address && typeof address==='object')
  const start=performance.now()
  const ctl=new AbortController()
  const texts:string[]=[]
  await assert.rejects(completeLlm(req('openai-chat','http://127.0.0.1:'+address.port), fetch,
    AbortSignal.any([ctl.signal,AbortSignal.timeout(3000)]),text=>{
      texts.push(text)
      t.diagnostic('Loopback first visible response '+Math.round(performance.now()-start)+' ms')
      ctl.abort()
    }),{name:'AbortError'})
  assert.deepEqual(texts,['first'])
})

test('broken streams and truncated tools fail closed, errors never echo server data',async()=>{
  for(const value of [
    frame(chat({content:'partial'})),
    frame({error:{message:'never-print-this'}}),
    frame(chat({tool_calls:[{index:0,function:{name:'run_command',arguments:'{"command":'}}]}))+'data: [DONE]\n\n',
    'data: never-print-this\n\n',
    frame({choices:[{finish_reason:'length'}]}),
  ]){
    await assert.rejects(completeLlm(req('openai-chat'),async()=>new Response(value,{headers:{'content-type':'text/event-stream'}}),undefined,()=>{}),e=>{
      assert.doesNotMatch(String(e),/never-print-this/)
      return /模型流/.test(String(e))
    })
  }
})

test('stream and nonstream replies both protect echoed API keys and inline thoughts',async()=>{
  const apiKey='repeated-repeated-123456'
  for(let i=1;i<=apiKey.length;i++)assert.equal(streamPreview('h '+apiKey.slice(0,i),apiKey),'h ')
  assert.equal(streamPreview('ok<think>secret'),'ok')
  assert.equal(streamPreview('ok<thi'),'ok')
  assert.doesNotMatch(streamPreview('passphrase=private'),/private/)
  const previews:string[]=[]
  await assert.rejects(completeLlm({...req('openai-chat'),apiKey},async()=>new Response(
    frame(chat({content:apiKey.slice(0,8)}))+frame(chat({content:apiKey.slice(8)}))+'data: [DONE]\n\n',
    {headers:{'content-type':'text/event-stream'}}),undefined,text=>previews.push(text)),/凭据/)
  assert.deepEqual(previews,[])
  const fallback=await completeLlm(req('openai-chat'),async()=>Response.json({choices:[{message:{content:'ok'}}]}),undefined,()=>assert.fail('no fake typing'))
  assert.equal(fallback.content,'ok')
})
