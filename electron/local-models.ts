const endpoints=[
  ['Ollama',11434],['LM Studio',1234],['vLLM',8000],['llama.cpp',8080],
] as const
// Only an explicit click may invoke this. No credentials, redirects, local
// network ranges, environment proxy or saved gateway URLs participate.
export async function discoverModels(request:typeof fetch=fetch){
  return (await Promise.all(endpoints.map(async([name,port])=>{
    const baseUrl='http://127.0.0.1:'+port+'/v1'
    try{
      const response=await request(baseUrl+'/models',{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(1900)})
      if(!response.ok||!response.body){await response.body?.cancel();return []}
      const reader=response.body.getReader()
      const parts:Uint8Array[]=[]
      let n=0
      for(;;){
        const {value,done}=await reader.read()
        if(done)break
        if((n+=value.byteLength)>256*1024){await reader.cancel();return []}
        parts.push(value)
      }
      const data=JSON.parse(Buffer.concat(parts).toString('utf8')).data
      if(!Array.isArray(data))return []
      const models=[...new Set<string>(data.map(v=>v?.id).filter(x=>typeof x==='string'&&/^[\w./:@+-]{1,180}$/.test(x)))].slice(0,100)
      return models.length?[{name,baseUrl,models}]:[]
    }catch{return []}
  }))).flat()
}
