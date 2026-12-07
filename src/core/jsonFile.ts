import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'

export type ReadResult<T> = { ok: true; value: T } | { ok: false; reason: 'missing' | 'corrupt' }

/** Waits between rename attempts: 5 tries over about a second (Windows antivirus/indexers briefly lock files). */
export const RENAME_RETRY_DELAYS_MS = [100, 200, 300, 400]
const RETRYABLE = new Set(['EPERM', 'EACCES', 'EBUSY'])
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(from, to)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? ''
      if (!RETRYABLE.has(code) || attempt >= RENAME_RETRY_DELAYS_MS.length) throw err
      await sleep(RENAME_RETRY_DELAYS_MS[attempt])
    }
  }
}

export async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  const tmp = `${path}.tmp-${randomUUID()}`
  try {
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
    await renameWithRetry(tmp, path)
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw err
  }
}

export async function readJson<T>(path: string): Promise<ReadResult<T>> {
  let text: string
  try {
    text = await fs.readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ok: false, reason: 'missing' }
    throw err
  }
  try {
    return { ok: true, value: JSON.parse(text) as T }
  } catch {
    return { ok: false, reason: 'corrupt' }
  }
}
