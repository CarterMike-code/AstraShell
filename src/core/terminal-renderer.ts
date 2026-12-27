import type { Terminal } from '@xterm/xterm'
import type { WebglAddon } from '@xterm/addon-webgl'

let hardware: boolean | undefined
function supportsHardware() {
  if (hardware !== undefined) return hardware
  const gl = document.createElement('canvas').getContext('webgl2', {failIfMajorPerformanceCaveat:true})
  if (!gl) return hardware=false
  try {
    const debug=gl.getExtension('WEBGL_debug_renderer_info')
    const name=debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
    return hardware=!/swiftshader|llvmpipe|softpipe|software|warp\b/i.test(name || '')
  } finally {
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}

const createAddon=async()=>new (await import('@xterm/addon-webgl')).WebglAddon()

/** The DOM renderer remains available throughout loading. Dispose even a failed
 * activation because xterm registers an addon before calling its activate(). */
export class TerminalRenderer {
  private gpu?: WebglAddon
  private generation = 0
  private failed = false
  constructor(
    private terminal:Terminal, private changed:()=>void,
    private supported=supportsHardware, private load=createAddon,
  ) {}
  get mode() { return this.gpu ? 'WebGL' : 'DOM' }
  dispose() {
    ++this.generation
    const gpu = this.gpu
    this.gpu = undefined
    gpu?.dispose()
  }
  async enable() {
    if (this.gpu || this.failed || !this.terminal.element) return
    const generation=++this.generation
    try {
      if (!this.supported()) return
      const gpu=await this.load()
      if (generation!==this.generation) { gpu.dispose(); return }
      this.gpu=gpu
      gpu.onContextLoss(()=>{
        if (this.gpu!==gpu) return
        this.failed=true
        this.dispose()
        this.changed()
      })
      this.terminal.loadAddon(gpu)
      this.changed()
    } catch {
      if (generation!==this.generation) return
      this.failed=true
      this.dispose()
      this.changed()
    }
  }
}

export function ligatureRanges(text:string):[number,number][] {
  const ranges:[number,number][]=[]
  for (const m of text.matchAll(/===|!==|>>>|<<<|<=>|<->|==|!=|>=|<=|=>|->|<-|&&|\|\||::|\?\?|\?\.|<<|>>|\+\+|--|:=|\/\*|\*\/|\/\/|\*\*|\.\.\./g)) {
    ranges.push([m.index!,m.index!+m[0].length])
  }
  return ranges
}
