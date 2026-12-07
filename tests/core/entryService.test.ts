import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { EntryService, ValidationError, NotAllowedError, EntryNotFoundError } from '../../src/core/entryService'
import { LocalBackup } from '../../src/core/backup'
import { appendRecords, logFileName, type LogRecord } from '../../src/core/changeLog'
import type { CaseRef, OfficeSettings, Profile } from '../../src/core/types'

const io = vi.hoisted(() => ({ failLogWrites: false, failBackupWrites: false }))
vi.mock('../../src/core/jsonFile', async (orig) => {
  const m = await orig<typeof import('../../src/core/jsonFile')>()
  return {
    ...m,
    writeJsonAtomic: async (path: string, data: unknown) => {
      if (io.failLogWrites && /log-AA-inst-a\.json$/.test(path)) throw Object.assign(new Error('boom'), { code: 'EIO' })
      if (io.failBackupWrites && /backup\.json$/.test(path)) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
      return m.writeJsonAtomic(path, data)
    }
  }
})

const A: Profile = { name: 'Alice Adams', initials: 'AA', installId: 'inst-a' }
const B: Profile = { name: 'Bob Brown', initials: 'BB', installId: 'inst-b' }
const R: Profile = { name: 'Rita Reviewer', initials: 'RR', installId: 'inst-r' }
const office: OfficeSettings = {
  version: 1,
  billing: { incrementMinutes: 6, rounding: 'up', minimumMinutes: null },
  reviewers: ['RR'],
  timekeepers: []
}
const vals = (d = 'work', s = '09:00', e = '10:00') => ({
  start: `2026-12-06T${s}:00-05:00`, end: `2026-12-06T${e}:00-05:00`, description: d
})

let dir: string
let c: CaseRef
let onChanged: Mock<(c: CaseRef) => void>
let tick: number

async function setup(profile: Profile, caseExists = true) {
  c = { key: join(dir, 'cases', 'Smith'), name: 'Smith', locationPath: join(dir, 'cases') }
  if (caseExists) await fs.mkdir(c.key, { recursive: true })
  const backup = await LocalBackup.load(join(dir, 'ud-' + profile.initials))
  onChanged = vi.fn<(c: CaseRef) => void>()
  const svc = new EntryService({
    profile, backup, getOffice: () => office, onCaseChanged: onChanged,
    now: () => new Date(Date.UTC(2026, 11, 6, 15, 0, 0) + tick++ * 1000)
  })
  return { svc, backup }
}
const logPath = (p: Profile) => join(c?.key, '.timeledger', logFileName(p))
const readLog = async (p: Profile) => JSON.parse(await fs.readFile(logPath(p), 'utf8')).records as LogRecord[]

beforeEach(async () => { io.failLogWrites = false; io.failBackupWrites = false; dir = await fs.mkdtemp(join(tmpdir(), 'es-')); tick = 0 })
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })

describe('create', () => {
  it('writes backup, appends to the case log, marks synced and notifies once', async () => {
    const { svc, backup } = await setup(A)
    const e = await svc.create(c, vals())
    expect(e.timekeeper).toEqual({ name: 'Alice Adams', initials: 'AA' })
    expect(e.actualSeconds).toBe(3600)
    const recs = await readLog(A)
    expect(recs).toHaveLength(1)
    expect(recs[0]).toMatchObject({ kind: 'create', entryId: e.id })
    expect(recs[0].at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/)
    expect(backup.recordsFor(c.key)).toHaveLength(1)
    expect(backup.pending()).toEqual([])
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(onChanged).toHaveBeenCalledWith(c)
  })

  it('rejects invalid values and stores nothing', async () => {
    const { svc, backup } = await setup(A)
    await expect(svc.create(c, vals('x', '10:00', '09:00'))).rejects.toBeInstanceOf(ValidationError)
    expect(backup.recordsFor(c.key)).toEqual([])
  })

  it('still resolves when the case folder is missing; flushPending writes it later', async () => {
    const { svc, backup } = await setup(A, false)
    const e = await svc.create(c, vals())
    expect(backup.pending()).toHaveLength(1)
    expect(onChanged).not.toHaveBeenCalled()
    await expect(fs.stat(c.key)).rejects.toMatchObject({ code: 'ENOENT' }) // never recreated
    expect(await svc.flushPending()).toBe(1)
    await fs.mkdir(c.key, { recursive: true })
    expect(await svc.flushPending()).toBe(0)
    expect((await readLog(A))[0]).toMatchObject({ entryId: e.id })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('recovers a corrupt own log: renames it, rebuilds from backup, adds the new record once', async () => {
    const { svc, backup } = await setup(A)
    const e1 = await svc.create(c, vals('first'))
    await fs.writeFile(logPath(A), '{broken', 'utf8')
    const e2 = await svc.create(c, vals('second', '10:00', '11:00'))
    const recs = await readLog(A)
    expect(recs.map((r) => r.entryId)).toEqual([e1.id, e2.id])
    const names = await fs.readdir(join(c.key, '.timeledger'))
    expect(names.some((n) => n.startsWith('log-AA-inst-a.corrupt-') && n.endsWith('.json'))).toBe(true)
    expect(backup.pending()).toEqual([])
  })

  it('does not swallow non-filesystem errors', async () => {
    const { backup } = await setup(A)
    const svc = new EntryService({
      profile: A, backup, getOffice: () => office, now: () => new Date(),
      onCaseChanged: () => { throw new TypeError('bug') }
    })
    await expect(svc.create(c, vals())).rejects.toThrow('bug')
  })
})

describe('flushPending', () => {
  it('groups per case in original order, one notification per case', async () => {
    const { svc, backup } = await setup(A, false)
    const c2: CaseRef = { key: join(dir, 'cases', 'Jones'), name: 'Jones', locationPath: c.locationPath }
    const e1 = await svc.create(c, vals('one'))
    await svc.create(c2, vals('two'))
    await svc.update(c, e1.id, vals('one-b'))
    expect(backup.pending()).toHaveLength(3)
    await fs.mkdir(c.key, { recursive: true })
    await fs.mkdir(c2.key, { recursive: true })
    expect(await svc.flushPending()).toBe(0)
    expect((await readLog(A)).map((r) => r.kind)).toEqual(['create', 'update'])
    expect(onChanged).toHaveBeenCalledTimes(2)
  })

  it('recovers a corrupt own log without losing records', async () => {
    const { svc, backup } = await setup(A, false)
    const e = await svc.create(c, vals())
    await fs.mkdir(join(c.key, '.timeledger'), { recursive: true })
    await fs.writeFile(logPath(A), 'garbage', 'utf8')
    expect(await svc.flushPending()).toBe(0)
    expect((await readLog(A)).map((r) => r.entryId)).toEqual([e.id])
    expect(backup.pending()).toEqual([])
  })
})

describe('update / remove', () => {
  it('rejects update by a non-owner non-reviewer', async () => {
    const owner = await setup(A)
    const e = await owner.svc.create(c, vals())
    const other = await setup(B)
    await expect(other.svc.update(c, e.id, vals('hack'))).rejects.toBeInstanceOf(NotAllowedError)
    await expect(other.svc.remove(c, e.id)).rejects.toBeInstanceOf(NotAllowedError)
  })

  it('a reviewer edit goes in the reviewer\'s own log file', async () => {
    const owner = await setup(A)
    const e = await owner.svc.create(c, vals())
    const rev = await setup(R)
    await rev.svc.update(c, e.id, vals('fixed'))
    const recs = await readLog(R)
    expect(recs).toHaveLength(1)
    expect(recs[0]).toMatchObject({ kind: 'update', entryId: e.id, by: { initials: 'RR' } })
    expect((await readLog(A))).toHaveLength(1)
    const { entries } = await rev.svc.list(c)
    expect(entries[0]).toMatchObject({ description: 'fixed', timekeeper: { initials: 'AA' } })
  })

  it('update with end before start throws ValidationError', async () => {
    const { svc } = await setup(A)
    const e = await svc.create(c, vals())
    await expect(svc.update(c, e.id, vals('x', '10:00', '09:00'))).rejects.toBeInstanceOf(ValidationError)
  })

  it('owner can update then remove; entry disappears and history lists records', async () => {
    const { svc } = await setup(A)
    const e = await svc.create(c, vals())
    await svc.update(c, e.id, vals('v2'))
    expect((await svc.list(c)).entries[0].description).toBe('v2')
    await svc.remove(c, e.id)
    expect((await svc.list(c)).entries).toEqual([])
    expect((await svc.history(c, e.id)).map((r) => r.kind)).toEqual(['create', 'update', 'delete'])
  })

  it('unknown entry id throws EntryNotFoundError', async () => {
    const { svc } = await setup(A)
    await expect(svc.update(c, 'nope', vals())).rejects.toBeInstanceOf(EntryNotFoundError)
  })

  it('can update an entry while the folder is unreachable (uses backup) and stays pending', async () => {
    const { svc, backup } = await setup(A, false)
    const e = await svc.create(c, vals())
    await svc.update(c, e.id, vals('offline edit'))
    expect(backup.pending()).toHaveLength(2)
    expect((await svc.list(c)).entries[0].description).toBe('offline edit')
  })
})

describe('list', () => {
  it('unreachable folder: own entries from the backup, fromBackupOnly true', async () => {
    const { svc } = await setup(A, false)
    await svc.create(c, vals('offline'))
    const r = await svc.list(c)
    expect(r.fromBackupOnly).toBe(true)
    expect(r.entries.map((e) => e.description)).toEqual(['offline'])
  })

  it('reachable folder: includes others\' entries, fromBackupOnly false', async () => {
    const { svc } = await setup(A)
    await appendRecords(c.key, B, [{
      kind: 'create', entryId: 'b1', at: '2026-12-06T08:00:00-05:00', by: B, timekeeper: B, values: vals('bob')
    }])
    await svc.create(c, vals('alice'))
    const r = await svc.list(c)
    expect(r.fromBackupOnly).toBe(false)
    expect(r.entries.map((e) => e.description).sort()).toEqual(['alice', 'bob'])
  })
})

describe('corrupt own log', () => {
  const corrupt = async (p: Profile) => fs.writeFile(logPath(p), '{broken', 'utf8')

  it('list still shows this install\'s entries from the backup', async () => {
    const { svc } = await setup(A)
    await svc.create(c, vals('mine'))
    await corrupt(A)
    const r = await svc.list(c)
    expect(r.fromBackupOnly).toBe(false)
    expect(r.entries.map((e) => e.description)).toEqual(['mine'])
  })

  it('update recovers the log and appends the update', async () => {
    const { svc, backup } = await setup(A)
    const e = await svc.create(c, vals('v1'))
    await corrupt(A)
    await svc.update(c, e.id, vals('v2'))
    expect((await readLog(A)).map((r) => r.kind)).toEqual(['create', 'update'])
    expect(backup.pending()).toEqual([])
    expect((await svc.list(c)).entries[0].description).toBe('v2')
  })

  it('remove recovers the log and appends the delete', async () => {
    const { svc } = await setup(A)
    const e = await svc.create(c, vals())
    await corrupt(A)
    await svc.remove(c, e.id)
    expect((await readLog(A)).map((r) => r.kind)).toEqual(['create', 'delete'])
    expect((await svc.list(c)).entries).toEqual([])
  })

  it('failed rebuild loses nothing; a later flush restores the full log', async () => {
    const { svc, backup } = await setup(A)
    const e1 = await svc.create(c, vals('one'))
    await corrupt(A)
    io.failLogWrites = true
    const e2 = await svc.create(c, vals('two', '10:00', '11:00'))
    expect(backup.pending()).toHaveLength(1)
    expect((await svc.list(c)).entries.map((e) => e.id).sort()).toEqual([e1.id, e2.id].sort())
    io.failLogWrites = false
    expect(await svc.flushPending()).toBe(0)
    expect((await readLog(A)).map((r) => r.entryId)).toEqual([e1.id, e2.id])
  })
})

describe('markSynced failing after the append (M3)', () => {
  it('still notifies the case change; the records stay pending and are never appended twice', async () => {
    const { svc, backup } = await setup(A)
    const e1 = await svc.create(c, vals('one'))
    onChanged.mockClear()
    // The next create: its backup add succeeds, then the append succeeds, then the markSynced save fails.
    const add = backup.add.bind(backup)
    vi.spyOn(backup, 'add').mockImplementationOnce(async (cr, r) => {
      await add(cr, r)
      io.failBackupWrites = true
    })
    const e2 = await svc.create(c, vals('two', '10:00', '11:00')).catch(() => null)
    io.failBackupWrites = false
    expect((await readLog(A)).map((r) => r.entryId)).toEqual([e1.id, e2?.id ?? expect.any(String)])
    expect(onChanged).toHaveBeenCalledWith(c)
    expect(backup.pending()).toHaveLength(1)
    expect(await svc.flushPending()).toBe(0)
    expect(await readLog(A)).toHaveLength(2) // not duplicated
  })
})

describe('missing or short own log (I3)', () => {
  it('a deleted .timeledger is restored from the backup with the full history on the next write', async () => {
    const { svc, backup } = await setup(A)
    const e1 = await svc.create(c, vals('one'))
    const e2 = await svc.create(c, vals('two', '10:00', '11:00'))
    await fs.rm(join(c.key, '.timeledger'), { recursive: true })
    expect((await svc.list(c)).entries.map((e) => e.description).sort()).toEqual(['one', 'two']) // shown from the backup meanwhile
    const e3 = await svc.create(c, vals('three', '11:00', '12:00'))
    expect((await readLog(A)).map((r) => r.entryId)).toEqual([e1.id, e2.id, e3.id])
    expect(backup.pending()).toEqual([])
    expect((await svc.list(c)).entries.map((e) => e.description).sort()).toEqual(['one', 'three', 'two'])
  })

  it('an own log holding fewer of this install\'s records than the backup is completed, keeping its own records', async () => {
    const { svc } = await setup(A)
    const e1 = await svc.create(c, vals('one'))
    const e2 = await svc.create(c, vals('two', '10:00', '11:00'))
    // A sync tool rolled the file back to an older version that only has e1.
    const file = JSON.parse(await fs.readFile(logPath(A), 'utf8'))
    file.records = file.records.slice(0, 1)
    await fs.writeFile(logPath(A), JSON.stringify(file))
    await svc.update(c, e1.id, vals('one-b'))
    expect((await readLog(A)).map((r) => [r.kind, r.entryId])).toEqual([['create', e1.id], ['create', e2.id], ['update', e1.id]])
  })

  it('flushPending also restores a missing own log for a case with nothing pending', async () => {
    const { svc } = await setup(A)
    const e1 = await svc.create(c, vals('one'))
    await fs.rm(join(c.key, '.timeledger'), { recursive: true })
    onChanged.mockClear()
    await svc.flushPending()
    expect((await readLog(A)).map((r) => r.entryId)).toEqual([e1.id])
    expect(onChanged).toHaveBeenCalledWith(c) // the restored case's ledger is rebuilt, under its own name
  })
})

describe('concurrency', () => {
  it('parallel creates all land in the case log exactly once', async () => {
    const { svc, backup } = await setup(A)
    const es = await Promise.all([1, 2, 3, 4, 5].map((i) => svc.create(c, vals('t' + i))))
    const recs = await readLog(A)
    expect(recs.map((r) => r.entryId).sort()).toEqual(es.map((e) => e.id).sort())
    expect(backup.pending()).toEqual([])
  })

  it('a create overlapping flushPending neither drops nor duplicates records', async () => {
    const { svc, backup } = await setup(A, false)
    await svc.create(c, vals('offline1'))
    await svc.create(c, vals('offline2'))
    await fs.mkdir(c.key, { recursive: true })
    const [, e3, e4, remaining] = await Promise.all([
      svc.flushPending(), svc.create(c, vals('live1')), svc.create(c, vals('live2')), svc.flushPending()
    ])
    expect(remaining).toBe(0)
    const recs = await readLog(A)
    expect(recs).toHaveLength(4)
    expect(new Set(recs.map((r) => r.entryId)).size).toBe(4)
    expect(recs.map((r) => r.entryId)).toEqual(expect.arrayContaining([e3.id, e4.id]))
    expect(backup.pending()).toEqual([])
  })

  it('two offline updates in the same second both survive and flush in order', async () => {
    const { backup } = await setup(A, false)
    const svc = new EntryService({
      profile: A, backup, getOffice: () => office, onCaseChanged: onChanged,
      now: () => new Date(Date.UTC(2026, 11, 6, 15, 0, 0, 100))
    })
    const e = await svc.create(c, vals('v0'))
    await svc.update(c, e.id, vals('v1'))
    await svc.update(c, e.id, vals('v2'))
    expect(backup.pending()).toHaveLength(3)
    await fs.mkdir(c.key, { recursive: true })
    expect(await svc.flushPending()).toBe(0)
    const recs = await readLog(A)
    expect(recs.map((r) => (r.kind === 'delete' ? '' : r.kind === 'create' ? 'c' : r.values.description))).toEqual(['c', 'v1', 'v2'])
    expect((await svc.list(c)).entries[0].description).toBe('v2')
  })
})
