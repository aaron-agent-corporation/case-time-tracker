import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { readJson, writeJsonAtomic } from './jsonFile'
import { toLocalIso } from './time'
import type { CaseRef, Iso } from './types'

export interface Running {
  caseRef: CaseRef
  start: Iso
  lastConfirmedAt: Iso
}

export interface Span {
  caseRef: CaseRef
  start: Iso
  end: Iso
}

/** Timer spans shorter than this are discarded (accidental clicks). */
export const MIN_SPAN_SECONDS = 60

const FILE_NAME = 'timer.json'

function spanIfLongEnough(caseRef: CaseRef, start: Iso, end: Date): Span | null {
  const seconds = (end.getTime() - Date.parse(start)) / 1000
  if (seconds < MIN_SPAN_SECONDS) return null
  return { caseRef, start, end: toLocalIso(end) }
}

export class TimerStore {
  private state: Running | null
  /** Set by load when a corrupt file was moved aside; never persisted. */
  readonly recoveredFromCorrupt?: string

  private constructor(private readonly file: string, state: Running | null, recovered?: string) {
    this.state = state
    this.recoveredFromCorrupt = recovered
  }

  static async load(dir: string): Promise<TimerStore> {
    const file = join(dir, FILE_NAME)
    const r = await readJson<{ running?: Running | null }>(file)
    if (!r.ok && r.reason === 'missing') return new TimerStore(file, null)
    if (r.ok && typeof r.value === 'object' && r.value !== null && !Array.isArray(r.value)) {
      const run = r.value.running
      if (run === null || run === undefined) return new TimerStore(file, null)
      if (typeof run === 'object' && run.caseRef && typeof run.start === 'string' && typeof run.lastConfirmedAt === 'string') {
        return new TimerStore(file, run)
      }
    }
    const aside = join(dir, `timer.corrupt-${Date.now()}.json`)
    await fs.rename(file, aside)
    return new TimerStore(file, null, aside)
  }

  get running(): Running | null {
    return this.state
  }

  private async set(next: Running | null): Promise<void> {
    await writeJsonAtomic(this.file, { running: next })
    this.state = next
  }

  async start(c: CaseRef, now: Date): Promise<Span | null> {
    const prev = this.state
    if (prev && prev.caseRef.key === c.key) return null
    const span = prev ? spanIfLongEnough(prev.caseRef, prev.start, now) : null
    const iso = toLocalIso(now)
    await this.set({ caseRef: c, start: iso, lastConfirmedAt: iso })
    return span
  }

  /**
   * The span the running timer would save if it stopped at `end` (null when under a minute or not running).
   * Changes nothing: callers save the span first and only then stop or restart the timer, so a failed save
   * never loses it.
   */
  spanUntil(end: Date): Span | null {
    const prev = this.state
    if (!prev) return null
    if (end.getTime() < Date.parse(prev.start)) throw new Error('Cannot stop the timer before it started')
    return spanIfLongEnough(prev.caseRef, prev.start, end)
  }

  /**
   * Forget the running timer in memory only. Used when its span was already saved but recording the stop on
   * disk failed, so the same span can't be saved twice in this session.
   */
  forget(): void {
    this.state = null
  }

  /** Stops the running timer without returning a span (its time was already saved). */
  async clear(): Promise<void> {
    await this.set(null)
  }

  async stop(end: Date): Promise<Span | null> {
    const prev = this.state
    if (!prev) return null
    if (end.getTime() < Date.parse(prev.start)) {
      throw new Error('Cannot stop the timer before it started')
    }
    const span = spanIfLongEnough(prev.caseRef, prev.start, end)
    await this.set(null)
    return span
  }

  async confirm(now: Date): Promise<void> {
    if (!this.state) return
    await this.set({ ...this.state, lastConfirmedAt: toLocalIso(now) })
  }

  /** The running case's folder was renamed/moved: point the timer at its new location. */
  async relink(oldKey: string, to: CaseRef): Promise<void> {
    if (!this.state || this.state.caseRef.key !== oldKey) return
    await this.set({ ...this.state, caseRef: to })
  }

  async restartFrom(now: Date): Promise<void> {
    if (!this.state) return
    const iso = toLocalIso(now)
    await this.set({ ...this.state, start: iso, lastConfirmedAt: iso })
  }
}

export function needsLongRunningPrompt(r: Running, now: Date, limitMin: number): boolean {
  return now.getTime() - Date.parse(r.lastConfirmedAt) > limitMin * 60_000
}

export type IdleChoice = 'keep' | 'discard-idle' | 'stop-at-idle'

export function idleOutcome(
  r: Running,
  idleStartedAt: Date,
  now: Date,
  choice: IdleChoice
): { save: Span | null; keepRunning: boolean; restartAt: Date | null } {
  if (choice === 'keep') return { save: null, keepRunning: true, restartAt: null }
  const startMs = Date.parse(r.start)
  const idleEnd = new Date(Math.max(idleStartedAt.getTime(), startMs))
  const save = spanIfLongEnough(r.caseRef, r.start, idleEnd)
  return choice === 'discard-idle'
    ? { save, keepRunning: true, restartAt: now }
    : { save, keepRunning: false, restartAt: null }
}
