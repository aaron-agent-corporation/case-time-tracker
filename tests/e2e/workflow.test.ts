// End-to-end workflow: two real AppController instances (two installs, two profiles) share location folders
// on disk, with injected pickers and a fake clock. Exercises the same path a user takes in the app.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import ExcelJS from 'exceljs'
import { AppController } from '../../src/main/controller'
import { COLUMNS, LEDGER_FILE } from '../../src/core/ledger'
import { OFFICE_FILE } from '../../src/core/office'
import { toLocalIso } from '../../src/core/time'
import type { Prompt } from '../../src/shared/api'

const MIN = 60_000
const T0 = new Date(2026, 11, 7, 9, 0, 0).getTime() // local 9:00 on a Monday
const iso = (ms: number) => toLocalIso(new Date(ms))
const exists = (p: string) => fs.access(p).then(() => true, () => false)

let root: string
let clients: string // location 1 (has _Admin)
let archive: string // location 2
let clock: number
let pick: string | null
const controllers: AppController[] = []

async function boot(userData: string, prompts: Prompt[]): Promise<AppController> {
  const c = await AppController.create({
    userDataDir: userData,
    now: () => new Date(clock),
    pickFolder: async () => pick,
    pickOfficeFile: async () => null,
    pickSavePath: async () => null,
    trash: async (p) => fs.rm(p, { force: true }),
    setLoginItem: () => undefined
  })
  c.onPrompt((p) => prompts.push(p))
  await c.init()
  controllers.push(c)
  return c
}

/** Wait for background case-folder writes, let the 3 s ledger debounce fire, then wait for the write to finish. */
async function flushLedger(c: AppController): Promise<void> {
  await c.settle()
  vi.advanceTimersByTime(3_000)
  await c.settle()
}

/** Read a ledger back the way Excel would see it. */
async function readLedger(caseDir: string) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(join(caseDir, LEDGER_FILE))
  const ws = wb.worksheets[0]
  const rows: string[][] = []
  ws.eachRow((row) => rows.push((row.values as unknown[]).slice(1).map((v) => (v == null ? '' : String(v)))))
  const headerAt = rows.findIndex((r) => r[0] === COLUMNS[0])
  return { header: rows[headerAt], body: rows.slice(headerAt + 1), top: rows.slice(0, headerAt) }
}

/** The ledger's total billed hours (the number in the Billed column of the total row). */
const totalBilled = (ledger: { top: string[][] }) => ledger.top.find((r) => r[0] === 'Total billed (hrs)')?.[5]

const conflictedCopies = async (dir: string) =>
  (await fs.readdir(dir)).filter((n) => /^Time Ledger.*\.xlsx$/i.test(n) && n !== LEDGER_FILE)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  root = await fs.mkdtemp(join(tmpdir(), 'e2e-'))
  clients = join(root, 'Clients')
  archive = join(root, 'Archive')
  await fs.mkdir(join(clients, 'Smith'), { recursive: true })
  await fs.mkdir(join(clients, 'Adams'), { recursive: true })
  await fs.mkdir(join(clients, '_Admin'), { recursive: true })
  await fs.mkdir(join(archive, 'Jones'), { recursive: true })
  clock = T0
  pick = null
})

afterEach(async () => {
  for (const c of controllers.splice(0)) {
    await c.settle()
    c.dispose()
  }
  vi.restoreAllMocks()
  vi.useRealTimers()
  await fs.rm(root, { recursive: true, force: true })
})

describe('two timekeepers on one office', () => {
  it('runs the whole workflow from setup to a reviewer edit', async () => {
    // --- Alice: profile, two locations, office file created in the first, _Admin excluded
    const alicePrompts: Prompt[] = []
    const alice = await boot(join(root, 'ud-alice'), alicePrompts)
    await alice.setupProfile('Alice Adams', 'aa')
    pick = clients
    await alice.addLocation()
    pick = archive
    await alice.addLocation()
    await alice.settle()

    expect(await exists(join(clients, OFFICE_FILE))).toBe(true)
    expect(await exists(join(archive, OFFICE_FILE))).toBe(false)
    let s = await alice.getState()
    expect(s.locations).toHaveLength(2)
    expect(s.isReviewer).toBe(true)
    expect(s.cases.map((c) => c.name).sort()).toEqual(['Adams', 'Jones', 'Smith', '_Admin'])

    await alice.setExcluded(clients, '_Admin', true)
    s = await alice.getState()
    expect(s.cases.map((c) => c.name).sort()).toEqual(['Adams', 'Jones', 'Smith'])

    // --- Alice times Smith for 2+ minutes and describes it; nothing is created until time exists
    const smith = join(clients, 'Smith')
    expect(await exists(join(smith, LEDGER_FILE))).toBe(false)
    expect(await exists(join(smith, '.timeledger'))).toBe(false)
    expect(await exists(join(join(clients, 'Adams'), '.timeledger'))).toBe(false)

    await alice.startTimer(smith)
    clock += 2 * MIN + 30_000
    await alice.stopTimer()
    const describe1 = alicePrompts.find((p) => p.type === 'describe') as Extract<Prompt, { type: 'describe' }>
    expect(describe1).toBeTruthy()
    await alice.setDescription(describe1.caseKey, describe1.entryId, 'Reviewed complaint')
    await flushLedger(alice)

    let ledger = await readLedger(smith)
    expect(ledger.header).toEqual(COLUMNS)
    expect(totalBilled(ledger)).toBe('0.1') // 2:30 rounds up to one 6-minute increment
    expect(ledger.body).toEqual([['2026-12-07', 'AA', '9:00 AM', '9:02 AM', '0:02', '0.1', 'Reviewed complaint', '']]) // describing a stopped timer isn't an edit
    expect(await exists(join(smith, '.timeledger'))).toBe(true)

    // --- Locked ledger (open in Excel on Windows): the rename fails with EBUSY, then it is unlocked
    const realRename = fs.rename.bind(fs)
    const rename = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(to).endsWith(LEDGER_FILE)) throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' })
      return realRename(from, to)
    })
    clock += 5 * MIN
    await alice.addManual(smith, { start: iso(T0 + 30 * MIN), end: iso(T0 + 60 * MIN), description: 'Drafted motion' })
    await flushLedger(alice)
    expect((await alice.getState()).ledgerWaiting).toEqual(['Smith'])
    expect((await readLedger(smith)).body).toHaveLength(1) // still the old ledger

    rename.mockRestore()
    vi.advanceTimersByTime(30_000) // 30 s retry
    await alice.settle()
    expect((await alice.getState()).ledgerWaiting).toEqual([])
    ledger = await readLedger(smith)
    expect(ledger.body.map((r) => r[6])).toEqual(['Reviewed complaint', 'Drafted motion'])
    expect(ledger.body[1]).toEqual(['2026-12-07', 'AA', '9:30 AM', '10:00 AM', '0:30', '0.5', 'Drafted motion', ''])
    expect(await conflictedCopies(smith)).toEqual([])

    // --- Rename the case folder, refresh: history stays attached
    const renamed = join(clients, 'Smith v. Jones')
    await fs.rename(smith, renamed)
    await alice.refresh()
    await alice.settle()
    s = await alice.getState()
    expect(s.cases.find((c) => c.key === smith)).toBeUndefined()
    expect(s.cases.find((c) => c.key === renamed)).toMatchObject({ name: 'Smith v. Jones', available: true })
    expect((await alice.listEntries(renamed)).entries.map((e) => e.description)).toEqual(['Reviewed complaint', 'Drafted motion'])

    // --- Bob, on his own install, joins the same office and logs time to the same case
    const bobPrompts: Prompt[] = []
    const bob = await boot(join(root, 'ud-bob'), bobPrompts)
    await bob.setupProfile('Bob Brown', 'BB')
    pick = clients
    await bob.addLocation()
    await bob.settle()
    const bs = await bob.getState()
    expect(bs.office?.reviewers).toEqual(['AA'])
    expect(bs.isReviewer).toBe(false)
    expect(bs.cases.map((c) => c.key)).toContain(renamed)

    clock = T0 + 3 * 60 * MIN
    await bob.startTimer(renamed)
    clock += 12 * MIN
    await bob.stopTimer()
    const describe2 = bobPrompts.find((p) => p.type === 'describe') as Extract<Prompt, { type: 'describe' }>
    await bob.setDescription(describe2.caseKey, describe2.entryId, 'Client call')
    await flushLedger(bob)

    ledger = await readLedger(renamed)
    expect(ledger.body.map((r) => [r[1], r[6]])).toEqual([
      ['AA', 'Reviewed complaint'],
      ['AA', 'Drafted motion'],
      ['BB', 'Client call']
    ])
    expect(ledger.body[2]).toEqual(['2026-12-07', 'BB', '12:00 PM', '12:12 PM', '0:12', '0.2', 'Client call', ''])
    const top = ledger.top.flat().join('\n')
    expect(top).toContain('Alice Adams (AA)')
    expect(top).toContain('Bob Brown (BB)')
    expect(totalBilled(ledger)).toBe('0.8') // 0.1 + 0.5 + 0.2
    expect(await conflictedCopies(renamed)).toEqual([])
    const logs = (await fs.readdir(join(renamed, '.timeledger'))).filter((n) => n.startsWith('log-')).sort()
    expect(logs).toHaveLength(2) // one log file per install, nothing conflicted
    expect(logs[0]).toMatch(/^log-AA-/)
    expect(logs[1]).toMatch(/^log-BB-/)

    // --- The reviewer edits Bob's entry; history shows both versions, ledger reflects the edit
    const bobEntry = (await alice.listEntries(renamed)).entries.find((e) => e.timekeeper.initials === 'BB')!
    expect(bobEntry.canEdit).toBe(true)
    expect((await bob.listEntries(renamed)).entries.find((e) => e.id === bobEntry.id)?.canEdit).toBe(true)
    clock += 5 * MIN // the reviewer edits later, so her version is the newest
    await alice.updateEntry(renamed, bobEntry.id, { start: bobEntry.start, end: iso(T0 + 3 * 60 * MIN + 30 * MIN), description: 'Client call (extended)' })
    await flushLedger(alice)

    const history = await alice.history(renamed, bobEntry.id)
    expect(history.length).toBeGreaterThanOrEqual(2)
    const versions = history.flatMap((h) => (h.kind === 'delete' ? [] : [h.values.description]))
    expect(versions).toContain('Client call') // Bob's version
    expect(versions).toContain('Client call (extended)') // the reviewer's version
    expect(history.map((h) => h.by.initials)).toEqual(expect.arrayContaining(['BB', 'AA']))

    ledger = await readLedger(renamed)
    expect(ledger.body[2].slice(0, 7)).toEqual(['2026-12-07', 'BB', '12:00 PM', '12:30 PM', '0:30', '0.5', 'Client call (extended)'])
    // the ledger says who changed Bob's time and what it was before
    expect(ledger.body[2][7]).toMatch(/^Edited by Alice Adams \(AA\) on 2026-12-07 .+; originally 12:00 PM–12:12 PM$/)
    expect(totalBilled(ledger)).toBe('1.1') // 0.1 + 0.5 + 0.5
    expect(await conflictedCopies(renamed)).toEqual([])
  })
})
