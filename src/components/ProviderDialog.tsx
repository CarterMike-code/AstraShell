import { uiText } from '../core/ui-text'
import { useRef, useState } from 'react'
import { Check, ChevronDown, Eye, EyeOff, KeyRound, LoaderCircle, Plus, Trash2, X } from 'lucide-react'
import {
  PROTOCOL_LABELS,
  THIRD_PARTY_PRESETS,
  validBaseUrl,
  validProviderId,
  type LlmProtocol,
  type ThirdPartyPreset,
} from '../core/llm-types'
import { errorMessage } from '../core/shared'
import type { Sheet } from '../core/workspace'
import { Tool, type UI } from './common'
import { FormError, Frame, submit } from './DialogFrame'

const protocols = Object.keys(PROTOCOL_LABELS) as LlmProtocol[]

export function ProviderDialog({ ws, sheet }: UI & { sheet: Extract<Sheet, { type: 'provider' }> }) {
  const existing = sheet.provider
  const isEditing = Boolean(existing)
  const initialPreset = THIRD_PARTY_PRESETS.find(p=>p.id===(sheet.presetId||existing?.builtin))??(!existing&&sheet.initialMode!=='custom'?THIRD_PARTY_PRESETS[0]:undefined)
  const uniqueId=(value:string)=>{
    let candidate=value,n=2
    while(ws.providers.some(p=>p.id===candidate))candidate=value+'-'+n++
    return candidate
  }

  const [tab, setTab] = useState<'preset' | 'custom'>(() => {
    if (sheet.initialMode) return sheet.initialMode
    if (existing?.builtin) return 'preset'
    if (initialPreset) return 'preset'
    return existing ? 'custom' : 'preset'
  })

  const [selectedPreset, setSelectedPreset] = useState<string>(
    existing?.builtin || initialPreset?.id || THIRD_PARTY_PRESETS[0].id,
  )
  const [providerId, setProviderId] = useState(() => existing?.id || (initialPreset?uniqueId(initialPreset.id):''))
  const [name, setName] = useState(() => existing?.name || initialPreset?.name || '')
  const [protocol, setProtocol] = useState<LlmProtocol>(
    () => existing?.protocol || initialPreset?.protocol || 'openai-chat',
  )
  const [baseUrl, setBaseUrl] = useState(() => existing?.baseUrl || initialPreset?.baseUrl || '')
  const keyInput=useRef<HTMLInputElement>(null)
  const clearKey=()=>{ if(keyInput.current) keyInput.current.value='' }
  const [local,setLocal]=useState<{name:string;baseUrl:string;models:string[]}[]>([])
  const [manual,setManual]=useState('')
  const [showKey, setShowKey] = useState(false)
  const [models, setModels] = useState<string[]>(() => existing?.models || initialPreset?.models || [])
  const [fetchedModels, setFetchedModels] = useState<string[]>([])
  const [addingModel, setAddingModel] = useState(false)
  const [newModelInput, setNewModelInput] = useState('')
  const [fetching, setFetching] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')

  const applyPreset = (preset: ThirdPartyPreset) => {
    setSelectedPreset(preset.id)
    if (!isEditing) setProviderId(uniqueId(preset.id))
    if(preset.id!==selectedPreset){clearKey();setManual('');setShowKey(false)}
    setName(preset.name)
    setProtocol(preset.protocol)
    setBaseUrl(preset.baseUrl)
    setModels([...preset.models])
    setFetchedModels([])
    setError('')
    setInfo('')
  }

  const switchTab = (next: 'preset' | 'custom') => {
    if(tab===next)return
    setTab(next)
    clearKey();setManual('');setShowKey(false)
    setError('')
    setInfo('')
    setFetchedModels([])
    if (!isEditing) {
      if (next === 'preset') {
        const preset = THIRD_PARTY_PRESETS.find(p => p.id === selectedPreset) ?? THIRD_PARTY_PRESETS[0]
        applyPreset(preset)
      } else {
        setProviderId('')
        setName('')
        setProtocol('openai-chat')
        setBaseUrl('')
        setModels([])
      }
    }
  }

  const handleFetchModels = async () => {
    if (fetching) return
    const apiKey=keyInput.current?.value.trim()??''
    setManual('')
    setError('')
    setInfo('')
    if (!validBaseUrl(baseUrl)) {
      setError(uiText('provider.enterAValidApiUrlSuchAs'))
      return
    }
    setFetching(true)
    try {
      if(existing?.hasKey && existing.baseUrl!==baseUrl && !apiKey.trim())throw new Error(uiText('provider.theEndpointChangedEnterTheKeyAgain'))
      const list = await ws.fetchProviderModels({ id: providerId || 'draft', protocol, baseUrl }, apiKey)
      if (!list.length) {
        setInfo(uiText('provider.connectedButTheApiReturnedNoModels'))
      } else {
        setFetchedModels(list)
        if (!models.length) setModels(list.slice(0, 4))
        setInfo(uiText('provider.foundP0ModelsClickANameBelow', list.length))
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setFetching(false)
    }
  }

  const commitNewModel = () => {
    const trimmed = newModelInput.trim()
    if (trimmed && !models.includes(trimmed)) {
      setModels(cur => [...cur, trimmed])
      setError('')
    }
    setNewModelInput('')
    setAddingModel(false)
  }

  const toggleModel = (m: string) => {
    setModels(cur => (cur.includes(m) ? cur.filter(x => x !== m) : [...cur, m]))
  }

  const handleSave = async (acceptManual=false) => {
    if (saving || fetching) return
    const apiKey=keyInput.current?.value.trim()??''
    setError('')
    const finalId = providerId.trim()
    if (!validProviderId(finalId)) {
      setError(uiText('provider.use248LowercaseLettersDigitsHyphens'))
      return
    }
    if (!validBaseUrl(baseUrl)) {
      setError(uiText('provider.enterAValidHttpOrHttpsApi'))
      return
    }
    const pendingModel = newModelInput.trim()
    const finalModels = pendingModel && !models.includes(pendingModel) ? [...models, pendingModel] : models
    if (!finalModels.length) {
      setError(uiText('provider.addAtLeastOneModelManuallyOr'))
      return
    }

    if(tab==='preset'&&!activePresetObj?.keyOptional&&!apiKey.trim()&&!existing?.hasKey){setError(uiText('provider.enterAnApiKey'));return}
    const changedEndpoint=existing&&existing.baseUrl.replace(/\/+$/,'')!==baseUrl.trim().replace(/\/+$/,'')
    if(changedEndpoint&&existing.hasKey&&!apiKey.trim()){setError(uiText('provider.theEndpointChangedEnterTheKeyAgain'));return}
    setSaving(true)
    try {
      const draft=JSON.stringify([finalId,protocol,baseUrl,finalModels])
      if(tab==='preset' && !(acceptManual && manual===draft)){
        let list:string[]=[]
        try {
          list=await ws.fetchProviderModels({id:finalId,baseUrl,protocol},apiKey)
        } catch (error) {
          const status=errorMessage(error).match(/(?:API 请求失败 \(|HTTP )(\d{3})/)?.[1]
          if (!status || !['404','405','501'].includes(status)) throw error
          setManual(draft);setSaving(false)
          setInfo(uiText('provider.noPublicModelListVerifyTheModel'))
          return
        }
        if(!list.length || !finalModels.some(model=>list.includes(model))){
          setFetchedModels(list);setManual(draft);setSaving(false)
          setInfo(uiText('provider.theSelectedModelWasNotListedChoose'))
          return
        }
      }
      await ws.saveProvider(
        {
          id: finalId,
          name: name.trim() || finalId,
          protocol,
          baseUrl: baseUrl.trim(),
          models: finalModels,
          apiKey: apiKey.trim() || undefined,
          builtin: tab === 'preset' ? selectedPreset : undefined,
          hasKey: existing?.hasKey,
        },
        isEditing,
      )
      clearKey()
      ws.dismiss()
      ws.openInspector('ai')
      if(acceptManual)ws.notify(uiText('provider.modelSavedManuallyAvailabilityUnverified'),'info')
    } catch (e) {
      setError(errorMessage(e))
      setSaving(false)
    }
  }

  const activePresetObj = THIRD_PARTY_PRESETS.find(p => p.id === selectedPreset)

  return (
    <Frame ws={ws} title={isEditing ? uiText('provider.editModelProvider') : uiText('palette.connectAModelApi')} hideTitle className="provider-dialog" busy={saving}>
      <form onSubmit={submit(handleSave)} noValidate onChange={()=>{if(manual){setManual('');setInfo('')}}}>
        <div className="provider-top">
          <div className="provider-mode-tabs" role="tablist" aria-label={uiText('provider.providerType')}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'preset'}
              onClick={() => switchTab('preset')}
            >
              {uiText('provider.presets')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'custom'}
              onClick={() => switchTab('custom')}
            >
              {uiText('provider.customApi')}
            </button>
          </div>
          <Tool icon={X} label={uiText('dialog.closeDialog')} size={16} onClick={() => ws.dismiss()} />
        </div>

        <div className="form-body provider-body">
          {!window.astra&&<p className="form-note">{uiText('provider.inBrowserPreviewTheKeyIsUsed')}</p>}
          {!isEditing&&window.astra?.discoverModels&&<div className="ops-edit">
            <button type="button" className="small-button" disabled={fetching||saving} title={uiText('provider.checksPorts1143412348000And8080')} onClick={async()=>{
              setFetching(true);setError('');setInfo('')
              try{
                const found=await window.astra!.discoverModels!()
                setLocal(found)
                setInfo(found.length?uiText('provider.serviceNamesAreInferredFromPortsSelect'):uiText('provider.noLocalServiceOffersV1ModelsWithout'))
              }catch{setError(uiText('provider.localLookupFailed'))}finally{setFetching(false)}
            }}>{uiText('provider.findLocalModels')}</button>
            {local.map(item=><button type="button" key={item.baseUrl} className="link" disabled={fetching||saving} onClick={()=>{
              switchTab('custom');clearKey();setShowKey(false);setManual('')
              setName(item.name+uiText('provider.local'));setBaseUrl(item.baseUrl);setProviderId(uniqueId('local-'+new URL(item.baseUrl).port))
              setProtocol('openai-chat');setModels(item.models);setFetchedModels(item.models)
            }}>{item.name} · {item.models.length}</button>)}
          </div>}
          <p className="provider-lead">
            {tab === 'custom'
              ? uiText('provider.connectToAGatewayASelfHosted')
              : uiText('provider.chooseAHostedProviderOrLocalOllama')}
          </p>

          {tab === 'preset' && (
            <div className="provider-preset-grid" role="listbox" aria-label={uiText('provider.chooseAProvider')}>
              {THIRD_PARTY_PRESETS.map(preset => (
                <button
                  key={preset.id}
                  type="button"
                  role="option"
                  aria-selected={selectedPreset === preset.id}
                  className={'provider-preset-item' + (selectedPreset === preset.id ? ' active' : '')}
                  onClick={() => applyPreset(preset)}
                >
                  <strong>{preset.name}</strong>
                  <small>{preset.hint}</small>
                </button>
              ))}
            </div>
          )}

          <details className="technical-fields" key={tab} open={tab==='custom'}>
            <summary>{uiText('provider.advancedSettings')}</summary>
          <div className="form-grid">
            <div className="field">
              <label className="field-control">
                <span>Provider ID</span>
                <input
                  autoFocus={tab === 'custom' && !isEditing}
                  disabled={isEditing}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="acme-gateway"
                  value={providerId}
                  onChange={e => {
                    setProviderId(e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, ''))
                    setError('')
                  }}
                />
              </label>
              <small>{uiText('provider.aUniqueIdForRequestsAndCredential')}</small>
            </div>

            <div className="field">
              <label className="field-control">
                <span>{uiText('provider.displayName')}</span>
                <input
                  autoComplete="off"
                  maxLength={60}
                  placeholder={uiText('provider.displayName')}
                  value={name}
                  onChange={e => {
                    setName(e.target.value)
                    setError('')
                  }}
                />
              </label>
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label className="field-control">
                <span>{uiText('provider.apiProtocol')}</span>
                <span className="select-wrap">
                  <select
                    aria-label={uiText('provider.apiProtocol')}
                    value={protocol}
                    onChange={e => setProtocol(e.target.value as LlmProtocol)}
                  >
                    {protocols.map(k => (
                      <option key={k} value={k}>
                        {PROTOCOL_LABELS[k]}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={14} />
                </span>
              </label>
            </div>

            <div className="field">
              <label className="field-control">
                <span>{uiText('provider.apiUrl')}</span>
                <input
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://gateway.example/v1"
                  value={baseUrl}
                  onChange={e => {
                    clearKey();setManual('');setShowKey(false)
                    setBaseUrl(e.target.value)
                    setError('')
                  }}
                />
              </label>
            </div>
          </div>

          </details>
          <div className="field">
            <label className="field-control">
              <span>{uiText('provider.apiKey')}</span>
              <span className="password-row">
                <input
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={
                    existing?.hasKey
                      ? uiText('provider.encryptedOnThisDeviceLeaveBlankTo')
                      : tab === 'preset' && activePresetObj?.keyOptional
                        ? uiText('provider.optionalForLocalServices')
                        : uiText('provider.enterApiKey')
                  }
                  ref={keyInput}
                  disabled={saving||fetching}
                  onChange={() => {
                    setError('')
                  }}
                />
                <Tool
                  label={showKey ? uiText('provider.hideKey') : uiText('provider.showKey')}
                  icon={showKey ? EyeOff : Eye}
                  size={15}
                  onClick={() => setShowKey(!showKey)}
                />
              </span>
            </label>
            {window.astra && (
              <small className="key-note">
                <KeyRound size={12} /> {uiText('provider.theKeyIsEncryptedLocallyUsingOs')}
              </small>
            )}
          </div>

          <hr className="provider-rule" />

          <div className="provider-models-section">
            <div className="provider-models-head">
              <span>{uiText('provider.models')}</span>
              <button
                type="button"
                className="secondary small-button"
                disabled={fetching}
                onClick={() => void handleFetchModels()}
              >
                {fetching && <LoaderCircle size={13} className="spin" />}
                {uiText('provider.fetchModels')}
              </button>
            </div>

            {tab==='preset' && <div className="preset-models" role="group" aria-label={uiText('provider.suggestedModels')}>
              {[...new Set([...(activePresetObj?.models??[]),...models])].map(m=><label key={m}><input type="checkbox" checked={models.includes(m)} onChange={()=>toggleModel(m)}/><code>{m}</code></label>)}
            </div>}
            {tab==='custom'&&models.length > 0 && (
              <div className="model-chip-list" aria-label={uiText('provider.addedModels')}>
                {models.map(m => (
                  <span key={m} className="model-chip selected">
                    <code>{m}</code>
                    <button
                      type="button"
                      aria-label={uiText('provider.removeModelP0', m)}
                      onClick={() => setModels(cur => cur.filter(x => x !== m))}
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {addingModel ? (
              <div className="model-add-inline">
                <input
                  autoFocus
                  aria-label={uiText('provider.enterAModelName')}
                  placeholder={uiText('provider.modelIdEGGpt41')}
                  value={newModelInput}
                  onChange={e => setNewModelInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitNewModel()
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setAddingModel(false)
                      setNewModelInput('')
                    }
                  }}
                />
                <button type="button" className="small-button primary" onClick={commitNewModel}>
                  {uiText('provider.confirm')}
                </button>
                <button
                  type="button"
                  className="small-button secondary"
                  onClick={() => {
                    setAddingModel(false)
                    setNewModelInput('')
                  }}
                >
                  {uiText('settings.cancel')}
                </button>
              </div>
            ) : (
              <div>
                <button type="button" className="secondary add-model-btn" onClick={() => setAddingModel(true)}>
                  <Plus size={14} /> {uiText('provider.addModel')}
                </button>
              </div>
            )}

            {fetchedModels.length > 0 && (
              <div className="fetched-models-box">
                <small>{uiText('provider.availableModelsClickToToggle')} {fetchedModels.length} {uiText('provider.total')}</small>
                <div className="model-chip-list">
                  {fetchedModels.slice(0, 60).map(m => {
                    const active = models.includes(m)
                    return (
                      <button
                        key={m}
                        type="button"
                        className={'model-pick-chip' + (active ? ' active' : '')}
                        onClick={() => toggleModel(m)}
                      >
                        {active && <Check size={12} />}
                        <code>{m}</code>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {info && <p className="provider-info">{info}</p>}
          <FormError message={error} />
        </div>

        <footer className="dialog-actions">
          {isEditing && existing && (
            <button
              type="button"
              className="secondary danger-text"
              onClick={() => {
                void ws.removeProvider(existing.id)
                ws.dismiss()
              }}
            >
              <Trash2 size={14} /> {uiText('rules.remove')}
            </button>
          )}
          <span className="space" />
          <button type="button" className="secondary" onClick={() => ws.dismiss()}>
            {uiText('settings.cancel')}
          </button>
          {manual&&<button className="secondary" disabled={saving||fetching} type="button" onClick={()=>void handleSave(true)}>{uiText('provider.saveUnverifiedModel')}</button>}
          <button disabled={saving||fetching} type="submit" className="primary">
            {saving?uiText('provider.testing'):tab==='preset'?uiText('provider.testAndEnable'):isEditing?uiText('provider.saveProvider'):uiText('provider.createProvider')}
          </button>
        </footer>
      </form>
    </Frame>
  )
}
