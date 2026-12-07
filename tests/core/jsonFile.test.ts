import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readJson, writeJsonAtomic } from '../../src/core/jsonFile'

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jsonfile-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('jsonFile', () => {
  it('round-trips and leaves no temp file', async () => {
    const p = path.join(dir, 'a.json')
    await writeJsonAtomic(p, { x: 1, y: ['z'] })
    expect(await readJson(p)).toEqual({ ok: true, value: { x: 1, y: ['z'] } })
    await writeJsonAtomic(p, { x: 2 })
    expect(await readJson(p)).toEqual({ ok: true, value: { x: 2 } })
    const files = await fs.readdir(dir)
    expect(files).toEqual(['a.json'])
    expect(files.some((f) => f.includes('.tmp'))).toBe(false)
  })

  it('reports a missing file', async () => {
    expect(await readJson(path.join(dir, 'nope.json'))).toEqual({ ok: false, reason: 'missing' })
  })

  it('reports a corrupt file', async () => {
    const p = path.join(dir, 'bad.json')
    await fs.writeFile(p, '{not json')
    expect(await readJson(p)).toEqual({ ok: false, reason: 'corrupt' })
  })

  it('cleans up the temp file and rethrows when rename fails', async () => {
    const target = path.join(dir, 'isdir')
    await fs.mkdir(target)
    await fs.writeFile(path.join(target, 'child'), 'x')
    await expect(writeJsonAtomic(target, { a: 1 })).rejects.toThrow()
    expect(await fs.readdir(dir)).toEqual(['isdir'])
  })
})
