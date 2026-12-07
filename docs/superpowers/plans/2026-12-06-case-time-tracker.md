# Case Time Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Mac/Windows desktop app that turns client folders into cases, times work with one click, and keeps a `Time Ledger.xlsx` current in each case folder for one or more timekeepers.

**Architecture:** All logic lives in plain TypeScript modules under `src/core/`. They take paths and injected dependencies and have no Electron imports, so Vitest can test them against temp folders. `src/main/` wires the core to Electron: windows, tray, IPC, and the idle/sleep monitors. `src/renderer/` is a React UI that talks to main only through the typed `window.api` bridge defined in `src/shared/api.ts`. Each install writes only its own append-only log file per case. Everything else, including the ledger, the current entry values, and the history, is derived from those logs.

**Tech Stack:** Node 26 (installed), Electron (latest stable), electron-vite, TypeScript (strict), React 19, ExcelJS, Vitest, electron-builder.

**Spec:** `docs/design/2026-12-06-time-tracker-design.md`. Read it before any task. The section numbers below (§) refer to it.

## Global Constraints

- Platforms: macOS (`.dmg`) and Windows (NSIS `.exe`), unsigned. productName `Case Time Tracker`, appId `com.casetimetracker.app`.
- Nothing leaves the machine and shared folders. No network calls, no telemetry, no integrations.
- Per case folder, the app creates only `Time Ledger.xlsx` and `.timeledger/`, and only once time exists for that case.
- Log file name: `.timeledger/log-<INITIALS>-<installId>.json`. An install writes **only** its own log file.
- Office settings file: `.timeledger-office.json` at the root of a case location.
- Defaults: increment 6 min, rounding `up`, minimum off. Long-running limit 180 min. Idle limit 15 min. Location rescan every 5 min. Ledger-locked retry every 30 s. Rescan rebuild threshold 10 min.
- Ledger columns, in order: `Date · Timekeeper · Start · End · Actual (h:mm) · Billed (hrs) · Description`.
- All JSON writes are atomic: write a temp file in the same folder, then rename.
- Timestamps are ISO 8601 with offset (e.g. `2026-12-06T09:15:00-05:00`). Durations are computed from instants, never from wall-clock fields.
- *Plan-level call (tell the user):* spans under 60 seconds from the timer are not saved (accidental clicks). Manual entries have no minimum.

## Review Focus

1. **Corrupt or half-synced log file.** A `log-*.json` that won't parse (mid-sync, Dropbox placeholder) must not crash the app or erase time. Other people's bad files are skipped with a warning. If your own file is bad, it is renamed aside and rewritten from the local backup. → tests in Task 3 and Task 6.
2. **End before start, and entries across DST or midnight.** An edit with end ≤ start is rejected with a message. A span crossing a DST change bills its real elapsed time. An entry crossing midnight is dated by its start. → tests in Task 1 and Task 3.
3. **Same folder name in two locations** (`Smith` under Dropbox and under the network share). These are two different cases keyed by full path, and the UI shows the location next to duplicated names. → test in Task 5.
4. **Office file unreachable** (network drive offline). Rounding must keep using the last known office settings and must never silently fall back to defaults. → test in Task 4.
5. **Two people with the same initials.** Joining the office with initials already used by a different name is refused with a clear message, because initials are the identity for edit rights. → test in Task 4.

---

### Task 1: Project scaffold, shared types, rounding and validation

**Files:**
- Create: `package.json`, `tsconfig.json`, `electron.vite.config.ts`, `vitest.config.ts`, `.gitignore`
- Create: `src/core/types.ts`, `src/core/rounding.ts`, `src/core/validate.ts`
- Test: `tests/core/rounding.test.ts`, `tests/core/validate.test.ts`

**Interfaces:**
- Produces (`src/core/types.ts`):
  ```ts
  export type Iso = string;
  export interface Actor { name: string; initials: string }            // initials stored UPPERCASE
  export interface Profile extends Actor { installId: string }
  export interface EntryValues { start: Iso; end: Iso; description: string }
  export interface BillingRule { incrementMinutes: number; rounding: 'up' | 'nearest'; minimumMinutes: number | null }
  export interface Entry extends EntryValues {
    id: string; timekeeper: Actor; actualSeconds: number;
    createdAt: Iso; updatedAt: Iso; updatedBy: Actor;
  }
  export interface CaseRef { key: string /* absolute folder path */; name: string; locationPath: string }
  ```
- Produces: `billedMinutes(actualSeconds: number, rule: BillingRule): number`, `formatHours(minutes: number): string`, `actualSeconds(v: EntryValues): number`, `validateValues(v: EntryValues): string | null`

- [ ] **Step 1: Scaffold.** Run `git init`. Create the electron-vite React+TS project in place (`npm create @quick-start/electron@latest . -- --template react-ts`, or hand-write the equivalent), then add `exceljs`, `uuid`, and dev `vitest`. Turn on TypeScript `strict`. Add the scripts `test` (`vitest run`), `dev`, `build`, `dist:mac`, `dist:win`.
- [ ] **Step 2: Write failing tests**

```ts
const r = (inc: number, rounding: 'up'|'nearest' = 'up', min: number|null = null) => ({ incrementMinutes: inc, rounding, minimumMinutes: min });
test('round up to tenths', () => {
  expect(billedMinutes(1, r(6))).toBe(6);
  expect(billedMinutes(360, r(6))).toBe(6);
  expect(billedMinutes(361, r(6))).toBe(12);
});
test('nearest, half rounds up', () => {
  expect(billedMinutes(8 * 60, r(6, 'nearest'))).toBe(6);
  expect(billedMinutes(9 * 60, r(6, 'nearest'))).toBe(12);
});
test('quarter hours and one-minute', () => {
  expect(billedMinutes(16 * 60, r(15))).toBe(30);
  expect(billedMinutes(90, r(1))).toBe(2);
});
test('minimum applies only to non-zero time', () => {
  expect(billedMinutes(60, r(6, 'up', 12))).toBe(12);
  expect(billedMinutes(0, r(6, 'up', 12))).toBe(0);
});
test('formatHours', () => {
  expect(formatHours(6)).toBe('0.1'); expect(formatHours(15)).toBe('0.25');
  expect(formatHours(30)).toBe('0.5'); expect(formatHours(60)).toBe('1.0'); expect(formatHours(2)).toBe('0.03');
});
test('actualSeconds across DST uses instants', () => {
  expect(actualSeconds({ start: '2026-11-01T01:30:00-04:00', end: '2026-11-01T01:30:00-05:00', description: '' })).toBe(3600);
});
test('validateValues', () => {
  expect(validateValues({ start: '2026-12-06T10:00:00-05:00', end: '2026-12-06T09:00:00-05:00', description: '' })).toMatch(/end.*after.*start/i);
  expect(validateValues({ start: '2026-12-06T23:30:00-05:00', end: '2026-12-07T00:30:00-05:00', description: '' })).toBeNull();
});
```

- [ ] **Step 3: Run `npm test`.** Expected: FAIL (modules missing).
- [ ] **Step 4: Implement** `rounding.ts` and `validate.ts`. Work in integer seconds/minutes and avoid float hours until `formatHours`. `formatHours` shows 2 decimals, trims a trailing zero, and always keeps at least 1 decimal.
- [ ] **Step 5: Run `npm test`.** Expected: PASS. `npm run build` succeeds.
- [ ] **Step 6: Commit** `feat: scaffold app, rounding and validation`

---

### Task 2: Atomic JSON I/O and local install settings

**Files:**
- Create: `src/core/jsonFile.ts`, `src/core/localSettings.ts`
- Test: `tests/core/jsonFile.test.ts`, `tests/core/localSettings.test.ts`

**Interfaces:**
- Produces: `writeJsonAtomic(path: string, data: unknown): Promise<void>`. `readJson<T>(path: string): Promise<{ ok: true; value: T } | { ok: false; reason: 'missing' | 'corrupt' }>`
- Produces (`localSettings.ts`):
  ```ts
  export interface Location { path: string; excluded: string[] /* folder names */ }
  export interface LocalSettings {
    profile: Profile | null; locations: Location[]; officeFilePath: string | null;
    officeCache: OfficeSettings | null; longRunningMinutes: number; idleMinutes: number; launchAtLogin: boolean;
  }
  export function loadLocalSettings(dir: string): Promise<LocalSettings>   // defaults when missing
  export function saveLocalSettings(dir: string, s: LocalSettings): Promise<void>
  export function newProfile(name: string, initials: string): Profile      // uuid installId, initials uppercased+trimmed
  ```
  (`OfficeSettings` is defined in Task 4. Declare it in `types.ts` now: `{ version: 1; billing: BillingRule; reviewers: string[]; timekeepers: Actor[] }`.)

- [ ] **Step 1: Write failing tests.** `writeJsonAtomic` then `readJson` round-trips. No `*.tmp*` file is left in the folder. `readJson` on a missing file → `{ok:false, reason:'missing'}`. On `"{not json"` → `'corrupt'`. `loadLocalSettings` on an empty dir returns `longRunningMinutes: 180, idleMinutes: 15, locations: [], profile: null`. `newProfile('Aaron', ' aw ')` has initials `'AW'` and a 36-char installId.
- [ ] **Step 2: Run tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** The temp name is `${path}.tmp-${randomUUID()}`, in the same directory, followed by `fs.rename`. On a rename failure, delete the temp file and rethrow.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: atomic json io and local settings`

---

### Task 3: Change log — append, read, resolve, history, permissions

**Files:**
- Create: `src/core/changeLog.ts`, `src/core/permissions.ts`
- Test: `tests/core/changeLog.test.ts`, `tests/core/permissions.test.ts`

**Interfaces:**
- Consumes: `writeJsonAtomic`, `readJson` (Task 2). Types from Task 1.
- Produces:
  ```ts
  export type LogRecord =
    | { kind: 'create'; entryId: string; at: Iso; by: Actor; timekeeper: Actor; values: EntryValues }
    | { kind: 'update'; entryId: string; at: Iso; by: Actor; values: EntryValues }
    | { kind: 'delete'; entryId: string; at: Iso; by: Actor };
  export interface LogFile { version: 1; installId: string; owner: Actor; records: LogRecord[] }
  export const logFileName = (p: Profile) => `log-${p.initials}-${p.installId}.json`;
  export function appendRecords(caseDir: string, profile: Profile, recs: LogRecord[]): Promise<void>
  export function readCaseLogs(caseDir: string): Promise<{ files: { installId: string; records: LogRecord[] }[]; corrupt: string[] }>
  export function resolveEntries(files: { installId: string; records: LogRecord[] }[]): Entry[]
  export function entryHistory(files: ..., entryId: string): LogRecord[]   // chronological
  export function canEdit(actor: Actor, entry: Entry, office: OfficeSettings): boolean
  ```

- [ ] **Step 1: Write failing tests**
  - `appendRecords` creates `.timeledger/` and the log, and a second call appends (2 records total).
  - `appendRecords` when its **own** file is corrupt throws `OwnLogCorruptError` and leaves that file untouched (Task 6 handles recovery).
  - `readCaseLogs` with one valid and one corrupt `log-*.json` returns 1 file and `corrupt: [thatName]`. It ignores non-`log-` files.
  - `resolveEntries`: create (A) then update by reviewer (B's file, later `at`) → values are B's, `updatedBy` is B, `timekeeper` is A. A delete with a later `at` removes the entry. An update whose create is missing → entry absent. Same `at` in two files → tie broken by installId, then record index (deterministic).
  - `entryHistory` returns create, update, and delete in time order across files.
  - `canEdit`: the owner by initials → true. Another non-reviewer → false. Someone whose initials are in `office.reviewers` → true.
- [ ] **Step 2: Run tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** `resolveEntries` sorts every record by (`Date.parse(at)`, installId, index), groups by entryId, starts from `create`, and applies the later records. `actualSeconds` comes from Task 1.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: append-only case change log`

---

### Task 4: Office settings file

**Files:**
- Create: `src/core/office.ts`
- Test: `tests/core/office.test.ts`

**Interfaces:**
- Consumes: Task 2 I/O, `LocalSettings.officeCache`.
- Produces:
  ```ts
  export const OFFICE_FILE = '.timeledger-office.json';
  export const DEFAULT_BILLING: BillingRule = { incrementMinutes: 6, rounding: 'up', minimumMinutes: null };
  export function findOfficeFile(locationPaths: string[]): Promise<string | null>
  export function createOffice(locationPath: string, creator: Actor): Promise<{ path: string; office: OfficeSettings }> // creator is reviewer
  export function joinOffice(path: string, me: Actor): Promise<OfficeSettings>  // throws InitialsTakenError
  export function readOffice(path: string, cache: OfficeSettings | null): Promise<{ office: OfficeSettings; stale: boolean }> // throws only if unreadable AND no cache
  export function updateOffice(path: string, actor: Actor, change: (o: OfficeSettings) => OfficeSettings): Promise<OfficeSettings> // throws NotReviewerError
  ```

- [ ] **Step 1: Write failing tests.** `findOfficeFile` returns the first location that has the file. `createOffice` writes the defaults, `reviewers: [creator.initials]`, and `timekeepers: [creator]`. `joinOffice` adds a new person and does nothing if the person is already present. `joinOffice({name:'Amy Wu', initials:'AW'})`, when AW belongs to Aaron, throws `InitialsTakenError`. `readOffice` with a deleted file and a cache returns `{office: cache, stale: true}`. `updateOffice` by a non-reviewer throws `NotReviewerError`. `updateOffice` re-reads the file before applying the change.
- [ ] **Step 2: Run tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** Writes use `writeJsonAtomic`.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: office settings file`

---

### Task 5: Case discovery

**Files:**
- Create: `src/core/discovery.ts`
- Test: `tests/core/discovery.test.ts`

**Interfaces:**
- Consumes: `Location` (Task 2), `CaseRef` (Task 1).
- Produces:
  ```ts
  export interface ScanResult {
    cases: CaseRef[];                                         // included, sorted by name
    folders: { locationPath: string; name: string; excluded: boolean }[]; // for the Settings checkboxes
    unavailableLocations: string[];
  }
  export function scanLocations(locations: Location[]): Promise<ScanResult>
  export function displayNames(cases: CaseRef[]): Map<string, string> // key -> "Smith" or "Smith (Dropbox/Clients)" when names collide
  ```

- [ ] **Step 1: Write failing tests.** Only immediate subdirectories count. Files and names starting with `.` are ignored. Excluded names are listed in `folders` with `excluded: true` and left out of `cases`. A new folder that isn't in `excluded` is included automatically. A missing location path goes in `unavailableLocations` and doesn't throw. Two locations each holding `Smith` give two cases with different keys, and `displayNames` adds the location's last two path segments to both.
- [ ] **Step 2: Run tests.** Expected: FAIL.
- [ ] **Step 3: Implement** with `fs.readdir(..., { withFileTypes: true })`.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: case discovery`

---

### Task 6: Local backup, pending queue, and entry service

**Files:**
- Create: `src/core/backup.ts`, `src/core/entryService.ts`
- Test: `tests/core/backup.test.ts`, `tests/core/entryService.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4 (`appendRecords`, `OwnLogCorruptError`, `readCaseLogs`, `resolveEntries`, `entryHistory`, `canEdit`, `validateValues`).
- Produces:
  ```ts
  // backup.ts — <userData>/backup.json: { items: { caseKey: string; caseName: string; record: LogRecord; synced: boolean }[] }
  export class LocalBackup {
    static load(dir: string): Promise<LocalBackup>;
    add(c: CaseRef, rec: LogRecord): Promise<void>;           // synced=false
    markSynced(caseKey: string, entryIds: string[]): Promise<void>;
    pending(): { caseKey: string; caseName: string; record: LogRecord }[];
    recordsFor(caseKey: string): LogRecord[];
    relink(oldKey: string, newKey: string, newName: string): Promise<void>;
  }
  export function findMovedCases(backup: LocalBackup, scanned: CaseRef[], profile: Profile): Promise<{ oldKey: string; to: CaseRef }[]>
    // for backup case keys not among scanned: a scanned case containing this install's log file with a shared entryId
  // entryService.ts
  export interface EntryServiceDeps { profile: Profile; backup: LocalBackup; getOffice(): OfficeSettings; onCaseChanged(c: CaseRef): void; now(): Date }
  export class EntryService {
    constructor(d: EntryServiceDeps);
    create(c: CaseRef, v: EntryValues): Promise<Entry>;                     // throws ValidationError
    update(c: CaseRef, id: string, v: EntryValues): Promise<void>;          // throws ValidationError | NotAllowedError
    remove(c: CaseRef, id: string): Promise<void>;                          // throws NotAllowedError
    list(c: CaseRef): Promise<{ entries: Entry[]; fromBackupOnly: boolean }>;
    history(c: CaseRef, id: string): Promise<LogRecord[]>;
    flushPending(): Promise<number>;                                        // returns remaining pending count
  }
  ```

- [ ] **Step 1: Write failing tests**
  - `create` writes to the backup first, then appends to the case log, marks the records synced, and calls `onCaseChanged` once.
  - The case folder is unwritable (e.g. a path under a missing dir) → `create` still resolves, the backup shows 1 pending, and `onCaseChanged` is not called. When the folder exists later, `flushPending()` writes it and returns 0.
  - Own log corrupt → `flushPending`/`create` renames it to `log-<I>-<id>.corrupt-<timestamp>.json`, rewrites the own log from `backup.recordsFor(case)`, and then appends the new record. No records are lost.
  - `update` by a non-owner, non-reviewer → `NotAllowedError`. By a reviewer → the record goes in the **reviewer's** log file.
  - `update` with end before start → `ValidationError`.
  - `list` on an unreachable folder → own entries from the backup, `fromBackupOnly: true`.
  - `findMovedCases` finds a renamed folder by its log file.
- [ ] **Step 2: Run tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** The `at` timestamp comes from `deps.now()`, formatted with the local offset.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: entry service with offline backup`

---

### Task 7: Ledger generation and rebuild policy

**Files:**
- Create: `src/core/ledger.ts`
- Test: `tests/core/ledger.test.ts`

**Interfaces:**
- Consumes: `readCaseLogs`, `resolveEntries`, `billedMinutes`, `formatHours`.
- Produces:
  ```ts
  export const LEDGER_FILE = 'Time Ledger.xlsx';
  export const LEDGER_KEYWORD = 'case-time-tracker-ledger';
  export interface LedgerRow { date: string; timekeeper: string; start: string; end: string; actual: string; billed: string; description: string }
  export function ledgerRows(entries: Entry[], billing: BillingRule): LedgerRow[]   // sorted by start; times in the entry's own offset
  export function writeLedger(caseDir: string, caseName: string, billing: BillingRule, generatedAt: Date): Promise<'written' | 'locked' | 'no-data'>
  export function shouldRebuildOnRescan(ledgerMtime: number | null, newestLogMtime: number | null, now: number): boolean
  export function cleanConflictedCopies(caseDir: string, remove: (p: string) => Promise<void>): Promise<string[]>
  ```

- [ ] **Step 1: Write failing tests**
  - `ledgerRows`: Date `2026-12-06` and Start `9:15 AM`, taken from the entry's own offset regardless of the machine's TZ (run with `TZ=UTC`). Actual `1:05`. Billed `'1.1'` at 6-min up. Timekeeper shows initials. A deleted entry isn't listed.
  - `writeLedger` produces a file that, read back with ExcelJS, has: A1 = case name, a "Generated" row, a do-not-edit note row, a "Total billed" row, a subtotal row per timekeeper, then the header row with the exact column names from Global Constraints. Header row frozen, landscape. `workbook.creator === 'Case Time Tracker'` and `keywords === LEDGER_KEYWORD`.
  - `writeLedger` with no logs → `'no-data'`, and no file is created.
  - Simulated lock (the rename stubbed to throw `EBUSY`) → `'locked'`, and no temp file is left behind.
  - `shouldRebuildOnRescan`: true when the ledger is missing and the newest log is >1 min old. True when the log is newer than the ledger by >10 min and >1 min old. False when the newest log is under 1 min old. False when the gap is ≤10 min. False when there are no logs.
  - `cleanConflictedCopies` removes `Time Ledger (Aaron's conflicted copy 2026-12-06).xlsx` and `Time Ledger-OFFICEPC.xlsx` when they carry the keyword. It keeps a same-pattern file **without** the keyword, and it never touches `Time Ledger.xlsx` itself.
- [ ] **Step 2: Run tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** Write to a temp `.xlsx` in the case folder, then rename over `Time Ledger.xlsx`. Treat `EBUSY`/`EPERM` as `'locked'`. The conflicted-copy name pattern is `/^Time Ledger[ \-(].*\.xlsx$/` minus the exact name.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: excel ledger generation`

---

### Task 8: Timer state and forgotten-timer logic

**Files:**
- Create: `src/core/timer.ts`
- Test: `tests/core/timer.test.ts`

**Interfaces:**
- Consumes: `CaseRef`, `Iso`, Task 2 I/O.
- Produces:
  ```ts
  export interface Running { caseRef: CaseRef; start: Iso; lastConfirmedAt: Iso }
  export interface Span { caseRef: CaseRef; start: Iso; end: Iso }
  export const MIN_SPAN_SECONDS = 60;
  export class TimerStore {                         // persists to <userData>/timer.json on every change
    static load(dir: string): Promise<TimerStore>;
    get running(): Running | null;
    start(c: CaseRef, now: Date): Promise<Span | null>;   // returns the stopped previous span (if >= MIN_SPAN_SECONDS)
    stop(end: Date): Promise<Span | null>;                // null if nothing running or < MIN_SPAN_SECONDS
    confirm(now: Date): Promise<void>;                    // "Yes, still working"
    restartFrom(now: Date): Promise<void>;                // same case, new start
  }
  export function needsLongRunningPrompt(r: Running, now: Date, limitMin: number): boolean // now - lastConfirmedAt > limit
  export type IdleChoice = 'keep' | 'discard-idle' | 'stop-at-idle';
  export function idleOutcome(r: Running, idleStartedAt: Date, now: Date, choice: IdleChoice): { save: Span | null; keepRunning: boolean; restartAt: Date | null }
  ```

- [ ] **Step 1: Write failing tests.** Start on A, then start on B 10 min later → returns A's 10-min span, and B is running. A stop after 30 s → `null`. State survives `TimerStore.load` on the same dir (crash recovery). `needsLongRunningPrompt` is false at 179 min and true at 181. After `confirm`, it's false again until another 180 min. `idleOutcome`: `keep` → `{save:null, keepRunning:true, restartAt:null}`. `discard-idle` → saves start→idleStart and `restartAt: now`. `stop-at-idle` → saves start→idleStart and `keepRunning:false`.
- [ ] **Step 2: Run tests.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: timer store and idle logic`

---

### Task 9: My Time query and export

**Files:**
- Create: `src/core/myTime.ts`
- Test: `tests/core/myTime.test.ts`

**Interfaces:**
- Consumes: `EntryService.list` (Task 6), `billedMinutes`, ExcelJS.
- Produces:
  ```ts
  export interface MyTimeQuery { from: string; to: string /* YYYY-MM-DD inclusive, entry's own offset */; timekeeper: string /* initials */ | 'everyone' }
  export interface MyTimeRow { caseRef: CaseRef; entry: Entry; billedMinutes: number; stale: boolean }
  export interface MyTimeResult { days: { date: string; rows: MyTimeRow[]; billedMinutes: number }[]; billedMinutes: number; actualSeconds: number }
  export function weekRange(today: Date): { from: string; to: string }   // Monday–Sunday
  export function queryMyTime(q: MyTimeQuery, cases: CaseRef[], list: (c: CaseRef) => Promise<{ entries: Entry[]; fromBackupOnly: boolean }>, billing: BillingRule): Promise<MyTimeResult>
  export function exportMyTime(r: MyTimeResult, title: string, outPath: string): Promise<void>
  ```

- [ ] **Step 1: Write failing tests.** Entries across 3 cases and 2 timekeepers, filtered to `'AW'`, come back grouped by day with correct day and period totals (billed is summed per entry, not rounded on the total). `'everyone'` includes both timekeepers. A row from a `fromBackupOnly` case has `stale: true`. `weekRange` for Wednesday 2026-12-09 → `2026-12-07`..`2026-12-13`. The exported file has the same columns as the ledger plus a `Case` column after Date.
- [ ] **Step 2: Run tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** The caller decides whether `'everyone'` or other initials is allowed (Task 10 enforces it for non-reviewers).
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: my time view data and export`

---

### Task 10: Electron main process — app controller, IPC, tray, monitors

**Files:**
- Create: `src/shared/api.ts`, `src/main/controller.ts`, `src/main/ipc.ts`, `src/main/tray.ts`, `src/main/monitors.ts`, `src/main/windows.ts`, `src/preload/index.ts`
- Modify: `src/main/index.ts`
- Test: `tests/main/controller.test.ts` (controller only, with core deps on temp dirs and Electron pieces stubbed)

**Interfaces:**
- Consumes: everything in `src/core`.
- Produces (`src/shared/api.ts`, exposed as `window.api` via `contextBridge`):
  ```ts
  export interface AppState {
    profile: Profile | null; office: OfficeSettings | null; officeStale: boolean; isReviewer: boolean;
    cases: (CaseRef & { display: string; todayMinutes: number; available: boolean })[]; officeFilePath: string | null; folders: ScanResult['folders'];
    unavailableLocations: string[]; running: (Running & { display: string }) | null;
    pendingCount: number; ledgerWaiting: string[] /* case names */; warnings: string[];
  }
  export type Prompt =
    | { type: 'describe'; caseKey: string; entryId: string; caseName: string; actualSeconds: number }
    | { type: 'long-running'; caseName: string; start: Iso }
    | { type: 'idle'; caseName: string; idleStartedAt: Iso; idleMinutes: number }
    | { type: 'ask-end-time'; caseName: string; start: Iso };
  export interface Api {
    getState(): Promise<AppState>; onState(cb: (s: AppState) => void): () => void; onPrompt(cb: (p: Prompt) => void): () => void;
    setupProfile(name: string, initials: string): Promise<void>;
    addLocation(): Promise<void>; removeLocation(path: string): Promise<void>; setExcluded(loc: string, folder: string, excluded: boolean): Promise<void>;
    refresh(): Promise<void>;
    startTimer(caseKey: string): Promise<void>; stopTimer(): Promise<void>;
    answerLongRunning(a: 'still-working' | { endAt: Iso }): Promise<void>;
    answerIdle(choice: IdleChoice): Promise<void>; answerEndTime(endAt: Iso | 'discard'): Promise<void>;
    listEntries(caseKey: string): Promise<{ entries: (Entry & { canEdit: boolean })[]; fromBackupOnly: boolean }>;
    addManual(caseKey: string, v: EntryValues): Promise<void>; updateEntry(caseKey: string, id: string, v: EntryValues): Promise<void>;
    deleteEntry(caseKey: string, id: string): Promise<void>; history(caseKey: string, id: string): Promise<LogRecord[]>;
    setDescription(caseKey: string, id: string, description: string): Promise<void>;
    myTime(q: MyTimeQuery): Promise<MyTimeResult>; exportMyTime(q: MyTimeQuery): Promise<string | null>;
    chooseOfficeFile(): Promise<void>; updateBilling(b: BillingRule): Promise<void>; setReviewer(initials: string, on: boolean): Promise<void>; rebuildAllLedgers(): Promise<void>;
    setLocalPrefs(p: Partial<Pick<LocalSettings, 'longRunningMinutes' | 'idleMinutes' | 'launchAtLogin'>>): Promise<void>;
  }
  ```
- `AppController` (`controller.ts`) holds the state and implements `Api` minus the Electron-specific dialogs, which are injected as `pickFolder()`, `pickSavePath()`, and `trash(path)`.

- [ ] **Step 1: Write failing controller tests.**
  - Profile setup, then adding a location with no office file creates one and makes the user a reviewer. Adding a location that already has an office file joins it.
  - `startTimer(B)` while A runs saves A's span as an entry and emits a `describe` prompt for it.
  - `onCaseChanged` triggers `writeLedger` after a debounce of 3 s (fake timers). Locked → the case appears in `ledgerWaiting` and is retried every 30 s, then removed when written.
  - Rescan every 5 min: `findMovedCases` relinks, `shouldRebuildOnRescan` rebuilds, `cleanConflictedCopies` runs with the injected `trash`, and `flushPending` runs.
  - A non-reviewer calling `myTime({timekeeper:'everyone'})` or `updateBilling` is rejected.
  - On startup, a persisted timer past the limit emits `ask-end-time` before anything else.
  - A case that has entries in the backup but whose folder is not found by the scan (and is not relinked) still appears in `cases` with `available: false` (spec §5.2).
  - `chooseOfficeFile()` points to a picked `.timeledger-office.json`, joins it, and updates `officeFilePath`.
- [ ] **Step 2: Run tests.** Expected: FAIL.
- [ ] **Step 3: Implement the controller,** then the thin Electron files:
  - `tray.ts`: Mac `tray.setTitle(elapsed)`, Windows tooltip, updated every 30 s. The menu has the running case and Stop, the 5 most recent cases, Open window, and Quit.
  - `monitors.ts`: polls `powerMonitor.getSystemIdleTime()` every 30 s. When idle passes the limit while a timer runs, it records idleStartedAt and emits the `idle` prompt on return. On `resume`/startup it runs the long-running check, and the check also runs every minute. Long-running prompts also fire a system `Notification` that focuses the window when clicked.
  - `windows.ts`: the main window, plus a small always-on-top `describe` window (route `#/prompt`) that doesn't steal the running timer.
  - `ipc.ts` maps every `Api` method to `ipcMain.handle`. `preload` exposes it.
  - Single-instance lock. Launch at login via `app.setLoginItemSettings`.
- [ ] **Step 4: Run tests.** Expected: PASS. `npm run dev` launches, and the tray icon appears.
- [ ] **Step 5: Commit** `feat: main process, tray, ipc and monitors`

---

### Task 11: Renderer — case list, stop prompt, entries, first-run setup

**Files:**
- Create: `src/renderer/src/App.tsx` (routes), `src/renderer/src/useAppState.ts`, `src/renderer/src/screens/Setup.tsx`, `screens/CaseList.tsx`, `screens/CaseDetail.tsx`, `screens/Prompt.tsx`, `components/EntryForm.tsx`, `components/HistoryDialog.tsx`, `components/PromptDialogs.tsx`
- Test: `tests/renderer/*.test.tsx` (Vitest + Testing Library, `window.api` mocked)

**Interfaces:**
- Consumes: `Api`, `AppState`, `Prompt` (Task 10) only.

- [ ] **Step 1: Write failing tests.**
  - With no profile, Setup asks for name and initials, then calls `addLocation()`.
  - CaseList filters by search text. It shows the running case first with elapsed time and Stop. Clicking another case calls `startTimer(key)`. Rows show `display` names and today's hours.
  - Prompt screen: Enter calls `setDescription` with the text, and Skip calls it with `''`.
  - EntryForm rejects end ≤ start inline. Edit and delete controls are hidden when `canEdit` is false. Delete asks for confirmation.
  - PromptDialogs render `long-running` (Yes / Stop and set end time with a time picker), `idle` (the three choices with minutes away), and `ask-end-time` (an end-time picker or Discard).
  - The `pendingCount` and `ledgerWaiting` badges show when non-empty. Cases with `available: false` are greyed out, labelled "Folder not found", and can't be started.
- [ ] **Step 2: Run tests.** Expected: FAIL.
- [ ] **Step 3: Implement.** Plain CSS. Layout follows the spec §5.3 sketch.
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: case list, prompts and entry editing ui`

---

### Task 12: Renderer — Settings and My Time

**Files:**
- Create: `src/renderer/src/screens/Settings.tsx` (sections: Profile, Case Locations, Office, Timers), `src/renderer/src/screens/MyTime.tsx`
- Test: `tests/renderer/Settings.test.tsx`, `tests/renderer/MyTime.test.tsx`

**Interfaces:**
- Consumes: `Api`, `AppState` (Task 10).

- [ ] **Step 1: Write failing tests.**
  - Case Locations lists each location with checkboxes from `folders`. Unchecking calls `setExcluded(loc, name, true)`. Add and Remove call the API. Unavailable locations are labeled "Not reachable".
  - The Office section shows the billing rule and reviewers, and it is read-only for non-reviewers. For reviewers, saving a billing change calls `updateBilling` and then offers "Rebuild all ledgers now" (`rebuildAllLedgers`). `officeStale` shows "Office settings file not reachable — using last known settings". The office file path is shown with a "Use a different office file…" button that calls `chooseOfficeFile`.
  - Timers: editing the long-running or idle minutes calls `setLocalPrefs`.
  - My Time: Today / This week / custom range buttons call `myTime` with the right dates. Days are grouped with totals. Stale rows are marked "may be out of date". The timekeeper picker (including Everyone) appears only for reviewers. Export calls `exportMyTime`. Clicking a row opens the same EntryForm used in CaseDetail (edit/delete gated by `canEdit`).
- [ ] **Step 2: Run tests.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run tests.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: settings and my time screens`

---

### Task 13: Packaging and end-to-end check

**Files:**
- Create: `electron-builder.yml`, `build/icon.png` (simple clock glyph, 1024²), `build/trayTemplate.png` (+ `@2x`), `README.md` (install + "unidentified developer" steps for Mac and Windows)

- [ ] **Step 1: Configure electron-builder.** Use appId and productName from Global Constraints. mac target `dmg` (arm64 + x64), win target `nsis` (x64), `mac.identity: null`, no publish.
- [ ] **Step 2: Run `npm test && npm run dist:mac`.** Expected: a `.dmg` in `dist/`. Run `npm run dist:win`. If it fails on macOS for lack of Wine, record that in the README and build it on a Windows PC with the same command.
- [ ] **Step 3: Manual end-to-end on the Mac build,** using two temp "location" folders, one with an `_Admin` folder.
  - Set up a profile and add both locations. The office file is created in the first one.
  - Exclude `_Admin`.
  - Time a case for 2+ minutes, stop, and enter a description. `Time Ledger.xlsx` appears and opens in Excel/Numbers with the right columns and totals.
  - Open the ledger in Excel, log more time, and close Excel. The ledger updates within 30 s.
  - Rename the case folder, Refresh, and confirm the history stays attached.
  - Run a second dev instance with a different `--user-data-dir` and initials, joining the same office. Log time to the same case. The ledger shows both timekeepers, there are no conflicted copies, and the reviewer can edit the second person's entry while the history shows both versions.
- [ ] **Step 4: Commit** `chore: packaging and readme`
