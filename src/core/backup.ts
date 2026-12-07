import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { CaseRef, Profile } from './types'
import type { LogRecord } from './changeLog'
import { readCaseLogs, recordKey } from './changeLog'
import { runDirect, type FolderRunner } from './folderGate'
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

  /**
   * Serialized change: `next` builds the new item list from the last saved one; memory is updated only once
   * that list is on disk, so a failed save changes nothing (and concurrent changes never overwrite each other).
   */
  private change(next: (items: Item[]) => Item[] | null): Promise<void> {
    const run = this.queue.then(async () => {
      const items = next(this.items)
      if (!items) return
      await writeJsonAtomic(this.path, { items } satisfies BackupFile)
      this.items = items
    })
    this.queue = run.catch(() => undefined)
    return run
  }

  /** Resolves once every save started so far has finished (successfully or not). */
  settled(): Promise<void> {
    return this.queue
  }

  /**
   * Every call adds a record, even one identical to an earlier one: the same change made twice within one
   * second (B, then C, then B again) is two real changes, and dropping the repeat would leave the entry on C.
   */
  add(c: CaseRef, rec: LogRecord): Promise<void> {
    return this.change((items) => [...items, { caseKey: c.key, caseName: c.name, record: rec, synced: false }])
  }

  /**
   * `records` were written to the case folder (as recordsFor returned them, oldest first). Each one accounts
   * for one stored copy, the earliest, so a repeat of a record added after the write began stays pending.
   */
  markSynced(caseKey: string, records: LogRecord[]): Promise<void> {
    return this.change((items) => {
      const left = new Map<string, number>()
      for (const r of records) left.set(recordKey(r), (left.get(recordKey(r)) ?? 0) + 1)
      let changed = false
      const out = items.map((i) => {
        if (i.caseKey !== caseKey) return i
        const k = recordKey(i.record)
        const n = left.get(k) ?? 0
        if (n === 0) return i
        left.set(k, n - 1)
        if (i.synced) return i
        changed = true
        return { ...i, synced: true }
      })
      return changed ? out : null
    })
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

  relink(oldKey: string, newKey: string, newName: string): Promise<void> {
    return this.change((items) =>
      items.map((i) => (i.caseKey === oldKey ? { ...i, caseKey: newKey, caseName: newName } : i))
    )
  }
}

/**
 * For backup case keys not among the scanned cases, find a scanned case whose folder holds
 * this install's log file with an entryId the backup also has for the old key (folder renamed/moved).
 */
export async function findMovedCases(
  backup: LocalBackup,
  scanned: CaseRef[],
  profile: Profile,
  run: FolderRunner = runDirect
): Promise<{ oldKey: string; to: CaseRef }[]> {
  const scannedKeys = new Set(scanned.map((c) => c.key))
  const missing = backup.caseKeys().filter((k) => !scannedKeys.has(k))
  if (missing.length === 0) return []
  const ownIdsByCase = new Map<string, Set<string>>()
  for (const c of scanned) {
    try {
      const { files } = await run(c.locationPath, () => readCaseLogs(c.key))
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
