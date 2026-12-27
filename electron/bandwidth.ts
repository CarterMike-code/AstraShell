// A single FIFO across uploads, downloads and relays. A stream can only enqueue
// its next chunk after the preceding callback fires. No per-file burst allowance.
interface Ticket {
  remaining: number
  signal: AbortSignal
  cancel: () => void
  finish: (err?: Error) => void
}

export class Bandwidth {
  private queue: Ticket[] = []
  private last = 0
  private rate = 0
  private timer?: ReturnType<typeof setTimeout>
  get limit() { return this.rate }
  set limit(value: number) {
    this.advance()
    this.rate = Number.isFinite(value) && value >= 1 ? Math.floor(value) : 0
    this.schedule()
  }
  take(bytes: number, signal: AbortSignal, finish: Ticket['finish']) {
    if (signal.aborted) return finish(new Error('已取消'))
    if (!this.rate || bytes <= 0) return finish()
    if (!this.queue.length) this.last = performance.now()
    const ticket:Ticket = { remaining: bytes, signal, finish, cancel: () => {
      this.advance()
      const index = this.queue.indexOf(ticket)
      if (index >= 0) {
        this.queue.splice(index,1)
        ticket.finish(new Error('已取消'))
      }
      this.schedule()
    }}
    signal.addEventListener('abort', ticket.cancel, {once:true})
    this.queue.push(ticket)
    if (this.queue.length === 1) this.schedule()
  }
  private advance() {
    const now = performance.now()
    let paid = (now - this.last) * this.rate / 1000
    this.last = now
    while (this.queue.length && paid > 0) {
      const task = this.queue[0]
      const used = Math.min(paid, task.remaining)
      task.remaining -= used
      paid -= used
      if (task.remaining > 0) break
      this.queue.shift()
      task.signal.removeEventListener('abort', task.cancel)
      queueMicrotask(() => task.finish(task.signal.aborted ? new Error('已取消') : undefined))
    }
  }
  private schedule() {
    clearTimeout(this.timer)
    if (!this.rate) {
      for (const ticket of this.queue.splice(0)) {
        ticket.signal.removeEventListener('abort', ticket.cancel)
        ticket.finish(ticket.signal.aborted ? new Error('已取消') : undefined)
      }
      return
    }
    if (!this.queue.length) return
    const ms = Math.min(2147483646, Math.ceil(this.queue[0].remaining * 1000 / this.rate))
    this.timer = setTimeout(() => { this.advance(); this.schedule() }, ms)
  }
}
