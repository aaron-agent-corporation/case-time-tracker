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
}

const isFsError = (e: unknown) => typeof (e as { code?: unknown })?.code === 'string'

/** `base` plus every record of `extra` not already in it (deep equality), keeping order. */
function union(base: LogRecord[], extra: LogRecord[]): LogRecord[] {
  const have = new Set(base.map(recordKey))
  return [...base, ...extra.filter((r) => !have.has(recordKey(r)))]
}

export class EntryService {
  private chain: Promise<void> = Promise.resolve()

  constructor(private readonly d: EntryServiceDeps) {}

  /** Service-wide queue: case-log writes and recovery never overlap. */
  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn)
    this.chain = run.then(() => undefined, () => undefined)
    return run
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

  async update(c: CaseRef, id: string, v: EntryValues): Promise<void> {
    const values = this.check(v)
    await this.assertCanEdit(c, id)
    await this.commit(c, { kind: 'update', entryId: id, at: toLocalIso(this.d.now()), by: this.actor, values })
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
   * where it went missing or is short. Returns how many records remain pending.
   */
  async flushPending(): Promise<number> {
    return this.locked(async () => {
      const cases = new Map<string, string>()
      for (const p of this.d.backup.pending()) cases.set(p.caseKey, p.caseName)
      for (const key of this.d.backup.caseKeys()) if (!cases.has(key)) cases.set(key, basename(key))
      for (const [key, name] of cases) await this.writeCase({ key, name, locationPath: dirname(key) })
      return this.d.backup.pending().length
    })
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

  /** Backup first (time is never lost), then try the case folder. */
  private async commit(c: CaseRef, rec: LogRecord): Promise<void> {
    await this.d.backup.add(c, rec)
    await this.locked(() => this.writeCase(c))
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
   * Must run inside `locked`. Filesystem errors leave records pending; other errors propagate.
   */
  private async writeCase(c: CaseRef): Promise<void> {
    const all = this.d.backup.recordsFor(c.key)
    if (all.length === 0) return
    let wrote = false
    try {
      await this.requireFolder(c)
      const path = join(logDir(c.key), logFileName(this.d.profile))
      const cur = await readJson<LogFile>(path)
      const parsed = cur.ok ? parseLogFile(cur.value) : null
      if ((cur.ok && !parsed) || (!cur.ok && cur.reason === 'corrupt')) await this.copyAside(path)
      const base = parsed?.records ?? []
      const next = union(base, all)
      if (next.length > base.length) {
        await ensureLogDir(c.key)
        const file: LogFile = { version: 1, installId: this.d.profile.installId, owner: this.actor, records: next }
        await writeJsonAtomic(path, file)
        wrote = true
      }
      await this.d.backup.markSynced(c.key, all)
    } catch (e) {
      if (!isFsError(e)) throw e
    }
    if (wrote) this.d.onCaseChanged(c)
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
      await this.requireFolder(c)
      const r = await readCaseLogs(c.key)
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
