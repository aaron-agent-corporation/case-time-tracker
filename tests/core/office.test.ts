import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_BILLING,
  InitialsTakenError,
  NotReviewerError,
  OFFICE_FILE,
  createOffice,
  findOfficeFile,
  joinOffice,
  changeTimekeeper,
  readOffice,
  updateOffice
} from '../../src/core/office'
import { readJson, writeJsonAtomic } from '../../src/core/jsonFile'
import type { OfficeSettings } from '../../src/core/types'

let dir: string
const aaron = { name: 'Aaron Whaley', initials: 'AW' }

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'office-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('office', () => {
  it('findOfficeFile returns the first location with the file, skipping unreachable ones', async () => {
    const a = path.join(dir, 'a')
    const b = path.join(dir, 'b')
    const c = path.join(dir, 'c')
    await fs.mkdir(b)
    await fs.mkdir(c)
    await createOffice(b, aaron)
    await createOffice(c, aaron)
    expect(await findOfficeFile([a, b, c])).toBe(path.join(b, OFFICE_FILE))
    expect(await findOfficeFile([a])).toBeNull()
  })

  it('findOfficeFile refuses to say "none" when a location could not be checked', async () => {
    const a = path.join(dir, 'a')
    const b = path.join(dir, 'b')
    await fs.mkdir(a)
    await fs.mkdir(b)
    const hungAt = (loc: string) => async <T>(l: string, fn: () => Promise<T>): Promise<T> => {
      if (l === loc) throw Object.assign(new Error('not responding'), { code: 'ETIMEDOUT' })
      return fn()
    }
    await expect(findOfficeFile([a, b], hungAt(b))).rejects.toThrow(/couldn't check .*b/i)
    await createOffice(a, aaron)
    expect(await findOfficeFile([b, a], hungAt(b))).toBe(path.join(a, OFFICE_FILE)) // found elsewhere: fine
  })

  it('createOffice writes defaults with the creator as reviewer and timekeeper', async () => {
    const { path: p, office } = await createOffice(dir, { name: 'Aaron Whaley', initials: 'aw' })
    expect(p).toBe(path.join(dir, OFFICE_FILE))
    expect(office).toEqual({
      version: 1,
      billing: DEFAULT_BILLING,
      reviewers: ['AW'],
      timekeepers: [aaron]
    })
    expect(DEFAULT_BILLING).toEqual({ incrementMinutes: 6, rounding: 'up', minimumMinutes: null })
    expect(await readJson(p)).toEqual({ ok: true, value: office })
  })

  it('joinOffice adds a new person and is a no-op for an existing one', async () => {
    const { path: p } = await createOffice(dir, aaron)
    const amy = { name: 'Amy Wu', initials: 'ay' }
    const after = await joinOffice(p, amy)
    expect(after.timekeepers).toEqual([aaron, { name: 'Amy Wu', initials: 'AY' }])
    const again = await joinOffice(p, { name: ' amy wu ', initials: 'AY' })
    expect(again.timekeepers).toHaveLength(2)
  })

  it('joinOffice throws InitialsTakenError naming the existing person', async () => {
    const { path: p } = await createOffice(dir, aaron)
    const err = await joinOffice(p, { name: 'Amy Wu', initials: 'aw' }).catch((e) => e)
    expect(err).toBeInstanceOf(InitialsTakenError)
    expect(err.message).toBe('Initials AW are already used by Aaron Whaley')
  })

  it('readOffice returns the file when readable', async () => {
    const { path: p, office } = await createOffice(dir, aaron)
    expect(await readOffice(p, null)).toEqual({ office, stale: false })
  })

  it('readOffice falls back to the cache when the file is missing or corrupt', async () => {
    const { path: p, office } = await createOffice(dir, aaron)
    await fs.rm(p)
    expect(await readOffice(p, office)).toEqual({ office, stale: true })
    await fs.writeFile(p, '{nope', 'utf8')
    expect(await readOffice(p, office)).toEqual({ office, stale: true })
  })

  it('readOffice throws when unreadable and there is no cache', async () => {
    await expect(readOffice(path.join(dir, OFFICE_FILE), null)).rejects.toThrow()
  })

  it('readOffice keeps the cache when the path cannot be read at all', async () => {
    const { office } = await createOffice(dir, aaron)
    // reading a directory as a file yields EISDIR, a non-ENOENT IO error
    const asDir = path.join(dir, 'isdir')
    await fs.mkdir(asDir)
    expect(await readOffice(asDir, office)).toEqual({ office, stale: true })
  })

  it('updateOffice rejects non-reviewers', async () => {
    const { path: p } = await createOffice(dir, aaron)
    await expect(
      updateOffice(p, { name: 'Amy Wu', initials: 'AY' }, (o) => o)
    ).rejects.toBeInstanceOf(NotReviewerError)
  })

  it('updateOffice re-reads the file before applying the change', async () => {
    const { path: p, office } = await createOffice(dir, aaron)
    // another machine adds a timekeeper after we last read
    const other: OfficeSettings = {
      ...office,
      timekeepers: [...office.timekeepers, { name: 'Amy Wu', initials: 'AY' }]
    }
    await writeJsonAtomic(p, other)
    const result = await updateOffice(p, aaron, (o) => ({
      ...o,
      billing: { ...o.billing, incrementMinutes: 15 }
    }))
    expect(result.timekeepers).toHaveLength(2)
    expect(result.billing.incrementMinutes).toBe(15)
    expect(await readJson(p)).toEqual({ ok: true, value: result })
  })

  it('updateOffice honors reviewer status in the freshly read file', async () => {
    const { path: p, office } = await createOffice(dir, aaron)
    await writeJsonAtomic(p, { ...office, reviewers: ['ZZ'] })
    await expect(updateOffice(p, aaron, (o) => o)).rejects.toBeInstanceOf(NotReviewerError)
  })

  it('updateOffice throws when the file is unreadable rather than using defaults', async () => {
    await expect(updateOffice(path.join(dir, OFFICE_FILE), aaron, (o) => o)).rejects.toThrow()
  })

  it('changeTimekeeper renames in place, adds new initials with reviewer rights, refuses someone else\'s', async () => {
    const { path: file } = await createOffice(dir, aaron)
    await joinOffice(file, { name: 'Bea Bell', initials: 'BB' })
    let o = await changeTimekeeper(file, aaron, { name: 'Aaron J. Whaley', initials: 'aw' })
    expect(o.timekeepers).toEqual([{ name: 'Aaron J. Whaley', initials: 'AW' }, { name: 'Bea Bell', initials: 'BB' }])
    o = await changeTimekeeper(file, { name: 'Aaron J. Whaley', initials: 'AW' }, { name: 'Aaron J. Whaley', initials: 'AJ' })
    expect(o.timekeepers.map((t) => t.initials)).toEqual(['AW', 'BB', 'AJ'])
    expect(o.reviewers).toEqual(['AW', 'AJ'])
    await expect(changeTimekeeper(file, { name: 'Aaron J. Whaley', initials: 'AJ' }, { name: 'Aaron', initials: 'BB' }))
      .rejects.toBeInstanceOf(InitialsTakenError)
    expect((await readJson<OfficeSettings>(file))).toMatchObject({ ok: true, value: { reviewers: ['AW', 'AJ'] } })
  })
})

