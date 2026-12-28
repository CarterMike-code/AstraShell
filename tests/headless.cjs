// Isolate native dialogs, user files and window visibility for the desktop regression.
const {app}=require('electron')
const path=require('node:path')
const fs=require('node:fs')
const profile=process.env.ASTRA_DISPOSABLE_PROFILE
if(!profile || !fs.realpathSync(profile).startsWith(fs.realpathSync('.cache')+path.sep))throw new Error('Expected a disposable test profile')
const clockOffset = Number(process.env.ASTRA_TEST_CLOCK_OFFSET_MS || 0)
if (Number.isFinite(clockOffset) && clockOffset !== 0) {
  const realNow = Date.now.bind(Date)
  Date.now = () => realNow() + clockOffset
}
const downloads=path.join(profile,'Downloads')
fs.mkdirSync(downloads,{recursive:true})
app.setPath('userData',profile)
app.setPath('home',profile)
app.setPath('appData',profile)
app.setPath('downloads',downloads)
app.on('browser-window-created',(_,win)=>{
  win.webContents.setBackgroundThrottling(false)
  win.show=()=>{}
  win.focus=()=>{}
  win.showInactive=()=>{}
})
try{require('../desktop/main.cjs')}catch(e){console.error('Test bootstrap failed',e.message);app.exit(2)}
