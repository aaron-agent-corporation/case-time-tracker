import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { LocalBackup, findMovedCases } from '../../src/core/backup'
import { appendRecords, type LogRecord } from '../../src/core/changeLog'
import type { CaseRef, Profile } from '../../src/core/types'

const io = vi.hoisted(() => ({ failSaves: false }))
vi.mock('../../src/core/jsonFile', async (orig) => {
  const m = await orig<typeof import('../../src/core/jsonFile')>()
  return {
    ...m,
    writeJsonAtomic: async (path: string, data: unknown) => {
      if (io.failSaves) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
      return m.writeJsonAtomic(path, data)
    }
  }
})

const A: Profile = { name: 'Alice Adams', initials: 'AA', installId: 'inst-a' }
const vals = { start: '2026-12-06T09:00:00-05:00', end: '2026-12-06T10:00:00-05:00', description: 'x' }
const create = (id: string, at = '2026-12-06T10:00:00-05:00'): LogRecord => ({
  kind: 'create', entryId: id, at, by: A, timekeeper: A, values: vals
})
const update = (id: string, at: string): LogRecord => ({ kind: 'update', entryId: id, at, by: A, values: vals })

let dir: string
const caseRef = (name: string): CaseRef => ({ key: join(dir, 'cases', name), name, locationPath: join(dir, 'cases') })

beforeEach(async () => { io.failSaves = false; dir = await fs.mkdtemp(join(tmpdir(), 'bk-')) })
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })

describe('LocalBackup', () => {
  it('persists records as pending and reloads them', async () => {
    const b = await LocalBackup.load(join(dir, 'ud'))
    await b.add(caseRef('Smith'), create('e1'))
    const b2 = await LocalBackup.load(join(dir, 'ud'))
    expect(b2.pending()).toEqual([{ caseKey: caseRef('Smith').key, caseName: 'Smith', record: create('e1') }])
    expect(b2.recordsFor(caseRef('Smith').key)).toEqual([create('e1')])
  })

  it('markSynced marks only the given records, not a later unsent record for the same entry', async () => {
    const c = caseRef('Smith')
    const b = await LocalBackup.load(dir)
    const r1 = create('e1', '2026-12-06T10:00:00-05:00')
    const r2 = update('e1', '2026-12-06T11:00:00-05:00')
    await b.add(c, r1)
    await b.add(c, r2)
    await b.markSynced(c.key, [r1])
    expect(b.pending().map((p) => p.record)).toEqual([r2])
    const reloaded = await LocalBackup.load(dir)
    expect(reloaded.pending().map((p) => p.record)).toEqual([r2])
    expect(reloaded.recordsFor(c.key)).toEqual([r1, r2])
  })

  it('keeps a change repeated within one second (B, then C, then B again)', async () => {
    const c = caseRef('Smith')
    const b = await LocalBackup.load(dir)
    const toB = { ...update('e1', '2026-12-06T11:00:00-05:00'), values: { ...vals, description: 'B' } }
    const toC = { ...toB, values: { ...vals, description: 'C' } }
    await b.add(c, toB)
    await b.add(c, toC)
    await b.add(c, toB)
    expect(b.recordsFor(c.key)).toEqual([toB, toC, toB])
    expect((await LocalBackup.load(dir)).recordsFor(c.key)).toEqual([toB, toC, toB])
  })

  it('markSynced marks one stored copy per written record, so a repeat added after the write stays pending', async () => {
    const c = caseRef('Smith')
    const b = await LocalBackup.load(dir)
    const r = update('e1', '2026-12-06T11:00:00-05:00')
    await b.add(c, r)
    const written = b.recordsFor(c.key)
    await b.add(c, r) // the same change made again before the write finished
    await b.markSynced(c.key, written)
    expect(b.pending().map((p) => p.record)).toEqual([r])
    await b.markSynced(c.key, b.recordsFor(c.key))
    expect(b.pending()).toEqual([])
  })

  it('keeps two same-second records that differ in values, and marks only the written one', async () => {
    const c = caseRef('Smith')
    const b = await LocalBackup.load(dir)
    const u1 = { ...update('e1', '2026-12-06T11:00:00-05:00'), values: { ...vals, description: 'a' } }
    const u2 = { ...update('e1', '2026-12-06T11:00:00-05:00'), values: { ...vals, description: 'b' } }
    await b.add(c, u1)
    await b.add(c, u2)
    expect(b.recordsFor(c.key)).toEqual([u1, u2])
    await b.markSynced(c.key, [u1])
    expect(b.pending().map((p) => p.record)).toEqual([u2])
  })

  it('relink moves records to the new key and name', async () => {
    const b = await LocalBackup.load(dir)
    await b.add(caseRef('Old'), create('e1'))
    await b.relink(caseRef('Old').key, caseRef('New').key, 'New')
    expect(b.recordsFor(caseRef('Old').key)).toEqual([])
    expect(b.pending()[0]).toMatchObject({ caseKey: caseRef('New').key, caseName: 'New' })
  })

  it('a failed add leaves memory unchanged (M3)', async () => {
    const c = caseRef('Smith')
    const b = await LocalBackup.load(dir)
    io.failSaves = true
    await expect(b.add(c, create('e1'))).rejects.toThrow('disk full')
    expect(b.pending()).toEqual([])
    expect(b.recordsFor(c.key)).toEqual([])
    io.failSaves = false
    await b.add(c, create('e1'))
    expect(b.recordsFor(c.key)).toEqual([create('e1')])
  })

  it('a failed markSynced leaves the records pending in memory (M3)', async () => {
    const c = caseRef('Smith')
    const b = await LocalBackup.load(dir)
    await b.add(c, create('e1'))
    io.failSaves = true
    await expect(b.markSynced(c.key, [create('e1')])).rejects.toThrow('disk full')
    expect(b.pending().map((p) => p.record)).toEqual([create('e1')])
  })

  it('concurrent adds all persist (each save builds on the previous one)', async () => {
    const c = caseRef('Smith')
    const b = await LocalBackup.load(dir)
    await Promise.all(['a', 'b', 'c', 'd'].map((id) => b.add(c, create(id))))
    expect((await LocalBackup.load(dir)).recordsFor(c.key).map((r) => r.entryId).sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('moves a corrupt backup aside and starts empty', async () => {
    await fs.writeFile(join(dir, 'backup.json'), '{nope', 'utf8')
    const b = await LocalBackup.load(dir)
    expect(b.pending()).toEqual([])
    expect((await fs.readdir(dir)).some((n) => n.startsWith('backup.corrupt-'))).toBe(true)
  })
})

describe('findMovedCases', () => {
  it('finds a renamed folder by this install log file', async () => {
    const old = caseRef('Old Name')
    const renamed = caseRef('New Name')
    await fs.mkdir(renamed.key, { recursive: true })
    await appendRecords(renamed.key, A, [create('e1')])
    const b = await LocalBackup.load(join(dir, 'ud'))
    await b.add(old, create('e1'))
    expect(await findMovedCases(b, [renamed], A)).toEqual([{ oldKey: old.key, to: renamed }])
  })

  it('ignores cases still present and folders without a shared entry', async () => {
    const present = caseRef('Here')
    const other = caseRef('Other')
    await fs.mkdir(other.key, { recursive: true })
    await appendRecords(other.key, A, [create('zzz')])
    const gone = caseRef('Gone')
    const b = await LocalBackup.load(join(dir, 'ud'))
    await b.add(present, create('e1'))
    await b.add(gone, create('e2'))
    expect(await findMovedCases(b, [present, other], A)).toEqual([])
  })

  it('does not match another install\'s log file', async () => {
    const renamed = caseRef('New')
    await fs.mkdir(renamed.key, { recursive: true })
    await appendRecords(renamed.key, { ...A, installId: 'inst-other' }, [create('e1')])
    const b = await LocalBackup.load(join(dir, 'ud'))
    await b.add(caseRef('Old'), create('e1'))
    expect(await findMovedCases(b, [renamed], A)).toEqual([])
  })
})
