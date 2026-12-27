/** Batches terminal output for hidden tabs so background sessions cannot stall the active renderer. */
export class OutputCoalescer {
  private chunks: string[] = []
  private acks: Array<() => void> = []
  private timer: ReturnType<typeof setTimeout> | undefined
  hidden = false
  writes = 0
  flushes = 0

  constructor(
    private readonly write: (text: string, done?: () => void) => void,
    private readonly delayMs = 48,
    private readonly schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout> = setTimeout,
    private readonly cancel: (id: ReturnType<typeof setTimeout>) => void = clearTimeout,
  ) {}

  setHidden(hidden: boolean) {
    this.hidden = hidden
    if (!hidden) this.flush()
  }

  push(text: string, ack?: () => void) {
    if (!text) {
      ack?.()
      return
    }
    if (!this.hidden) {
      this.writes++
      this.write(text, ack)
      return
    }
    this.chunks.push(text)
    if (ack) this.acks.push(ack)
    if (this.timer === undefined) {
      this.timer = this.schedule(() => this.flush(), this.delayMs)
    }
  }

  flush() {
    if (this.timer !== undefined) {
      this.cancel(this.timer)
      this.timer = undefined
    }
    if (!this.chunks.length) return
    const text = this.chunks.join('')
    const acks = this.acks
    this.chunks = []
    this.acks = []
    this.flushes++
    this.writes++
    this.write(text, acks.length ? () => { for (const ack of acks) ack() } : undefined)
  }

  dispose() {
    this.flush()
  }
}
