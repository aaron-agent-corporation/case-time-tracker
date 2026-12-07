import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  appendRecords, readCaseLogs, resolveEntries, entryHistory, isLogRecord, logFileName, OwnLogCorruptError, hideFolder, type LogRecord
} from '../../src/core/changeLog'
import type { Profile } from '../../src/core/types'

const A: Profile = { name: 'Alice Adams', initials: 'AA', installId: 'inst-a' }
const B: Profile = { name: 'Bob Brown', initials: 'BB', installId: 'inst-b' }
const vals = (d: string, s = '09:00', e = '10:00') => ({
  start: `2026-12-06T${s}:00-05:00`, end: `2026-12-06T${e}:00-05:00`, description: d
})
const create = (at: string, id = 'e1'): LogRecord => ({
  kind: 'create', entryId: id, at, by: A, timekeeper: A, values: vals('orig')
})

let dir: string
beforeEach(async () => { dir = await fs.mkdtemp(join(tmpdir(), 'cl-')) })
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })

describe('appendRecords', () => {
  it('creates .timeledger and appends on second call', async () => {
    await appendRecords(dir, A, [create('2026-12-06T10:00:00-05:00')])
    await appendRecords(dir, A, [create('2026-12-06T11:00:00-05:00', 'e2')])
    const file = JSON.parse(await fs.readFile(join(dir, '.timeledger', logFileName(A)), 'utf8'))
    expect(file.records).toHaveLength(2)
    expect(file.installId).toBe('inst-a')
    expect(file.owner).toEqual({ name: 'Alice Adams', initials: 'AA' })
  })
  it('throws OwnLogCorruptError and leaves a corrupt own file untouched', async () => {
    await fs.mkdir(join(dir, '.timeledger'))
    const p = join(dir, '.timeledger', logFileName(A))
    await fs.writeFile(p, '{bad')
    await expect(appendRecords(dir, A, [create('2026-12-06T10:00:00-05:00')])).rejects.toBeInstanceOf(OwnLogCorruptError)
    expect(await fs.readFile(p, 'utf8')).toBe('{bad')
  })
})

describe('hideFolder (I3)', () => {
  it('runs attrib +h on Windows only', async () => {
    const run = vi.fn(async () => undefined)
    await hideFolder('C:\\Cases\\Smith\\.timeledger', 'win32', run)
    expect(run).toHaveBeenCalledWith('attrib', ['+h', 'C:\\Cases\\Smith\\.timeledger'])
    run.mockClear()
    await hideFolder('/cases/Smith/.timeledger', 'darwin', run)
    expect(run).not.toHaveBeenCalled()
  })
  it('ignores a failure (logged), so writing the log goes on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(hideFolder('X:\\.timeledger', 'win32', async () => { throw new Error('no attrib') })).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
  it('appendRecords hides a newly created .timeledger (via the platform hook)', async () => {
    const run = vi.fn(async () => undefined)
    await appendRecords(dir, A, [create('2026-12-06T10:00:00-05:00')], { platform: 'win32', run })
    await appendRecords(dir, A, [create('2026-12-06T11:00:00-05:00', 'e2')], { platform: 'win32', run })
    expect(run).toHaveBeenCalledTimes(1) // only when the folder is created
    expect(run).toHaveBeenCalledWith('attrib', ['+h', join(dir, '.timeledger')])
  })
})

describe('readCaseLogs', () => {
  it('returns no files when .timeledger is absent', async () => {
    expect(await readCaseLogs(dir)).toEqual({ files: [], corrupt: [] })
  })
  it('reads valid, reports corrupt, ignores other files', async () => {
    await appendRecords(dir, A, [create('2026-12-06T10:00:00-05:00')])
    const td = join(dir, '.timeledger')
    await fs.writeFile(join(td, 'log-BB-inst-b.json'), 'nope')
    await fs.writeFile(join(td, 'notes.json'), '{}')
    await fs.writeFile(join(td, `${logFileName(A)}.tmp-123`), '{}')
    await fs.writeFile(join(td, 'log-CC-inst-c.corrupt-99.json'), 'x')
    const r = await readCaseLogs(dir)
    expect(r.files).toHaveLength(1)
    expect(r.files[0].installId).toBe('inst-a')
    expect(r.corrupt).toEqual(['log-BB-inst-b.json'])
  })
})

describe('malformed records make the whole file count as unreadable (M1)', () => {
  const good = create('2026-12-06T10:00:00-05:00')
  const bad: [string, unknown][] = [
    ['a record missing values', { kind: 'create', entryId: 'e9', at: good.at, by: A, timekeeper: A }],
    ['an unparsable at', { ...good, entryId: 'e9', at: 'yesterday' }],
    ['an at with no time', { ...good, entryId: 'e9', at: '2026-12-06' }],
    ['a create with no timekeeper', { kind: 'create', entryId: 'e9', at: good.at, by: A, values: vals('x') }],
    ['a by that is not a person', { ...good, entryId: 'e9', by: 'AA' }],
    ['an unknown kind', { ...good, entryId: 'e9', kind: 'rename' }],
    ['a missing entryId', { ...good, entryId: undefined }],
    ['an update with an unparsable end', { kind: 'update', entryId: 'e1', at: good.at, by: A, values: { ...vals('x'), end: 'soon' } }],
    ['values with a non-text description', { ...good, entryId: 'e9', values: { ...vals('x'), description: 42 } }],
    ['a null record', null]
  ]
  for (const [what, rec] of bad) {
    it(`${what}`, async () => {
      const td = join(dir, '.timeledger')
      await fs.mkdir(td)
      const file = { version: 1, installId: 'inst-b', owner: B, records: [good, rec] }
      await fs.writeFile(join(td, 'log-BB-inst-b.json'), JSON.stringify(file))
      const r = await readCaseLogs(dir)
      expect(r.corrupt).toEqual(['log-BB-inst-b.json'])
      expect(r.files).toEqual([])
      expect(() => resolveEntries(r.files)).not.toThrow()
    })
  }

  it('an own log with a malformed record is treated as corrupt (never appended to)', async () => {
    const td = join(dir, '.timeledger')
    await fs.mkdir(td)
    const p = join(td, logFileName(A))
    const text = JSON.stringify({ version: 1, installId: 'inst-a', owner: A, records: [{ kind: 'create', entryId: 'x', at: 'bad' }] })
    await fs.writeFile(p, text)
    await expect(appendRecords(dir, A, [good])).rejects.toBeInstanceOf(OwnLogCorruptError)
    expect(await fs.readFile(p, 'utf8')).toBe(text)
  })

  it('accepts UTC and offset times, with or without seconds and milliseconds', async () => {
    const td = join(dir, '.timeledger')
    await fs.mkdir(td)
    const recs = [
      create('2026-12-06T15:00:00.123Z', 'u1'),
      { ...create('2026-12-06T10:00-05:00', 'u2'), values: { start: '2026-12-06T09:00-05:00', end: '2026-12-06T10:00:00.5-05:00', description: '' } }
    ]
    await fs.writeFile(join(td, 'log-AA-inst-a.json'), JSON.stringify({ version: 1, installId: 'inst-a', owner: A, records: recs }))
    const r = await readCaseLogs(dir)
    expect(r.corrupt).toEqual([])
    expect(resolveEntries(r.files)).toHaveLength(2)
  })
})

describe('resolveEntries', () => {
  it('applies a reviewer update from another file', () => {
    const upd: LogRecord = { kind: 'update', entryId: 'e1', at: '2026-12-06T12:00:00-05:00', by: B, values: vals('fixed', '09:00', '11:00') }
    const [e] = resolveEntries([
      { installId: 'inst-a', records: [create('2026-12-06T10:00:00-05:00')] },
      { installId: 'inst-b', records: [upd] }
    ])
    expect(e.description).toBe('fixed')
    expect(e.updatedBy).toEqual(B)
    expect(e.timekeeper).toEqual(A)
    expect(e.actualSeconds).toBe(7200)
    expect(e.createdAt).toBe('2026-12-06T10:00:00-05:00')
    expect(e.updatedAt).toBe('2026-12-06T12:00:00-05:00')
  })
  it('removes on later delete', () => {
    const del: LogRecord = { kind: 'delete', entryId: 'e1', at: '2026-12-06T12:00:00-05:00', by: B }
    expect(resolveEntries([
      { installId: 'inst-a', records: [create('2026-12-06T10:00:00-05:00')] },
      { installId: 'inst-b', records: [del] }
    ])).toEqual([])
  })
  it('omits an entry whose create is missing', () => {
    const upd: LogRecord = { kind: 'update', entryId: 'e1', at: '2026-12-06T12:00:00-05:00', by: B, values: vals('x') }
    expect(resolveEntries([{ installId: 'inst-b', records: [upd] }])).toEqual([])
  })
  it('breaks same-at ties by installId then index', () => {
    const at = '2026-12-06T12:00:00-05:00'
    const u = (by: typeof A, d: string): LogRecord => ({ kind: 'update', entryId: 'e1', at, by, values: vals(d) })
    const c = create('2026-12-06T10:00:00-05:00')
    const run = (files: { installId: string; records: LogRecord[] }[]) => resolveEntries(files)[0].description
    // inst-b sorts after inst-a, so b wins regardless of array order
    expect(run([{ installId: 'inst-a', records: [c, u(A, 'from-a')] }, { installId: 'inst-b', records: [u(B, 'from-b')] }])).toBe('from-b')
    expect(run([{ installId: 'inst-b', records: [u(B, 'from-b')] }, { installId: 'inst-a', records: [c, u(A, 'from-a')] }])).toBe('from-b')
    // same file: later index wins
    expect(run([{ installId: 'inst-a', records: [c, u(A, 'first'), u(A, 'second')] }])).toBe('second')
  })
})

describe('an entry\'s create always comes first, whatever the clocks say (M2)', () => {
  const c = create('2026-12-06T10:00:00-05:00')
  it('an update stamped before its create (another computer\'s clock is behind) still applies', () => {
    const upd: LogRecord = { kind: 'update', entryId: 'e1', at: '2026-12-06T09:58:00-05:00', by: B, values: vals('fixed') }
    const files = [{ installId: 'inst-a', records: [c] }, { installId: 'inst-b', records: [upd] }]
    expect(resolveEntries(files).map((e) => e.description)).toEqual(['fixed'])
    expect(entryHistory(files, 'e1').map((r) => r.kind)).toEqual(['create', 'update'])
  })
  it('an update in the same second from an install that sorts first still applies', () => {
    const upd: LogRecord = { kind: 'update', entryId: 'e1', at: c.at, by: B, values: vals('fixed') }
    const files = [{ installId: 'inst-z', records: [c] }, { installId: 'inst-a', records: [upd] }]
    expect(resolveEntries(files).map((e) => e.description)).toEqual(['fixed'])
  })
  it('a delete stamped before its create still removes the entry', () => {
    const del: LogRecord = { kind: 'delete', entryId: 'e1', at: '2026-12-06T09:00:00-05:00', by: B }
    expect(resolveEntries([{ installId: 'inst-a', records: [c] }, { installId: 'inst-b', records: [del] }])).toEqual([])
  })
  it('updates after the create keep their (at, installId, index) order', () => {
    const u = (at: string, d: string): LogRecord => ({ kind: 'update', entryId: 'e1', at, by: B, values: vals(d) })
    const files = [
      { installId: 'inst-a', records: [c] },
      { installId: 'inst-b', records: [u('2026-12-06T09:00:00-05:00', 'early'), u('2026-12-06T11:00:00-05:00', 'late')] }
    ]
    expect(resolveEntries(files)[0].description).toBe('late')
    expect(entryHistory(files, 'e1').map((r) => (r.kind === 'create' ? 'create' : r.kind === 'update' ? r.values.description : 'delete')))
      .toEqual(['create', 'early', 'late'])
  })
})

describe('entryHistory', () => {
  it('returns create, update, delete in time order across files', () => {
    const upd: LogRecord = { kind: 'update', entryId: 'e1', at: '2026-12-06T12:00:00-05:00', by: B, values: vals('x') }
    const del: LogRecord = { kind: 'delete', entryId: 'e1', at: '2026-12-06T13:00:00-05:00', by: A }
    const other = create('2026-12-06T11:00:00-05:00', 'e2')
    const h = entryHistory([
      { installId: 'inst-a', records: [del, create('2026-12-06T10:00:00-05:00'), other] },
      { installId: 'inst-b', records: [upd] }
    ], 'e1')
    expect(h.map((r) => r.kind)).toEqual(['create', 'update', 'delete'])
  })
})

describe('an entry shows who edited it', () => {
  const c = create('2026-12-06T10:00:00-05:00')
  const upd = (by: typeof A, d: string, s = '09:00', e = '10:00', at = '2026-12-06T12:00:00-05:00'): LogRecord =>
    ({ kind: 'update', entryId: 'e1', at, by, values: vals(d, s, e) })
  const described = (d: string): LogRecord => ({ ...upd(A, d, '09:00', '10:00', '2026-12-06T10:00:05-05:00'), initial: true } as LogRecord)
  const one = (...later: LogRecord[]) => resolveEntries([{ installId: 'inst-a', records: [c, ...later] }])[0]

  it('is not marked edited by the description typed when the timer stopped (that is creating it)', () => {
    const e = one(described('Drafted motion'))
    expect(e.description).toBe('Drafted motion')
    expect(e.edited).toBeUndefined()
  })
  it('is marked edited when the timekeeper rewords their own description later', () => {
    expect(one(described('Drafted motion'), upd(A, 'Drafted and filed motion')).edited).toEqual({
      by: A, at: '2026-12-06T12:00:00-05:00',
      originalStart: '2026-12-06T09:00:00-05:00', originalEnd: '2026-12-06T10:00:00-05:00'
    })
  })
  it('is marked edited when a description is added later through an edit', () => {
    expect(one(upd(A, 'Added afterwards')).edited?.by).toEqual(A)
  })
  it('is not marked edited by an update that changes nothing', () => {
    expect(one(upd(B, 'orig')).edited).toBeUndefined()
  })
  it('is marked edited, with the original times, when someone else changes the times', () => {
    expect(one(upd(B, 'orig', '09:00', '11:00')).edited).toEqual({
      by: B, at: '2026-12-06T12:00:00-05:00',
      originalStart: '2026-12-06T09:00:00-05:00', originalEnd: '2026-12-06T10:00:00-05:00'
    })
  })
  it('is marked edited when someone else changes only the description', () => {
    expect(one(upd(B, 'reworded')).edited?.by).toEqual(B)
  })
  it('is marked edited when the timekeeper changes their own times', () => {
    expect(one(upd(A, 'orig', '08:30', '10:00')).edited?.by).toEqual(A)
  })
  it('names whoever made the latest edit', () => {
    const e = one(upd(B, 'orig', '09:00', '11:00'), upd(A, 'new words', '09:00', '11:00', '2026-12-06T13:00:00-05:00'))
    expect(e.edited).toMatchObject({ by: A, at: '2026-12-06T13:00:00-05:00' })
    expect(e.description).toBe('new words')
  })
  it('a log record\'s initial flag must be true or absent', () => {
    expect(isLogRecord(described('x'))).toBe(true)
    expect(isLogRecord({ ...upd(A, 'x'), initial: 'yes' })).toBe(false)
  })
})
