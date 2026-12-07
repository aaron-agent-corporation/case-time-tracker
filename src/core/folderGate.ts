import path from 'node:path'

/** Runs `fn`, which reads or writes inside `location` (a case location). FolderGate.run is one. */
export type FolderRunner = <T>(location: string, fn: () => Promise<T>) => Promise<T>
/** Runs `fn` straight away, unguarded. */
export const runDirect: FolderRunner = (_location, fn) => fn()

/** A shared folder didn't answer in time. Carries an ETIMEDOUT code so callers treat it like any filesystem error. */
export class FolderNotRespondingError extends Error {
  readonly code = 'ETIMEDOUT'
  constructor(readonly location: string) {
    super(`The folder ${location} is not responding. Your time is safe on this computer and will be saved there when it answers again.`)
    this.name = 'FolderNotRespondingError'
  }
}

/**
 * Every read and write of a case location goes through here. A network share that stops answering blocks
 * each file call made on it inside one of Node's few I/O threads, and those calls can't be cancelled; once
 * all the threads are blocked, even saves to this computer wait behind them. So per location:
 *
 * - operations run one at a time (a hung share can hold at most one thread);
 * - one that takes longer than the timeout is given up on, and the location counts as stuck until it
 *   finally finishes; while stuck, new and waiting operations fail at once without touching the folder.
 *
 * An operation passed to `run` must make its file calls one after another, not several at once.
 */
export class FolderGate {
  private readonly tails = new Map<string, Promise<void>>()
  private readonly stuck = new Set<string>()

  /**
   * `onRecovered(location, ok)` is called when a stuck location's operation finally ends: `ok` is true if it
   * succeeded (the location answers again), false if it ended in an error (reachable but failing).
   */
  constructor(
    private readonly timeoutMs: number,
    private readonly onRecovered?: (location: string, ok: boolean) => void
  ) {}

  isStuck(location: string): boolean {
    return this.stuck.has(key(location))
  }

  /**
   * Runs `fn` when the location's earlier operations are done. Rejects with FolderNotRespondingError if the
   * location is stuck, if `fn` doesn't finish within the timeout (the location then counts as stuck), or if
   * it waited in line longer than the timeout (then `fn` never runs; the location isn't marked stuck).
   */
  run<T>(location: string, fn: () => Promise<T>): Promise<T> {
    const k = key(location)
    if (this.stuck.has(k)) return Promise.reject(new FolderNotRespondingError(location))
    const prev = this.tails.get(k) ?? Promise.resolve()
    let started = false
    let expired = false
    let resolveResult!: (v: T) => void
    let rejectResult!: (e: unknown) => void
    const result = new Promise<T>((res, rej) => {
      resolveResult = res
      rejectResult = rej
    })
    const waitTimer = setTimeout(() => {
      if (started) return
      expired = true
      rejectResult(new FolderNotRespondingError(location))
    }, this.timeoutMs)
    // The location's next operation may start once this one finishes, is given up on, or expired in line.
    const turn = prev.then(() => {
      clearTimeout(waitTimer)
      if (expired) return
      started = true
      return this.start(k, location, fn).then(resolveResult, rejectResult)
    })
    const tail = turn.then(
      () => undefined,
      () => undefined
    )
    this.tails.set(k, tail)
    void tail.then(() => {
      if (this.tails.get(k) === tail) this.tails.delete(k)
    })
    return result
  }

  private start<T>(k: string, location: string, fn: () => Promise<T>): Promise<T> {
    if (this.stuck.has(k)) return Promise.reject(new FolderNotRespondingError(location))
    let work: Promise<T>
    try {
      work = fn()
    } catch (e) {
      return Promise.reject(e)
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        this.stuck.add(k)
        const clear = (ok: boolean) => {
          this.stuck.delete(k)
          this.onRecovered?.(location, ok)
        }
        work.then(
          () => clear(true),
          () => clear(false)
        )
        reject(new FolderNotRespondingError(location))
      }, this.timeoutMs)
    })
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
  }
}

/** One key per folder however its path is written (trailing separators, `..`, letter case on Windows/macOS). */
function key(location: string): string {
  const p = path.resolve(location)
  return process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p
}
