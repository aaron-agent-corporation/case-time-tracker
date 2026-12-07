import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { writeJsonAtomic } from './jsonFile'
import type { CaseRef, Entry, EntryValues, OfficeSettings, Profile } from './types'
import {
  appendRecords, entryHistory, logFileName, OwnLogCorruptError, readCaseLogs, resolveEntries,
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
const sameRecord = (a: LogRecord, b: LogRecord) => isDeepStrictEqual(a, b)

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

  /** Writes every pending record to its case folder. Returns how many records remain pending. */
  async flushPending(): Promise<number> {
    return this.locked(async () => {
      const cases = new Map<string, string>()
      for (const p of this.d.backup.pending()) cases.set(p.caseKey, p.caseName)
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
   * Writes the case's still-pending records (original order). Must run inside `locked`.
   * Filesystem errors leave the records pending; other errors propagate.
   */
  private async writeCase(c: CaseRef): Promise<void> {
    const recs = this.d.backup.pending().filter((p) => p.caseKey === c.key).map((p) => p.record)
    if (recs.length === 0) return
    try {
      await this.requireFolder(c)
      try {
        await appendRecords(c.key, this.d.profile, recs)
        await this.d.backup.markSynced(c.key, recs)
      } catch (e) {
        if (!(e instanceof OwnLogCorruptError)) throw e
        await this.recover(c, e.path)
      }
    } catch (e) {
      if (isFsError(e)) return
      throw e
    }
    this.d.onCaseChanged(c)
  }

  /**
   * Copy the corrupt own log aside, then atomically replace it with a log rebuilt from the backup.
   * If the rebuild fails the corrupt file is still in place, so nothing is lost and the next write retries.
   */
  private async recover(c: CaseRef, corruptPath: string): Promise<void> {
    const ts = this.d.now().toISOString().replace(/[:.]/g, '-')
    const aside = join(dirname(corruptPath), logFileName(this.d.profile).replace(/\.json$/, `.corrupt-${ts}.json`))
    await fs.copyFile(corruptPath, aside)
    const all = this.d.backup.recordsFor(c.key)
    const file: LogFile = {
      version: 1,
      installId: this.d.profile.installId,
      owner: this.actor,
      records: all
    }
    await writeJsonAtomic(corruptPath, file)
    await this.d.backup.markSynced(c.key, all)
  }

  /** Case logs (plus this install's still-pending records), or the backup alone when unreachable. */
  private async load(c: CaseRef): Promise<{ files: LogFiles; fromBackupOnly: boolean }> {
    const own = this.d.profile.installId
    const pending = this.d.backup.pending().filter((p) => p.caseKey === c.key).map((p) => p.record)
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
    const mine = files.find((f) => f.installId === own)
    const base = fromBackupOnly || ownCorrupt ? this.d.backup.recordsFor(c.key) : [...(mine?.records ?? [])]
    const merged = [...base]
    if (!fromBackupOnly) for (const r of pending) if (!merged.some((m) => sameRecord(m, r))) merged.push(r)
    return {
      files: [...files.filter((f) => f.installId !== own), { installId: own, records: merged }],
      fromBackupOnly
    }
  }
}
