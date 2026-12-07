import { promises as fs } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { readJson, writeJsonAtomic } from './jsonFile'
import type { CaseRef, Entry, EntryValues, OfficeSettings, Profile } from './types'
import {
  ensureLogDir, entryHistory, logDir, logFileName, parseLogFile, readCaseLogs, recordKey, resolveEntries,
  type LogFile, type LogFiles, type LogRecord
} from './changeLog'
import { canEdit } from './permissions'
import { validateValues } from './validate'
import { toLocalIso } from './time'
import type { LocalBackup } from './backup'
import { FolderGate } from './folderGate'

export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValidationError'
  }
}
export class NotAllowedError extends Error {
  constructor(message = 'You are not allowed to change this entry.') {
    super(message)
    this.name = 'NotAllowedError'
  }
}
/** The entry id is unknown (or already deleted) for this case. */
export class EntryNotFoundError extends Error {
  constructor(id: string) {
    super(`Entry not found: ${id}`)
    this.name = 'EntryNotFoundError'
  }
}

export interface EntryServiceDeps {
  profile: Profile
  backup: LocalBackup
  getOffice(): OfficeSettings
  onCaseChanged(c: CaseRef): void
  now(): Date
  /** How long a rescan's flush, or a read of a case folder, waits for a slow drive. Default 15 s. */
  writeTimeoutMs?: number
  /** A background folder write failed with an unexpected (non-filesystem) error. */
  onBackgroundError?(err: unknown): void
  /** Shared with the rest of the app so all reads and writes of a location take turns; one is made if absent. */
  gate?: FolderGate
}

export const FOLDER_TIMEOUT_MS = 15_000

const isFsError = (e: unknown) => typeof (e as { code?: unknown })?.code === 'string'

/** Resolves with `p`, or rejects with an ETIMEDOUT filesystem-style error after `ms` (the work itself goes on). */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('The case folder did not respond in time.'), { code: 'ETIMEDOUT' })), ms)
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

/**
 * `base` plus the records of `extra` it lacks, keeping order. Counts copies: a record `extra` holds twice
 * (the same change made twice within one second) is added once if `base` already has one copy of it.
 */
function union(base: LogRecord[], extra: LogRecord[]): LogRecord[] {
  const have = new Map<string, number>()
  for (const r of base) have.set(recordKey(r), (have.get(recordKey(r)) ?? 0) + 1)
  const added = extra.filter((r) => {
    const n = have.get(recordKey(r)) ?? 0
    if (n > 0) have.set(recordKey(r), n - 1)
    return n === 0
  })
  return [...base, ...added]
}

/**
 * Entries for one install. Every change is saved to the local backup first and the call resolves as soon as
 * that save succeeds (time is never lost, and a slow or offline network drive never blocks the caller). The
 * case-folder write then runs in the background, one at a time per case, so a hung drive holds up only its
 * own cases. Records stay pending in the backup until their write succeeds.
 */
export class EntryService {
  /** Per-case queue of background folder writes: writes for one case never overlap. */
  private readonly caseQueues = new Map<string, Promise<void>>()
  private backgroundErrors: unknown[] = []
  private readonly gate: FolderGate

  constructor(private readonly d: EntryServiceDeps) {
    this.gate = d.gate ?? new FolderGate(d.writeTimeoutMs ?? FOLDER_TIMEOUT_MS)
  }

  private get timeoutMs(): number {
    return this.d.writeTimeoutMs ?? FOLDER_TIMEOUT_MS
  }

  /** Queues a background write of the case's records; the returned promise never rejects. */
  private schedule(c: CaseRef): Promise<void> {
    const prev = this.caseQueues.get(c.key) ?? Promise.resolve()
    const tail = prev
      .then(() => this.writeCase(c))
      .catch((e) => {
        this.backgroundErrors.push(e)
        this.d.onBackgroundError?.(e)
      })
    this.caseQueues.set(c.key, tail)
    void tail.then(() => {
      if (this.caseQueues.get(c.key) === tail) this.caseQueues.delete(c.key)
    })
    return tail
  }

  /**
   * Resolves when every background folder write has finished (for tests and shutdown). Rejects with the
   * first unexpected background error since the last call.
   */
  async whenIdle(): Promise<void> {
    while (this.caseQueues.size > 0) await Promise.all([...this.caseQueues.values()])
    const [first] = this.backgroundErrors.splice(0)
    if (first !== undefined) throw first
  }

  private get actor() {
    return { name: this.d.profile.name, initials: this.d.profile.initials }
  }

  async create(c: CaseRef, v: EntryValues): Promise<Entry> {
    const values = this.check(v)
    const at = toLocalIso(this.d.now())
    const rec: LogRecord = { kind: 'create', entryId: randomUUID(), at, by: this.actor, timekeeper: this.actor, values }
    await this.commit(c, rec)
    return resolveEntries([{ installId: this.d.profile.installId, records: [rec] }])[0]
  }

  /** `initial`: this is the description typed when the timer stopped, part of creating the entry. */
  async update(c: CaseRef, id: string, v: EntryValues, opts: { initial?: boolean } = {}): Promise<void> {
    const values = this.check(v)
    await this.assertCanEdit(c, id)
    const rec: LogRecord = { kind: 'update', entryId: id, at: toLocalIso(this.d.now()), by: this.actor, values }
    await this.commit(c, opts.initial ? { ...rec, initial: true } : rec)
  }

  async remove(c: CaseRef, id: string): Promise<void> {
    await this.assertCanEdit(c, id)
    await this.commit(c, { kind: 'delete', entryId: id, at: toLocalIso(this.d.now()), by: this.actor })
  }

  async list(c: CaseRef): Promise<{ entries: Entry[]; fromBackupOnly: boolean }> {
    const { files, fromBackupOnly } = await this.load(c)
    return { entries: resolveEntries(files), fromBackupOnly }
  }

  async history(c: CaseRef, id: string): Promise<LogRecord[]> {
    return entryHistory((await this.load(c)).files, id)
  }

  /**
   * Writes every pending record to its case folder, and restores this install's log in any reachable case
   * where it went missing or is short. Waits at most the folder timeout (a hung drive's writes carry on in
   * the background, its records still pending). Returns how many records remain pending.
   */
  async flushPending(): Promise<number> {
    await this.d.backup.settled() // include changes whose backup save is still in flight
    const cases = new Map<string, string>()
    for (const p of this.d.backup.pending()) cases.set(p.caseKey, p.caseName)
    for (const key of this.d.backup.caseKeys()) if (!cases.has(key)) cases.set(key, basename(key))
    const writes = [...cases].map(([key, name]) => this.schedule({ key, name, locationPath: dirname(key) }))
    await withTimeout(Promise.all(writes), this.timeoutMs).catch(() => undefined)
    return this.d.backup.pending().length
  }

  private check(v: EntryValues): EntryValues {
    const err = validateValues(v)
    if (err) throw new ValidationError(err)
    return { start: v.start, end: v.end, description: v.description }
  }

  private async assertCanEdit(c: CaseRef, id: string): Promise<void> {
    const { files } = await this.load(c)
    const entry = resolveEntries(files).find((e) => e.id === id)
    if (!entry) throw new EntryNotFoundError(id)
    if (!canEdit(this.actor, entry, this.d.getOffice())) throw new NotAllowedError()
  }

  /** Backup first (time is never lost); the case folder is written in the background. */
  private async commit(c: CaseRef, rec: LogRecord): Promise<void> {
    await this.d.backup.add(c, rec)
    void this.schedule(c)
  }

  /** Folder must exist; a missing/moved case folder is never recreated. */
  private async requireFolder(c: CaseRef): Promise<void> {
    const st = await fs.stat(c.key)
    if (!st.isDirectory()) throw Object.assign(new Error('Not a directory'), { code: 'ENOTDIR' })
  }

  /**
   * Brings this install's log in the case folder up to date with the backup: appends the pending records and
   * restores any synced record the log lacks (the log or `.timeledger/` was deleted, or a sync tool rolled the
   * file back). A corrupt log is first copied aside, then rebuilt from the backup. Records already in the log
   * are kept even if the backup lacks them. The write is atomic, so a failure leaves the old file in place.
   * Runs on the case's queue only. Filesystem errors leave records pending; other errors propagate.
   */
  private async writeCase(c: CaseRef): Promise<void> {
    const all = this.d.backup.recordsFor(c.key)
    if (all.length === 0) return
    try {
      // Marking the records synced and announcing the change happen inside the gated step, so a write the
      // gate gave up waiting for still completes its bookkeeping when the drive finally answers.
      await this.gate.run(c.locationPath, async () => {
        const wrote = await this.writeLog(c, all)
        try {
          await this.d.backup.markSynced(c.key, all)
        } catch (e) {
          if (!isFsError(e)) throw e
        }
        if (wrote) this.d.onCaseChanged(c)
      })
    } catch (e) {
      if (!isFsError(e)) throw e // a folder that failed or didn't answer leaves the records pending
    }
  }

  /** The case-folder part of writeCase (runs inside the gate). Returns whether the log was written. */
  private async writeLog(c: CaseRef, all: LogRecord[]): Promise<boolean> {
    await this.requireFolder(c)
    const path = join(logDir(c.key), logFileName(this.d.profile))
    const cur = await readJson<LogFile>(path)
    const parsed = cur.ok ? parseLogFile(cur.value) : null
    if ((cur.ok && !parsed) || (!cur.ok && cur.reason === 'corrupt')) await this.copyAside(path)
    const base = parsed?.records ?? []
    const next = union(base, all)
    if (next.length === base.length) return false
    await ensureLogDir(c.key)
    const file: LogFile = { version: 1, installId: this.d.profile.installId, owner: this.actor, records: next }
    await writeJsonAtomic(path, file)
    return true
  }

  /** Keeps a copy of an unreadable own log next to it before it is rebuilt, so nothing in it is lost. */
  private async copyAside(path: string): Promise<void> {
    const ts = this.d.now().toISOString().replace(/[:.]/g, '-')
    await fs.copyFile(path, path.replace(/\.json$/, `.corrupt-${ts}.json`))
  }

  /** Case logs (plus this install's still-pending records), or the backup alone when unreachable. */
  private async load(c: CaseRef): Promise<{ files: LogFiles; fromBackupOnly: boolean }> {
    const own = this.d.profile.installId
    let files: LogFiles
    let fromBackupOnly = false
    let ownCorrupt = false
    try {
      const r = await this.gate.run(c.locationPath, async () => {
        await this.requireFolder(c)
        return readCaseLogs(c.key)
      })
      files = r.files
      ownCorrupt = r.corrupt.includes(logFileName(this.d.profile))
    } catch (e) {
      if (!isFsError(e)) throw e
      files = []
      fromBackupOnly = true
    }
    const mine = fromBackupOnly || ownCorrupt ? undefined : files.find((f) => f.installId === own)
    // This install's records: its log plus anything in the backup the log lacks (pending, or a log that went
    // missing or is short), so nothing this install recorded ever disappears from view.
    const merged = union(mine?.records ?? [], this.d.backup.recordsFor(c.key))
    return {
      files: [...files.filter((f) => f.installId !== own), { installId: own, records: merged }],
      fromBackupOnly
    }
  }
}
