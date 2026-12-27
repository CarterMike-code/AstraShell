import { CredentialStore, type SecretCipher } from './credential-store'
import { completeLlm, fetchAvailableModels } from '../src/core/llm-protocol'
import { validBaseUrl, validProviderId, type LlmCompletionRequest, type LlmProviderConfig } from '../src/core/llm-types'

const keyPrefix='astrashell:provider:v2:'
function normalizeUrl(url:string){
  if(!validBaseUrl(url))throw new Error('API 地址无效')
  return new URL(url.trim()).href.replace(/\/+$/,'')
}
export class LlmService {
  private store:CredentialStore
  private pending=new Map<string,AbortController>()
  constructor(file:string,cipher:SecretCipher,private approveLegacy?:(id:string,url:string,signal?:AbortSignal)=>Promise<boolean>){
    this.store=new CredentialStore(file,cipher,'keys')
  }
  async hasKeys(ids:string[]){
    const result:Record<string,boolean>=Object.create(null)
    for(const id of ids)if(validProviderId(id))result[id]=await this.store.has(id)
    return result
  }
  async setKey(id:string,apiKey:string,baseUrl:string){
    if(!validProviderId(id))throw new Error('Provider ID 格式无效')
    const key=apiKey.trim()
    if(!key){await this.store.remove(id);return false}
    await this.store.set(id,keyPrefix+JSON.stringify({url:normalizeUrl(baseUrl),key}))
    return true
  }
  removeKey(id:string){return this.store.remove(id)}
  private async keyFor(provider:{id:string;baseUrl:string},inline?:string,signal?:AbortSignal){
    const url=normalizeUrl(provider.baseUrl)
    if(inline?.trim())return inline.trim()
    const raw=await this.store.get(provider.id)
    if(!raw)return ''
    if(!raw.startsWith(keyPrefix)){
      if(!await this.approveLegacy?.(provider.id,url,signal))throw new Error('已取消旧版密钥授权')
      signal?.throwIfAborted()
      await this.store.set(provider.id,keyPrefix+JSON.stringify({url,key:raw}),raw)
      return raw
    }
    const saved=JSON.parse(raw.slice(keyPrefix.length))
    if(saved.url!==url||typeof saved.key!=='string')throw new Error('服务地址已变更，请重新填写密钥')
    return saved.key as string
  }

  async fetchModels(provider: Pick<LlmProviderConfig, 'id' | 'protocol' | 'baseUrl'>, inlineKey?: string) {
    if (!validBaseUrl(provider.baseUrl)) throw new Error('请填写有效的 HTTP/HTTPS API 地址')
    const key=await this.keyFor(provider,inlineKey)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20000)
    try {
      return await fetchAvailableModels(provider, key, fetch, controller.signal)
    } finally {
      clearTimeout(timer)
    }
  }

  cancel(requestId: string) {
    this.pending.get(requestId)?.abort()
  }

  cancelAll() {
    for (const controller of this.pending.values()) controller.abort()
  }

  async complete(req: LlmCompletionRequest, requestId: string, publish?: (text:string)=>void) {
    if (!validBaseUrl(req.provider.baseUrl)) throw new Error('API 地址无效')
    if (!requestId || this.pending.has(requestId)) throw new Error('无效或重复的模型请求')
    const controller = new AbortController()
    this.pending.set(requestId, controller)
    const timer = setTimeout(() => controller.abort(new Error('模型请求超时（5 分钟），请尝试降低思考强度或缩短问题。')), 300000)
    try {
      const key=await this.keyFor(req.provider,req.apiKey,controller.signal)
      controller.signal.throwIfAborted()
      return await completeLlm({ ...req, apiKey: key }, fetch, controller.signal, publish)
    } finally {
      this.pending.delete(requestId)
      clearTimeout(timer)
    }
  }
}
