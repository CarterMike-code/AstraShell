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
      setError(uiText('请先填写有效的 API 地址（例如 https://api.openai.com/v1）'))
      return
    }
    setFetching(true)
    try {
      if(existing?.hasKey && existing.baseUrl!==baseUrl && !apiKey.trim())throw new Error(uiText('服务地址已变更，请重新填写密钥'))
      const list = await ws.fetchProviderModels({ id: providerId || 'draft', protocol, baseUrl }, apiKey)
      if (!list.length) {
        setInfo(uiText('接口连接成功，但未返回模型列表，请手动点击「+ 添加模型」输入。'))
      } else {
        setFetchedModels(list)
        if (!models.length) setModels(list.slice(0, 4))
        setInfo(uiText('已获取 {0} 个可用模型，点击下方标签可加入或移除。', list.length))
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
      setError(uiText('Provider ID 须以小写字母开头，仅包含小写字母、数字、连字符或下划线（2–48 位）'))
      return
    }
    if (!validBaseUrl(baseUrl)) {
      setError(uiText('请填写有效的 HTTP 或 HTTPS API 地址'))
      return
    }
    const pendingModel = newModelInput.trim()
    const finalModels = pendingModel && !models.includes(pendingModel) ? [...models, pendingModel] : models
    if (!finalModels.length) {
      setError(uiText('请至少添加一个模型（点击「+ 添加模型」或「获取可用模型」）'))
      return
    }

    if(tab==='preset'&&!activePresetObj?.keyOptional&&!apiKey.trim()&&!existing?.hasKey){setError(uiText('请填写 API 密钥'));return}
    const changedEndpoint=existing&&existing.baseUrl.replace(/\/+$/,'')!==baseUrl.trim().replace(/\/+$/,'')
    if(changedEndpoint&&existing.hasKey&&!apiKey.trim()){setError(uiText('服务地址已变更，请重新填写密钥'));return}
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
          setInfo(uiText('服务未公开模型列表。模型和密钥尚未验证，可核对后手动保存。'))
          return
        }
        if(!list.length || !finalModels.some(model=>list.includes(model))){
          setFetchedModels(list);setManual(draft);setSaving(false)
          setInfo(uiText('模型列表中未找到所选名称，别名尚未验证。请选择返回的模型或核对后手动保存。'))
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
      if(acceptManual)ws.notify(uiText('已保存手填模型，尚未验证可用性'),'info')
    } catch (e) {
      setError(errorMessage(e))
      setSaving(false)
    }
  }

  const activePresetObj = THIRD_PARTY_PRESETS.find(p => p.id === selectedPreset)

  return (
    <Frame ws={ws} title={isEditing ? uiText('编辑模型提供商') : uiText('接入大模型 API')} hideTitle className="provider-dialog" busy={saving}>
      <form onSubmit={submit(handleSave)} noValidate onChange={()=>{if(manual){setManual('');setInfo('')}}}>
        <div className="provider-top">
          <div className="provider-mode-tabs" role="tablist" aria-label={uiText('提供商类型')}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'preset'}
              onClick={() => switchTab('preset')}
            >
              {uiText('常用服务商')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'custom'}
              onClick={() => switchTab('custom')}
            >
              {uiText('自定义模型 API')}
            </button>
          </div>
          <Tool icon={X} label={uiText('关闭对话框')} size={16} onClick={() => ws.dismiss()} />
        </div>

        <div className="form-body provider-body">
          {!window.astra&&<p className="form-note">{uiText('浏览器预览只在当次模型列表请求中使用密钥。聊天限免密接口，保存密钥请使用桌面端。')}</p>}
          {!isEditing&&window.astra?.discoverModels&&<div className="ops-edit">
            <button type="button" className="small-button" disabled={fetching||saving} title={uiText('仅查询 127.0.0.1 上的 11434、1234、8000、8080 端口，不发送密钥')} onClick={async()=>{
              setFetching(true);setError('');setInfo('')
              try{
                const found=await window.astra!.discoverModels!()
                setLocal(found)
                setInfo(found.length?uiText('按端口推测服务名，请选择并核对模型。'):uiText('未发现支持免密 /v1/models 的本机服务'))
              }catch{setError(uiText('本机查询失败'))}finally{setFetching(false)}
            }}>{uiText('查找本机模型')}</button>
            {local.map(item=><button type="button" key={item.baseUrl} className="link" disabled={fetching||saving} onClick={()=>{
              switchTab('custom');clearKey();setShowKey(false);setManual('')
              setName(item.name+uiText(' · 本机'));setBaseUrl(item.baseUrl);setProviderId(uniqueId('local-'+new URL(item.baseUrl).port))
              setProtocol('openai-chat');setModels(item.models);setFetchedModels(item.models)
            }}>{item.name} · {item.models.length}</button>)}
          </div>}
          <p className="provider-lead">
            {tab === 'custom'
              ? uiText('连接中转站、自部署服务或其他兼容 OpenAI / Anthropic / Gemini 协议的接口，需填写 API 地址、协议和模型。')
              : uiText('选择常用第三方服务商或本地 Ollama，自动填入官方协议与接口地址，填写密钥即可直接调用。')}
          </p>

          {tab === 'preset' && (
            <div className="provider-preset-grid" role="listbox" aria-label={uiText('选择第三方服务商')}>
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
            <summary>{uiText('高级设置')}</summary>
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
              <small>{uiText('以小写字母开头的标识，在请求中唯一标识该提供商，并用于派生凭据名。')}</small>
            </div>

            <div className="field">
              <label className="field-control">
                <span>{uiText('显示名称')}</span>
                <input
                  autoComplete="off"
                  maxLength={60}
                  placeholder={uiText('显示名称')}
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
                <span>{uiText('API 协议')}</span>
                <span className="select-wrap">
                  <select
                    aria-label={uiText('API 协议')}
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
                <span>{uiText('API 地址')}</span>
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
              <span>{uiText('API 密钥')}</span>
              <span className="password-row">
                <input
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={
                    existing?.hasKey
                      ? uiText('已加密保存在本机，留空则保持原密钥不变')
                      : tab === 'preset' && activePresetObj?.keyOptional
                        ? uiText('本地服务可留空')
                        : uiText('输入 API 密钥')
                  }
                  ref={keyInput}
                  disabled={saving||fetching}
                  onChange={() => {
                    setError('')
                  }}
                />
                <Tool
                  label={showKey ? uiText('隐藏密钥') : uiText('显示密钥')}
                  icon={showKey ? EyeOff : Eye}
                  size={15}
                  onClick={() => setShowKey(!showKey)}
                />
              </span>
            </label>
            {window.astra && (
              <small className="key-note">
                <KeyRound size={12} /> {uiText('密钥通过系统级安全存储加密保存在本机，绝不会随主机配置导出。')}
              </small>
            )}
          </div>

          <hr className="provider-rule" />

          <div className="provider-models-section">
            <div className="provider-models-head">
              <span>{uiText('模型')}</span>
              <button
                type="button"
                className="secondary small-button"
                disabled={fetching}
                onClick={() => void handleFetchModels()}
              >
                {fetching && <LoaderCircle size={13} className="spin" />}
                {uiText('获取可用模型')}
              </button>
            </div>

            {tab==='preset' && <div className="preset-models" role="group" aria-label={uiText('推荐模型')}>
              {[...new Set([...(activePresetObj?.models??[]),...models])].map(m=><label key={m}><input type="checkbox" checked={models.includes(m)} onChange={()=>toggleModel(m)}/><code>{m}</code></label>)}
            </div>}
            {tab==='custom'&&models.length > 0 && (
              <div className="model-chip-list" aria-label={uiText('已添加模型')}>
                {models.map(m => (
                  <span key={m} className="model-chip selected">
                    <code>{m}</code>
                    <button
                      type="button"
                      aria-label={uiText('移除模型 {0}', m)}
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
                  aria-label={uiText('输入模型名称')}
                  placeholder={uiText('输入模型 ID，如 gpt-4.1 / deepseek-chat / claude-sonnet-4-20250514')}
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
                  {uiText('确认')}
                </button>
                <button
                  type="button"
                  className="small-button secondary"
                  onClick={() => {
                    setAddingModel(false)
                    setNewModelInput('')
                  }}
                >
                  {uiText('取消')}
                </button>
              </div>
            ) : (
              <div>
                <button type="button" className="secondary add-model-btn" onClick={() => setAddingModel(true)}>
                  <Plus size={14} /> {uiText('添加模型')}
                </button>
              </div>
            )}

            {fetchedModels.length > 0 && (
              <div className="fetched-models-box">
                <small>{uiText('接口返回的可用模型（点击切换选用，共')} {fetchedModels.length} {uiText('个）：')}</small>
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
              <Trash2 size={14} /> {uiText('移除')}
            </button>
          )}
          <span className="space" />
          <button type="button" className="secondary" onClick={() => ws.dismiss()}>
            {uiText('取消')}
          </button>
          {manual&&<button className="secondary" disabled={saving||fetching} type="button" onClick={()=>void handleSave(true)}>{uiText('按手填模型保存')}</button>}
          <button disabled={saving||fetching} type="submit" className="primary">
            {saving?uiText('检测中…'):tab==='preset'?uiText('测试并启用'):isEditing?uiText('保存提供商'):uiText('创建提供商')}
          </button>
        </footer>
      </form>
    </Frame>
  )
}
