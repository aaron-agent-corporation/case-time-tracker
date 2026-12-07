/**
 * Messages for one window, held until its page has loaded (the preload buffers them for late subscribers).
 * A reload or a renderer crash starts holding again, so nothing is sent to a page that isn't listening yet;
 * the reloaded page fetches the current state itself (which includes any open timer question). Only the
 * latest state message is kept; other messages are all kept, in order.
 */
export class Outbox {
  private ready = false
  private queue: [string, unknown][] = []

  constructor(
    private readonly send: (channel: string, payload: unknown) => void,
    private readonly stateChannel: string
  ) {}

  /** The page started loading (first load or a reload). */
  loading(): void {
    this.ready = false
  }

  /** The renderer process crashed or was killed. */
  crashed(): void {
    this.ready = false
  }

  /** The page finished loading: send everything held. */
  loaded(): void {
    this.ready = true
    for (const [channel, payload] of this.queue.splice(0)) this.send(channel, payload)
  }

  post(channel: string, payload: unknown): void {
    if (this.ready) return this.send(channel, payload)
    if (channel === this.stateChannel) this.queue = this.queue.filter(([c]) => c !== this.stateChannel)
    this.queue.push([channel, payload])
  }
}
