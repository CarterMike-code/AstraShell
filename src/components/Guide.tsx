import { uiText } from '../core/ui-text'
import { useState } from 'react'
import {
  ArrowLeft, ArrowRight, MessageSquare, CheckCircle2, FolderOpen, KeyRound,
  Server, ShieldCheck, HelpCircle, Terminal,
} from 'lucide-react'
import { Frame } from './DialogFrame'
import type { UI } from './common'

const steps = [
  {id:'connect',get title() { return uiText('guide.connectToYourFirstServer') },get subtitle() { return uiText('guide.haveYourHostAddressUsernameAndCredentials') },icon:Server,tips:[
    {get label() { return uiText('guide.enterTheAddress') },get desc() { return uiText('guide.enterUserHostOnTheWelcomeScreen') }},
    {get label() { return uiText('guide.chooseAnAuthenticationMethod') },get desc() { return uiText('guide.useAPasswordPrivateKeyOrSsh') }},
    {get label() { return uiText('guide.verifyTheServer') },get desc() { return uiText('guide.verifyTheSha256FingerprintWithTheAdministrator') }},
  ]},
  {id:'files',get title() { return uiText('guide.manageRemoteFiles') },get subtitle() { return uiText('guide.openFilesInTheBottomPanel') },icon:FolderOpen,tips:[
    {get label() { return uiText('guide.uploadAndDownload') },get desc() { return uiText('guide.dropALocalFileIntoTheWindow') }},
    {get label() { return uiText('guide.selectMultipleItems') },get desc() { return uiText('guide.useCtrlToSelectIndividualItemsOr') }},
    {get label() { return uiText('guide.followDirectoryChanges') },get desc() { return uiText('guide.shellsWithOsc7SupportCanKeep') }},
  ]},
  {id:'ai',get title() { return uiText('guide.connectAnAiAssistant') },get subtitle() { return uiText('guide.chooseHowToAskQuestions') },icon:MessageSquare,tips:[
    {get label() { return uiText('guide.useAnExistingAgent') },get desc() { return uiText('guide.enableMcpAndCopyTheClientConfiguration') }},
    {get label() { return uiText('guide.chatInTheSidePanel') },get desc() { return uiText('guide.chooseAProviderEnterYourApiKey') }},
    {get label() { return uiText('guide.askAboutYourSession') },get desc() { return uiText('guide.selectAnErrorOrRightClickA') }},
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

  return <Frame ws={ws} title={uiText('guide.gettingStarted')} icon={HelpCircle} className="guide-dialog">
    <div className="form-body guide-body">
      <div className="guide-progress" aria-label={uiText('guide.stepP0OfP1', step + 1, steps.length)}>
        {steps.map((item, i) => <button key={item.id} type="button"
          className={'guide-step-dot' + (i === step ? ' active' : i < step ? ' done' : '')}
          onClick={() => setStep(i)}>
          <span>{i < step ? <CheckCircle2 size={13}/> : i + 1}</span>
          <small>{[uiText('guide.connect'), uiText('guide.files'), uiText('guide.ai')][i]}</small>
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
          {step===0?<><button className="small-button" onClick={()=>finish(true)}>{uiText('settings.newConnection')}</button><button className="small-button" onClick={()=>ws.show({type:'import-hosts'})}>{uiText('guide.importHosts')}</button></>:step===1?<button className="small-button" onClick={()=>{finish();ws.switchDrawer('files')}}>{uiText('guide.openFiles')}</button>:<><button className="small-button" onClick={()=>ws.show({type:'ai-bridge'})}>{uiText('guide.connectViaMcp')}</button><button className="small-button" onClick={()=>{finish();ws.openInspector('ai')}}>{uiText('guide.openAiAssistant')}</button></>}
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
        <ArrowLeft size={15}/>{uiText('guide.back')}
      </button>
      <span className="space"/>
      {!last ? <button type="button" className="primary" onClick={() => setStep(step + 1)}>
        {uiText('guide.next')}<ArrowRight size={15}/>
      </button> : <>
        <button type="button" className="secondary" onClick={() => finish(false)}>{uiText('guide.getStarted')}</button>
        <button type="button" className="primary" onClick={() => finish(true)}><Server size={15}/>{uiText('guide.newConnection')}</button>
      </>}
    </footer>
  </Frame>
}
