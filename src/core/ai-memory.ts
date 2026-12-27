import { uiText } from './ui-text'
import { redactForChat } from './privacy'
import type { AgentToolDef } from './llm-types'
import { id } from './shared'

export type AiMemoryKind = 'user' | 'host' | 'software' | 'lesson'

export interface AiMemoryEntry {
  id: string
  scope?: string
  kind: AiMemoryKind
  text: string
  createdAt: number
  updatedAt: number
}

export const MEMORY_KINDS: { value: AiMemoryKind; label: string }[] = [
  { value: 'user', get label() { return uiText('memory.userPreferences') } },
  { value: 'host', get label() { return uiText('memory.hostPreferences') } },
  { value: 'software', get label() { return uiText('memory.appUsage') } },
  { value: 'lesson', get label() { return uiText('memory.troubleshootingNotes') } },
]

export const MAX_MEMORIES = 200
export const MAX_MEMORY_CHARS = 600
/** Characters of memory text injected into the system prompt. */
export const MEMORY_PROMPT_BUDGET = 3600

export const MEMORY_TOOLS: AgentToolDef[] = [
  {
    name: 'remember',
    description: '把值得长期记住的高价值信息写入内置助手的长期记忆（保存在本机，跨会话和重启保留）。仅用于：用户的长期偏好与规范、常用主机的架构/服务/关键路径、可复用的排查结论。遇到已有同类记忆时请传 id 更新合并，不要记录寒暄、闲聊、一次性查询流水、密码、私钥或令牌。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '一条独立、凝练的事实或偏好，例如「[洛杉矶] Nginx 配置位于 /etc/nginx/conf.d，改前先备份到 /root/backup」' },
        kind: { type: 'string', enum: ['user', 'host', 'software', 'lesson'], description: '分类：user 用户偏好，host 主机习惯，software 软件用法，lesson 经验记录' },
        id: { type: 'string', description: '可选：已有记忆的 id，传入时更新合并该条而不是重复新增' },
      },
      required: ['text'],
    },
  },
  {
    name: 'forget_memory',
    description: '按 id 删除一条过时、重复或不再适用的长期记忆。',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: '要删除的记忆 id' } },
      required: ['id'],
    },
  },
]

function validKind(kind: unknown): AiMemoryKind {
  return MEMORY_KINDS.some(k => k.value === kind) ? (kind as AiMemoryKind) : 'lesson'
}

/** Clean and de-duplicate memory text; empty or oversized values are rejected or cut. */
export function normalizeMemoryText(text: unknown): string {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!clean) throw new Error(uiText('memory.memoryCannotBeEmpty'))
  return clean.length > MAX_MEMORY_CHARS ? clean.slice(0, MAX_MEMORY_CHARS) : clean
}

/** Reject obvious credentials before they ever reach localStorage. */
export function containsSecretLike(text: string): boolean {
  return redactForChat(text)!==text || /(?:password|passwd|pwd|密码)\s*[:=：是为]?\s*\S{4,}/i.test(text) || /\b(?:ghp|gho)-[A-Za-z0-9]{16,}\b/.test(text)
}

export function readMemories(raw: unknown): AiMemoryEntry[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: AiMemoryEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Partial<AiMemoryEntry>
    const text = typeof entry.text === 'string' ? entry.text.replace(/\s+/g, ' ').trim().slice(0, MAX_MEMORY_CHARS) : ''
    const scope = typeof entry.scope==='string' && entry.scope.length<=4096 ? entry.scope : undefined
    const identity=JSON.stringify([scope,text])
    if (!text || seen.has(identity) || containsSecretLike(text)) continue
    seen.add(identity)
    out.push({
      id: typeof entry.id === 'string' && entry.id ? entry.id : id(),
      ...(scope?{scope}:{}),
      kind: validKind(entry.kind),
      text,
      createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : Date.now(),
      updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : Date.now(),
    })
  }
  return out.slice(-MAX_MEMORIES)
}

// Hybrid BM25 + local n-gram TF-IDF cosine retrieval within the caller's
// already isolated scope. Zero network calls, deterministic, handles CJK & Latin.
function terms(text:string){
  const tokens:string[]=[]
  for(const word of text.normalize('NFKC').toLowerCase().match(/[a-z0-9_]+|[\p{Script=Han}]+/gu)??[]){
    if(/^[a-z0-9_]/.test(word)||word.length===1)tokens.push(word)
    else for(let i=1;i<word.length;i++)tokens.push(word.slice(i-1,i+1))
  }
  return tokens
}
function semanticShingles(text:string){
  const clean=text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu,'')
  const vec=new Map<string,number>()
  for(let i=0;i<clean.length-1;i++){
    const g=clean.slice(i,i+2)
    vec.set(g,(vec.get(g)??0)+1)
  }
  for(let i=0;i<clean.length-2;i++){
    const g=clean.slice(i,i+3)
    vec.set(g,(vec.get(g)??0)+0.6)
  }
  return vec
}
function cosineSim(a:Map<string,number>,b:Map<string,number>){
  if(!a.size||!b.size)return 0
  let dot=0,na=0,nb=0
  for(const v of a.values())na+=v*v
  for(const v of b.values())nb+=v*v
  for(const [k,v] of a) {
    const bv=b.get(k)
    if(bv)dot+=v*bv
  }
  return dot/(Math.sqrt(na)*Math.sqrt(nb)||1)
}
export function rankMemories(entries:AiMemoryEntry[],query:string){
  const trimmed=query.slice(0,2048)
  const q=new Set(terms(trimmed))
  const qVec=semanticShingles(trimmed)
  if(!q.size&&!qVec.size)return [...entries].sort((a,b)=>b.updatedAt-a.updatedAt)
  const df=new Map<string,number>()
  const docs=entries.map(entry=>{
    const tokens=terms(entry.text)
    const counts=new Map<string,number>()
    for(const k of tokens)if(q.has(k))counts.set(k,(counts.get(k)??0)+1)
    for(const k of counts.keys())df.set(k,(df.get(k)??0)+1)
    return {entry,counts,length:tokens.length,sem:cosineSim(qVec,semanticShingles(entry.text))}
  })
  const n=docs.length
  const avg=docs.reduce((s,d)=>s+d.length,0)/n||1
  return docs.map(({entry,counts,length,sem})=>{
    let bm25=0
    for(const [k,f]of counts){
      const hits=df.get(k)!
      bm25+=Math.log(1+(n-hits+.5)/(hits+.5))*f*2.2/(f+1.2*(.25+.75*length/avg))
    }
    const score=bm25+sem*1.5
    return {entry,score}
  }).sort((a,b)=>b.score-a.score||b.entry.updatedAt-a.entry.updatedAt).map(d=>d.entry)
}

/** Export scope-isolated non-sensitive memories as portable JSON. */
export function exportMemoriesJson(entries: AiMemoryEntry[], scope?: string): string {
  const safe = entries
    .filter(e => (!scope || e.scope === scope) && !containsSecretLike(e.text))
    .map(({ kind, text, createdAt, updatedAt }) => ({ kind, text, createdAt, updatedAt }))
  return JSON.stringify({ format: 'AstraShell-Memories', version: 1, exportedAt: Date.now(), items: safe }, null, 2)
}

/** Import memories into an explicit target scope; strips secrets and prevents cross-host bleed. */
export function importMemoriesJson(raw: string, targetScope: string, existing: AiMemoryEntry[] = []): { merged: AiMemoryEntry[]; added: number; skipped: number } {
  if (!targetScope || targetScope.length > 4096) throw new Error(uiText('memory.chooseAScopeForImportedMemories'))
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { throw new Error(uiText('memory.memoryFileIsInvalidJson')) }
  const list = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items))
      ? (parsed as { items: unknown[] }).items
      : null
  if (!list) throw new Error(uiText('memory.invalidAstrashellMemoryExport'))
  const out = [...existing]
  let added = 0, skipped = 0
  for (const item of list.slice(0, MAX_MEMORIES)) {
    if (!item || typeof item !== 'object') { skipped++; continue }
    const rec = item as Partial<AiMemoryEntry>
    const clean = typeof rec.text === 'string' ? rec.text.replace(/\s+/g, ' ').trim().slice(0, MAX_MEMORY_CHARS) : ''
    if (!clean || containsSecretLike(clean)) { skipped++; continue }
    const kind = validKind(rec.kind)
    const scoped = out.filter(m => m.scope === targetScope)
    if (findSimilarMemory(scoped, clean, kind)) { skipped++; continue }
    const now = Date.now()
    out.push({
      id: id(),
      scope: targetScope,
      kind,
      text: clean,
      createdAt: typeof rec.createdAt === 'number' ? rec.createdAt : now,
      updatedAt: typeof rec.updatedAt === 'number' ? rec.updatedAt : now,
    })
    added++
  }
  return { merged: out.slice(-MAX_MEMORIES), added, skipped }
}
export function formatMemoriesForPrompt(entries: AiMemoryEntry[], budget = MEMORY_PROMPT_BUDGET,query=""): string {
  if (!entries.length) return uiText('memory.noLongTermMemories')
  const labels = Object.fromEntries(MEMORY_KINDS.map(k => [k.value, k.label]))
  const sorted = rankMemories(entries,query)
  const lines: string[] = []
  let used = 0
  for (const entry of sorted) {
    const line = `- [${labels[entry.kind] ?? uiText('ai.note')} ${entry.id}] ${entry.text}`
    if (used + line.length + 1 > budget) continue
    lines.push(line)
    used += line.length
  }
  return lines.join('\n')
}

const GREETING_RE = /^(?:hi|hey|hello|yo|test|ping|ok|okay|thanks|thank you|thx|你好|您好|嗨|哈喽|在吗|在不在|早上好|晚上好|谢谢|感谢|好的|收到|明白|知道了|嗯|哦|测试|试试|继续|继续执行)[!！?？。.，,\s~～]*$/i
const META_CHAT_RE = /(?:我刚才|刚才跟你|上一句|上一轮|你记得什么|你还记得|重复一下|再说一遍|总结刚才|我们聊了什么|你是谁|介绍一下你自己)/i
const PREFERENCE_RE = /(?:记住|记一下|记下来|以后|偏好|习惯|默认|优先|总是|每次|不要直接|先备份|请用|风格|规范|约定)/i
const OPS_FACT_RE = /(?:\/[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)+|\b(?:nginx|docker|systemd|systemctl|mysql|postgres|redis|caddy|haproxy|pm2|xray|sing-box|hysteria|ubuntu|debian|centos|alpine|ufw|iptables|firewalld|cron|certbot|acme)\b|端口\s*\d{2,5}|:\d{2,5}\b)/i

/** Detect chitchat or meta-recall turns that should never pollute long-term memory. */
export function isTrivialTurn(question: string, answer: string): boolean {
  const q = question.replace(/\s+/g, ' ').trim()
  const a = answer.replace(/\s+/g, ' ').trim()
  if (!q || !a) return true
  if (GREETING_RE.test(q)) return true
  if (META_CHAT_RE.test(q)) return true
  if (q.length <= 4 && !OPS_FACT_RE.test(q)) return true
  return false
}

function stripMarkdownNoise(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractCoreSentence(raw: string, maxLen = 150): string {
  const clean = stripMarkdownNoise(raw)
  if (!clean) return ''
  // Take up to 2 concise clauses/sentences that fit within maxLen.
  const parts = clean.split(/(?<=[。！？；.!?;])\s+/).filter(Boolean)
  let out = ''
  for (const part of parts) {
    if (!out) out = part
    else if (out.length + part.length + 1 <= maxLen) out += ' ' + part
    else break
  }
  const final = out || clean
  return final.length > maxLen ? final.slice(0, maxLen - 1).trimEnd() + '…' : final
}

export interface DistillTurnOptions {
  hostName?: string
  usedTools?: boolean
  memoryToolUsed?: boolean
}

/**
 * Distill a completed turn into at most one concise, reusable memory entry.
 * Returns null for greetings, meta-recall, pure chitchat, or when the model already invoked remember().
 */
export function distillTurnMemory(
  question: string,
  answer: string,
  opts: DistillTurnOptions = {},
): { kind: AiMemoryKind; text: string } | null {
  if (opts.memoryToolUsed) return null
  if (containsSecretLike(question) || containsSecretLike(answer)) return null
  if (isTrivialTurn(question, answer)) return null

  const q = stripMarkdownNoise(question)
  const a = stripMarkdownNoise(answer)
  const hostTag = opts.hostName ? `[${opts.hostName}] ` : ''

  // 1) Explicit user preference / workflow rule
  if (PREFERENCE_RE.test(q)) {
    const cleanedQ = q
      .replace(/^(?:请)?(?:帮我)?(?:记住|记一下|记下来)[：:，,\s]*/i, '')
      .trim()
    const summary = extractCoreSentence(a, 140)
    const body = cleanedQ && summary && !summary.includes(cleanedQ.slice(0, 10))
      ? `${cleanedQ.slice(0, 60)}（${summary.slice(0, 90)}）`
      : (summary || cleanedQ.slice(0, 140))
    if (!body || containsSecretLike(body)) return null
    return { kind: 'user', text: uiText('memory.preferencesP0', body).slice(0, 180) }
  }

  // 2) Durable host / ops discovery (only when tools ran or concrete system/path/service facts appeared)
  if (opts.usedTools || OPS_FACT_RE.test(q) || OPS_FACT_RE.test(a)) {
    const core = extractCoreSentence(a, 150)
    if (!core || core.length < 12 || containsSecretLike(core)) return null
    const kind: AiMemoryKind = opts.hostName ? 'host' : 'lesson'
    const text = `${hostTag}${core}`.slice(0, 180)
    return { kind, text }
  }

  return null
}

function charBigrams(text: string): Set<string> {
  const norm = text
    .toLowerCase()
    .replace(/^对话记录：|^偏好：|^\[[^\]]+\]\s*/g, '')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
  const set = new Set<string>()
  for (let i = 0; i < norm.length - 1; i++) set.add(norm.slice(i, i + 2))
  return set
}

/** Find an existing memory entry that is substantially overlapping so we update in-place instead of duplicating. */
export function findSimilarMemory(entries: AiMemoryEntry[], text: string, kind: AiMemoryKind): AiMemoryEntry | undefined {
  const exact = entries.find(m => m.text === text)
  if (exact) return exact
  const cand = charBigrams(text)
  if (cand.size < 4) return undefined
  let best: AiMemoryEntry | undefined
  let bestScore = 0
  for (const entry of entries) {
    if (entry.kind !== kind) continue
    const other = charBigrams(entry.text)
    if (other.size < 4) continue
    let overlap = 0
    for (const bg of cand) if (other.has(bg)) overlap++
    const score = overlap / Math.max(1, Math.min(cand.size, other.size))
    if (score >= 0.62 && score > bestScore) {
      bestScore = score
      best = entry
    }
  }
  return best
}

const LEGACY_LOG_RE = /^对话记录：用户问「([^」]*)」→\s*结论「([\s\S]*)」$/

/** Deterministic local cleanup: remove noisy legacy chat-log entries and deduplicate overlapping facts. */
export function pruneNoisyMemories(entries: AiMemoryEntry[]): AiMemoryEntry[] {
  const out: AiMemoryEntry[] = []
  for (const entry of entries) {
    const legacy = LEGACY_LOG_RE.exec(entry.text)
    if (legacy) {
      const distilled = distillTurnMemory(legacy[1], legacy[2])
      if (!distilled) continue
      const existing = findSimilarMemory(out, distilled.text, distilled.kind)
      if (existing) {
        existing.text = distilled.text
        existing.updatedAt = Math.max(existing.updatedAt, entry.updatedAt)
      } else {
        out.push({ ...entry, kind: distilled.kind, text: distilled.text })
      }
      continue
    }
    const existing = findSimilarMemory(out, entry.text, entry.kind)
    if (existing) {
      if (entry.updatedAt >= existing.updatedAt) {
        existing.text = entry.text
        existing.updatedAt = entry.updatedAt
      }
    } else {
      out.push({ ...entry })
    }
  }
  return out.slice(-MAX_MEMORIES)
}

export function buildConsolidationPrompt(entries: AiMemoryEntry[]): string {
  const list = entries.map((e, i) => `${i + 1}. [${e.kind}] ${e.text}`).join('\n')
  return [
    '请整理下面这批 AstraShell 运维助手的长期记忆，去粗取精、合并重复项：',
    '规则：',
    '1. 删除寒暄、闲聊（如 hello / 你好 / 我刚才说了什么）、纯元问答、以及无长期价值的一次性对话记录。',
    '2. 把同一台主机的分散信息、同一类用户偏好合并成 1 条清晰、可复用的短事实（每条不超过 140 字）。',
    '3. 绝对不要保留任何密码、私钥、Token 或敏感凭据。',
    '4. 只输出严格 JSON 数组，不要输出任何额外说明或代码块围栏，格式：',
    '[{"kind":"user|host|software|lesson","text":"精炼后的事实"}]',
    '如果所有条目都是无用闲聊，返回 []。',
    '',
    '待整理记忆：',
    list,
  ].join('\n')
}

export function parseConsolidatedMemories(raw: string): AiMemoryEntry[] | null {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const start = trimmed.indexOf('[')
  const end = trimmed.lastIndexOf(']')
  if (start === -1 || end === -1 || end < start) return null
  try {
    const parsed = JSON.parse(trimmed.slice(start, end + 1))
    if (!Array.isArray(parsed)) return null
    return readMemories(parsed)
  } catch {
    return null
  }
}

/** Facts about AstraShell itself so the built-in assistant can guide users around the app. */
export const ASTRA_SOFTWARE_GUIDE = [
  'AstraShell 是一个本地优先的 SSH/SFTP 桌面工作台（Electron），以下是它自身的功能地图，回答“怎么用 AstraShell”类问题时以此为准，不要编造不存在的菜单：',
  '- 连接：左侧主机栏管理主机；欢迎页支持一行极速连接（纯 IP、user@host 或完整 ssh 命令）；支持密码、私钥、SSH Agent、SOCKS5 / HTTP CONNECT 代理、最多 3 级跳板机，以及 OpenSSH / FinalShell / Xshell / MobaXterm 导入。首次连接需核对主机指纹。',
  '- 会话与分屏：顶部标签栏管理多个会话，支持 Ctrl/Shift 多选后批量发命令与实时键盘广播；支持左右双分屏（Ctrl+Shift+D）、上下双分屏与 2×2 四宫格分屏；支持终端关键字自动高亮、会话日志录制与导出 (.log)，以及桌面端内置本地终端（PowerShell / CMD / WSL / bash）。',
  '- 右侧「系统监控」面板：实时 SVG 曲线图（CPU、内存、磁盘 I/O 读写速率、网络上传/下载速率，均支持鼠标悬停查看时间点读数）、累计网络总收发流量、磁盘分区使用率、内存占用前 10 进程、系统信息与健康告警分析。',
  '- 右侧「AI 助手」面板：支持新建和切换多个独立对话线程；内置智能长期记忆（自动提炼高价值偏好与主机经验、跳过闲聊，并支持一键整理去重）；可在底部运行选项设置执行权限、思考强度、工具上限、上下文长度、命令超时和多智能体协调。',
  '- 底部抽屉：文件管理（SFTP 浏览、直接拖拽上传、上传文件夹、远端跨目录递归按文件名/内容搜索、多选批量重命名/批量下载/批量删除、目录跟随终端 OSC 7、当前目录筛选、压缩解压、权限编辑、在线代码编辑器）、传输列表（进度 / 取消 / 断点续传）、快捷命令、隧道（本地 / 远程 / 动态转发）、服务（systemd 服务状态查看、启停/重启/重载、开机自启开关与 journalctl 日志查看）、进程（排序查看并发送信号）、网络（监听端口、ping / traceroute / DNS）。',
  '- 设置：深浅双主题、终端配色（20+ 内置与自定义 JSON 导入）、字体、壁纸、关键字高亮与自动日志录制、监控采样间隔，以及「数据与安全」中的 Ed25519 SSH 密钥生成与一键公钥部署（ssh-copy-id）。',
  '- AI 助手内置全接口操控能力：内置助手可通过 control_ui（切换底部面板、开关分屏/侧栏/监控/专注模式、调整分屏比例、切主题与终端配色、改字号与采样间隔、控制 SFTP 跳转、管理快捷命令与弹窗）、manage_connections（列出主机与标签、切/关标签、发起连接、新建编辑主机与跳板机代理）、manage_tunnels（启停本地/远程/SOCKS5 转发隧道）、manage_ops（联动管理 systemd 服务与日志、进程发信号、监听端口与网络诊断、SFTP 增删改名改权压缩解压、传输列表）直接完成用户指令；同时严守“不读取密码/私钥/令牌”与“高危/写操作前确认”两条安全红线。',
  '- 外部 MCP / HTTP 接口：在 AI 助手顶部插头按钮或模型菜单中打开，支持 Streamable HTTP 与 stdio，供 Claude Code / Codex / Cursor 等外部客户端受控调用。',
  '- 记住：凡是工具列表支持的操作，直接调用对应工具帮用户完成，不要推脱“无法操作界面”。',
].join('\n')

export interface MemoryController {
  list(): AiMemoryEntry[]
  save(input: { text: string; kind?: string; id?: string }): AiMemoryEntry
  forget(id: string): boolean
}

export const MEMORY_TOOL_NAMES = MEMORY_TOOLS.map(t => t.name)

export function executeMemoryTool(ctrl: MemoryController, name: string, args: Record<string, unknown>): string {
  if (name === 'remember') {
    const entry = ctrl.save({ text: String(args.text ?? ''), kind: typeof args.kind === 'string' ? args.kind : undefined, id: typeof args.id === 'string' ? args.id : undefined })
    return uiText('memory.savedP0P1', entry.id, entry.text)
  }
  if (name === 'forget_memory') {
    const removed = ctrl.forget(String(args.id ?? ''))
    return removed ? uiText('memory.memoryDeleted') : uiText('memory.memoryNotFound')
  }
  throw new Error(uiText('memory.unknownMemoryTool') + name)
}
