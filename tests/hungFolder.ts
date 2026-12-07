import { closeSync, constants, openSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

/**
 * A named pipe stands in for a file on a network share whose server stopped answering: opening it to read
 * blocks one of Node's I/O threads until something opens the other end. macOS and Linux only.
 */
export const canHang = process.platform !== 'win32'

export function makeHungFile(path: string): void {
  execFileSync('mkfifo', [path])
}

/** Lets every read still blocked on the pipe finish (they then see an empty file). */
export async function release(path: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    try {
      closeSync(openSync(path, constants.O_WRONLY | constants.O_NONBLOCK))
    } catch {
      // no reader waiting right now
    }
    await new Promise((r) => setTimeout(r, 10))
  }
}

/** 'done' if `p` settles within `ms`, else 'blocked'. */
export function within(p: Promise<unknown>, ms: number): Promise<'done' | 'blocked'> {
  return Promise.race([
    p.then(() => 'done' as const, () => 'done' as const),
    new Promise<'blocked'>((r) => setTimeout(() => r('blocked'), ms))
  ])
}
