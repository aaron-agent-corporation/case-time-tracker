/**
 * App controller: owns all app state and wires the src/core modules together.
 * No Electron imports — dialogs, trash, login items and the clock are injected so this is testable in node.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { Actor, BillingRule, CaseRef, Entry, EntryValues, Iso, OfficeSettings, Profile } from '../core/types'
import { loadLocalSettings, newProfile, saveLocalSettings, type LocalSettings } from '../core/localSettings'
import {
  DEFAULT_BILLING, OFFICE_FILE, InitialsTakenError, changeTimekeeper, createOffice, findOfficeFile, joinOffice,
  readOffice, updateOffice
} from '../core/office'
import { displayNames, scanLocations, type ScanResult } from '../core/discovery'
import { LocalBackup, findMovedCases } from '../core/backup'
import { EntryService, EntryNotFoundError, FOLDER_TIMEOUT_MS, NotAllowedError, ValidationError } from '../core/entryService'
import { FolderGate, FolderNotRespondingError, type FolderRunner } from '../core/folderGate'
import { logFileName, readCaseLogs, type LogRecord } from '../core/changeLog'
import { LEDGER_FILE, cleanConflictedCopies, shouldRebuildOnRescan, writeLedger } from '../core/ledger'
import { TimerStore, idleOutcome, needsLongRunningPrompt, type IdleChoice, type Running, type Span } from '../core/timer'
import { exportMyTime as writeMyTimeXlsx, queryMyTime, type MyTimeQuery, type MyTimeResult } from '../core/myTime'
import { canEdit } from '../core/permissions'
import { billedMinutes } from '../core/rounding'
import { toLocalIso, wallClock } from '../core/time'
import type { Api, AppState, CaseRow, LocalPrefs, Prompt, TimerPrompt } from '../shared/api'

export interface ControllerDeps {
  userDataDir: string
  now(): Date
  pickFolder(): Promise<string | null>
  pickOfficeFile(): Promise<string | null>
  pickSavePath(defaultName: string): Promise<string | null>
  trash(path: string): Promise<void>
  setLoginItem(on: boolean): void
  log?(message: string, err?: unknown): void
  /** How long to wait for a case location (network share) before treating it as not responding. Default 15 s. */
  folderTimeoutMs?: number
}

export const LEDGER_DEBOUNCE_MS = 3_000
export const LEDGER_RETRY_MS = 30_000
export const RESCAN_MS = 5 * 60_000

const FALLBACK_OFFICE: OfficeSettings = { version: 1, billing: DEFAULT_BILLING, reviewers: [], timekeepers: [] }
const INITIALS_RE = /^[A-Z0-9]{1,5}$/
const upper = (s: string) => s.trim().toUpperCase()
const p2 = (n: number) => String(n).padStart(2, '0')
const localDate = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const compareNames = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })
const caseInsensitivePaths = process.platform === 'darwin' || process.platform === 'win32'
const samePathKey = (p: string) => (caseInsensitivePaths ? path.resolve(p).toLowerCase() : path.resolve(p))

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child)
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}

function isOfficeShape(o: unknown): o is OfficeSettings {
  const v = o as OfficeSettings
  return (
    !!v && typeof v === 'object' && !!v.billing && typeof v.billing.incrementMinutes === 'number' &&
    Array.isArray(v.reviewers) && Array.isArray(v.timekeepers)
  )
}

function positiveInt(v: unknown, max: number, label: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > max) {
    throw new ValidationError(`${label} must be a whole number from 1 to ${max}.`)
  }
  return v
}

async function corruptBackupFiles(dir: string): Promise<Set<string>> {
  const names = await fs.readdir(dir).catch(() => [] as string[])
  return new Set(names.filter((n) => n.startsWith('backup.corrupt-')))
}

type Avail = CaseRef & { available: boolean }

export class AppController implements Api {
  private entries: EntryService | null = null
  private office: OfficeSettings | null = null
  private officeStale = false
  /** Why joining or creating the office file last failed (cleared once an office is joined). */
  private officeError: string | null = null
  private scan: ScanResult = { cases: [], folders: [], unavailableLocations: [] }
  private corruptLogs = new Map<string, { name: string; files: string[] }>()
  /** This user's actual seconds per entry started today, per case (billed at render time). */
  private today = new Map<string, { date: string; seconds: number[] }>()
  /** Timekeepers seen in case logs, by uppercase initials (see timekeepers()). */
  private seenTimekeepers = new Map<string, Actor>()
  private lastUsedCache: Map<string, number> | null = null
  private ledgerWaiting = new Map<string, CaseRef>()
  /** Cases whose ledger the folder permissions forbid writing (not retried on a timer; warned about). */
  private ledgerUnwritable = new Map<string, CaseRef>()
  /** Cases whose ledger was not rewritten because a log couldn't be read; rebuilt once all logs read cleanly. */
  private ledgerIncomplete = new Map<string, CaseRef>()
  private debounce = new Map<string, ReturnType<typeof setTimeout>>()
  private ledgerChains = new Map<string, Promise<void>>()
  private retryTimer: ReturnType<typeof setInterval> | null = null
  private rescanTimer: ReturnType<typeof setInterval> | null = null
  private rescanChain: Promise<void> = Promise.resolve()
  private timerChain: Promise<unknown> = Promise.resolve()
  private bg = new Set<Promise<unknown>>()
  private stateListeners = new Set<(s: AppState) => void>()
  private promptListeners = new Set<(p: Prompt) => void>()
  private awaitingEndTime = false
  private idleSince: Date | null = null
  private pendingIdle: Date | null = null
  /** The idle question shown for `pendingIdle` (kept so the state can show it again after a reload). */
  private idlePrompt: Extract<Prompt, { type: 'idle' }> | null = null
  private longRunningPromptedFor: Iso | null = null
  /** When the computer last went to sleep or locked its screen (cleared on wake). */
  private suspendedAt: Date | null = null
  private disposed = false
  /** Every read and write of a case location goes through this (see FolderGate). */
  private readonly gate: FolderGate
  private readonly run: FolderRunner
  /** Cases whose ledger write the drive didn't answer; rewritten when their location answers again. */
  private ledgerAfterRecovery = new Map<string, CaseRef>()
  /** Why the last menu-bar timer action failed; cleared when one succeeds or the timer changes. */
  private trayError: string | null = null

  private constructor(
    private readonly d: ControllerDeps,
    private settings: LocalSettings,
    private readonly backup: LocalBackup,
    private readonly timer: TimerStore,
    private readonly startupWarnings: string[]
  ) {
    this.gate = new FolderGate(d.folderTimeoutMs ?? FOLDER_TIMEOUT_MS, (loc, ok) => {
      if (this.disposed) return
      // A location that answered with an error is treated like any unreachable folder: the next regular
      // rescan tries it again (re-syncing at once would hang on a share that keeps failing slowly).
      if (ok) this.track(this.afterRecovery(loc))
      else this.emitState()
    })
    this.run = (loc, fn) => this.gate.run(loc, fn)
  }

  /**
   * Reads or changes the office settings file through the gate. If its folder doesn't answer, says so plainly:
   * a change that was already on its way may still be saved once the folder answers.
   */
  private async officeOp<T>(file: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await this.gate.run(path.dirname(file), fn)
    } catch (e) {
      if (!(e instanceof FolderNotRespondingError)) throw e
      throw new Error(
        `The folder holding the office settings file (${path.dirname(file)}) isn't responding, so the change ` +
          "couldn't be confirmed. It may still be saved when the folder answers: check Settings again then."
      )
    }
  }

  /** A location that stopped answering is back: write what waited for it and refresh. */
  private async afterRecovery(location: string): Promise<void> {
    this.emitState()
    await this.rescan()
    for (const [key, c] of this.ledgerAfterRecovery) {
      if (this.gate.isStuck(c.locationPath)) continue
      this.ledgerAfterRecovery.delete(key)
      await this.rebuildLedger(c)
    }
    this.log(`${location} is responding again`)
  }

  static async create(d: ControllerDeps): Promise<AppController> {
    const dir = d.userDataDir
    await fs.mkdir(dir, { recursive: true })
    const warnings: string[] = []
    const settings = await loadLocalSettings(dir)
    if (settings.recoveredFromCorrupt) {
      warnings.push(
        `Your settings file was damaged, so settings were reset to defaults. The damaged file was kept at ${settings.recoveredFromCorrupt}.`
      )
    }
    const before = await corruptBackupFiles(dir)
    const backup = await LocalBackup.load(dir)
    for (const name of await corruptBackupFiles(dir)) {
      if (!before.has(name)) {
        warnings.push(
          `The local backup file was damaged, so a new one was started. Entries already saved in case folders are not affected. The damaged file was kept at ${path.join(dir, name)}.`
        )
      }
    }
    const timer = await TimerStore.load(dir)
    if (timer.recoveredFromCorrupt) {
      warnings.push(
        `The saved timer file was damaged, so a running timer may have been lost. The damaged file was kept at ${timer.recoveredFromCorrupt}.`
      )
    }
    const saved = timer.running && savedSpanCase(backup, timer.running)
    if (saved) {
      // Last time, the timer's span was saved as an entry but the timer file couldn't then be updated, so the
      // file still says it is running. Stop it rather than count that time again.
      try {
        await timer.clear()
      } catch (e) {
        timer.forget() // checked again at the next start
        d.log?.('clearing an already-saved timer failed', e)
      }
      warnings.push(
        `The timer on ${saved} was stopped: its time had already been saved as an entry before the app last closed, and keeping it running would have counted that time twice. Start it again if you are still working on that case.`
      )
    }
    return new AppController(d, settings, backup, timer, warnings)
  }

  /** Startup: forgotten-timer check first, then office, scan, and the periodic rescan. */
  async init(): Promise<void> {
    this.d.setLoginItem(this.settings.launchAtLogin)
    this.makeEntryService()
    const r = this.timer.running
    if (r && needsLongRunningPrompt(r, this.d.now(), this.settings.longRunningMinutes)) {
      this.awaitingEndTime = true
      this.prompt({ type: 'ask-end-time', caseName: r.caseRef.name, start: r.start, lastConfirmedAt: r.lastConfirmedAt })
    }
    try {
      await this.rescan()
    } finally {
      // Start the periodic rescan even if the first one failed (a drive not yet mounted at login, say).
      if (!this.disposed) this.rescanTimer = setInterval(() => this.track(this.rescan()), RESCAN_MS)
    }
  }

  dispose(): void {
    this.disposed = true
    if (this.rescanTimer) clearInterval(this.rescanTimer)
    if (this.retryTimer) clearInterval(this.retryTimer)
    for (const t of this.debounce.values()) clearTimeout(t)
    this.rescanTimer = this.retryTimer = null
    this.debounce.clear()
    this.stateListeners.clear()
    this.promptListeners.clear()
  }

  /** Resolves when all background work (case-folder writes, ledger writes, rescans, timer ops) has finished. */
  async settle(): Promise<void> {
    for (;;) {
      const rc = this.rescanChain
      const tc = this.timerChain
      const writes = this.entries?.whenIdle().catch(() => undefined) // errors are already logged
      await Promise.allSettled([...this.bg, rc, tc, writes])
      await new Promise<void>((r) => setImmediate(r))
      if (this.bg.size === 0 && rc === this.rescanChain && tc === this.timerChain) {
        await this.entries?.whenIdle().catch(() => undefined)
        if (this.bg.size === 0 && rc === this.rescanChain && tc === this.timerChain) return
      }
    }
  }

  // ---------------------------------------------------------------- subscriptions and state

  onState(cb: (s: AppState) => void): () => void {
    this.stateListeners.add(cb)
    return () => this.stateListeners.delete(cb)
  }

  onPrompt(cb: (p: Prompt) => void): () => void {
    this.promptListeners.add(cb)
    return () => this.promptListeners.delete(cb)
  }

  async getState(): Promise<AppState> {
    return this.buildState()
  }

  /** The n most recently used cases that can be started (for the tray menu). */
  recentCases(n: number): CaseRow[] {
    const used = this.lastUsed()
    return this.buildState().cases.filter((c) => c.available && used.has(c.key)).slice(0, n)
  }

  private emitState(): void {
    if (this.disposed || this.stateListeners.size === 0) return
    const s = this.buildState()
    for (const cb of this.stateListeners) cb(s)
  }

  private prompt(p: Prompt): void {
    for (const cb of this.promptListeners) cb(p)
  }

  private buildState(): AppState {
    const all = this.allCases()
    const names = displayNames(all)
    const r = this.timer.running
    const s = this.settings
    return {
      profile: s.profile,
      office: this.office,
      timekeepers: this.timekeepers(),
      officeStale: this.officeStale,
      isReviewer: this.isReviewer(),
      cases: all.map((c) => ({
        key: c.key,
        name: c.name,
        locationPath: c.locationPath,
        display: names.get(c.key) ?? c.name,
        todayMinutes: this.todayMinutes(c.key),
        available: c.available
      })),
      officeFilePath: s.officeFilePath,
      officeError: s.officeFilePath ? null : this.officeError,
      canChangeProfile: !!s.profile && !this.hasEntries(),
      folders: this.scan.folders,
      unavailableLocations: this.scan.unavailableLocations,
      running: r ? { ...r, display: names.get(r.caseRef.key) ?? r.caseRef.name } : null,
      pendingCount: this.backup.pending().length,
      ledgerWaiting: [...this.ledgerWaiting.values()].map((c) => names.get(c.key) ?? c.name),
      warnings: this.warnings(),
      timerPrompts: this.timerPrompts(),
      locations: s.locations.map((l) => l.path),
      prefs: { longRunningMinutes: s.longRunningMinutes, idleMinutes: s.idleMinutes, launchAtLogin: s.launchAtLogin }
    }
  }

  /** The office's timekeepers, then anyone else seen with time in a case (by name), each once by initials. */
  private timekeepers(): Actor[] {
    const out: Actor[] = (this.office?.timekeepers ?? []).map((t) => ({ name: t.name, initials: upper(t.initials) }))
    const known = new Set(out.map((t) => t.initials))
    const extra = [...this.seenTimekeepers.values()].filter((t) => !known.has(t.initials))
    return [...out, ...extra.sort((a, b) => a.name.localeCompare(b.name))]
  }

  /** Open timer questions: ask-end-time alone (it supersedes the others), else long-running and idle. */
  private timerPrompts(): TimerPrompt[] {
    const r = this.timer.running
    if (!r) return []
    const caseName = this.displayOf(r.caseRef)
    if (this.awaitingEndTime) return [{ type: 'ask-end-time', caseName, start: r.start, lastConfirmedAt: r.lastConfirmedAt }]
    const out: TimerPrompt[] = []
    if (this.longRunningPromptedFor !== null && this.longRunningPromptedFor === r.lastConfirmedAt) {
      out.push({ type: 'long-running', caseName, start: r.start, lastConfirmedAt: r.lastConfirmedAt })
    }
    if (this.pendingIdle && this.idlePrompt) out.push(this.idlePrompt)
    return out
  }

  private warnings(): string[] {
    const out = [...this.startupWarnings]
    if (this.trayError) out.push(this.trayError)
    for (const loc of this.settings.locations) {
      if (this.gate.isStuck(loc.path)) {
        out.push(
          `The case folder ${loc.path} is not responding. Your time is saved on this computer and will be written ` +
            'to the case folders when it answers again.'
        )
      }
    }
    const file = this.settings.officeFilePath
    if (this.settings.profile && !file && this.settings.locations.length > 0) {
      out.push(
        `This computer is not connected to an office settings file yet${this.officeError ? ` (${this.officeError})` : ''}. ` +
          'Until it is, billing uses the default 0.1-hour increments and reviewer actions are unavailable.'
      )
    }
    if (this.officeStale && file) {
      out.push(
        this.office
          ? `The office settings file can't be reached (${file}). Using the last known office settings until it's back.`
          : `The office settings file can't be read (${file}). Billing uses the default 0.1-hour increments and reviewer actions are unavailable until it's back.`
      )
    }
    for (const { name, files } of this.corruptLogs.values()) {
      out.push(
        `Some time records in "${name}" can't be read (${files.join(', ')}). They may still be syncing or the file may be damaged.`
      )
    }
    if (this.ledgerUnwritable.size > 0) {
      const names = displayNames(this.allCases())
      const list = [...this.ledgerUnwritable.values()].map((c) => `"${names.get(c.key) ?? c.name}"`).join(', ')
      out.push(
        `Can't write the time ledger for ${list} — check the case folder permissions. ` +
          'Your time is saved; the ledger is written again with the next change.'
      )
    }
    if (this.ledgerIncomplete.size > 0) {
      const names = displayNames(this.allCases())
      const list = [...this.ledgerIncomplete.values()].map((c) => `"${names.get(c.key) ?? c.name}"`).join(', ')
      out.push(
        `The time ledger for ${list} was not updated because some of its time records can't be read. ` +
          'It will be rebuilt automatically once they can.'
      )
    }
    return out
  }

  /** Scanned cases plus cases that only exist in this install's backup (folder not found). */
  private allCases(): Avail[] {
    const scanned: Avail[] = this.scan.cases.map((c) => ({ ...c, available: true }))
    const known = new Set(this.scan.folders.map((f) => path.resolve(f.locationPath, f.name)))
    const missing: Avail[] = this.backup
      .caseKeys()
      .filter((k) => !known.has(k))
      .map((k) => ({ key: k, name: path.basename(k), locationPath: path.dirname(k), available: false }))
    const used = this.lastUsed()
    return [...scanned, ...missing].sort(
      (a, b) => (used.get(b.key) ?? 0) - (used.get(a.key) ?? 0) || compareNames(a.name, b.name)
    )
  }

  private lastUsed(): Map<string, number> {
    if (!this.lastUsedCache) {
      const m = new Map<string, number>()
      for (const k of this.backup.caseKeys()) {
        let max = 0
        for (const r of this.backup.recordsFor(k)) max = Math.max(max, Date.parse(r.at) || 0)
        m.set(k, max)
      }
      this.lastUsedCache = m
    }
    return this.lastUsedCache
  }

  private todayMinutes(key: string): number {
    const t = this.today.get(key)
    if (!t || t.date !== localDate(this.d.now())) return 0
    const billing = this.billing()
    return t.seconds.reduce((n, s) => n + billedMinutes(s, billing), 0)
  }

  private displayOf(c: CaseRef): string {
    return displayNames(this.allCases()).get(c.key) ?? c.name
  }

  // ---------------------------------------------------------------- helpers

  private log(message: string, err?: unknown): void {
    if (this.d.log) this.d.log(message, err)
    else console.error(`[controller] ${message}`, err ?? '')
  }

  private track(p: Promise<unknown>): void {
    const t: Promise<unknown> = p
      .catch((e) => this.log('background task failed', e))
      .finally(() => this.bg.delete(t))
    this.bg.add(t)
  }

  /** All timer operations run one at a time, in call order. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.timerChain.then(fn)
    this.timerChain = run.catch(() => undefined)
    return run
  }

  private saveSettings(): Promise<void> {
    return saveLocalSettings(this.d.userDataDir, this.settings)
  }

  private makeEntryService(): void {
    const profile = this.settings.profile
    this.entries = profile
      ? new EntryService({
          profile,
          backup: this.backup,
          getOffice: () => this.office ?? FALLBACK_OFFICE,
          onCaseChanged: (c) => this.onCaseChanged(c),
          onBackgroundError: (e) => this.log('writing to a case folder failed', e),
          now: () => this.d.now(),
          gate: this.gate
        })
      : null
  }

  private requireProfile(): Profile {
    if (!this.settings.profile) throw new Error('Set up your name and initials first.')
    return this.settings.profile
  }

  private requireEntries(): EntryService {
    this.requireProfile()
    return this.entries!
  }

  private get actor(): Actor {
    const p = this.requireProfile()
    return { name: p.name, initials: p.initials }
  }

  private billing(): BillingRule {
    return this.office?.billing ?? DEFAULT_BILLING
  }

  private isReviewer(): boolean {
    const p = this.settings.profile
    return !!p && !!this.office && this.office.reviewers.some((r) => upper(r) === p.initials)
  }

  private requireReviewer(): string {
    const file = this.settings.officeFilePath
    if (!file || !this.isReviewer()) throw new NotAllowedError('Only reviewers can do this.')
    return file
  }

  private resolveCase(key: string): CaseRef {
    const c = this.allCases().find((x) => x.key === key)
    if (!c) throw new Error(`Unknown case: ${path.basename(key)}`)
    return { key: c.key, name: c.name, locationPath: c.locationPath }
  }

  private applyOffice(file: string, office: OfficeSettings): Promise<void> {
    this.office = office
    this.officeStale = false
    this.settings.officeFilePath = file
    this.settings.officeCache = office
    return this.saveSettings()
  }

  private async loadOffice(): Promise<void> {
    const file = this.settings.officeFilePath
    if (!file) {
      this.office = null
      this.officeStale = false
      return
    }
    try {
      const { office, stale } = await this.gate.run(path.dirname(file), () => readOffice(file, this.settings.officeCache))
      if (!isOfficeShape(office)) throw new Error(`Office settings file is not valid: ${file}`)
      this.office = office
      this.officeStale = stale
      if (!stale && !isDeepStrictEqual(office, this.settings.officeCache)) {
        this.settings.officeCache = office
        await this.saveSettings()
      }
    } catch {
      this.office = isOfficeShape(this.settings.officeCache) ? this.settings.officeCache : null
      this.officeStale = true
    }
  }

  private hasEntries(): boolean {
    return this.backup.caseKeys().length > 0
  }

  /**
   * With a profile and at least one location but no office yet: join one that exists, else create it.
   * A failure is remembered (shown on Setup and as a warning) and retried on every rescan.
   */
  private async ensureOffice(preferredLocation?: string): Promise<void> {
    const p = this.settings.profile
    const locs = this.settings.locations.map((l) => l.path)
    if (!p || this.settings.officeFilePath || locs.length === 0) return
    try {
      const found = await findOfficeFile(locs, this.run)
      if (found) {
        await this.applyOffice(found, await this.gate.run(path.dirname(found), () => joinOffice(found, p)))
      } else {
        const where = preferredLocation ?? locs[0]
        let created: Awaited<ReturnType<typeof createOffice>>
        try {
          created = await this.gate.run(where, () => createOffice(where, p))
        } catch (e) {
          throw new Error(
            `Couldn't create the office settings file (${OFFICE_FILE}) in ${where}: ${(e as Error).message}. ` +
              'Check that you can save files in that folder, add another case folder, or choose an existing office file.'
          )
        }
        await this.applyOffice(created.path, created.office)
      }
      this.officeError = null
    } catch (e) {
      this.officeError = e instanceof InitialsTakenError ? `${e.message}. Choose different initials.` : (e as Error).message
      throw e
    }
  }

  // ---------------------------------------------------------------- profile and locations

  async setupProfile(name: string, initials: string): Promise<void> {
    const n = name.trim()
    const i = upper(initials)
    if (!n) throw new ValidationError('Please enter your name.')
    if (!INITIALS_RE.test(i)) throw new ValidationError('Initials must be 1 to 5 letters or digits.')
    const prev = this.settings.profile
    const changed = !prev || prev.name !== n || prev.initials !== i
    if (prev && changed && this.hasEntries()) {
      throw new Error('Time has already been recorded on this computer, so the name and initials can no longer be changed.')
    }
    if (changed) {
      const next: Profile = { ...newProfile(n, i), ...(prev ? { installId: prev.installId } : {}) }
      const file = this.settings.officeFilePath
      // Already in an office: update it first, so taken initials are refused before anything changes here.
      if (prev && file) await this.applyOffice(file, await this.officeOp(file, () => changeTimekeeper(file, prev, next)))
      this.settings.profile = next
      await this.saveSettings()
      this.makeEntryService()
      this.emitState()
    }
    try {
      await this.ensureOffice()
    } finally {
      await this.rescan()
    }
  }

  async addLocation(): Promise<void> {
    const picked = await this.d.pickFolder()
    if (!picked) return
    const p = path.resolve(picked)
    for (const l of this.settings.locations) {
      const a = samePathKey(l.path)
      const b = samePathKey(p)
      if (a === b) throw new ValidationError(`${p} is already a case location.`)
      if (isInside(b, a)) {
        throw new ValidationError(`${p} is inside the case location ${l.path}, so its cases are already listed.`)
      }
      if (isInside(a, b)) {
        throw new ValidationError(`${p} contains the case location ${l.path}. Remove that location first, or choose another folder.`)
      }
    }
    this.settings.locations = [...this.settings.locations, { path: p, excluded: [] }]
    await this.saveSettings()
    try {
      await this.ensureOffice(p)
    } finally {
      await this.rescan()
    }
  }

  async removeLocation(loc: string): Promise<void> {
    const key = samePathKey(loc)
    this.settings.locations = this.settings.locations.filter((l) => samePathKey(l.path) !== key)
    await this.saveSettings()
    await this.rescan()
  }

  async setExcluded(loc: string, folder: string, excluded: boolean): Promise<void> {
    const key = samePathKey(loc)
    const l = this.settings.locations.find((x) => samePathKey(x.path) === key)
    if (!l) throw new Error(`Not a case location: ${loc}`)
    const rest = l.excluded.filter((n) => n !== folder)
    l.excluded = excluded ? [...rest, folder] : rest
    await this.saveSettings()
    await this.rescan()
  }

  refresh(): Promise<void> {
    return this.rescan()
  }

  // ---------------------------------------------------------------- rescan and ledgers

  /** Rescans run one after another; each reloads the office file, scans, relinks, repairs ledgers, flushes pending. */
  private rescan(): Promise<void> {
    const run = this.rescanChain.then(() => this.doRescan())
    this.rescanChain = run.catch(() => undefined)
    return run
  }

  private async doRescan(): Promise<void> {
    if (this.disposed) return
    await this.ensureOffice().catch((e) => this.log('joining the office failed', e))
    await this.loadOffice()
    const prev = this.scan
    const next = await scanLocations(this.settings.locations, this.run)
    // A location that isn't answering (as opposed to disconnected or gone) keeps its last known cases, so
    // timers can still be started and stopped on them; their time waits in the local backup.
    for (const loc of next.unavailableLocations) {
      if (!this.gate.isStuck(loc)) continue
      const here = (p: string) => samePathKey(p) === samePathKey(loc)
      const kept = prev.cases.filter((c) => here(c.locationPath))
      const keptFolders = prev.folders.filter((f) => here(f.locationPath))
      if (keptFolders.length === 0) {
        // Not scanned yet this session (the share was already hung at startup): use the cases this computer
        // has time for there.
        const excluded = this.settings.locations.find((l) => here(l.path))?.excluded ?? []
        for (const key of this.backup.caseKeys()) {
          const name = path.basename(key)
          if (!here(path.dirname(key)) || excluded.includes(name)) continue
          kept.push({ key, name, locationPath: loc })
          keptFolders.push({ locationPath: loc, name, excluded: false })
        }
      }
      next.cases.push(...kept)
      next.folders.push(...keptFolders)
    }
    next.cases.sort((a, b) => compareNames(a.name, b.name))
    this.scan = next
    const profile = this.settings.profile
    if (profile) {
      for (const m of await findMovedCases(this.backup, this.scan.cases, profile, this.run)) {
        await this.backup.relink(m.oldKey, m.to.key, m.to.name)
        await this.serial(() => this.timer.relink(m.oldKey, m.to))
        this.ledgerWaiting.delete(m.oldKey)
        for (const flagged of [this.ledgerUnwritable, this.ledgerIncomplete]) {
          if (flagged.delete(m.oldKey)) flagged.set(m.to.key, m.to) // the warning (and I2 repair) follow the folder
        }
        this.today.delete(m.oldKey)
      }
    }
    this.lastUsedCache = null
    const corrupt = new Map<string, { name: string; files: string[] }>()
    const withTime = new Set(this.backup.caseKeys())
    for (const c of this.scan.cases) {
      try {
        if (await this.rescanCase(c, corrupt)) withTime.add(c.key)
      } catch (e) {
        this.log(`rescan of ${c.name} failed`, e)
      }
    }
    this.corruptLogs = corrupt
    if (this.entries) await this.entries.flushPending()
    for (const c of this.allCases()) {
      if (!withTime.has(c.key)) continue
      await this.refreshToday(c).catch((e) => this.log(`reading ${c.name} failed`, e))
    }
    this.emitState()
  }

  /** Returns false when the case has no .timeledger folder (no time recorded yet). */
  private async rescanCase(c: CaseRef, corrupt: Map<string, { name: string; files: string[] }>): Promise<boolean> {
    const seen = await this.gate.run(c.locationPath, async () => {
      const dir = path.join(c.key, '.timeledger')
      let names: string[]
      try {
        names = await fs.readdir(dir)
      } catch {
        return null
      }
      const unreadable = (await readCaseLogs(c.key)).corrupt
      let newestLog: number | null = null
      for (const n of names.filter((x) => /^log-.+\.json$/.test(x) && !x.includes('.corrupt-'))) {
        const st = await fs.stat(path.join(dir, n)).catch(() => null)
        if (st) newestLog = Math.max(newestLog ?? 0, st.mtimeMs)
      }
      const ledger = await fs.stat(path.join(c.key, LEDGER_FILE)).catch(() => null)
      return { unreadable, newestLog, ledgerMtime: ledger ? ledger.mtimeMs : null }
    })
    if (!seen) return false // no .timeledger folder: no time recorded yet
    const { unreadable, newestLog, ledgerMtime } = seen
    const own = this.settings.profile ? logFileName(this.settings.profile) : null
    const bad = unreadable.filter((n) => n !== own)
    if (bad.length) corrupt.set(c.key, { name: c.name, files: bad })

    let rebuilt = false
    if (shouldRebuildOnRescan(ledgerMtime, newestLog, this.d.now().getTime())) {
      await this.rebuildLedger(c)
      rebuilt = true
    }
    if (!rebuilt && this.ledgerIncomplete.has(c.key) && unreadable.length === 0) {
      await this.rebuildLedger(c) // every log reads cleanly again: repair the ledger left out of date
      rebuilt = true
    }
    const removed = await this.gate.run(c.locationPath, () => cleanConflictedCopies(c.key, this.d.trash))
    if (removed.length > 0 && !rebuilt) await this.rebuildLedger(c)
    return true
  }

  private onCaseChanged(c: CaseRef): void {
    if (this.disposed) return
    this.lastUsedCache = null
    const prev = this.debounce.get(c.key)
    if (prev) clearTimeout(prev)
    this.debounce.set(
      c.key,
      setTimeout(() => {
        this.debounce.delete(c.key)
        this.track(this.rebuildLedger(c))
      }, LEDGER_DEBOUNCE_MS)
    )
    this.emitState()
  }

  /** Ledger writes for one case never overlap. */
  private rebuildLedger(c: CaseRef): Promise<void> {
    const run = (this.ledgerChains.get(c.key) ?? Promise.resolve()).then(() => this.writeLedgerNow(c))
    const tail = run.catch(() => undefined)
    this.ledgerChains.set(c.key, tail)
    void tail.then(() => {
      if (this.ledgerChains.get(c.key) === tail) this.ledgerChains.delete(c.key)
    })
    return run
  }

  private async writeLedgerNow(c: CaseRef): Promise<void> {
    let result: Awaited<ReturnType<typeof writeLedger>>
    try {
      result = await this.gate.run(c.locationPath, () => writeLedger(c.key, c.name, this.billing(), this.d.now()))
    } catch (e) {
      if (e instanceof FolderNotRespondingError) this.ledgerAfterRecovery.set(c.key, c)
      this.log(`ledger for ${c.name} could not be written`, e)
      return
    }
    this.ledgerAfterRecovery.delete(c.key)
    if (result === 'incomplete') this.ledgerIncomplete.set(c.key, c)
    else this.ledgerIncomplete.delete(c.key)
    if (result === 'unwritable') this.ledgerUnwritable.set(c.key, c)
    else this.ledgerUnwritable.delete(c.key)
    if (result === 'locked') {
      this.ledgerWaiting.set(c.key, c)
      if (!this.retryTimer && !this.disposed) {
        this.retryTimer = setInterval(() => {
          for (const w of this.ledgerWaiting.values()) this.track(this.rebuildLedger(w))
        }, LEDGER_RETRY_MS)
      }
    } else {
      this.ledgerWaiting.delete(c.key)
      if (this.ledgerWaiting.size === 0 && this.retryTimer) {
        clearInterval(this.retryTimer)
        this.retryTimer = null
      }
    }
    this.emitState()
  }

  private async refreshToday(c: CaseRef): Promise<void> {
    const p = this.settings.profile
    if (!p || !this.entries) return
    const date = localDate(this.d.now())
    const { entries } = await this.entries.list(c)
    for (const e of entries) {
      const initials = upper(e.timekeeper.initials)
      if (!this.seenTimekeepers.has(initials)) this.seenTimekeepers.set(initials, { name: e.timekeeper.name, initials })
    }
    const seconds = entries
      .filter((e) => upper(e.timekeeper.initials) === p.initials && wallClock(e.start).date === date)
      .map((e) => e.actualSeconds)
    this.today.set(c.key, { date, seconds })
  }

  private async afterEntryChange(c: CaseRef): Promise<void> {
    this.lastUsedCache = null
    await this.refreshToday(c).catch((e) => this.log(`reading ${c.name} failed`, e))
    this.emitState()
  }

  // ---------------------------------------------------------------- timer

  private assertNotAwaitingEndTime(): void {
    const r = this.timer.running
    if (this.awaitingEndTime && r) {
      throw new Error(`Please set the end time for the timer on ${this.displayOf(r.caseRef)} first.`)
    }
  }

  private clearIdle(): void {
    this.idleSince = null
    this.pendingIdle = null
    this.idlePrompt = null
  }

  /** Opens the idle question for time away since `since`. */
  private raiseIdle(r: Running, since: Date, now: Date): Prompt {
    this.idleSince = null
    this.pendingIdle = since
    this.idlePrompt = {
      type: 'idle',
      caseName: this.displayOf(r.caseRef),
      idleStartedAt: toLocalIso(since),
      idleMinutes: Math.round((now.getTime() - since.getTime()) / 60_000)
    }
    return this.idlePrompt
  }

  /**
   * Saves a finished timer span (if any) as an entry, then applies `change` to the running timer. The span is
   * saved first: if that fails the timer is left exactly as it was and the error is passed on, so no time is
   * lost. If the span was saved but `change` fails, the timer is forgotten in memory (so the span can't be
   * saved twice) and an error says the time was saved. Asks for the description of a saved span.
   */
  private async saveSpanThen(span: Span | null, change: () => Promise<unknown>): Promise<void> {
    const saved = span ? await this.saveSpanEntry(span) : null
    let failure: Error | null = null
    try {
      await change()
    } catch (e) {
      if (!saved) throw e
      this.timer.forget()
      this.log('saving the timer state failed after its time was saved', e)
      failure = new Error(`Your time was saved, but the timer could not be updated on this computer: ${(e as Error).message}`)
    }
    if (span && saved) {
      // Reading the case folder for today's total runs in the background: a slow drive never holds up the timer.
      this.track(this.afterEntryChange(span.caseRef))
      this.prompt({
        type: 'describe',
        caseKey: span.caseRef.key,
        entryId: saved.id,
        caseName: this.displayOf(span.caseRef),
        actualSeconds: saved.actualSeconds
      })
    }
    if (failure) throw failure
  }

  private saveSpanEntry(span: Span): Promise<Entry> {
    return this.requireEntries().create(span.caseRef, { start: span.start, end: span.end, description: '' })
  }

  /**
   * Runs a timer action chosen in the menu bar, which has nowhere to show an error: a failure is shown in the
   * window's message bar until it succeeds or the timer next changes. `what` names the menu item ("Stop").
   * Returns whether it worked.
   */
  async fromTray(what: string, op: () => Promise<void>): Promise<boolean> {
    try {
      await op()
      this.trayError = null
      return true
    } catch (e) {
      this.log(`menu bar action "${what}" failed`, e)
      this.trayError = `${what} from the menu bar didn't work: ${(e as Error).message}`
      return false
    } finally {
      this.emitState()
    }
  }

  startTimer(caseKey: string): Promise<void> {
    return this.serial(async () => {
      this.requireEntries()
      this.assertNotAwaitingEndTime()
      const c = this.scan.cases.find((x) => x.key === caseKey)
      if (!c) throw new Error('That case folder is not available right now. Check that its drive or shared folder is connected.')
      if (this.timer.running?.caseRef.key === c.key) return // already running: no-op
      const now = this.d.now()
      await this.changeTimer(() => this.saveSpanThen(this.timer.spanUntil(now), () => this.timer.start(c, now)))
    })
  }

  stopTimer(): Promise<void> {
    return this.serial(async () => {
      this.assertNotAwaitingEndTime()
      const now = this.d.now()
      await this.changeTimer(() => this.saveSpanThen(this.timer.spanUntil(now), () => this.timer.stop(now)))
    })
  }

  /**
   * Runs a start or stop. Open timer questions are about the timer that was running, so they are closed
   * whenever it changed (even if a later step failed), and kept when a failure left it as it was.
   */
  private async changeTimer(op: () => Promise<void>): Promise<void> {
    const before = this.timer.running
    try {
      await op()
    } finally {
      if (this.timer.running !== before) {
        this.clearIdle()
        this.dismissTimerPrompts()
      }
      this.emitState()
    }
  }

  /** Stops the running timer at a user-given end time and saves the span. Must run inside `serial`. */
  private async stopAt(endAt: Iso): Promise<void> {
    const r = this.timer.running
    if (!r) return
    const end = new Date(endAt)
    if (Number.isNaN(end.getTime())) throw new ValidationError('End time is not a valid date and time.')
    if (end.getTime() > this.d.now().getTime()) throw new ValidationError("End time can't be in the future.")
    if (end.getTime() < Date.parse(r.start)) throw new ValidationError('End time must be after the timer started.')
    await this.saveSpanThen(this.timer.spanUntil(end), () => this.timer.stop(end))
    this.dismissTimerPrompts()
    this.clearIdle()
    this.emitState()
  }

  /**
   * Forget both open timer questions (long-running and ask-end-time). Called whenever one is answered or the
   * timer is started/stopped, so a dialog still on screen for an earlier timer can't act on the current one.
   */
  private dismissTimerPrompts(): void {
    this.trayError = null // the timer changed, so a failed menu-bar action's message is out of date
    this.awaitingEndTime = false
    this.longRunningPromptedFor = null
  }

  /** Acts only while the long-running prompt it answers is still open for the running timer; otherwise a no-op. */
  answerLongRunning(a: 'still-working' | { endAt: Iso }): Promise<void> {
    return this.serial(async () => {
      try {
        const r = this.timer.running
        if (!r || this.longRunningPromptedFor === null || this.longRunningPromptedFor !== r.lastConfirmedAt) return
        if (a === 'still-working') {
          await this.timer.confirm(this.d.now())
          this.dismissTimerPrompts()
          return
        }
        await this.stopAt(a.endAt)
      } finally {
        this.emitState() // the window shows open questions from the state, so it learns this one is closed
      }
    })
  }

  /** Acts only while an ask-end-time prompt is pending; otherwise a no-op. */
  answerEndTime(endAt: Iso | 'discard'): Promise<void> {
    return this.serial(async () => {
      try {
        if (!this.awaitingEndTime) return
        if (!this.timer.running) {
          this.dismissTimerPrompts()
          return
        }
        if (endAt !== 'discard') return await this.stopAt(endAt)
        await this.timer.stop(this.d.now())
        this.dismissTimerPrompts()
        this.clearIdle()
      } finally {
        this.emitState()
      }
    })
  }

  answerIdle(choice: IdleChoice): Promise<void> {
    return this.serial(async () => {
      const r = this.timer.running
      const since = this.pendingIdle
      const shown = this.idlePrompt
      this.clearIdle()
      try {
        if (!r || !since || this.awaitingEndTime) return
        const now = this.d.now()
        const out = idleOutcome(r, since, now, choice)
        try {
          await this.saveSpanThen(out.save, async () => {
            if (!out.keepRunning) await this.timer.stop(now)
            else if (out.restartAt) await this.timer.restartFrom(out.restartAt)
          })
        } catch (e) {
          if (this.timer.running) {
            // Not answered: the question stays open.
            this.pendingIdle = since
            this.idlePrompt = shown
          }
          throw e
        }
      } finally {
        this.emitState()
      }
    })
  }

  /**
   * Called every 30 s with the system idle time. Records when the user went away (idle ≥ limit while a
   * timer runs) and emits the idle prompt once they are back.
   */
  idleTick(idleSeconds: number): Promise<void> {
    return this.serial(async () => {
      const r = this.timer.running
      if (!r || this.awaitingEndTime) {
        this.idleSince = null
        return
      }
      const now = this.d.now()
      if (idleSeconds >= this.settings.idleMinutes * 60) {
        if (!this.idleSince) this.idleSince = new Date(now.getTime() - idleSeconds * 1000)
        return
      }
      const since = this.idleSince
      this.idleSince = null
      if (!since || this.pendingIdle) return
      this.prompt(this.raiseIdle(r, since, now))
      this.emitState()
    })
  }

  /**
   * Long-running check (every minute, and after wake). Returns true when it emitted a prompt, so the caller
   * can show a system notification. After wake it asks for the real end time instead.
   */
  checkLongRunning(opts: { afterWake?: boolean } = {}): Promise<boolean> {
    return this.serial(async () => {
      const r = this.timer.running
      if (!r || this.awaitingEndTime) return false
      if (!needsLongRunningPrompt(r, this.d.now(), this.settings.longRunningMinutes)) return false
      const caseName = this.displayOf(r.caseRef)
      if (opts.afterWake) {
        this.awaitingEndTime = true
        this.clearIdle() // the end-time question supersedes any open idle prompt
        this.prompt({ type: 'ask-end-time', caseName, start: r.start, lastConfirmedAt: r.lastConfirmedAt })
        this.emitState()
        return true
      }
      if (this.longRunningPromptedFor === r.lastConfirmedAt) return false
      this.longRunningPromptedFor = r.lastConfirmedAt
      this.prompt({ type: 'long-running', caseName, start: r.start, lastConfirmedAt: r.lastConfirmedAt })
      this.emitState()
      return true
    })
  }

  /** The computer is going to sleep or locking its screen. The earliest such moment counts. */
  suspended(): void {
    if (!this.suspendedAt) this.suspendedAt = this.d.now()
  }

  /**
   * Back from sleep or an unlocked screen. Past the long-running limit it asks for the real end time (as
   * after any wake); otherwise, when the time away reached the idle limit, it raises the idle prompt with the
   * idle time starting when the computer went to sleep. Never both. Returns the prompt raised, if any.
   */
  wake(): Promise<Prompt | null> {
    return this.serial(async () => {
      const since = this.suspendedAt
      this.suspendedAt = null
      const r = this.timer.running
      if (!r || this.awaitingEndTime) return null
      const now = this.d.now()
      const caseName = this.displayOf(r.caseRef)
      let p: Prompt
      if (needsLongRunningPrompt(r, now, this.settings.longRunningMinutes)) {
        this.awaitingEndTime = true
        this.clearIdle()
        p = { type: 'ask-end-time', caseName, start: r.start, lastConfirmedAt: r.lastConfirmedAt }
      } else {
        if (!since || this.pendingIdle || now.getTime() - since.getTime() < this.settings.idleMinutes * 60_000) return null
        p = this.raiseIdle(r, since, now)
      }
      this.prompt(p)
      this.emitState()
      return p
    })
  }

  // ---------------------------------------------------------------- entries

  async listEntries(caseKey: string) {
    const c = this.resolveCase(caseKey)
    const { entries, fromBackupOnly } = await this.requireEntries().list(c)
    const office = this.office ?? FALLBACK_OFFICE
    const actor = this.actor
    return { entries: entries.map((e) => ({ ...e, canEdit: canEdit(actor, e, office) })), fromBackupOnly }
  }

  async addManual(caseKey: string, v: EntryValues): Promise<void> {
    const c = this.resolveCase(caseKey)
    await this.requireEntries().create(c, v)
    await this.afterEntryChange(c)
  }

  async updateEntry(caseKey: string, id: string, v: EntryValues): Promise<void> {
    const c = this.resolveCase(caseKey)
    await this.requireEntries().update(c, id, v)
    await this.afterEntryChange(c)
  }

  async deleteEntry(caseKey: string, id: string): Promise<void> {
    const c = this.resolveCase(caseKey)
    await this.requireEntries().remove(c, id)
    await this.afterEntryChange(c)
  }

  async history(caseKey: string, id: string): Promise<LogRecord[]> {
    return this.requireEntries().history(this.resolveCase(caseKey), id)
  }

  async setDescription(caseKey: string, id: string, description: string): Promise<void> {
    const c = this.resolveCase(caseKey)
    const svc = this.requireEntries()
    const e = (await svc.list(c)).entries.find((x) => x.id === id)
    if (!e) throw new EntryNotFoundError(id)
    await svc.update(c, id, { start: e.start, end: e.end, description }, { initial: true })
    await this.afterEntryChange(c)
  }

  // ---------------------------------------------------------------- my time

  async myTime(q: MyTimeQuery): Promise<MyTimeResult> {
    const svc = this.requireEntries()
    const me = this.requireProfile().initials
    if (!this.isReviewer() && upper(q.timekeeper) !== me) {
      throw new NotAllowedError("Only reviewers can view other timekeepers' time.")
    }
    const cases = this.allCases().map(({ key, name, locationPath }) => ({ key, name, locationPath }))
    return queryMyTime(q, cases, (c) => svc.list(c), this.billing())
  }

  async exportMyTime(q: MyTimeQuery): Promise<string | null> {
    const result = await this.myTime(q)
    const out = await this.d.pickSavePath(`My Time ${q.from} to ${q.to}.xlsx`)
    if (!out) return null
    const who = upper(q.timekeeper)
    const person = this.office?.timekeepers.find((t) => upper(t.initials) === who)
    const label = who === 'EVERYONE' ? 'Everyone' : person ? `${person.name} (${person.initials})` : who
    await writeMyTimeXlsx(result, `Time for ${label}, ${q.from} to ${q.to}`, out)
    return out
  }

  // ---------------------------------------------------------------- office

  async chooseOfficeFile(): Promise<void> {
    const p = this.requireProfile()
    const picked = await this.d.pickOfficeFile()
    if (!picked) return
    const file = path.resolve(picked)
    if (path.basename(file) !== OFFICE_FILE) throw new ValidationError(`Please choose a file named ${OFFICE_FILE}.`)
    await this.applyOffice(file, await this.officeOp(file, () => joinOffice(file, p)))
    this.emitState()
  }

  async updateBilling(b: BillingRule): Promise<void> {
    const file = this.requireReviewer()
    const billing: BillingRule = {
      incrementMinutes: positiveInt(b?.incrementMinutes, 600, 'Increment'),
      rounding: b?.rounding === 'up' || b?.rounding === 'nearest' ? b.rounding : invalid('Rounding must be up or nearest.'),
      minimumMinutes: b?.minimumMinutes === null ? null : positiveInt(b?.minimumMinutes, 600, 'Minimum')
    }
    await this.applyOffice(file, await this.officeOp(file, () => updateOffice(file, this.actor, (o) => ({ ...o, billing }))))
    this.emitState()
  }

  async setReviewer(initials: string, on: boolean): Promise<void> {
    const file = this.requireReviewer()
    const who = upper(initials)
    if (!INITIALS_RE.test(who)) throw new ValidationError('Initials must be 1 to 5 letters or digits.')
    const next = await this.officeOp(file, () =>
      updateOffice(file, this.actor, (o) => {
        const rest = o.reviewers.filter((r) => upper(r) !== who)
        if (on) return rest.length === o.reviewers.length ? { ...o, reviewers: [...o.reviewers, who] } : o
        if (rest.length === 0) throw new Error("Can't remove the last reviewer. Add another reviewer first.")
        return { ...o, reviewers: rest }
      })
    )
    await this.applyOffice(file, next)
    this.emitState()
  }

  async rebuildAllLedgers(): Promise<void> {
    this.requireReviewer()
    for (const c of this.scan.cases) {
      const t = this.debounce.get(c.key)
      if (t) {
        clearTimeout(t)
        this.debounce.delete(c.key)
      }
      await this.rebuildLedger(c)
    }
    this.emitState()
  }

  // ---------------------------------------------------------------- local prefs

  async setLocalPrefs(p: Partial<LocalPrefs>): Promise<void> {
    const next: Partial<LocalPrefs> = {}
    if (p.longRunningMinutes !== undefined) {
      next.longRunningMinutes = positiveInt(p.longRunningMinutes, 24 * 60, 'Long-running limit')
    }
    if (p.idleMinutes !== undefined) next.idleMinutes = positiveInt(p.idleMinutes, 24 * 60, 'Idle limit')
    if (p.launchAtLogin !== undefined) {
      if (typeof p.launchAtLogin !== 'boolean') throw new ValidationError('Launch at login must be on or off.')
      next.launchAtLogin = p.launchAtLogin
    }
    this.settings = { ...this.settings, ...next }
    await this.saveSettings()
    if (next.launchAtLogin !== undefined) this.d.setLoginItem(next.launchAtLogin)
    this.emitState()
  }
}

function invalid(message: string): never {
  throw new ValidationError(message)
}

/**
 * The case name, if the backup already has an entry created from this running timer's span (an entry on the
 * same case starting at the same second the timer started), else null.
 */
function savedSpanCase(backup: LocalBackup, r: Running): string | null {
  const start = Date.parse(r.start)
  const hit = backup
    .recordsFor(r.caseRef.key)
    .some((rec) => rec.kind === 'create' && Date.parse(rec.values.start) === start)
  return hit ? r.caseRef.name : null
}
