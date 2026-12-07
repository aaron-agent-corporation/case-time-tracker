import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { CaseRef, Entry, EntryValues, OfficeSettings, Profile } from './types'
import {
  appendRecords, entryHistory, logFileName, OwnLogCorruptError, readCaseLogs, resolveEntries,
  type LogFiles, type LogRecord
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
const sameRecord = (a: LogRecord, b: LogRecord) => a.entryId === b.entryId && a.kind === b.kind && a.at === b.at

export class EntryService {
  constructor(private readonly d: EntryServiceDeps) {}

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
    const byCase = new Map<string, { name: string; recs: LogRecord[] }>()
    for (const p of this.d.backup.pending()) {
      const g = byCase.get(p.caseKey) ?? { name: p.caseName, recs: [] }
      g.recs.push(p.record)
      byCase.set(p.caseKey, g)
    }
    for (const [key, g] of byCase) {
      await this.write({ key, name: g.name, locationPath: dirname(key) }, g.recs)
    }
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

  /** Backup first (time is never lost), then try the case folder. */
  private async commit(c: CaseRef, rec: LogRecord): Promise<void> {
    await this.d.backup.add(c, rec)
    await this.write(c, [rec])
  }

  /** Folder must exist; a missing/moved case folder is never recreated. */
  private async requireFolder(c: CaseRef): Promise<void> {
    const st = await fs.stat(c.key)
    if (!st.isDirectory()) throw Object.assign(new Error('Not a directory'), { code: 'ENOTDIR' })
  }

  /** Returns true when written. Filesystem errors leave the records pending; other errors propagate. */
  private async write(c: CaseRef, recs: LogRecord[]): Promise<boolean> {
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
      if (isFsError(e)) return false
      throw e
    }
    this.d.onCaseChanged(c)
    return true
  }

  /** Move the corrupt own log aside and rebuild it from the local backup. */
  private async recover(c: CaseRef, corruptPath: string): Promise<void> {
    const ts = this.d.now().toISOString().replace(/[:.]/g, '-')
    const aside = join(dirname(corruptPath), logFileName(this.d.profile).replace(/\.json$/, `.corrupt-${ts}.json`))
    await fs.rename(corruptPath, aside)
    const all = this.d.backup.recordsFor(c.key)
    await appendRecords(c.key, this.d.profile, all)
    await this.d.backup.markSynced(c.key, all)
  }

  /** Case logs (plus this install's still-pending records), or the backup alone when unreachable. */
  private async load(c: CaseRef): Promise<{ files: LogFiles; fromBackupOnly: boolean }> {
    const own = this.d.profile.installId
    const pending = this.d.backup.pending().filter((p) => p.caseKey === c.key).map((p) => p.record)
    let files: LogFiles
    let fromBackupOnly = false
    try {
      await this.requireFolder(c)
      files = (await readCaseLogs(c.key)).files
    } catch (e) {
      if (!isFsError(e)) throw e
      files = []
      fromBackupOnly = true
    }
    const mine = files.find((f) => f.installId === own)
    const base = fromBackupOnly ? this.d.backup.recordsFor(c.key) : [...(mine?.records ?? [])]
    const merged = [...base]
    if (!fromBackupOnly) for (const r of pending) if (!merged.some((m) => sameRecord(m, r))) merged.push(r)
    return {
      files: [...files.filter((f) => f.installId !== own), { installId: own, records: merged }],
      fromBackupOnly
    }
  }
}
