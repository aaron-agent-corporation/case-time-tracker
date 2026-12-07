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

  /** `onRecovered` is called with the location when a stuck location's operation finally finishes. */
  constructor(
    private readonly timeoutMs: number,
    private readonly onRecovered?: (location: string) => void
  ) {}

  isStuck(location: string): boolean {
    return this.stuck.has(key(location))
  }

  run<T>(location: string, fn: () => Promise<T>): Promise<T> {
    const k = key(location)
    if (this.stuck.has(k)) return Promise.reject(new FolderNotRespondingError(location))
    const prev = this.tails.get(k) ?? Promise.resolve()
    const result = prev.then(() => this.start(k, location, fn))
    // The next operation may start once this one finishes or is given up on.
    const tail = result.then(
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
    const work = fn()
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        this.stuck.add(k)
        const clear = () => {
          this.stuck.delete(k)
          this.onRecovered?.(location)
        }
        work.then(clear, clear)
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
