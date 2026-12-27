import { uiText } from '../core/ui-text'
import { useState } from 'react'
import {
  ArrowLeft, ArrowRight, MessageSquare, CheckCircle2, FolderOpen, KeyRound,
  Server, ShieldCheck, HelpCircle, Terminal,
} from 'lucide-react'
import { Frame } from './DialogFrame'
import type { UI } from './common'

const steps = [
  {id:'connect',get title() { return uiText('连接第一台服务器') },get subtitle() { return uiText('准备地址、用户名和登录凭据') },icon:Server,tips:[
    {get label() { return uiText('粘贴地址') },get desc() { return uiText('在欢迎页输入 root@主机地址，或粘贴 ssh -p 2222 ubuntu@example.com。') }},
    {get label() { return uiText('选择登录方式') },get desc() { return uiText('可使用密码、私钥或系统 SSH Agent。勾选记住后，登录成功才会加密保存密码或私钥路径。') }},
    {get label() { return uiText('核对服务器身份') },get desc() { return uiText('首次连接请向管理员核对 SHA256 指纹。指纹改变时连接会被阻止，请先确认原因。') }},
  ]},
  {id:'files',get title() { return uiText('管理远程文件') },get subtitle() { return uiText('打开底部的文件管理面板') },icon:FolderOpen,tips:[
    {get label() { return uiText('上传和下载') },get desc() { return uiText('把本机文件拖进窗口上传。右键文件或文件夹即可下载。') }},
    {get label() { return uiText('批量选择') },get desc() { return uiText('按住 Ctrl 逐项选择，或按住 Shift 选择连续多项。删除目录前请先确认它为空。') }},
    {get label() { return uiText('同步目录') },get desc() { return uiText('支持 OSC 7 的终端在切换目录后会更新文件面板。也可以右键文件夹，让终端进入此目录。') }},
  ]},
  {id:'ai',get title() { return uiText('使用 MCP 或 AI 助手') },get subtitle() { return uiText('选择你习惯的提问方式') },icon:MessageSquare,tips:[
    {get label() { return uiText('已有 Agent') },get desc() { return uiText('打开 MCP，复制对应客户端配置。初始权限为只读，令牌只交给信任的本机客户端。') }},
    {get label() { return uiText('在右侧对话') },get desc() { return uiText('选择常用服务商，填写 API 密钥并测试。也可以选择本地 Ollama。') }},
    {get label() { return uiText('带着问题提问') },get desc() { return uiText('选中报错文字或右键配置文件，先查看自动填入的内容，确认没有敏感信息后再发送。') }},
  ]},
]

export function GuideDialog({ ws }: UI) {
  const [step, setStep] = useState(0)
  const current = steps[step]
  const Icon = current.icon
  const last = step === steps.length - 1

  const finish = (openNewHost = false) => {
    ws.markGuideSeen()
    if (openNewHost) ws.show({ type: 'host' })
    else ws.dismiss()
  }

  return <Frame ws={ws} title={uiText('新手上手向导')} icon={HelpCircle} className="guide-dialog">
    <div className="form-body guide-body">
      <div className="guide-progress" aria-label={uiText('步骤 {0} / {1}', step + 1, steps.length)}>
        {steps.map((item, i) => <button key={item.id} type="button"
          className={'guide-step-dot' + (i === step ? ' active' : i < step ? ' done' : '')}
          onClick={() => setStep(i)}>
          <span>{i < step ? <CheckCircle2 size={13}/> : i + 1}</span>
          <small>{[uiText('连服务器'), uiText('管文件'), uiText('用 AI')][i]}</small>
        </button>)}
      </div>

      <div className="guide-card" key={current.id}>
        <div className="guide-card-head">
          <span className="guide-icon"><Icon size={22}/></span>
          <div>
            <h3>{current.title}</h3>
            <p>{current.subtitle}</p>
          </div>
        </div>
        <div className="button-group guide-links">
          {step===0?<><button className="small-button" onClick={()=>finish(true)}>{uiText('新建连接')}</button><button className="small-button" onClick={()=>ws.show({type:'import-hosts'})}>{uiText('导入主机')}</button></>:step===1?<button className="small-button" onClick={()=>{finish();ws.switchDrawer('files')}}>{uiText('打开文件管理')}</button>:<><button className="small-button" onClick={()=>ws.show({type:'ai-bridge'})}>{uiText('接入 MCP')}</button><button className="small-button" onClick={()=>{finish();ws.openInspector('ai')}}>{uiText('打开 AI 助手')}</button></>}
        </div>
        <div className="guide-tips">
          {current.tips.map((tip, i) => <div key={tip.label} className="guide-tip">
            <span className="guide-tip-num">
              {step === 0 && i === 0 && <Server size={14}/>}
              {step === 0 && i === 1 && <Terminal size={14}/>}
              {step === 0 && i === 2 && <KeyRound size={14}/>}
              {step === 1 && <ShieldCheck size={14}/>}
              {step === 2 && i === 0 && <FolderOpen size={14}/>}
              {step === 2 && i === 1 && <Terminal size={14}/>}
              {step === 2 && i === 2 && <MessageSquare size={14}/>}
            </span>
            <div>
              <strong>{tip.label}</strong>
              <p>{tip.desc}</p>
            </div>
          </div>)}
        </div>
      </div>
    </div>

    <footer className="dialog-actions">
      <button type="button" className="secondary" disabled={step === 0} onClick={() => setStep(step - 1)}>
        <ArrowLeft size={15}/>{uiText('上一步')}
      </button>
      <span className="space"/>
      {!last ? <button type="button" className="primary" onClick={() => setStep(step + 1)}>
        {uiText('下一步')}<ArrowRight size={15}/>
      </button> : <>
        <button type="button" className="secondary" onClick={() => finish(false)}>{uiText('开始体验')}</button>
        <button type="button" className="primary" onClick={() => finish(true)}><Server size={15}/>{uiText('新建我的连接')}</button>
      </>}
    </footer>
  </Frame>
}
