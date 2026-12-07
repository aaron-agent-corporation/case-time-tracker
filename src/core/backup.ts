import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { CaseRef, Profile } from './types'
import type { LogRecord } from './changeLog'
import { readCaseLogs } from './changeLog'
import { readJson, writeJsonAtomic } from './jsonFile'

interface Item {
  caseKey: string
  caseName: string
  record: LogRecord
  synced: boolean
}

interface BackupFile {
  items: Item[]
}

/** Records have seconds-precision timestamps, so identity is deep equality, not (entryId, kind, at). */
const sameRecord = (a: LogRecord, b: LogRecord) => isDeepStrictEqual(a, b)

export class LocalBackup {
  private queue: Promise<void> = Promise.resolve()

  private constructor(private readonly path: string, private items: Item[]) {}

  static async load(dir: string): Promise<LocalBackup> {
    await fs.mkdir(dir, { recursive: true })
    const path = join(dir, 'backup.json')
    const r = await readJson<BackupFile>(path)
    if (r.ok && Array.isArray(r.value?.items)) return new LocalBackup(path, r.value.items)
    if (!r.ok && r.reason === 'missing') return new LocalBackup(path, [])
    // Corrupt: keep the bad file aside rather than overwrite it, and start empty.
    await fs.rename(path, join(dir, `backup.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}.json`))
    return new LocalBackup(path, [])
  }

  /** Serialize writes so snapshots land in order. */
  private save(): Promise<void> {
    const run = this.queue.then(() => writeJsonAtomic(this.path, { items: this.items } satisfies BackupFile))
    this.queue = run.catch(() => undefined)
    return run
  }

  async add(c: CaseRef, rec: LogRecord): Promise<void> {
    if (this.items.some((i) => i.caseKey === c.key && sameRecord(i.record, rec))) return
    this.items.push({ caseKey: c.key, caseName: c.name, record: rec, synced: false })
    await this.save()
  }

  async markSynced(caseKey: string, records: LogRecord[]): Promise<void> {
    let changed = false
    for (const i of this.items) {
      if (i.caseKey === caseKey && !i.synced && records.some((r) => sameRecord(r, i.record))) {
        i.synced = true
        changed = true
      }
    }
    if (changed) await this.save()
  }

  pending(): { caseKey: string; caseName: string; record: LogRecord }[] {
    return this.items
      .filter((i) => !i.synced)
      .map(({ caseKey, caseName, record }) => ({ caseKey, caseName, record }))
  }

  recordsFor(caseKey: string): LogRecord[] {
    return this.items.filter((i) => i.caseKey === caseKey).map((i) => i.record)
  }

  caseKeys(): string[] {
    return [...new Set(this.items.map((i) => i.caseKey))]
  }

  async relink(oldKey: string, newKey: string, newName: string): Promise<void> {
    for (const i of this.items) {
      if (i.caseKey === oldKey) {
        i.caseKey = newKey
        i.caseName = newName
      }
    }
    await this.save()
  }
}

/**
 * For backup case keys not among the scanned cases, find a scanned case whose folder holds
 * this install's log file with an entryId the backup also has for the old key (folder renamed/moved).
 */
export async function findMovedCases(
  backup: LocalBackup,
  scanned: CaseRef[],
  profile: Profile
): Promise<{ oldKey: string; to: CaseRef }[]> {
  const scannedKeys = new Set(scanned.map((c) => c.key))
  const missing = backup.caseKeys().filter((k) => !scannedKeys.has(k))
  if (missing.length === 0) return []
  const ownIdsByCase = new Map<string, Set<string>>()
  for (const c of scanned) {
    try {
      const { files } = await readCaseLogs(c.key)
      const own = files.find((f) => f.installId === profile.installId)
      if (own && own.records.length) ownIdsByCase.set(c.key, new Set(own.records.map((r) => r.entryId)))
    } catch {
      /* unreadable case: cannot be a match */
    }
  }
  const out: { oldKey: string; to: CaseRef }[] = []
  const claimed = new Set<string>()
  for (const oldKey of missing) {
    const ids = new Set(backup.recordsFor(oldKey).map((r) => r.entryId))
    const to = scanned.find(
      (c) => !claimed.has(c.key) && [...(ownIdsByCase.get(c.key) ?? [])].some((id) => ids.has(id))
    )
    if (to) {
      claimed.add(to.key)
      out.push({ oldKey, to })
    }
  }
  return out
}
