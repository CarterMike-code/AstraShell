#!/usr/bin/env node
/**
 * AstraShell MCP Server (stdio JSON-RPC 2.0, zero external dependencies).
 *
 * Works with Claude Desktop, Cursor, Codex, Antigravity, Cline, and any MCP client.
 * Auto-discovers AstraShell's local control endpoint and Bearer token from:
 *   1. ASTRASHELL_API_URL & ASTRASHELL_API_TOKEN env vars
 *   2. ASTRASHELL_CONFIG path env var
 *   3. OS default Electron userData/ai-bridge.json
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import readline from 'node:readline'

function candidateConfigs() {
  const list = []
  if (process.env.ASTRASHELL_CONFIG) return [process.env.ASTRASHELL_CONFIG]
  const home = homedir()
  if (process.platform === 'win32' && process.env.APPDATA) {
    list.push(join(process.env.APPDATA, 'AstraShell', 'ai-bridge.json'))
    list.push(join(process.env.APPDATA, 'astrashell', 'ai-bridge.json'))
  } else if (process.platform === 'darwin') {
    list.push(join(home, 'Library', 'Application Support', 'AstraShell', 'ai-bridge.json'))
    list.push(join(home, 'Library', 'Application Support', 'astrashell', 'ai-bridge.json'))
  } else {
    const xdg = process.env.XDG_CONFIG_HOME || join(home, '.config')
    list.push(join(xdg, 'AstraShell', 'ai-bridge.json'))
    list.push(join(xdg, 'astrashell', 'ai-bridge.json'))
  }
  return list
}

function loadConnection() {
  const url = process.env.ASTRASHELL_API_URL?.trim()
  const token = process.env.ASTRASHELL_API_TOKEN?.trim()
  // Credentials and endpoint must come from the same source.
  if(url || token) {
    if(!url || !token)throw new Error('请同时设置接口和令牌')
    return {url:url.replace(/\/$/,''),token}
  }
  for (const file of candidateConfigs()) {
    if (!existsSync(file)) continue
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if(parsed.enabled===false || parsed.running===false || typeof parsed.endpoint!=='string'||typeof parsed.token!=='string')break
    return {url:parsed.endpoint.replace(/\/$/,''),token:parsed.token}
  }
  throw new Error('请先在 AstraShell 启用本机 MCP 服务。')
}

let detectedClientName = ''

// Deliberately forward the entire protocol. Tools, versions and policy live in the app.
async function forward(line) {
  let msg
  try { msg = JSON.parse(line) } catch {
    return {jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}}
  }
  if (msg?.method === 'initialize' && typeof msg?.params?.clientInfo?.name === 'string') {
    // oxlint-disable-next-line no-control-regex -- Strip control bytes before forwarding client name header.
    const clean = msg.params.clientInfo.name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 48)
    if (clean) detectedClientName = clean
  }
  try {
    const {url,token}=loadConnection()
    if(!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(url) || !token) throw new Error()
    const headers = {'Content-Type':'application/json',Accept:'application/json, text/event-stream',Authorization:'Bearer '+token}
    if (detectedClientName) headers['X-MCP-Client'] = detectedClientName
    const response=await fetch(url+'/mcp',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(300000),
      headers,
      body:line,
    })
    if(response.status===202)return
    if(!response.ok) throw new Error()
    return await response.json()
  } catch {
    if(msg?.id===undefined)return
    return {jsonrpc:'2.0',id:msg.id,error:{code:-32000,message:'无法连接 AstraShell，请检查本机 MCP 服务、端口及令牌。'}}
  }
}
const input=readline.createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false})
for await (const line of input) {
  if(!line.trim())continue
  const reply=await forward(line)
  if(reply)process.stdout.write(JSON.stringify(reply)+'\n')
}
