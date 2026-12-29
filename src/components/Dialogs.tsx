import { uiText } from '../core/ui-text'
import { lazy, Suspense, useState } from 'react'
import { AlertTriangle, Clipboard, FilePenLine, ShieldAlert, SquareTerminal } from 'lucide-react'
import { fillTemplate } from '../core/templates'
import { detectRisk } from '../core/beginner'
import { pastePreview } from '../core/paste'
import { SHELL_INTEGRATION, type ShellKind } from '../core/shell-integration'
import { errorMessage, id, snippetCaption } from '../core/shared'
import type { Sheet } from '../core/workspace'
import { Spinner, type UI } from './common'
import { Field, FormError, Frame, submit } from './DialogFrame'
import { ImportHosts } from './ImportHosts'
import { DemoDialog, HostDialog, LoginDialog } from './Connections'
import { GuideDialog } from './Guide'
import { ProviderDialog } from './ProviderDialog'
import { AiBridgeDialog } from './AiPanel'
import { ApprovalCard } from './ApprovalCard'
import { Relay } from './Relay'
import { Compare } from './Compare'
import { Palette } from './Palette'

const SettingsDialog = lazy(async () => ({ default: (await import('./Settings')).SettingsDialog }))

const FilePreview = lazy(async()=>({default:(await import('./FileInspector')).FilePreview}))
const ArchiveView=lazy(async()=>({default:(await import('./FileInspector')).ArchiveView}))
const DirectorySync = lazy(async()=>({default:(await import('./FileInspector')).DirectorySync}))
const Fleet=lazy(async()=>({default:(await import('./Fleet')).Fleet}))
const RunbookDialog=lazy(async()=>({default:(await import('./RunbookDialog')).RunbookDialog}))
const Editor = lazy(async()=>({default:(await import('./Editor')).Editor}))

function ConfirmDialog({ws,sheet}:UI & {sheet:Extract<Sheet,{type:'confirm'|'prompt'}>}) {
  const [error, fail] = useState('')
  const prompt = sheet.type==='prompt'
  const [value,set] = useState(prompt?sheet.initial:'')
  const [busy,wait] = useState(false)
  const run = async () => {
    if (busy) return
    wait(true)
    try {
      if (prompt) await sheet.action(value.trim())
      else await sheet.action()
      if (ws.sheet===sheet) ws.dismiss()
    } catch(e) {fail(errorMessage(e)); wait(false)}
  }
  return <Frame ws={ws} title={sheet.title} icon={prompt?FilePenLine:AlertTriangle} className="confirm-dialog" busy={busy}>
    <form onSubmit={submit(run)}>
      <div className="form-body">
        {prompt ? <input autoFocus aria-label={sheet.placeholder} autoComplete="off" spellCheck="false" value={value} placeholder={sheet.placeholder}
          onFocus={e=>e.target.select()} maxLength={255} onChange={e=>{set(e.target.value);fail('')}}/> : <p>{sheet.message}</p>}
        <FormError message={error}/>
      </div>
      <footer className="dialog-actions">
        <button type="button" className="secondary" disabled={busy} onClick={()=>ws.dismiss()}>{uiText('settings.cancel')}</button>
        <button type="submit" className={!prompt&&sheet.danger?'destructive':'primary'} disabled={busy || prompt && !value.trim()}>
          {busy && <Spinner/>}{sheet.confirm}
        </button>
      </footer>
    </form>
  </Frame>
}
function TemplateDialog({ws,sheet}:UI & {sheet:Extract<Sheet,{type:'template'}>}) {
  const [values,setValues]=useState<Record<string,string>>({})
  const preview=fillTemplate(sheet.command,values)
  const ready=sheet.names.every(name=>Object.hasOwn(values,name) && values[name].trim()) && preview.length<=65536
  return <Frame ws={ws} title={uiText('dialogs.enterParameters')} icon={SquareTerminal} className="snippet-dialog template-dialog">
    <form autoComplete="off" onSubmit={submit(()=>{
      if(!ready)return
      ws.dismiss()
      sheet.insert(preview)
    })}>
      <div className="form-body">
        {sheet.names.map((name,index)=><Field key={name} label={name}>
          <input autoFocus={index===0} spellCheck={false} required maxLength={512} aria-label={name}
            value={Object.hasOwn(values,name)?values[name]:''}
            onChange={e=>setValues({...values,[name]:e.target.value})}/>
        </Field>)}
        <small>{uiText('dialogs.previewPressEnterInTheTerminalTo')}</small>
        <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:180,overflow:'auto',margin:0}}>{preview}</pre>
      </div>
      <footer className="dialog-actions">
        <button className="secondary" type="button" onClick={()=>ws.dismiss()}>{uiText('settings.cancel')}</button>
        <button className="primary" disabled={!ready}>{uiText('dialogs.insertCommand')}</button>
      </footer>
    </form>
  </Frame>
}

function SnippetDialog({ws,sheet}:UI & {sheet:Extract<Sheet,{type:'snippet'}>}) {
  const initial=sheet.snippet
  const caption = initial ? snippetCaption(initial) : ''
  const [name,rename] = useState(caption)
  const [command,edit] = useState(initial?.command??'')
  const save = () => {
    if (!name.trim() || !command.trim()) return
    const snippet = {id:initial?.id??id(),name:initial && caption === name && initial.command === command ? initial.name : name.trim(),command:command.trim()}
    ws.saveSnippets(initial ? ws.snippets.map(s=>s.id===initial.id?snippet:s) : [snippet,...ws.snippets])
    ws.dismiss(); ws.notify(uiText('dialogs.snippetSaved'))
  }
  return <Frame ws={ws} title={initial?uiText('dialogs.editSnippet'):uiText('dialogs.addSnippet')} icon={SquareTerminal}>
    <form onSubmit={submit(save)}>
      <div className="form-body">
        <Field label={uiText('dialogs.name')}><input autoFocus value={name} onChange={e=>rename(e.target.value)} maxLength={60} placeholder={uiText('dialogs.eGCheckDiskSpace')}/></Field>
        <Field label={uiText('dialogs.command')} hint={uiText('dialogs.storedOnThisDeviceDoNotInclude')}><textarea rows={4} value={command} onChange={e=>edit(e.target.value)}
          maxLength={8192} placeholder="df -h" spellCheck={false}/></Field>
      </div>
      <footer className="dialog-actions">
        <button type="button" className="secondary" onClick={()=>ws.dismiss()}>{uiText('settings.cancel')}</button>
        <button type="submit" className="primary" disabled={!name.trim()||!command.trim()}>{uiText('dialogs.save')}</button>
      </footer>
    </form>
  </Frame>
}
function ShellIntegrationDialog({ws}:UI) {
  const [shell, setShell] = useState<ShellKind>('bash')
  const item = SHELL_INTEGRATION[shell]
  return <Frame ws={ws} title={uiText('error.directoryFollowingAndShellIntegration')} icon={SquareTerminal}>
    <div className="form-body">
      <p>{uiText('error.astrashellNeverModifiesRemoteFilesReviewThe')}</p>
      <div className="button-group">
        {(['bash','zsh','fish'] as const).map(name =>
          <button key={name} className={shell===name?'primary':'secondary'} onClick={()=>setShell(name)}>{name}</button>)}
      </div>
      <p>{uiText('error.suggestedFile')} <code>{item.file}</code></p>
      <pre className="paste-preview">{item.snippet}</pre>
    </div>
    <footer className="dialog-actions">
      <button className="secondary" onClick={()=>ws.dismiss()}>{uiText('palette.close')}</button>
      <button className="primary" onClick={()=>void ws.copy(item.snippet)}>{uiText('error.copySnippet')}</button>
    </footer>
  </Frame>
}
export function Dialogs({ws}:UI) {
  const sheet=ws.sheet
  if (!sheet) return null
  switch (sheet.type) {
    case 'fleet':return <Suspense fallback={<Spinner/>}><Fleet ws={ws}/></Suspense>
    case 'runbook':return <Suspense fallback={<Spinner/>}><RunbookDialog ws={ws} sheet={sheet}/></Suspense>
    case 'import-hosts':return <ImportHosts ws={ws}/>
    case 'host': return <HostDialog ws={ws} sheet={sheet}/>
    case 'login': return <LoginDialog ws={ws} sheet={sheet}/>
    case 'file-preview': return <Suspense fallback={<Spinner/>}><FilePreview ws={ws} sheet={sheet}/></Suspense>
    case 'archive':return <Suspense fallback={<Spinner/>}><ArchiveView ws={ws} sheet={sheet}/></Suspense>
    case 'directory-sync': return <Suspense fallback={<Spinner/>}><DirectorySync ws={ws} sheet={sheet}/></Suspense>
    case 'editor': return <Suspense fallback={<div role="status" className="connection-notice"><Spinner/>{uiText('dialogs.loadingEditor')}</div>}><Editor ws={ws} sheet={sheet}/></Suspense>
    case 'settings': return <Suspense fallback={<Spinner/>}><SettingsDialog ws={ws} sheet={sheet}/></Suspense>
    case 'palette': return <Palette ws={ws}/>
    case 'demo': return <DemoDialog ws={ws}/>
    case 'guide': return <GuideDialog ws={ws}/>
    case 'provider': return <ProviderDialog ws={ws} sheet={sheet}/>
    case 'ai-bridge': return <AiBridgeDialog ws={ws}/>
    case 'ai-approval':
      return <Frame ws={ws} title={uiText('dialogs.reviewHighRiskAiAction')} icon={ShieldAlert} className="confirm-dialog">
        <div className="form-body">
          <ApprovalCard
            model={{
              source: sheet.request.source ?? 'mcp',
              clientName: sheet.request.clientName,
              hostName: sheet.request.hostName,
              hostUser: sheet.request.hostUser,
              hostAddress: sheet.request.hostAddress,
              production: sheet.request.production,
              action: sheet.request.command,
              risk: sheet.request.risk ?? 'danger',
              reason: sheet.request.reason,
              recoverability: sheet.request.recoverability,
              canFill: /exec|command|send|terminal/i.test(sheet.request.tool),
            }}
            onReject={() => ws.respondAiApproval(sheet.request.id, false)}
            onCopy={() => void ws.copy(sheet.request.command)}
            onFill={() => ws.respondAiApproval(sheet.request.id, false, true)}
            onExecute={() => ws.respondAiApproval(sheet.request.id, true)}
          />
        </div>
      </Frame>
    case 'ai-context':
      return <Frame ws={ws} title={uiText('error.contextSentToTheModel')} className="confirm-dialog">
        <div className="form-body">
          <p>{uiText('error.likelyKeysTokensAndPasswordsWereMasked')}</p>
          {ws.lastAiContext
            ? <pre className="ai-context-view" tabIndex={0}>{ws.lastAiContext.messages.map((message, i) =>
              '#' + (i + 1) + ' ' + message.role + '\n' + message.content + (message.attachments?.length ? '\n[' + message.attachments.join(', ') + ']' : '')
            ).join('\n\n')}</pre>
            : <p>{uiText('error.nothingHasBeenSentYet')}</p>}
        </div>
        <footer className="dialog-actions">
          <button className="secondary" onClick={() => ws.dismiss()}>{uiText('ai.done')}</button>
        </footer>
      </Frame>
    case 'template':return <TemplateDialog ws={ws} sheet={sheet}/>
    case 'snippet': return <SnippetDialog ws={ws} sheet={sheet}/>
    case 'compare': return <Compare ws={ws} sheet={sheet}/>
    case 'relay': return <Relay ws={ws} sheet={sheet}/>
    case 'paste': {
      const risk = detectRisk(sheet.text)
      const preview = pastePreview(sheet.text)
      return <Frame ws={ws} title={uiText('dialogs.confirmTerminalPaste')} icon={Clipboard}>
        <div className="form-body">
          <p>{uiText('dialogs.thisTextContainsLineBreaksOrControl')} {sheet.session.host.name} {uiText('dialogs.mayRunCommandsImmediatelyReviewBeforeProceeding')}</p>
          <p className="paste-meta">{uiText('error.p0Lines', preview.lines)}{preview.truncated ? ' · ' + uiText('error.previewTruncated') : ''}</p>
          {risk.level !== 'safe' && <div className={'risk-banner ' + risk.level}>
            <AlertTriangle size={15}/><span>{risk.level === 'danger' ? uiText('dialogs.highRisk') : uiText('dialogs.note')}{risk.reason}</span>
          </div>}
          <pre className="paste-preview">{preview.preview}</pre>
        </div>
        <footer className="dialog-actions">
          <button className="secondary" onClick={()=>ws.dismiss()}>{uiText('settings.cancel')}</button>
          <button className="secondary" disabled={sheet.session.state!=='connected'}
            onClick={()=>{ws.pasteLines(sheet.text, sheet.session);ws.dismiss()}}>{uiText('error.pasteLineByLine')}</button>
          <button className={risk.level === 'danger' ? 'destructive' : 'primary'} disabled={sheet.session.state!=='connected'}
            onClick={()=>{sheet.session.terminal.paste(sheet.text);ws.dismiss()}}>{uiText('dialogs.confirmPaste')}</button>
        </footer>
      </Frame>
    }
    case 'shell-integration': return <ShellIntegrationDialog ws={ws}/>
    case 'confirm':case 'prompt': return <ConfirmDialog key={sheet.type} ws={ws} sheet={sheet}/>
  }
}
