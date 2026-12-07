import { vi } from 'vitest'
import type { Api, AppState, CaseRow, Prompt } from '../../src/shared/api'

export function caseRow(name: string, over: Partial<CaseRow> = {}): CaseRow {
  return { key: `/cases/${name}`, name, locationPath: '/cases', display: name, todayMinutes: 0, available: true, ...over }
}

export function makeState(over: Partial<AppState> = {}): AppState {
  return {
    profile: { name: 'Ann Attorney', initials: 'AA', installId: 'i1' },
    office: null,
    timekeepers: [],
    officeStale: false,
    isReviewer: false,
    cases: [],
    officeFilePath: '/cases/.timeledger-office.json',
    officeError: null,
    canChangeProfile: false,
    folders: [],
    unavailableLocations: [],
    running: null,
    pendingCount: 0,
    ledgerWaiting: [],
    warnings: [],
    timerPrompts: [],
    locations: ['/cases'],
    prefs: { longRunningMinutes: 180, idleMinutes: 15, launchAtLogin: false },
    ...over
  }
}

export type MockApi = { [K in keyof Api]: ReturnType<typeof vi.fn> } & {
  emitState(s: AppState): void
  emitPrompt(p: Prompt): void
}

/** window.api stand-in: every request method resolves undefined unless overridden. */
export function installApi(state: AppState, over: Record<string, unknown> = {}): MockApi {
  const stateSubs = new Set<(s: AppState) => void>()
  const promptSubs = new Set<(p: Prompt) => void>()
  const api = {
    getState: vi.fn(async () => state),
    onState: vi.fn((cb: (s: AppState) => void) => {
      stateSubs.add(cb)
      return () => stateSubs.delete(cb)
    }),
    onPrompt: vi.fn((cb: (p: Prompt) => void) => {
      promptSubs.add(cb)
      return () => promptSubs.delete(cb)
    }),
    listEntries: vi.fn(async () => ({ entries: [], fromBackupOnly: false })),
    history: vi.fn(async () => []),
    emitState: (s: AppState) => stateSubs.forEach((cb) => cb(s)),
    emitPrompt: (p: Prompt) => promptSubs.forEach((cb) => cb(p)),
    ...over
  } as Record<string, unknown>
  const handler: ProxyHandler<Record<string, unknown>> = {
    get: (t, k: string) => (k in t ? t[k] : (t[k] = vi.fn(async () => undefined)))
  }
  const proxy = new Proxy(api, handler) as unknown as MockApi
  ;(window as unknown as { api: unknown }).api = proxy
  return proxy
}
