import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import ExcelJS from 'exceljs'
import type { BillingRule, CaseRef, Entry } from './types'
import { billedMinutes } from './rounding'
import { wallClock } from './time'
import { COLUMNS, ledgerRow } from './ledger'

export interface MyTimeQuery {
  from: string
  to: string // YYYY-MM-DD inclusive, in each entry's own recorded offset
  timekeeper: string // initials, or 'everyone'
}
export interface MyTimeRow {
  caseRef: CaseRef
  entry: Entry
  billedMinutes: number
  stale: boolean
}
export interface MyTimeResult {
  days: { date: string; rows: MyTimeRow[]; billedMinutes: number }[]
  billedMinutes: number
  actualSeconds: number
}

const p2 = (n: number) => String(n).padStart(2, '0')
const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`

/** Monday–Sunday week containing the machine-local date of `today`. */
export function weekRange(today: Date): { from: string; to: string } {
  const daysSinceMonday = (today.getDay() + 6) % 7
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysSinceMonday)
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6)
  return { from: ymd(from), to: ymd(to) }
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export async function queryMyTime(
  q: MyTimeQuery,
  cases: CaseRef[],
  list: (c: CaseRef) => Promise<{ entries: Entry[]; fromBackupOnly: boolean }>,
  billing: BillingRule
): Promise<MyTimeResult> {
  const who = q.timekeeper.toUpperCase()
  const byDay = new Map<string, MyTimeRow[]>()
  let actualSeconds = 0
  for (const caseRef of cases) {
    const { entries, fromBackupOnly } = await list(caseRef)
    for (const entry of entries) {
      if (who !== 'EVERYONE' && entry.timekeeper.initials.toUpperCase() !== who) continue
      const date = wallClock(entry.start).date
      if (date < q.from || date > q.to) continue
      const row: MyTimeRow = {
        caseRef,
        entry,
        billedMinutes: billedMinutes(entry.actualSeconds, billing),
        stale: fromBackupOnly
      }
      byDay.set(date, [...(byDay.get(date) ?? []), row])
      actualSeconds += entry.actualSeconds
    }
  }
  const days = [...byDay.keys()].sort(cmp).map((date) => {
    const rows = byDay.get(date)!.sort(
      (a, b) =>
        Date.parse(a.entry.start) - Date.parse(b.entry.start) ||
        cmp(a.caseRef.name, b.caseRef.name) ||
        cmp(a.entry.id, b.entry.id)
    )
    return { date, rows, billedMinutes: rows.reduce((n, r) => n + r.billedMinutes, 0) }
  })
  return { days, billedMinutes: days.reduce((n, d) => n + d.billedMinutes, 0), actualSeconds }
}

const hours = (minutes: number) => Math.round((minutes * 100) / 60) / 100
const HOURS_FORMAT = '0.0#'

export async function exportMyTime(r: MyTimeResult, title: string, outPath: string): Promise<void> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Case Time Tracker'
  const ws = wb.addWorksheet('My Time', {
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
  })
  ws.columns = [12, 24, 12, 11, 11, 14, 13, 70].map((width) => ({ width }))
  ws.addRow([title]).font = { bold: true, size: 14 }
  ws.addRow([])
  const header = ws.addRow(['Date', 'Case', ...COLUMNS.slice(1)])
  header.font = { bold: true }
  ws.views = [{ state: 'frozen', ySplit: header.number }]
  for (const day of r.days) {
    for (const row of day.rows) {
      // l.billed is unused: billed is written as a number from row.billedMinutes
      const l = ledgerRow(row.entry, { incrementMinutes: 1, rounding: 'up', minimumMinutes: null })
      const added = ws.addRow([
        l.date, row.caseRef.name, l.timekeeper, l.start, l.end, l.actual, hours(row.billedMinutes), l.description
      ])
      added.getCell(7).numFmt = HOURS_FORMAT
    }
  }
  const total = ws.addRow(['Total', '', '', '', '', '', hours(r.billedMinutes)])
  total.font = { bold: true }
  total.getCell(7).numFmt = HOURS_FORMAT

  const tmp = join(dirname(outPath), `.My Time.${randomUUID()}.tmp`)
  try {
    await wb.xlsx.writeFile(tmp)
    await fs.rename(tmp, outPath)
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    throw err
  }
}
