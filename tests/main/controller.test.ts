import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import ExcelJS from 'exceljs'
import { AppController } from '../../src/main/controller'
import { watchPower, notificationFor } from '../../src/main/power'
import { EventEmitter } from 'node:events'
import { writeLedger, shouldRebuildOnRescan, LEDGER_FILE } from '../../src/core/ledger'
import { findMovedCases } from '../../src/core/backup'
import { EntryService } from '../../src/core/entryService'
import { OFFICE_FILE, createOffice } from '../../src/core/office'
import { toLocalIso } from '../../src/core/time'
import { appendRecords } from '../../src/core/changeLog'
import type { AppState, Prompt } from '../../src/shared/api'

vi.mock('../../src/core/ledger', async (orig) => {
  const m = await orig<typeof import('../../src/core/ledger')>()
  return {
    ...m,
    writeLedger: vi.fn(m.writeLedger),
    cleanConflictedCopies: vi.fn(m.cleanConflictedCopies),
    shouldRebuildOnRescan: vi.fn(m.shouldRebuildOnRescan)
  }
})
vi.mock('../../src/core/backup', async (orig) => {
  const m = await orig<typeof import('../../src/core/backup')>()
  return { ...m, findMovedCases: vi.fn(m.findMovedCases) }
})

const MIN = 60_000
const T0 = new Date(2026, 11, 7, 12, 0, 0).getTime() // local noon
const iso = (ms: number) => toLocalIso(new Date(ms))
const span = (startMs: number, mins: number, description = '') => ({
  start: iso(startMs),
  end: iso(startMs + mins * MIN),
  description
})

let root: string
let ud: string
let loc: string
let S: string // .../Clients/Smith
let A: string // .../Clients/Adams
let clock: number
let picks: { folder: string | null; office: string | null; save: string | null }
let trash: Mock<(p: string) => Promise<void>>
let setLoginItem: Mock<(on: boolean) => void>
let prompts: Prompt[]
let ctl: AppController
const others: AppController[] = []

async function boot(dataDir = ud, sink: Prompt[] = prompts): Promise<AppController> {
  const c = await AppController.create({
    userDataDir: dataDir,
    now: () => new Date(clock),
    pickFolder: async () => picks.folder,
    pickOfficeFile: async () => picks.office,
    pickSavePath: async () => picks.save,
    trash,
    setLoginItem
  })
  c.onPrompt((p) => sink.push(p))
  await c.init()
  return c
}

/** Alice (AA) sets up first and adds the Clients location: she creates the office. */
async function setupReviewer(): Promise<void> {
  ctl = await boot()
  await ctl.setupProfile('Alice Adams', 'aa')
  picks.folder = loc
  await ctl.addLocation()
  await ctl.settle()
}

/** Bob (BB) on his own install joins the same location. */
async function bootBob(sink: Prompt[] = []): Promise<AppController> {
  const bob = await boot(join(root, 'ud-bob'), sink)
  others.push(bob)
  await bob.setupProfile('Bob Brown', 'BB')
  picks.folder = loc
  await bob.addLocation()
  await bob.settle()
  return bob
}

const caseRow = async (c: AppController, key: string) => (await c.getState()).cases.find((x) => x.key === key)
const exists = (p: string) => fs.access(p).then(() => true, () => false)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  root = await fs.mkdtemp(join(tmpdir(), 'ctl-'))
  ud = join(root, 'ud')
  loc = join(root, 'Clients')
  S = join(loc, 'Smith')
  A = join(loc, 'Adams')
  await fs.mkdir(S, { recursive: true })
  await fs.mkdir(A, { recursive: true })
  clock = T0
  picks = { folder: null, office: null, save: null }
  trash = vi.fn(async (p: string) => fs.rm(p, { force: true }))
  setLoginItem = vi.fn()
  prompts = []
  vi.mocked(writeLedger).mockClear()
  vi.mocked(shouldRebuildOnRescan).mockClear()
  vi.mocked(findMovedCases).mockClear()
})

afterEach(async () => {
  for (const c of [ctl, ...others.splice(0)]) {
    if (!c) continue
    await c.settle()
    c.dispose()
  }
  ctl = undefined as unknown as AppController
  vi.restoreAllMocks()
  vi.useRealTimers()
  await fs.rm(root, { recursive: true, force: true })
})

describe('profile, locations and the office file', () => {
  it('first location with no office file creates one and makes the user a reviewer', async () => {
    await setupReviewer()
    const s = await ctl.getState()
    expect(s.profile).toMatchObject({ name: 'Alice Adams', initials: 'AA' })
    expect(s.officeFilePath).toBe(join(loc, OFFICE_FILE))
    expect(await exists(join(loc, OFFICE_FILE))).toBe(true)
    expect(s.isReviewer).toBe(true)
    expect(s.office?.reviewers).toEqual(['AA'])
    expect(s.cases.map((c) => c.name).sort()).toEqual(['Adams', 'Smith'])
    expect(s.cases.every((c) => c.available)).toBe(true)
    expect(s.locations).toEqual([loc])
  })

  it('adding a location that already has an office file joins it (not a reviewer)', async () => {
    await createOffice(loc, { name: 'Rita Reviewer', initials: 'RR' })
    await setupReviewer()
    const s = await ctl.getState()
    expect(s.officeFilePath).toBe(join(loc, OFFICE_FILE))
    expect(s.isReviewer).toBe(false)
    expect(s.office?.timekeepers.map((t) => t.initials).sort()).toEqual(['AA', 'RR'])
  })

  it('second install joins the first one\'s office', async () => {
    await setupReviewer()
    const bob = await bootBob()
    const s = await bob.getState()
    expect(s.officeFilePath).toBe(join(loc, OFFICE_FILE))
    expect(s.isReviewer).toBe(false)
  })

  it('initials taken in the office: addLocation rejects, keeps the location, and re-running setup joins', async () => {
    await createOffice(loc, { name: 'Andy Apple', initials: 'AA' })
    ctl = await boot()
    await ctl.setupProfile('Alice Adams', 'AA')
    picks.folder = loc
    await expect(ctl.addLocation()).rejects.toThrow(/already used by Andy Apple/)
    expect((await ctl.getState()).locations).toEqual([loc])
    expect((await ctl.getState()).officeFilePath).toBeNull()
    await ctl.setupProfile('Alice Adams', 'AL')
    const s = await ctl.getState()
    expect(s.profile?.initials).toBe('AL')
    expect(s.officeFilePath).toBe(join(loc, OFFICE_FILE))
  })

  it('setupProfile validates input and cannot change the profile once this install has entries', async () => {
    ctl = await boot()
    await expect(ctl.setupProfile('  ', 'AA')).rejects.toThrow(/name/i)
    await expect(ctl.setupProfile('Alice', 'A/B')).rejects.toThrow(/initials/i)
    await ctl.setupProfile('Alice Adams', 'AA')
    picks.folder = loc
    await ctl.addLocation()
    expect((await ctl.getState()).canChangeProfile).toBe(true)
    await ctl.addManual(S, span(T0 - 60 * MIN, 10))
    expect((await ctl.getState()).canChangeProfile).toBe(false)
    await expect(ctl.setupProfile('Alice Adams', 'AL')).rejects.toThrow(/can no longer be changed/i)
    expect((await ctl.getState()).profile?.initials).toBe('AA')
  })

  it('first run with taken initials: no office, a persistent warning with the reason, retried on every rescan (C2)', async () => {
    await createOffice(loc, { name: 'Andy Apple', initials: 'AA' })
    ctl = await boot()
    await ctl.setupProfile('Alice Adams', 'AA')
    picks.folder = loc
    await expect(ctl.addLocation()).rejects.toThrow(/already used by Andy Apple/)
    let s = await ctl.getState()
    expect(s.officeFilePath).toBeNull()
    expect(s.officeError).toMatch(/already used by Andy Apple/)
    expect(s.warnings.some((w) => /office/i.test(w) && /default/i.test(w) && /Andy Apple/.test(w))).toBe(true)
    // Still refused on the next rescan...
    await ctl.refresh()
    expect((await ctl.getState()).officeFilePath).toBeNull()
    // ...and joined automatically once the conflict is gone (Andy's entry renamed by a reviewer).
    const office = JSON.parse(await fs.readFile(join(loc, OFFICE_FILE), 'utf8'))
    office.timekeepers = [{ name: 'Andy Apple', initials: 'AP' }]
    office.reviewers = ['AP']
    await fs.writeFile(join(loc, OFFICE_FILE), JSON.stringify(office))
    await ctl.refresh()
    s = await ctl.getState()
    expect(s.officeFilePath).toBe(join(loc, OFFICE_FILE))
    expect(s.officeError).toBeNull()
    expect(s.warnings.some((w) => /office/i.test(w) && /default/i.test(w))).toBe(false)
  })

  it('first run where the office file cannot be created: error, warning, and creation on a later rescan (C2)', async () => {
    ctl = await boot()
    await ctl.setupProfile('Alice Adams', 'AA')
    await fs.chmod(loc, 0o555)
    try {
      picks.folder = loc
      await expect(ctl.addLocation()).rejects.toThrow(/office settings file/i)
      const s = await ctl.getState()
      expect(s.officeFilePath).toBeNull()
      expect(s.officeError).toMatch(/office settings file/i)
      expect(s.warnings.some((w) => /default/i.test(w))).toBe(true)
    } finally {
      await fs.chmod(loc, 0o755)
    }
    await ctl.refresh()
    const s = await ctl.getState()
    expect(s.officeFilePath).toBe(join(loc, OFFICE_FILE))
    expect(s.isReviewer).toBe(true)
  })

  it('name and initials can be changed while there are no entries; the office is updated (C2)', async () => {
    await setupReviewer()
    await ctl.setupProfile('Alice Adams', 'AL')
    let s = await ctl.getState()
    expect(s.profile).toMatchObject({ name: 'Alice Adams', initials: 'AL' })
    expect(s.office?.timekeepers).toContainEqual({ name: 'Alice Adams', initials: 'AL' })
    expect(s.isReviewer).toBe(true) // reviewer rights follow the person to the new initials
    await ctl.setupProfile('Alice B. Adams', 'AL') // a name-only change is not an initials clash with herself
    s = await ctl.getState()
    expect(s.profile?.name).toBe('Alice B. Adams')
    expect(s.office?.timekeepers).toContainEqual({ name: 'Alice B. Adams', initials: 'AL' })
    // Initials that belong to someone else are refused and nothing changes.
    await bootBob()
    await expect(ctl.setupProfile('Alice B. Adams', 'BB')).rejects.toThrow(/already used by Bob Brown/)
    expect((await ctl.getState()).profile?.initials).toBe('AL')
  })

  it('addLocation rejects duplicate, nested and containing paths', async () => {
    await setupReviewer()
    picks.folder = loc
    await expect(ctl.addLocation()).rejects.toThrow(/already/i)
    picks.folder = loc + '/'
    await expect(ctl.addLocation()).rejects.toThrow(/already/i)
    picks.folder = S
    await expect(ctl.addLocation()).rejects.toThrow(/inside/i)
    picks.folder = root
    await expect(ctl.addLocation()).rejects.toThrow(/contains/i)
    const other = join(root, 'Litigation')
    await fs.mkdir(join(other, 'Jones'), { recursive: true })
    picks.folder = other
    await ctl.addLocation()
    const s = await ctl.getState()
    expect(s.locations).toEqual([loc, other])
    expect(s.cases.map((c) => c.name).sort()).toEqual(['Adams', 'Jones', 'Smith'])
  })

  it('addLocation with a cancelled picker changes nothing', async () => {
    ctl = await boot()
    await ctl.addLocation()
    expect((await ctl.getState()).locations).toEqual([])
  })

  it('removeLocation and setExcluded rescan the case list', async () => {
    await setupReviewer()
    await ctl.setExcluded(loc, 'Adams', true)
    let s = await ctl.getState()
    expect(s.cases.map((c) => c.name)).toEqual(['Smith'])
    expect(s.folders).toContainEqual({ locationPath: loc, name: 'Adams', excluded: true })
    await ctl.removeLocation(loc)
    s = await ctl.getState()
    expect(s.locations).toEqual([])
    expect(s.cases).toEqual([])
  })

  it('chooseOfficeFile joins the picked office file and updates officeFilePath', async () => {
    await setupReviewer()
    const other = join(root, 'Other')
    await fs.mkdir(other)
    await createOffice(other, { name: 'Rita Reviewer', initials: 'RR' })
    picks.office = join(other, OFFICE_FILE)
    await ctl.chooseOfficeFile()
    const s = await ctl.getState()
    expect(s.officeFilePath).toBe(join(other, OFFICE_FILE))
    expect(s.isReviewer).toBe(false)
    expect(s.office?.timekeepers.map((t) => t.initials).sort()).toEqual(['AA', 'RR'])
  })

  it('chooseOfficeFile rejects a file that is not an office settings file; cancel is a no-op', async () => {
    await setupReviewer()
    const bad = join(root, 'notes.json')
    await fs.writeFile(bad, '{}')
    picks.office = bad
    await expect(ctl.chooseOfficeFile()).rejects.toThrow(/\.timeledger-office\.json/)
    picks.office = null
    await ctl.chooseOfficeFile()
    expect((await ctl.getState()).officeFilePath).toBe(join(loc, OFFICE_FILE))
  })
})

describe('reviewer-only actions', () => {
  it('a non-reviewer cannot see other timekeepers or change office settings', async () => {
    await setupReviewer()
    const bob = await bootBob()
    const range = { from: '2026-12-01', to: '2026-12-31' }
    await expect(bob.myTime({ ...range, timekeeper: 'everyone' })).rejects.toThrow(/only reviewers/i)
    await expect(bob.myTime({ ...range, timekeeper: 'AA' })).rejects.toThrow(/only reviewers/i)
    await expect(bob.myTime({ ...range, timekeeper: 'bb' })).resolves.toMatchObject({ billedMinutes: 0 })
    await expect(bob.updateBilling({ incrementMinutes: 15, rounding: 'up', minimumMinutes: null })).rejects.toThrow(/reviewer/i)
    await expect(bob.setReviewer('BB', true)).rejects.toThrow(/reviewer/i)
    await expect(bob.rebuildAllLedgers()).rejects.toThrow(/reviewer/i)
    await expect(ctl.myTime({ ...range, timekeeper: 'everyone' })).resolves.toBeTruthy()
  })

  it('setReviewer refuses to remove the last reviewer', async () => {
    await setupReviewer()
    await expect(ctl.setReviewer('AA', false)).rejects.toThrow(/last reviewer/i)
    expect((await ctl.getState()).office?.reviewers).toEqual(['AA'])
    await ctl.setReviewer('bb', true)
    expect((await ctl.getState()).office?.reviewers).toEqual(['AA', 'BB'])
    await ctl.setReviewer('AA', false)
    const s = await ctl.getState()
    expect(s.office?.reviewers).toEqual(['BB'])
    expect(s.isReviewer).toBe(false)
  })

  it('updateBilling validates, saves to the office file and recalculates today', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 3 * 60 * MIN, 10)) // 10 min today -> 12 billed at 6-up
    expect((await caseRow(ctl, S))?.todayMinutes).toBe(12)
    await expect(ctl.updateBilling({ incrementMinutes: 0, rounding: 'up', minimumMinutes: null })).rejects.toThrow()
    await ctl.updateBilling({ incrementMinutes: 15, rounding: 'up', minimumMinutes: null })
    const s = await ctl.getState()
    expect(s.office?.billing.incrementMinutes).toBe(15)
    expect((await caseRow(ctl, S))?.todayMinutes).toBe(15)
    const onDisk = JSON.parse(await fs.readFile(join(loc, OFFICE_FILE), 'utf8'))
    expect(onDisk.billing.incrementMinutes).toBe(15)
  })

  it('rebuildAllLedgers writes every case ledger now', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    await ctl.addManual(A, span(T0 - 60 * MIN, 30))
    vi.mocked(writeLedger).mockClear()
    await ctl.rebuildAllLedgers()
    expect(vi.mocked(writeLedger).mock.calls.map((c) => c[0]).sort()).toEqual([A, S].sort())
    expect(await exists(join(S, LEDGER_FILE))).toBe(true)
  })
})

describe('timer', () => {
  it('startTimer(B) while A runs saves A as an entry and emits a describe prompt for it', async () => {
    await setupReviewer()
    await ctl.startTimer(A)
    clock += 10 * MIN
    await ctl.startTimer(S)
    expect(prompts).toEqual([
      { type: 'describe', caseKey: A, entryId: expect.any(String), caseName: 'Adams', actualSeconds: 600 }
    ])
    const { entries } = await ctl.listEntries(A)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ id: (prompts[0] as { entryId: string }).entryId, description: '', canEdit: true })
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S }, display: 'Smith' })
  })

  it('setDescription updates the saved entry, keeping start and end', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 5 * MIN
    await ctl.stopTimer()
    const p = prompts[0] as Extract<Prompt, { type: 'describe' }>
    await ctl.setDescription(p.caseKey, p.entryId, 'Drafted motion')
    const [e] = (await ctl.listEntries(S)).entries
    expect(e).toMatchObject({ description: 'Drafted motion', start: iso(T0), end: iso(T0 + 5 * MIN) })
    expect(await ctl.history(S, e.id)).toHaveLength(2)
    expect(e.edited).toBeUndefined() // the description typed on stopping is part of creating the entry
    clock += 10 * MIN
    await ctl.updateEntry(S, e.id, { start: e.start, end: e.end, description: 'Drafted and filed motion' })
    const [after] = (await ctl.listEntries(S)).entries
    expect(after.edited).toMatchObject({ by: { name: 'Alice Adams', initials: 'AA' }, at: iso(clock) })
  })

  it('spans under a minute are not saved and no prompt is shown', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 30_000
    await ctl.stopTimer()
    expect(prompts).toEqual([])
    expect((await ctl.listEntries(S)).entries).toEqual([])
  })

  it('serializes timer operations: two overlapping stops save one entry', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 10 * MIN
    await Promise.all([ctl.stopTimer(), ctl.stopTimer()])
    expect((await ctl.listEntries(S)).entries).toHaveLength(1)
    expect(prompts.filter((p) => p.type === 'describe')).toHaveLength(1)
  })

  it('cannot start a case whose folder is unavailable', async () => {
    await setupReviewer()
    await expect(ctl.startTimer(join(loc, 'Nope'))).rejects.toThrow()
  })

  it('todayMinutes is this user\'s billed minutes today on the case', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 3 * 60 * MIN, 10)) // today: 12
    await ctl.addManual(S, span(T0 - 2 * 60 * MIN, 6)) // today: 6
    await ctl.addManual(S, span(T0 - 24 * 60 * MIN, 30)) // yesterday
    const bob = await bootBob()
    await bob.addManual(S, span(T0 - 60 * MIN, 60)) // Bob's time is not Alice's
    await ctl.refresh()
    expect((await caseRow(ctl, S))?.todayMinutes).toBe(18)
    expect((await caseRow(ctl, A))?.todayMinutes).toBe(0)
    expect((await caseRow(bob, S))?.todayMinutes).toBe(60)
  })

  it('orders recently used cases first', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 60 * MIN, 10))
    expect((await ctl.getState()).cases.map((c) => c.name)).toEqual(['Smith', 'Adams'])
    expect(ctl.recentCases(5).map((c) => c.name)).toEqual(['Smith'])
  })
})

describe('forgotten timers', () => {
  it('on startup a persisted timer past the limit emits ask-end-time before anything else', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    await ctl.settle()
    ctl.dispose()
    clock += 4 * 60 * MIN
    prompts = []
    ctl = await boot()
    expect(prompts[0]).toEqual({ type: 'ask-end-time', caseName: 'Smith', start: iso(T0), lastConfirmedAt: iso(T0) })
    await expect(ctl.startTimer(A)).rejects.toThrow(/end time/i)
    await expect(ctl.stopTimer()).rejects.toThrow(/end time/i)
    await ctl.answerEndTime(iso(T0 + 2 * 60 * MIN))
    const s = await ctl.getState()
    expect(s.running).toBeNull()
    const { entries } = await ctl.listEntries(S)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ start: iso(T0), end: iso(T0 + 2 * 60 * MIN), actualSeconds: 7200 })
    expect(prompts[1]).toMatchObject({ type: 'describe', caseKey: S, actualSeconds: 7200 })
  })

  it('answerEndTime("discard") stops without saving', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    await ctl.settle()
    ctl.dispose()
    clock += 5 * 60 * MIN
    ctl = await boot()
    await ctl.answerEndTime('discard')
    expect((await ctl.getState()).running).toBeNull()
    expect((await ctl.listEntries(S)).entries).toEqual([])
    await ctl.startTimer(A) // unblocked
  })

  it('answerEndTime rejects an end before the start or in the future', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    await ctl.settle()
    ctl.dispose()
    clock += 5 * 60 * MIN
    ctl = await boot()
    await expect(ctl.answerEndTime(iso(T0 - MIN))).rejects.toThrow()
    await expect(ctl.answerEndTime(iso(clock + MIN))).rejects.toThrow()
    expect((await ctl.getState()).running).not.toBeNull()
  })

  it('a persisted timer within the limit keeps running after restart', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    await ctl.settle()
    ctl.dispose()
    clock += 60 * MIN
    prompts = []
    ctl = await boot()
    expect(prompts).toEqual([])
    expect((await ctl.getState()).running?.caseRef.key).toBe(S)
  })

  it('long-running check prompts once per confirmation; still-working confirms; endAt stops', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 179 * MIN
    expect(await ctl.checkLongRunning()).toBe(false)
    clock += 2 * MIN
    expect(await ctl.checkLongRunning()).toBe(true)
    expect(prompts).toEqual([{ type: 'long-running', caseName: 'Smith', start: iso(T0), lastConfirmedAt: iso(T0) }])
    expect(await ctl.checkLongRunning()).toBe(false) // not repeated every minute
    await ctl.answerLongRunning('still-working')
    expect((await ctl.getState()).running?.lastConfirmedAt).toBe(iso(clock))
    clock += 181 * MIN
    expect(await ctl.checkLongRunning()).toBe(true)
    await ctl.answerLongRunning({ endAt: iso(T0 + 3 * 60 * MIN) })
    expect((await ctl.getState()).running).toBeNull()
    expect((await ctl.listEntries(S)).entries[0]).toMatchObject({ actualSeconds: 3 * 3600 })
  })

  it('after wake, a timer past the limit asks for the end time', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 200 * MIN
    expect(await ctl.checkLongRunning({ afterWake: true })).toBe(true)
    expect(prompts).toEqual([{ type: 'ask-end-time', caseName: 'Smith', start: iso(T0), lastConfirmedAt: iso(T0) }])
  })
})

describe('end-time questions carry when the timer was last confirmed (M9)', () => {
  it('long-running and the later ask-end-time both carry lastConfirmedAt, in the prompt and the state', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 181 * MIN
    expect(await ctl.checkLongRunning()).toBe(true)
    await ctl.answerLongRunning('still-working')
    const confirmed = iso(clock)
    clock += 200 * MIN
    expect(await ctl.checkLongRunning({ afterWake: true })).toBe(true)
    const ask = { type: 'ask-end-time', caseName: 'Smith', start: iso(T0), lastConfirmedAt: confirmed }
    expect(prompts.at(-1)).toEqual(ask)
    expect((await ctl.getState()).timerPrompts).toEqual([ask])
    expect(prompts[0]).toEqual({ type: 'long-running', caseName: 'Smith', start: iso(T0), lastConfirmedAt: iso(T0) })
  })
})

describe('stale prompt answers are inert', () => {
  /** Timer on Smith past the limit: long-running shown, then the machine wakes and ask-end-time is shown too. */
  async function bothPromptsOpen() {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 181 * MIN
    expect(await ctl.checkLongRunning()).toBe(true)
    clock += 20 * MIN
    expect(await ctl.checkLongRunning({ afterWake: true })).toBe(true)
    expect(prompts.map((p) => p.type)).toEqual(['long-running', 'ask-end-time'])
  }

  it('answering long-running with an end time, then starting B: the leftover ask-end-time discard leaves B running', async () => {
    await bothPromptsOpen()
    await ctl.answerLongRunning({ endAt: iso(T0 + 3 * 60 * MIN) })
    expect((await ctl.listEntries(S)).entries).toHaveLength(1)
    await ctl.startTimer(A)
    const bStart = (await ctl.getState()).running?.start
    clock += 5 * MIN
    await ctl.answerEndTime('discard')
    await ctl.answerEndTime(iso(clock))
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: A }, start: bStart })
    expect((await ctl.listEntries(A)).entries).toEqual([])
    expect((await ctl.listEntries(S)).entries).toHaveLength(1)
  })

  it('answering ask-end-time, then starting B: the leftover long-running answer leaves B running', async () => {
    await bothPromptsOpen()
    await ctl.answerEndTime(iso(T0 + 2 * 60 * MIN))
    await ctl.startTimer(A)
    clock += 5 * MIN
    await ctl.answerLongRunning({ endAt: iso(clock) })
    await ctl.answerLongRunning('still-working')
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: A }, lastConfirmedAt: iso(clock - 5 * MIN) })
    expect((await ctl.listEntries(A)).entries).toEqual([])
  })

  it('"still working" also dismisses an open ask-end-time, so its leftover discard is inert', async () => {
    await bothPromptsOpen()
    await ctl.answerLongRunning('still-working')
    await ctl.answerEndTime('discard')
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S }, start: iso(T0) })
  })

  it('a long-running answer after switching to B has no effect on B', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 181 * MIN
    expect(await ctl.checkLongRunning()).toBe(true)
    await ctl.startTimer(A) // switch instead of answering
    clock += 5 * MIN
    await ctl.answerLongRunning({ endAt: iso(clock) })
    await ctl.answerLongRunning('still-working')
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: A }, start: iso(clock - 5 * MIN), lastConfirmedAt: iso(clock - 5 * MIN) })
    expect((await ctl.listEntries(A)).entries).toEqual([])
  })

  it('an ask-end-time answer after the timer was stopped and B started has no effect on B', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    await ctl.settle()
    ctl.dispose()
    clock += 4 * 60 * MIN
    ctl = await boot()
    await ctl.answerEndTime(iso(T0 + 60 * MIN))
    await ctl.startTimer(A)
    clock += 5 * MIN
    await ctl.answerEndTime(iso(clock))
    expect((await ctl.getState()).running?.caseRef.key).toBe(A)
    expect((await ctl.listEntries(A)).entries).toEqual([])
  })

  it('an idle prompt left open when ask-end-time appears is superseded and inert', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 20 * MIN
    await ctl.idleTick(16 * 60)
    clock += 200 * MIN
    await ctl.idleTick(2)
    expect(prompts.map((p) => p.type)).toEqual(['idle'])
    expect(await ctl.checkLongRunning({ afterWake: true })).toBe(true)
    await ctl.answerIdle('discard-idle')
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S }, start: iso(T0) })
    expect((await ctl.listEntries(S)).entries).toEqual([])
    await ctl.answerEndTime(iso(T0 + 60 * MIN))
    expect((await ctl.listEntries(S)).entries).toHaveLength(1)
  })

  it('answerEndTime with no pending ask-end-time is a no-op', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 10 * MIN
    await ctl.answerEndTime('discard')
    await ctl.answerEndTime(iso(clock))
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S }, start: iso(T0) })
    expect((await ctl.listEntries(S)).entries).toEqual([])
  })

  it('answerLongRunning with no open long-running prompt is a no-op', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 10 * MIN
    await ctl.answerLongRunning({ endAt: iso(clock) })
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S }, start: iso(T0) })
  })
})

describe('idle', () => {
  async function goIdle() {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 20 * MIN
    await ctl.idleTick(16 * 60) // idle since T0+4min
    expect(prompts).toEqual([])
    clock += 10 * MIN
    await ctl.idleTick(3) // back
    expect(prompts).toEqual([{ type: 'idle', caseName: 'Smith', idleStartedAt: iso(T0 + 4 * MIN), idleMinutes: 26 }])
  }

  it('idle below the limit never prompts', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    clock += 20 * MIN
    await ctl.idleTick(14 * 60)
    await ctl.idleTick(2)
    expect(prompts).toEqual([])
  })

  it('stop-at-idle saves start..idle start and stops', async () => {
    await goIdle()
    await ctl.answerIdle('stop-at-idle')
    expect((await ctl.getState()).running).toBeNull()
    expect((await ctl.listEntries(S)).entries[0]).toMatchObject({ start: iso(T0), end: iso(T0 + 4 * MIN) })
    expect(prompts[1]).toMatchObject({ type: 'describe', caseKey: S, actualSeconds: 240 })
  })

  it('discard-idle saves start..idle start and restarts now', async () => {
    await goIdle()
    await ctl.answerIdle('discard-idle')
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S }, start: iso(clock) })
    expect((await ctl.listEntries(S)).entries).toHaveLength(1)
  })

  it('keep leaves the timer untouched', async () => {
    await goIdle()
    await ctl.answerIdle('keep')
    expect((await ctl.getState()).running).toMatchObject({ start: iso(T0) })
    expect((await ctl.listEntries(S)).entries).toEqual([])
  })
})

describe('open timer questions are part of the state, so a reload never loses them (I6)', () => {
  it('a forgotten timer at startup: ask-end-time is in the state until answered, then start works again', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    await ctl.settle()
    ctl.dispose()
    clock += 4 * 60 * MIN
    ctl = await boot()
    // A renderer that loads (or reloads) after the prompt event still sees the question.
    expect((await ctl.getState()).timerPrompts).toEqual([{ type: 'ask-end-time', caseName: 'Smith', start: iso(T0), lastConfirmedAt: iso(T0) }])
    const pushed: AppState[] = []
    ctl.onState((s) => pushed.push(s))
    await ctl.answerEndTime('discard')
    expect(pushed.at(-1)?.timerPrompts).toEqual([])
    expect((await ctl.getState()).timerPrompts).toEqual([])
    await ctl.startTimer(A)
    expect((await ctl.getState()).running?.caseRef.key).toBe(A)
  })

  it('long-running and idle questions are pushed with the state and cleared when answered', async () => {
    await setupReviewer()
    const pushed: AppState[] = []
    ctl.onState((s) => pushed.push(s))
    await ctl.startTimer(S)
    clock += 20 * MIN
    await ctl.idleTick(16 * 60)
    clock += 10 * MIN
    await ctl.idleTick(3)
    const idle = { type: 'idle', caseName: 'Smith', idleStartedAt: iso(T0 + 4 * MIN), idleMinutes: 26 }
    expect(pushed.at(-1)?.timerPrompts).toEqual([idle])
    clock += 160 * MIN
    expect(await ctl.checkLongRunning()).toBe(true)
    expect(pushed.at(-1)?.timerPrompts).toEqual([{ type: 'long-running', caseName: 'Smith', start: iso(T0), lastConfirmedAt: iso(T0) }, { ...idle }])
    await ctl.answerLongRunning('still-working')
    expect(pushed.at(-1)?.timerPrompts).toEqual([idle])
    await ctl.answerIdle('keep')
    expect(pushed.at(-1)?.timerPrompts).toEqual([])
  })

  it('a stale answer (nothing open) still pushes the current state', async () => {
    await setupReviewer()
    await ctl.startTimer(S)
    const pushed: AppState[] = []
    ctl.onState((s) => pushed.push(s))
    await ctl.answerIdle('keep')
    await ctl.answerEndTime('discard')
    await ctl.answerLongRunning('still-working')
    expect(pushed).toHaveLength(3)
    expect(pushed.every((s) => s.timerPrompts.length === 0)).toBe(true)
  })
})

describe('sleep and screen lock count as time away (I4)', () => {
  async function asleep(minutes: number, events: [string, string] = ['suspend', 'resume']) {
    const pm = new EventEmitter()
    const shown: Prompt[] = []
    const stop = watchPower(pm, ctl, (p) => shown.push(p), (e) => { throw e })
    await ctl.startTimer(S)
    clock += 10 * MIN
    pm.emit(events[0])
    clock += minutes * MIN
    pm.emit(events[1])
    await ctl.settle()
    stop()
    return shown
  }

  it('a lunch-long sleep raises the idle prompt from the moment the lid closed', async () => {
    await setupReviewer()
    const shown = await asleep(60)
    const idle = { type: 'idle', caseName: 'Smith', idleStartedAt: iso(T0 + 10 * MIN), idleMinutes: 60 }
    expect(prompts).toEqual([idle])
    expect(shown).toEqual([idle]) // the notification is for the prompt that was shown
    await ctl.answerIdle('stop-at-idle')
    expect((await ctl.listEntries(S)).entries).toMatchObject([{ start: iso(T0), end: iso(T0 + 10 * MIN) }])
  })

  it('screen lock and unlock work the same way', async () => {
    await setupReviewer()
    await asleep(30, ['lock-screen', 'unlock-screen'])
    expect(prompts).toEqual([{ type: 'idle', caseName: 'Smith', idleStartedAt: iso(T0 + 10 * MIN), idleMinutes: 30 }])
  })

  it('a short sleep (under the idle limit) asks nothing', async () => {
    await setupReviewer()
    await asleep(5)
    expect(prompts).toEqual([])
  })

  it('a sleep past the long-running limit asks only for the end time (one dialog)', async () => {
    await setupReviewer()
    const shown = await asleep(200)
    expect(prompts.map((p) => p.type)).toEqual(['ask-end-time'])
    expect(shown.map((p) => p.type)).toEqual(['ask-end-time'])
  })

  it('the next idle poll after waking does not raise a second idle prompt', async () => {
    await setupReviewer()
    await asleep(60)
    await ctl.idleTick(2)
    expect(prompts.map((p) => p.type)).toEqual(['idle'])
  })

  it('notification text matches the prompt that is shown', () => {
    expect(notificationFor({ type: 'idle', caseName: 'Smith', idleStartedAt: iso(T0), idleMinutes: 60 }).title).toMatch(/away 60 min/i)
    const ask = notificationFor({ type: 'ask-end-time', caseName: 'Smith', start: iso(T0), lastConfirmedAt: iso(T0) })
    expect(ask.title).toMatch(/when did you stop working on Smith/i)
    expect(ask.body).not.toMatch(/long time/i)
    expect(notificationFor({ type: 'long-running', caseName: 'Smith', start: iso(T0), lastConfirmedAt: iso(T0) }).title).toMatch(/still working on Smith/i)
  })
})

describe('ledger rebuild', () => {
  it('rebuilds the ledger 3 s after the last change to a case', async () => {
    await setupReviewer()
    vi.mocked(writeLedger).mockClear()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    await ctl.settle() // the case-folder write (and its change notice) runs in the background
    vi.advanceTimersByTime(2000)
    await ctl.addManual(S, span(T0 - 30 * MIN, 10))
    await ctl.settle()
    vi.advanceTimersByTime(2999)
    await ctl.settle()
    expect(writeLedger).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    await ctl.settle()
    expect(writeLedger).toHaveBeenCalledTimes(1)
    expect(writeLedger).toHaveBeenCalledWith(S, 'Smith', { incrementMinutes: 6, rounding: 'up', minimumMinutes: null }, expect.any(Date))
    expect(await exists(join(S, LEDGER_FILE))).toBe(true)
  })

  it('locked ledger: case shows in ledgerWaiting and is retried every 30 s until written', async () => {
    await setupReviewer()
    vi.mocked(writeLedger).mockClear()
    vi.mocked(writeLedger).mockResolvedValueOnce('locked').mockResolvedValueOnce('locked')
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    await ctl.settle()
    vi.advanceTimersByTime(3000)
    await ctl.settle()
    expect((await ctl.getState()).ledgerWaiting).toEqual(['Smith'])
    vi.advanceTimersByTime(30_000)
    await ctl.settle()
    expect(writeLedger).toHaveBeenCalledTimes(2)
    expect((await ctl.getState()).ledgerWaiting).toEqual(['Smith'])
    vi.advanceTimersByTime(30_000)
    await ctl.settle()
    expect(writeLedger).toHaveBeenCalledTimes(3)
    expect((await ctl.getState()).ledgerWaiting).toEqual([])
    expect(await exists(join(S, LEDGER_FILE))).toBe(true)
    vi.advanceTimersByTime(60_000)
    await ctl.settle()
    expect(writeLedger).toHaveBeenCalledTimes(3) // retry stopped
  })
})

describe('a ledger the folder permissions forbid (M7)', () => {
  it('warns naming the case, is not retried every 30 s, and clears once a write succeeds', async () => {
    await setupReviewer()
    vi.mocked(writeLedger).mockClear()
    vi.mocked(writeLedger).mockResolvedValueOnce('unwritable')
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    await ctl.settle()
    vi.advanceTimersByTime(3000)
    await ctl.settle()
    let s = await ctl.getState()
    expect(s.ledgerWaiting).toEqual([])
    expect(s.warnings).toContainEqual(expect.stringMatching(/can't write the time ledger for "Smith".*check .*folder permissions/i))
    vi.advanceTimersByTime(120_000)
    await ctl.settle()
    expect(writeLedger).toHaveBeenCalledTimes(1) // no 30 s retry loop
    await ctl.addManual(S, span(T0 - 30 * MIN, 6))
    await ctl.settle()
    vi.advanceTimersByTime(3000)
    await ctl.settle()
    s = await ctl.getState()
    expect(writeLedger).toHaveBeenCalledTimes(2)
    expect(s.warnings.filter((w) => /time ledger for "Smith"/.test(w))).toEqual([])
  })
})

describe('unreadable logs never produce a partial ledger (I2)', () => {
  const readCells = async () => {
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(join(S, LEDGER_FILE))
    const cells: string[] = []
    wb.worksheets[0].eachRow((row) => (row.values as unknown[]).forEach((v) => v != null && cells.push(String(v))))
    return cells
  }
  const bobLog = () => join(S, '.timeledger', 'log-BB-inst-b.json')

  it('keeps the old ledger, warns naming the case, and rebuilds on the rescan after the log reads cleanly', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 3 * 60 * MIN, 30, 'First'))
    await ctl.settle()
    vi.advanceTimersByTime(3000)
    await ctl.settle()
    // Bob's log is still syncing (truncated); Alice adds an entry.
    await fs.writeFile(bobLog(), '{"version":1,"installId":"inst-b","records":[{"kind":"crea')
    await ctl.addManual(S, span(T0 - 2 * 60 * MIN, 30, 'Second'))
    await ctl.settle()
    vi.advanceTimersByTime(3000)
    await ctl.settle()
    let cells = await readCells()
    expect(cells).toContain('First')
    expect(cells).not.toContain('Second') // not overwritten with a ledger missing Bob's time
    expect((await ctl.getState()).warnings.some((w) => w.includes('ledger') && w.includes('Smith'))).toBe(true)
    // The sync finishes: Bob's log is complete (its mtime is older than the ledger, so the mtime rule alone wouldn't fire).
    const bob = { name: 'Bob Brown', initials: 'BB' }
    await fs.writeFile(bobLog(), JSON.stringify({ version: 1, installId: 'inst-b', owner: bob, records: [{
      kind: 'create', entryId: 'b1', at: iso(T0 - 60 * MIN), by: bob, timekeeper: bob,
      values: { start: iso(T0 - 90 * MIN), end: iso(T0 - 60 * MIN), description: 'Bob call' }
    }] }))
    const old = new Date((await fs.stat(join(S, LEDGER_FILE))).mtimeMs - MIN)
    const logDir = join(S, '.timeledger')
    for (const f of await fs.readdir(logDir)) await fs.utimes(join(logDir, f), old, old)
    await ctl.refresh()
    await ctl.settle()
    cells = await readCells()
    expect(cells).toEqual(expect.arrayContaining(['First', 'Second', 'Bob call']))
    expect((await ctl.getState()).warnings.some((w) => w.includes('ledger') && w.includes('Smith'))).toBe(false)
  })
})

describe('deleting the last entry (C1)', () => {
  it('rewrites the ledger with a 0.0 total and no rows once the case has no live entries', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30, 'Billable call'))
    await ctl.settle()
    vi.advanceTimersByTime(3000)
    await ctl.settle()
    const read = async () => {
      const wb = new ExcelJS.Workbook()
      await wb.xlsx.readFile(join(S, LEDGER_FILE))
      const ws = wb.worksheets[0]
      const cells: string[] = []
      ws.eachRow((row) => (row.values as unknown[]).forEach((v) => v != null && cells.push(String(v))))
      return cells
    }
    expect(await read()).toContain('Billable call')
    const [e] = (await ctl.listEntries(S)).entries
    await ctl.deleteEntry(S, e.id)
    await ctl.settle()
    vi.advanceTimersByTime(3000)
    await ctl.settle()
    const cells = await read()
    expect(cells).not.toContain('Billable call')
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(join(S, LEDGER_FILE))
    expect([wb.worksheets[0].getCell('A4').value, wb.worksheets[0].getCell('F4').value]).toEqual(['Total billed (hrs)', 0])
    expect((await ctl.getState()).ledgerWaiting).toEqual([])
  })
})

describe('rescan every 5 minutes', () => {
  it('relinks a renamed case folder found by findMovedCases', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    await ctl.settle()
    const renamed = join(loc, 'Smith v. Jones')
    await fs.rename(S, renamed)
    vi.advanceTimersByTime(5 * 60_000)
    await ctl.settle()
    expect(findMovedCases).toHaveBeenCalled()
    const s = await ctl.getState()
    expect(s.cases.find((c) => c.key === S)).toBeUndefined()
    expect(s.cases.find((c) => c.key === renamed)).toMatchObject({ name: 'Smith v. Jones', available: true, todayMinutes: 30 })
    expect((await ctl.listEntries(renamed)).entries).toHaveLength(1)
  })

  it('relinks the running timer too, so its span is saved in the renamed folder', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    await ctl.startTimer(S)
    await ctl.settle()
    const renamed = join(loc, 'Smith v. Jones')
    await fs.rename(S, renamed)
    await ctl.refresh()
    expect((await ctl.getState()).running?.caseRef.key).toBe(renamed)
    clock += 10 * MIN
    await ctl.stopTimer()
    await ctl.settle()
    expect((await ctl.listEntries(renamed)).entries).toHaveLength(2)
    expect((await ctl.getState()).pendingCount).toBe(0)
  })

  it('starts the 5-minute rescan even when the first rescan fails (M5)', async () => {
    await setupReviewer()
    await ctl.settle()
    ctl.dispose()
    vi.mocked(findMovedCases).mockRejectedValueOnce(Object.assign(new Error('drive went away'), { code: 'EIO' }))
    ctl = await AppController.create({
      userDataDir: ud, now: () => new Date(clock), pickFolder: async () => picks.folder,
      pickOfficeFile: async () => picks.office, pickSavePath: async () => picks.save, trash, setLoginItem
    })
    await expect(ctl.init()).rejects.toThrow('drive went away')
    vi.mocked(findMovedCases).mockClear()
    vi.advanceTimersByTime(5 * 60_000)
    await ctl.settle()
    expect(findMovedCases).toHaveBeenCalledTimes(1)
  })

  it('rebuilds a ledger that is more than 10 minutes behind its logs', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    await ctl.settle()
    vi.advanceTimersByTime(3000)
    await ctl.settle()
    const ledgerTime = new Date(clock - 30 * MIN)
    const logTime = new Date(clock - 5 * MIN)
    await fs.utimes(join(S, LEDGER_FILE), ledgerTime, ledgerTime)
    const logDir = join(S, '.timeledger')
    for (const f of await fs.readdir(logDir)) await fs.utimes(join(logDir, f), logTime, logTime)
    vi.mocked(writeLedger).mockClear()
    vi.advanceTimersByTime(5 * 60_000)
    await ctl.settle()
    expect(shouldRebuildOnRescan).toHaveBeenCalledWith(ledgerTime.getTime(), logTime.getTime(), clock)
    expect(vi.mocked(writeLedger).mock.calls.map((c) => c[0])).toEqual([S])
  })

  it('removes conflicted copies of the ledger with the injected trash', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    await ctl.settle()
    vi.advanceTimersByTime(3000)
    await ctl.settle()
    const copy = join(S, "Time Ledger (Bob's conflicted copy).xlsx")
    await fs.copyFile(join(S, LEDGER_FILE), copy)
    await fs.writeFile(join(S, 'Time Ledger notes.xlsx'), 'not a ledger')
    vi.advanceTimersByTime(5 * 60_000)
    await ctl.settle()
    expect(trash).toHaveBeenCalledWith(copy)
    expect(trash).toHaveBeenCalledTimes(1)
    expect(await exists(copy)).toBe(false)
    expect(await exists(join(S, 'Time Ledger notes.xlsx'))).toBe(true)
  })

  it('flushes pending entries once the folder is reachable again', async () => {
    await setupReviewer()
    const away = join(root, 'away')
    await fs.rename(S, away)
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    expect((await ctl.getState()).pendingCount).toBe(1)
    await fs.rename(away, S)
    const flush = vi.spyOn(EntryService.prototype, 'flushPending')
    vi.advanceTimersByTime(5 * 60_000)
    await ctl.settle()
    expect(flush).toHaveBeenCalled()
    expect((await ctl.getState()).pendingCount).toBe(0)
    const logs = await fs.readdir(join(S, '.timeledger'))
    expect(logs.some((n) => n.startsWith('log-AA-'))).toBe(true)
  })

  it('a case with backup entries whose folder is gone stays listed as unavailable', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    await ctl.settle()
    await fs.rm(S, { recursive: true })
    await ctl.refresh()
    expect(await caseRow(ctl, S)).toMatchObject({ name: 'Smith', display: 'Smith', available: false, todayMinutes: 30 })
    const listed = await ctl.listEntries(S)
    expect(listed.fromBackupOnly).toBe(true)
    expect(listed.entries).toHaveLength(1)
    await expect(ctl.startTimer(S)).rejects.toThrow(/not available|can't be found/i)
  })

  it('an excluded folder with backup entries is hidden, not shown as unavailable', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    await ctl.setExcluded(loc, 'Smith', true)
    expect(await caseRow(ctl, S)).toBeUndefined()
  })
})

describe('warnings', () => {
  it('warns when local settings were recovered from corruption', async () => {
    await fs.mkdir(ud, { recursive: true })
    await fs.writeFile(join(ud, 'local-settings.json'), '{not json')
    ctl = await boot()
    const w = (await ctl.getState()).warnings
    expect(w.some((m) => /settings/i.test(m) && m.includes(join(ud, 'local-settings.corrupt-')))).toBe(true)
  })

  it('warns when the saved timer was recovered from corruption', async () => {
    await fs.mkdir(ud, { recursive: true })
    await fs.writeFile(join(ud, 'timer.json'), '[[[')
    ctl = await boot()
    const w = (await ctl.getState()).warnings
    expect(w.some((m) => /timer/i.test(m) && m.includes(join(ud, 'timer.corrupt-')))).toBe(true)
  })

  it('warns when the local backup was recovered from corruption', async () => {
    await fs.mkdir(ud, { recursive: true })
    await fs.writeFile(join(ud, 'backup.json'), 'nope')
    ctl = await boot()
    const w = (await ctl.getState()).warnings
    expect(w.some((m) => /backup/i.test(m) && m.includes(join(ud, 'backup.corrupt-')))).toBe(true)
  })

  it('warns about other people\'s corrupt log files in a case', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    await ctl.settle()
    await fs.writeFile(join(S, '.timeledger', 'log-BB-x.json'), '{oops')
    await ctl.refresh()
    const w = (await ctl.getState()).warnings
    expect(w.some((m) => m.includes('Smith') && m.includes('log-BB-x.json'))).toBe(true)
  })

  it('office file unreachable: officeStale, last known settings, and a warning', async () => {
    await setupReviewer()
    await ctl.updateBilling({ incrementMinutes: 15, rounding: 'nearest', minimumMinutes: null })
    await fs.rm(join(loc, OFFICE_FILE))
    await ctl.refresh()
    const s = await ctl.getState()
    expect(s.officeStale).toBe(true)
    expect(s.office?.billing.incrementMinutes).toBe(15)
    expect(s.warnings.some((m) => m.includes(join(loc, OFFICE_FILE)))).toBe(true)
    await createOffice(loc, { name: 'Alice Adams', initials: 'AA' })
    await ctl.refresh()
    expect((await ctl.getState()).officeStale).toBe(false)
  })

  it('office cache survives a restart while the office file is unreachable', async () => {
    await setupReviewer()
    await fs.rm(join(loc, OFFICE_FILE))
    ctl.dispose()
    ctl = await boot()
    const s = await ctl.getState()
    expect(s.officeStale).toBe(true)
    expect(s.isReviewer).toBe(true)
  })
})

describe('my time, export and prefs', () => {
  it('exportMyTime writes to the picked path, or returns null when cancelled', async () => {
    await setupReviewer()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30))
    const q = { from: '2026-12-01', to: '2026-12-31', timekeeper: 'AA' }
    expect((await ctl.myTime(q)).billedMinutes).toBe(30)
    expect(await ctl.exportMyTime(q)).toBeNull()
    picks.save = join(root, 'mine.xlsx')
    expect(await ctl.exportMyTime(q)).toBe(picks.save)
    expect(await exists(picks.save)).toBe(true)
  })

  it('My Time and its export tell two same-named case folders apart, as the case list does (I7)', async () => {
    await setupReviewer()
    const loc2 = join(root, 'Archive')
    const S2 = join(loc2, 'Smith')
    await fs.mkdir(S2, { recursive: true })
    picks.folder = loc2
    await ctl.addLocation()
    await ctl.addManual(S, span(T0 - 60 * MIN, 30, 'first'))
    await ctl.addManual(S2, span(T0 - 30 * MIN, 12, 'second'))
    const shown = (await ctl.getState()).cases.filter((c) => c.name === 'Smith').map((c) => [c.key, c.display])
    expect(new Set(shown.map(([, d]) => d)).size).toBe(2)
    const q = { from: '2026-12-01', to: '2026-12-31', timekeeper: 'AA' }
    const rows = (await ctl.myTime(q)).days.flatMap((d) => d.rows)
    expect(rows.map((r) => [r.caseRef.key, r.caseDisplay])).toEqual(shown.sort((a, b) => (a[0] === S ? -1 : b[0] === S ? 1 : 0)))
    picks.save = join(root, 'mine.xlsx')
    await ctl.exportMyTime(q)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(picks.save)
    const ws = wb.worksheets[0]
    const header = (ws.views[0] as { ySplit: number }).ySplit
    expect([ws.getRow(header + 1).getCell(2).value, ws.getRow(header + 2).getCell(2).value]).toEqual(rows.map((r) => r.caseDisplay))
  })

  it('setLocalPrefs saves prefs and applies launch at login', async () => {
    ctl = await boot()
    expect(setLoginItem).toHaveBeenCalledWith(false)
    await ctl.setLocalPrefs({ idleMinutes: 10, launchAtLogin: true })
    expect(setLoginItem).toHaveBeenLastCalledWith(true)
    expect((await ctl.getState()).prefs).toEqual({ longRunningMinutes: 180, idleMinutes: 10, launchAtLogin: true })
    await expect(ctl.setLocalPrefs({ longRunningMinutes: 0 })).rejects.toThrow()
    ctl.dispose()
    ctl = await boot()
    expect((await ctl.getState()).prefs.idleMinutes).toBe(10)
  })

  it('emits state to subscribers after changes', async () => {
    ctl = await boot()
    const seen: string[] = []
    const off = ctl.onState((s) => seen.push(s.profile?.initials ?? '-'))
    await ctl.setupProfile('Alice Adams', 'AA')
    off()
    await ctl.setLocalPrefs({ idleMinutes: 5 })
    expect(seen).toContain('AA')
    expect(seen.length).toBeGreaterThan(0)
    const n = seen.length
    await ctl.setLocalPrefs({ idleMinutes: 6 })
    expect(seen.length).toBe(n)
  })
})

describe('everyone with time is a timekeeper to pick', () => {
  const jordan = { name: 'Jordan Reed', initials: 'JR' }
  it('lists office members and anyone whose time is in a case, even before they join the office', async () => {
    await appendRecords(S, { ...jordan, installId: 'inst-jr' }, [{
      kind: 'create', entryId: 'jr-1', at: iso(T0 - 60 * MIN), by: jordan, timekeeper: jordan, values: span(T0 - 90 * MIN, 30, 'Drafted letter')
    }])
    await setupReviewer()
    const s = await ctl.getState()
    expect(s.timekeepers).toEqual([{ name: 'Alice Adams', initials: 'AA' }, jordan])
  })
  it('lists each person once, preferring the office\'s spelling of their name', async () => {
    await appendRecords(S, { name: 'alice a.', initials: 'aa', installId: 'inst-old' }, [{
      kind: 'create', entryId: 'aa-1', at: iso(T0 - 60 * MIN), by: { name: 'alice a.', initials: 'aa' },
      timekeeper: { name: 'alice a.', initials: 'aa' }, values: span(T0 - 90 * MIN, 30)
    }])
    await setupReviewer()
    expect((await ctl.getState()).timekeepers).toEqual([{ name: 'Alice Adams', initials: 'AA' }])
  })
})
