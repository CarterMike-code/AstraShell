import { uiText } from '../core/ui-text'
import { createElement, memo, type ReactNode } from 'react'
import { BookmarkPlus, Copy, PanelBottomOpen, Play } from 'lucide-react'
import { id } from '../core/shared'
import { containsSecretLike } from '../core/ai-memory'
import { detectRisk } from '../core/beginner'
import { Tool, type UI } from './common'
import { marked, type MarkedToken, type Token } from 'marked'

type RenderContext = UI & {locale?: import('../core/i18n').Locale;available:boolean;sessionId:string}
function syntax(code:string) {
  if (code.length>12_000) return code
  return code.split(/(#[^\n]*|"[^"\n]*"|'[^'\n]*'|\$[\w]+|--?[\w-]+|\b(?:if|then|elif|else|fi|for|do|done|export|return|const|let|true|false|null|def|function|import|from|sudo|echo|SELECT|FROM|WHERE|\d+)\b)/g)
    .map((part,i)=>i%2===0 ? part : <span key={i} className={part.startsWith('#')?'comment':/^['"]/.test(part)?'string':'keyword'}>{part}</span>)
}

function CodeBlock({ctx,code,language}:{ctx:RenderContext;code:string;language?:string}) {
  const {ws, available, sessionId}=ctx
  const lang=language?.split(/\s/)[0].slice(0,22) || 'text'
  const shell=/^(?:ba|z|k|da)?sh$|^(?:shell|console|powershell|pwsh|cmd|fish|text)$/i.test(lang)
  // oxlint-disable-next-line no-control-regex -- Block hidden terminal controls before offering to run a code block.
  const safe=code.trim().length>0 && code.length<=8192 && !/[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(code)
    && !(ws.aiStatus.token && code.includes(ws.aiStatus.token)) && !containsSecretLike(code)
  const sendable=available && shell && safe && !code.includes('\n')
  const send=(execute:boolean)=>{
    const s=ws.active
    if(!sendable || !s || s.id!==sessionId || s.state!=='connected' || ws.chatRunning) return
    if(!execute){
      ws.pendingAiCommand={sessionId,text:code}
      if(ws.prefs.showCommandBar===false)ws.preference('showCommandBar',true)
      ws.update()
      return
    }
    const risk=detectRisk(code)
    ws.show({type:'confirm',title:uiText('markdown.sendTo')+s.host.name+'？',confirm:uiText('markdown.confirmExecution'),danger:risk.level!=='safe',
      message:uiText('markdown.thisSendsACommandAndPressesEnter')+ '\n\n'+code,
      action:()=>{
        if(ws.active!==s || ws.chatRunning || s.state!=='connected'||s.reconnectingInfo||ws.broadcastInput||s.terminal.buffer.active.type!=='normal')throw new Error(uiText('markdown.sessionChangedExecutionCanceled'))
        s.sendRaw(code,true)
        ws.notify(uiText('markdown.commandSentCheckTheResultInThe'),'info')
      }})
  }
  return <div className="ai-code">
    <div className="ai-code-bar">
      <span>{lang}</span>
      <Tool label={uiText('markdown.copyCode')} icon={Copy} size={13} onClick={()=>void ws.copy(code)}/>
      {shell && safe && <Tool label={uiText('markdown.saveAsSnippet')} icon={BookmarkPlus} size={13} onClick={()=>ws.show({
        type:'prompt',title:uiText('markdown.saveAsSnippet'),initial:'',placeholder:uiText('markdown.snippetName'),confirm:uiText('dialogs.save'),
        action:name=>{
          if(containsSecretLike(name) || ws.aiStatus.token && name.includes(ws.aiStatus.token))throw new Error(uiText('markdown.removeSensitiveInformation'))
          ws.saveSnippets([{id:id(),name:name.slice(0,60),command:code},...ws.snippets])
          ws.notify(uiText('dialogs.snippetSaved'))
        },
      })}/>}
      {sendable && <>
        <Tool label={uiText('markdown.insertIntoCommandBar')} icon={PanelBottomOpen} size={14} onClick={()=>send(false)}/>
        <Tool label={uiText('markdown.runInCurrentTerminal')} icon={Play} size={13} onClick={()=>send(true)}/>
      </>}
    </div>
    <pre><code>{syntax(code)}</code></pre>
  </div>
}

function followLink(ws:UI['ws'],href:string) {
  try {
    const url=new URL(href)
    if(!/^https?:$/.test(url.protocol) || url.username || url.password || containsSecretLike(href)) throw new Error()
    ws.show({type:'confirm',title:uiText('markdown.openInBrowser'),message:url.href,confirm:window.astra?uiText('palette.open'):uiText('markdown.copyUrl'),
      action:()=>window.astra ? window.astra.openHttp(url.href) : ws.copy(url.href)})
  } catch {ws.notify(uiText('markdown.theLinkIsInvalidOrContainsSensitive'),'error')}
}

// Build a limited React tree. Reply HTML stays text and remote media are never fetched.
function renderContent(ctx:RenderContext,text:string) {
function renderTokens(tokens: Token[]): ReactNode {
  return tokens.map((token, key) => {
    const item = token as MarkedToken
    switch (item.type) {
      case 'space': case 'def': return null
      case 'paragraph': return <p key={key}>{renderTokens(item.tokens)}</p>
      case 'heading': return createElement('h' + item.depth, { key }, renderTokens(item.tokens))
      case 'strong': case 'em': case 'del': case 'blockquote':
        return createElement(item.type, { key }, renderTokens(item.tokens))
      case 'br': return <br key={key}/>
      case 'hr': return <hr key={key}/>
      case 'code': return <CodeBlock key={key} ctx={ctx} code={item.text} language={item.lang}/>
      case 'codespan': return <code key={key}>{item.text}</code>
      case 'list': {
        const entries = item.items.map((li, i) => <li key={i}>{renderTokens(li.tokens)}</li>)
        return item.ordered ? <ol key={key} start={item.start || 1}>{entries}</ol> : <ul key={key}>{entries}</ul>
      }
      case 'checkbox': return <input key={key} type="checkbox" checked={item.checked} disabled/>
      case 'table': return <div key={key} className="md-table"><table>
        <thead><tr>{item.header.map((cell, i) =>
          <th key={i} style={{textAlign:cell.align ?? 'left'}}>{renderTokens(cell.tokens)}</th>)}</tr></thead>
        <tbody>{item.rows.map((row, r) => <tr key={r}>{row.map((cell, i) =>
          <td key={i} style={{textAlign:cell.align ?? 'left'}}>{renderTokens(cell.tokens)}</td>)}</tr>)}</tbody>
      </table></div>
      case 'link':
        return /^https?:\/\//i.test(item.href)
          ? <a key={key} href={item.href} title={item.href} onClick={e => {e.preventDefault(); followLink(ctx.ws,item.href)}} onAuxClick={e => e.preventDefault()}>{renderTokens(item.tokens)}</a>
          : renderTokens(item.tokens)
      case 'image': return item.text
      case 'text': return item.tokens ? renderTokens(item.tokens) : item.text
      case 'escape': case 'html': return item.text
      default: return token.raw
    }
  })
}

return renderTokens(marked.lexer(text, {gfm:true, breaks:true}))
}

export const MarkdownReply = memo(function MarkdownReply({ text,...ctx }: {text:string} & RenderContext) {
  let children: ReactNode
  try { children = renderContent(ctx,text) }
  catch { children = <span style={{whiteSpace:'pre-wrap'}}>{text}</span> }
  return <div className="ai-msg-text">{children}</div>
})
