import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'

export type ReadResult<T> = { ok: true; value: T } | { ok: false; reason: 'missing' | 'corrupt' }

export async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  const tmp = `${path}.tmp-${randomUUID()}`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  try {
    await fs.rename(tmp, path)
  } catch (err) {
    await fs.rm(tmp, { force: true })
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
