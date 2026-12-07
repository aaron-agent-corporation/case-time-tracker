import type { Actor, BillingRule, CaseRef, Entry, EntryValues, Iso, OfficeSettings, Profile } from '../core/types'
import type { ScanResult } from '../core/discovery'
import type { LocalSettings } from '../core/localSettings'
import type { Running, IdleChoice } from '../core/timer'
import type { LogRecord } from '../core/changeLog'
import type { MyTimeQuery, MyTimeResult } from '../core/myTime'

export type {
  BillingRule, CaseRef, Entry, EntryValues, Iso, OfficeSettings, Profile, ScanResult, LocalSettings, Running,
  IdleChoice, LogRecord, MyTimeQuery, MyTimeResult
}

export type LocalPrefs = Pick<LocalSettings, 'longRunningMinutes' | 'idleMinutes' | 'launchAtLogin'>

export interface CaseRow extends CaseRef {
  display: string
  todayMinutes: number
  available: boolean
}

export interface AppState {
  profile: Profile | null
  office: OfficeSettings | null
  /**
   * Everyone to offer in My Time: the office's timekeepers, then anyone else whose time is in a case (someone
   * who hasn't joined this office file yet), each once.
   */
  timekeepers: Actor[]
  officeStale: boolean
  isReviewer: boolean
  /** Recently used cases first (by this install's latest entry), then by name. */
  cases: CaseRow[]
  officeFilePath: string | null
  /** Why joining or creating the office file failed; set only while there is no office file. */
  officeError: string | null
  /** Name and initials can still be changed: this install has no entries yet. */
  canChangeProfile: boolean
  folders: ScanResult['folders']
  unavailableLocations: string[]
  running: (Running & { display: string }) | null
  pendingCount: number
  ledgerWaiting: string[] /* case names */
  warnings: string[]
  /**
   * Timer questions still waiting for an answer, first to show first. Part of the state (not only a one-off
   * event) so a window reload or a renderer crash never loses one; an answered question drops out.
   */
  timerPrompts: TimerPrompt[]
  /** Configured case locations (also those with no subfolders). Addition to the plan's interface. */
  locations: string[]
  /** Current local timer prefs for the Settings screen. Addition to the plan's interface. */
  prefs: LocalPrefs
}

export type Prompt =
  | { type: 'describe'; caseKey: string; entryId: string; caseName: string; actualSeconds: number }
  /** lastConfirmedAt: when the user last confirmed they were working (the timer's start, or "still working"). */
  | { type: 'long-running'; caseName: string; start: Iso; lastConfirmedAt: Iso }
  | { type: 'idle'; caseName: string; idleStartedAt: Iso; idleMinutes: number }
  | { type: 'ask-end-time'; caseName: string; start: Iso; lastConfirmedAt: Iso }

/** The questions about a running timer, shown in the main window. */
export type TimerPrompt = Exclude<Prompt, { type: 'describe' }>

export interface Api {
  getState(): Promise<AppState>
  onState(cb: (s: AppState) => void): () => void
  onPrompt(cb: (p: Prompt) => void): () => void
  setupProfile(name: string, initials: string): Promise<void>
  addLocation(): Promise<void>
  removeLocation(path: string): Promise<void>
  setExcluded(loc: string, folder: string, excluded: boolean): Promise<void>
  refresh(): Promise<void>
  startTimer(caseKey: string): Promise<void>
  stopTimer(): Promise<void>
  answerLongRunning(a: 'still-working' | { endAt: Iso }): Promise<void>
  answerIdle(choice: IdleChoice): Promise<void>
  answerEndTime(endAt: Iso | 'discard'): Promise<void>
  listEntries(caseKey: string): Promise<{ entries: (Entry & { canEdit: boolean })[]; fromBackupOnly: boolean }>
  addManual(caseKey: string, v: EntryValues): Promise<void>
  updateEntry(caseKey: string, id: string, v: EntryValues): Promise<void>
  deleteEntry(caseKey: string, id: string): Promise<void>
  history(caseKey: string, id: string): Promise<LogRecord[]>
  setDescription(caseKey: string, id: string, description: string): Promise<void>
  myTime(q: MyTimeQuery): Promise<MyTimeResult>
  exportMyTime(q: MyTimeQuery): Promise<string | null>
  chooseOfficeFile(): Promise<void>
  updateBilling(b: BillingRule): Promise<void>
  setReviewer(initials: string, on: boolean): Promise<void>
  rebuildAllLedgers(): Promise<void>
  setLocalPrefs(p: Partial<LocalPrefs>): Promise<void>
}

/** Request/response methods carried over IPC (everything except the two subscriptions). */
export const API_METHODS = [
  'getState', 'setupProfile', 'addLocation', 'removeLocation', 'setExcluded', 'refresh', 'startTimer', 'stopTimer',
  'answerLongRunning', 'answerIdle', 'answerEndTime', 'listEntries', 'addManual', 'updateEntry', 'deleteEntry',
  'history', 'setDescription', 'myTime', 'exportMyTime', 'chooseOfficeFile', 'updateBilling', 'setReviewer',
  'rebuildAllLedgers', 'setLocalPrefs'
] as const satisfies readonly Exclude<keyof Api, 'onState' | 'onPrompt'>[]

export type ApiMethod = (typeof API_METHODS)[number]
type MissingFromApiMethods = Exclude<Exclude<keyof Api, 'onState' | 'onPrompt'>, ApiMethod>
/** Compile error here means a request method was added to Api but not to API_METHODS. */
export const API_METHODS_COMPLETE: [MissingFromApiMethods] extends [never] ? true : never = true

export const IPC = {
  invoke: (m: ApiMethod) => `api:${m}`,
  state: 'api:state',
  prompt: 'api:prompt'
} as const

/** IPC replies carry errors as data so the renderer sees the plain message, not Electron's wrapper. */
export type IpcReply<T> = { ok: true; value: T } | { ok: false; error: string; name: string }
