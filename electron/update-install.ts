import { spawn } from 'node:child_process'
import { uiLocale } from '../src/core/ui-text'
import { verifyStagedInstaller, type SilentInstallPlan } from './update-check'

// A window can veto app.quit(). Only will-quit commits this request, after all
// windows have closed and the main process has flushed application state.
export function prepareSilentInstall(setup: string, plan: SilentInstallPlan) {
  let pending = true
  return {
    setup, version: plan.version,
    cancel() { pending = false },
    async commit() {
      if (!pending) return
      pending = false
      await verifyStagedInstaller(setup, plan.sha256)
      await new Promise<void>((resolve, reject) => {
        // NSIS reads the raw command line. Only argv[0] needs quotes.
        const child = spawn(setup, plan.args, {
          argv0: '"' + setup + '"', windowsVerbatimArguments: true, shell: false,
          detached: true, windowsHide: true, stdio: 'ignore',
          env: {
            ...process.env,
            ASTRASHELL_UPDATE_PID: String(process.pid),
            ASTRASHELL_UPDATE_LOCALE: uiLocale(),
          },
        })
        child.once('error', reject)
        child.once('spawn', () => { child.unref(); resolve() })
      })
    },
  }
}
