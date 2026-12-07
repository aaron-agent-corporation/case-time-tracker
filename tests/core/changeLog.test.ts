import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  appendRecords, readCaseLogs, resolveEntries, entryHistory, logFileName, OwnLogCorruptError, hideFolder, type LogRecord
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
