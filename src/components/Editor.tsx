import { uiText } from '../core/ui-text'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FileCode, Save, Search, X, Copy } from 'lucide-react'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, dropCursor, rectangularSelection, crosshairCursor } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { searchKeymap, openSearchPanel, search } from '@codemirror/search'
import { foldGutter, foldKeymap, bracketMatching, indentOnInput, syntaxHighlighting, HighlightStyle } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { closeBrackets, closeBracketsKeymap, autocompletion, completionKeymap } from '@codemirror/autocomplete'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { python } from '@codemirror/lang-python'
import { xml } from '@codemirror/lang-xml'
import { StreamLanguage } from '@codemirror/language'
import { shell } from '@codemirror/legacy-modes/mode/shell'
import { properties } from '@codemirror/legacy-modes/mode/properties'
import { nginx } from '@codemirror/legacy-modes/mode/nginx'
import { css } from '@codemirror/legacy-modes/mode/css'
import { c, cpp } from '@codemirror/legacy-modes/mode/clike'
import { go } from '@codemirror/legacy-modes/mode/go'
import { rust } from '@codemirror/legacy-modes/mode/rust'
import { yaml } from '@codemirror/legacy-modes/mode/yaml'
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile'
import { standardSQL } from '@codemirror/legacy-modes/mode/sql'
import { toml } from '@codemirror/legacy-modes/mode/toml'
import { compareText } from '../core/compare'
import { errorMessage, paths, validName } from '../core/shared'
import { TEXT_ENCODINGS, type TextEncoding } from '../core/encoding'
import { mod, type Sheet } from '../core/workspace'
import { Tool, type UI, Spinner } from './common'
import { FormError, Frame } from './DialogFrame'

function languageFor(path: string) {
  const name = paths.basename(path).toLowerCase()
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : ''
  if (['js', 'mjs', 'cjs', 'jsx'].includes(ext)) return javascript({ jsx: true })
  if (['ts', 'tsx', 'mts', 'cts'].includes(ext)) return javascript({ jsx: true, typescript: true })
  if (ext === 'json') return json()
  if (ext === 'py') return python()
  if (['xml', 'html', 'htm', 'svg', 'plist'].includes(ext)) return xml()
  if (['sh', 'bash', 'zsh', 'ksh'].includes(ext)) return StreamLanguage.define(shell)
  if (name === 'nginx.conf' || (ext === 'conf' && path.includes('/nginx/'))) return StreamLanguage.define(nginx)
  if (['conf', 'ini', 'cfg', 'env', 'properties', 'service', 'timer'].includes(ext)) return StreamLanguage.define(properties)
  if (['yml','yaml'].includes(ext)) return StreamLanguage.define(yaml)
  if (['c','h'].includes(ext)) return StreamLanguage.define(c)
  if (['cpp','hpp','hh','cc','cxx'].includes(ext)) return StreamLanguage.define(cpp)
  if (ext === 'go') return StreamLanguage.define(go)
  if (ext === 'rs') return StreamLanguage.define(rust)
  if (ext === 'sql') return StreamLanguage.define(standardSQL)
  if (ext === 'css') return StreamLanguage.define(css)
  if (name === 'dockerfile' || name.startsWith('dockerfile.')) return StreamLanguage.define(dockerFile)
  if (ext === 'toml') return StreamLanguage.define(toml)
  return []
}

function editorColors(dark: boolean) {
  return syntaxHighlighting(HighlightStyle.define([
    { tag: [tags.keyword, tags.tagName, tags.modifier], color: dark ? '#9fc8fa' : '#185c99' },
    { tag: [tags.propertyName, tags.attributeName, tags.typeName], color: dark ? '#85d5ca' : '#006359' },
    { tag: [tags.string, tags.regexp], color: dark ? '#a9d6a8' : '#226434' },
    { tag: [tags.number, tags.bool, tags.atom, tags.null], color: dark ? '#e9c08e' : '#8b471b' },
    { tag: [tags.function(tags.variableName), tags.meta], color: dark ? '#d4b7ee' : '#73488f' },
    { tag: tags.comment, color: dark ? '#a2a7af' : '#626970', fontStyle: 'italic' },
    { tag: tags.invalid, textDecoration: 'underline wavy var(--ui-error)' },
  ]))
}

const lightTheme = [editorColors(false), EditorView.theme({
  '&': { color: '#1b1b1b', backgroundColor: 'transparent', height: '100%' },
  '.cm-content': { caretColor: '#111', fontFamily: 'var(--mono, monospace)', fontSize: '13px' },
  '.cm-gutters': { backgroundColor: 'transparent', color: '#676b70', border: 'none' },
  '.cm-activeLine': { backgroundColor: '#0000000a' },
  '.cm-activeLineGutter': { backgroundColor: '#0000000a' },
  '.cm-cursor': { borderLeftColor: '#111' },
  '&.cm-focused': { outline: 'none' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: '#00000022' },
  '.cm-searchMatch': { backgroundColor: '#ffd54a88' },
  '.cm-foldPlaceholder': { backgroundColor: '#00000012', border: 'none', color: '#555' },
  '.cm-panels': { backgroundColor: '#f6f6f6', color: '#1b1b1b' },
  '.cm-tooltip': { backgroundColor: '#f6f6f6', border: '1px solid #d0d0d0' },
}, { dark: false })]

const darkTheme = [editorColors(true), EditorView.theme({
  '&': { color: '#e6e6e6', backgroundColor: 'transparent', height: '100%' },
  '.cm-content': { caretColor: '#f4f4f4', fontFamily: 'var(--mono, monospace)', fontSize: '13px' },
  '.cm-gutters': { backgroundColor: 'transparent', color: '#a1a5aa', border: 'none' },
  '.cm-activeLine': { backgroundColor: '#ffffff0d' },
  '.cm-activeLineGutter': { backgroundColor: '#ffffff0d' },
  '.cm-cursor': { borderLeftColor: '#f4f4f4' },
  '&.cm-focused': { outline: 'none' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: '#ffffff2e' },
  '.cm-searchMatch': { backgroundColor: '#dfb86455' },
  '.cm-foldPlaceholder': { backgroundColor: '#ffffff1a', border: 'none', color: '#bbb' },
  '.cm-panels': { backgroundColor: '#1b1b1b', color: '#e6e6e6' },
  '.cm-tooltip': { backgroundColor: '#1b1b1b', border: '1px solid #333' },
}, { dark: true })]

export function Editor({ws,sheet}:UI & {sheet:Extract<Sheet,{type:'editor'}>}) {
  const {session, path, original} = sheet
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | undefined>(undefined)
  const appearance = useMemo(() => new Compartment(), [])
  const [encoding, setEncoding] = useState<TextEncoding>(original.encoding ?? 'utf-8')
  const [docSource, setDocSource] = useState(original)
  const initialText = useMemo(() => docSource.text.replace(/\r\n/g, '\n'), [docSource.text])
  const draft=sheet.draft?.replace(/\r\n/g,'\n')??initialText
  const [text, setText] = useState(draft)
  const [error, fail] = useState('')
  const [busy, saving] = useState(false)
  const [warn, confirm] = useState(false)
  const [conflict, setConflict] = useState<{ remote: string; revision: string }>()
  const [saveAs, setSaveAs] = useState('')
  const dirty = text !== initialText
  const crlf = docSource.text.includes('\r\n')
  const dark = ws.prefs.theme === 'dark' || (ws.prefs.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  const n = text.split('\n').length

  const reloadEncoding = async (next: TextEncoding) => {
    if (next === encoding || busy) return
    if (dirty) { fail(uiText('editor.saveOrDiscardChangesBeforeSwitchingFile')); return }
    saving(true); fail('')
    try {
      const fresh = await session.read(path, next)
      setDocSource(fresh)
      setEncoding(next)
      const normalized = fresh.text.replace(/\r\n/g, '\n')
      setText(normalized)
      const ed = view.current
      if (ed) ed.dispatch({ changes: { from: 0, to: ed.state.doc.length, insert: normalized } })
    } catch (e) { fail(errorMessage(e)) }
    finally { saving(false) }
  }

  const payload = () => crlf ? text.replace(/\r?\n/g,'\r\n') : text
  const finishSave = () => { ws.dismiss(); ws.notify(encoding === 'utf-8' ? uiText('editor.fileSaved') : uiText('editor.fileSavedAsUtf8')) }
  const save = async (mode: 'normal' | 'overwrite' = 'normal') => {
    if ((!dirty && mode === 'normal') || busy) return
    saving(true); fail('')
    try {
      if (mode === 'normal') {
        const fresh = await session.read(path, encoding)
        if (fresh.revision !== docSource.revision) {
          setConflict({ remote: fresh.text, revision: fresh.revision })
          saving(false)
          return
        }
      }
      await session.change({op:'write',path,text:payload(), revision: mode === 'overwrite' ? undefined : docSource.revision, overwrite: mode === 'overwrite'})
      finishSave()
    } catch(e) {
      const message = errorMessage(e)
      if (/远程内容已变更|文件已更改/.test(message)) {
        try {
          const fresh = await session.read(path, encoding)
          setConflict({ remote: fresh.text, revision: fresh.revision })
        } catch { fail(message) }
      } else fail(message)
      saving(false)
    }
  }
  const reloadRemote = async () => {
    if (!conflict || busy) return
    saving(true)
    try {
      const fresh = await session.read(path, encoding)
      setDocSource(fresh)
      const normalized = fresh.text.replace(/\r\n/g, '\n')
      setText(normalized)
      view.current?.dispatch({ changes: { from: 0, to: view.current.state.doc.length, insert: normalized } })
      setConflict(undefined)
    } catch (e) { fail(errorMessage(e)) }
    finally { saving(false) }
  }
  const saveCopy = async () => {
    if (!validName(saveAs) || busy) { fail(uiText('sftp.enterAValidNameWithoutSlashesOr')); return }
    saving(true)
    try {
      await session.change({op:'write', path: paths.join(paths.parent(path), saveAs), text: payload()})
      finishSave()
    } catch (e) { fail(errorMessage(e)); saving(false) }
  }
  const saveRef = useRef(save)
  saveRef.current = save
  const close = () => {
    if (warn) confirm(false)
    else if (dirty) confirm(true)
    else ws.dismiss()
  }
  const closeRef = useRef(close)
  closeRef.current = close

  useEffect(() => {
    if (!host.current) return
    const state = EditorState.create({
      doc: draft,
      extensions: [
        lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), drawSelection(), dropCursor(),
        rectangularSelection(), crosshairCursor(), history(), foldGutter(), bracketMatching(), closeBrackets(),
        indentOnInput(), autocompletion(), search({ top: true }),
        languageFor(path),
        appearance.of(dark ? darkTheme : lightTheme),
        keymap.of([
          { key: 'Mod-s', run: () => { void saveRef.current(); return true } },
          { key: 'Mod-h', run: openSearchPanel },
          { key: 'Escape', run: () => { closeRef.current(); return true } },
          ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, indentWithTab,
        ]),
        EditorView.updateListener.of(update => { if (update.docChanged) setText(update.state.doc.toString()) }),
        EditorView.contentAttributes.of({ 'aria-label': uiText('editor.fileContents') }),
        EditorView.lineWrapping,
      ],
    })
    const editor = new EditorView({ state, parent: host.current })
    if (sheet.location) {
      const line = state.doc.line(Math.min(state.doc.lines,Math.max(1,sheet.location.line)))
      const anchor = Math.min(line.to,line.from + Math.max(0,sheet.location.column - 1))
      editor.dispatch({selection:{anchor}, scrollIntoView:true})
      editor.focus()
    }
    view.current = editor
    return () => { editor.destroy(); view.current = undefined }
  }, [path, original.revision, draft, appearance])

  // A palette change must not replace the document, selection, undo stack or search panel.
  useEffect(() => {
    const editor = view.current
    const theme = dark ? darkTheme : lightTheme
    if (editor && appearance.get(editor.state) !== theme) {
      editor.dispatch({ effects: appearance.reconfigure(theme) })
    }
  }, [appearance, dark])

  const replaceAll = () => {
    const v = view.current
    if (v) { openSearchPanel(v); const input = v.dom.querySelector<HTMLInputElement>('.cm-search input[name=search]'); input?.focus() }
  }
  const lineCount = useMemo(() => n, [n])
  return <Frame ws={ws} title={uiText('editor.edit')+paths.basename(path)} hideTitle className="editor" close={close} busy={busy}>
    <header className="dialog-header">
      <FileCode size={19}/><div><h2>{paths.basename(path)}{dirty?' •':''}</h2><small>{session.host.name} · {path}</small></div><span className="space"/>
      <Tool icon={Search} label={uiText('editor.findAndReplace')} shortcut={mod+'F'} onClick={replaceAll}/>
      <Tool icon={Copy} label={uiText('editor.copyAll')} onClick={() => void ws.copy(text)}/>
      <Tool icon={X} label={uiText('editor.closeEditor')} onClick={close} disabled={busy}/>
    </header>
    <div className="edit-area">
      <div ref={host} className="cm-host" aria-label={uiText('editor.fileContents')}/>
    </div>
    <FormError message={error}/>
    {conflict && <div className="edit-conflict" role="alertdialog" aria-label={uiText('error.remoteFileChanged')}>
      <p>{uiText('error.theRemoteFileChangedBeforeSaveOverwrite')}</p>
      <pre className="paste-preview">{(() => { try { return compareText(conflict.remote, text).rows.slice(0, 12).map(row => row.kind === 'skip' ? '…' : row.kind === 'same' ? '  ' + row.left.text : (row.left ? '- ' + row.left.text : '') + (row.right ? '\n+ ' + row.right.text : '')).join('\n') } catch { return conflict.remote.slice(0, 1200) } })()}</pre>
      <div className="dialog-actions">
        <button className="secondary" disabled={busy} onClick={() => void reloadRemote()}>{uiText('error.reload')}</button>
        <input aria-label={uiText('error.saveAsFilename')} value={saveAs} placeholder={paths.basename(path) + '.local'} onChange={e => setSaveAs(e.target.value)}/>
        <button className="secondary" disabled={busy || !saveAs.trim()} onClick={() => void saveCopy()}>{uiText('error.saveAs')}</button>
        <button className="destructive" disabled={busy} onClick={() => void save('overwrite')}>{uiText('error.overwriteRemoteFile')}</button>
      </div>
    </div>}
    <footer className="dialog-actions">
      {warn ? <>
        <span>{uiText('editor.discardUnsavedChanges')}</span><span className="space"/>
        <button className="secondary" onClick={() => confirm(false)}>{uiText('editor.keepEditing')}</button>
        <button className="destructive" onClick={() => ws.dismiss()}>{uiText('editor.discardChanges')}</button>
      </> : <>
        <small>{lineCount} {uiText('editor.lines')} {encoding.toUpperCase()} · {crlf?'CRLF':'LF'} {uiText('editor.syntaxHighlightingFoldingAndCtrlFH')}</small>
        <select aria-label={uiText('editor.fileEncoding')} value={encoding} disabled={busy || Boolean(session.demo)} onChange={e => void reloadEncoding(e.target.value as TextEncoding)}>
          {TEXT_ENCODINGS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select><span className="space"/>
        <button className="secondary" disabled={busy} onClick={close}>{uiText('palette.close')}</button>
        <button className="primary" disabled={!dirty || busy || !!conflict} onClick={() => void save()}>{busy?<Spinner/>:<Save size={15}/>}{uiText('dialogs.save')}</button>
      </>}
    </footer>
  </Frame>
}
