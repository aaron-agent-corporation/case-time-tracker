import { describe, it, expect } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import ExcelJS from 'exceljs'
import type { BillingRule, CaseRef, Entry } from '../../src/core/types'
import { exportMyTime, queryMyTime, weekRange } from '../../src/core/myTime'

const billing: BillingRule = { incrementMinutes: 6, rounding: 'up', minimumMinutes: null }
const caseRef = (name: string): CaseRef => ({ key: `/loc/${name}`, name, locationPath: '/loc' })
const A = caseRef('Alpha')
const B = caseRef('Beta')
const C = caseRef('Gamma')

function entry(id: string, initials: string, start: string, end: string, description = id): Entry {
  const actualSeconds = Math.round((Date.parse(end) - Date.parse(start)) / 1000)
  const who = { name: initials === 'AW' ? 'Aaron W' : 'Bea Z', initials }
  return { id, timekeeper: who, start, end, description, actualSeconds, createdAt: start, updatedAt: start, updatedBy: who }
}

const data: Record<string, { entries: Entry[]; fromBackupOnly: boolean }> = {
  [A.key]: {
    fromBackupOnly: false,
    entries: [
      entry('a1', 'AW', '2026-12-07T09:00:00-05:00', '2026-12-07T09:07:00-05:00'), // 7 min -> 12
      entry('a2', 'AW', '2026-12-08T10:00:00-05:00', '2026-12-08T10:01:00-05:00'), // 1 min -> 6
      entry('a3', 'BZ', '2026-12-07T08:00:00-05:00', '2026-12-07T08:30:00-05:00') // 30
    ]
  },
  [B.key]: {
    fromBackupOnly: false,
    entries: [
      entry('b1', 'AW', '2026-12-07T09:00:00-05:00', '2026-12-07T09:01:00-05:00'), // same start as a1
      entry('b2', 'AW', '2026-12-20T09:00:00-05:00', '2026-12-20T10:00:00-05:00') // out of range
    ]
  },
  [C.key]: {
    fromBackupOnly: true,
    entries: [entry('c1', 'aw', '2026-12-08T07:00:00-05:00', '2026-12-08T07:06:00-05:00')]
  }
}
const list = async (c: CaseRef) => data[c.key]
const range = { from: '2026-12-07', to: '2026-12-13' }

describe('queryMyTime', () => {
  it('filters to a timekeeper, groups by day, sums billed per entry', async () => {
    const r = await queryMyTime({ ...range, timekeeper: 'AW' }, [A, B, C], list, billing)
    expect(r.days.map((d) => d.date)).toEqual(['2026-12-07', '2026-12-08'])
    expect(r.days[0].rows.map((x) => x.entry.id)).toEqual(['a1', 'b1']) // start tie -> case name
    expect(r.days[0].billedMinutes).toBe(12 + 6)
    expect(r.days[1].rows.map((x) => x.entry.id)).toEqual(['c1', 'a2']) // sorted by start
    expect(r.days[1].billedMinutes).toBe(6 + 6)
    expect(r.billedMinutes).toBe(30)
    expect(r.actualSeconds).toBe(420 + 60 + 60 + 360)
    expect(r.days[0].rows[0].caseRef).toBe(A)
    expect(r.days[0].rows[0].billedMinutes).toBe(12)
  })

  it("'everyone' includes all timekeepers", async () => {
    const r = await queryMyTime({ ...range, timekeeper: 'everyone' }, [A, B, C], list, billing)
    expect(r.days[0].rows.map((x) => x.entry.id)).toEqual(['a3', 'a1', 'b1'])
    expect(r.billedMinutes).toBe(60)
  })

  it('marks rows from backup-only cases stale', async () => {
    const r = await queryMyTime({ ...range, timekeeper: 'AW' }, [A, B, C], list, billing)
    const rows = r.days.flatMap((d) => d.rows)
    expect(rows.find((x) => x.entry.id === 'c1')!.stale).toBe(true)
    expect(rows.find((x) => x.entry.id === 'a1')!.stale).toBe(false)
  })

  it('uses the entry own offset for the date and is inclusive at both ends', async () => {
    const late = entry('l1', 'AW', '2026-12-13T23:30:00-08:00', '2026-12-13T23:40:00-08:00')
    const first = entry('l2', 'AW', '2026-12-07T00:00:00+09:00', '2026-12-07T00:10:00+09:00')
    const before = entry('l3', 'AW', '2026-12-06T23:59:00-05:00', '2026-12-07T00:10:00-05:00')
    const r = await queryMyTime(
      { ...range, timekeeper: 'AW' },
      [A],
      async () => ({ entries: [late, first, before], fromBackupOnly: false }),
      billing
    )
    expect(r.days.map((d) => d.date)).toEqual(['2026-12-07', '2026-12-13'])
    expect(r.days.flatMap((d) => d.rows.map((x) => x.entry.id))).toEqual(['l2', 'l1'])
  })

  it('returns an empty result when nothing matches', async () => {
    const r = await queryMyTime({ ...range, timekeeper: 'ZZ' }, [A], list, billing)
    expect(r).toEqual({ days: [], billedMinutes: 0, actualSeconds: 0 })
  })
})

describe('weekRange', () => {
  it('is Monday to Sunday for a Wednesday', () => {
    expect(weekRange(new Date(2026, 11, 9, 15, 0))).toEqual({ from: '2026-12-07', to: '2026-12-13' })
  })
  it('treats Sunday as the end of the week and Monday as the start', () => {
    expect(weekRange(new Date(2026, 11, 13, 23, 0))).toEqual({ from: '2026-12-07', to: '2026-12-13' })
    expect(weekRange(new Date(2026, 11, 7, 0, 5))).toEqual({ from: '2026-12-07', to: '2026-12-13' })
  })
  it('crosses month and year boundaries', () => {
    expect(weekRange(new Date(2026, 0, 1))).toEqual({ from: '2025-12-29', to: '2026-01-04' })
  })
})

describe('exportMyTime', () => {
  it('writes the ledger columns plus Case, a title, a total and a numeric billed cell', async () => {
    const r = await queryMyTime({ ...range, timekeeper: 'AW' }, [A, B, C], list, billing)
    const dir = await fs.mkdtemp(join(tmpdir(), 'mytime-'))
    const out = join(dir, 'My Time.xlsx')
    await exportMyTime(r, 'My Time 2026-12-07 to 2026-12-13', out)
    expect((await fs.readdir(dir)).sort()).toEqual(['My Time.xlsx'])

    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(out)
    const ws = wb.worksheets[0]
    expect(ws.getRow(1).getCell(1).value).toBe('My Time 2026-12-07 to 2026-12-13')
    const header = ws.getRow((ws.views[0] as { ySplit: number }).ySplit)
    expect((header.values as unknown[]).slice(1)).toEqual([
      'Date', 'Case', 'Timekeeper', 'Start', 'End', 'Actual (h:mm)', 'Billed (hrs)', 'Description', 'Edited'
    ])
    expect(ws.pageSetup.orientation).toBe('landscape')
    const first = ws.getRow(header.number + 1)
    expect(first.getCell(1).value).toBe('2026-12-07')
    expect(first.getCell(2).value).toBe('Alpha')
    expect(first.getCell(3).value).toBe('AW')
    expect(first.getCell(6).value).toBe('0:07')
    expect(first.getCell(7).value).toBe(0.2)
    expect(first.getCell(7).numFmt).toBe('0.0#')
    const last = ws.getRow(ws.rowCount)
    const cells = (last.values as unknown[]).slice(1)
    expect(cells[0]).toMatch(/total/i)
    expect(last.getCell(7).value).toBe(0.5)
  })
})

describe('same-named case folders (I7)', () => {
  const S1: CaseRef = { key: '/Volumes/Shared/Clients/Smith', name: 'Smith', locationPath: '/Volumes/Shared/Clients' }
  const S2: CaseRef = { key: '/Volumes/Shared/Archive/Smith', name: 'Smith', locationPath: '/Volumes/Shared/Archive' }
  const two = async (c: CaseRef) => ({
    fromBackupOnly: false,
    entries: [
      c.key === S1.key
        ? entry('s1', 'AW', '2026-12-07T09:00:00-05:00', '2026-12-07T09:30:00-05:00')
        : entry('s2', 'AW', '2026-12-07T10:00:00-05:00', '2026-12-07T10:30:00-05:00')
    ]
  })

  it('rows carry the display name the case list uses, and the export writes it', async () => {
    const r = await queryMyTime({ ...range, timekeeper: 'AW' }, [S1, S2], two, billing)
    expect(r.days[0].rows.map((x) => x.caseDisplay)).toEqual(['Smith (Shared/Clients)', 'Smith (Shared/Archive)'])
    const dir = await fs.mkdtemp(join(tmpdir(), 'mytime-'))
    const out = join(dir, 'My Time.xlsx')
    await exportMyTime(r, 'title', out)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(out)
    const ws = wb.worksheets[0]
    const header = (ws.views[0] as { ySplit: number }).ySplit
    expect([ws.getRow(header + 1).getCell(2).value, ws.getRow(header + 2).getCell(2).value]).toEqual([
      'Smith (Shared/Clients)', 'Smith (Shared/Archive)'
    ])
  })

  it('a unique case name is shown as is', async () => {
    const r = await queryMyTime({ ...range, timekeeper: 'AW' }, [A, B, C], list, billing)
    expect(r.days[0].rows.map((x) => x.caseDisplay)).toEqual(['Alpha', 'Beta'])
  })
  it('writes who edited an entry in the Edited column', async () => {
    const r = await queryMyTime({ ...range, timekeeper: 'AW' }, [A, B, C], list, billing)
    const row = r.days[0].rows[0]
    row.entry = { ...row.entry, edited: { by: { name: 'Rita Reviewer', initials: 'RR' }, at: '2026-12-08T09:00:00-05:00', originalStart: row.entry.start, originalEnd: row.entry.end } }
    const dir = await fs.mkdtemp(join(tmpdir(), 'mytime-'))
    const out = join(dir, 'My Time.xlsx')
    await exportMyTime(r, 'My Time', out)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(out)
    const ws = wb.worksheets[0]
    const header = ws.getRow((ws.views[0] as { ySplit: number }).ySplit)
    expect(ws.getRow(header.number + 1).getCell(9).value).toBe('Edited by Rita Reviewer (RR) on 2026-12-08 9:00 AM')
  })
})
