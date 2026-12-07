import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readJson, writeJsonAtomic } from '../../src/core/jsonFile'

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jsonfile-'))
})
afterEach(async () => {
  vi.restoreAllMocks()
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

  it('retries a rename refused with EPERM/EACCES/EBUSY (Windows file locks) and then succeeds', async () => {
    const p = path.join(dir, 'a.json')
    const real = fs.rename.bind(fs)
    const rename = vi.spyOn(fs, 'rename')
      .mockRejectedValueOnce(Object.assign(new Error('perm'), { code: 'EPERM' }))
      .mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EBUSY' }))
      .mockImplementation(real)
    await writeJsonAtomic(p, { x: 1 })
    expect(rename).toHaveBeenCalledTimes(3)
    expect(await readJson(p)).toEqual({ ok: true, value: { x: 1 } })
    expect(await fs.readdir(dir)).toEqual(['a.json'])
  })

  it('gives up after about 5 tries over about a second and removes the temp file', async () => {
    const rename = vi.spyOn(fs, 'rename').mockRejectedValue(Object.assign(new Error('locked'), { code: 'EACCES' }))
    const t0 = Date.now()
    await expect(writeJsonAtomic(path.join(dir, 'a.json'), { x: 1 })).rejects.toThrow('locked')
    expect(rename).toHaveBeenCalledTimes(5)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(800)
    expect(await fs.readdir(dir)).toEqual([])
  })

  it('removes the temp file when writing it fails', async () => {
    const real = fs.writeFile.bind(fs)
    vi.spyOn(fs, 'writeFile').mockImplementationOnce(async (file, _data) => {
      await real(file as string, '{"half', 'utf8') // partly written, then the disk fills up
      throw Object.assign(new Error('no space'), { code: 'ENOSPC' })
    })
    await expect(writeJsonAtomic(path.join(dir, 'a.json'), { x: 1 })).rejects.toThrow('no space')
    expect(await fs.readdir(dir)).toEqual([])
  })
})

