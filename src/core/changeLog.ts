import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { Actor, Entry, EntryValues, Iso, Profile } from './types'
import { readJson, writeJsonAtomic } from './jsonFile'
import { actualSeconds } from './rounding'

export type LogRecord =
  | { kind: 'create'; entryId: string; at: Iso; by: Actor; timekeeper: Actor; values: EntryValues }
  | { kind: 'update'; entryId: string; at: Iso; by: Actor; values: EntryValues }
  | { kind: 'delete'; entryId: string; at: Iso; by: Actor }

export interface LogFile {
  version: 1
  installId: string
  owner: Actor
  records: LogRecord[]
}

export type LogFiles = { installId: string; records: LogRecord[] }[]

export class OwnLogCorruptError extends Error {
  constructor(public readonly path: string) {
    super(`Own change log is corrupt: ${path}`)
    this.name = 'OwnLogCorruptError'
  }
}

export const logFileName = (p: Profile) => `log-${p.initials}-${p.installId}.json`

const logDir = (caseDir: string) => join(caseDir, '.timeledger')

export async function appendRecords(caseDir: string, profile: Profile, recs: LogRecord[]): Promise<void> {
  const dir = logDir(caseDir)
  await fs.mkdir(dir, { recursive: true })
  const path = join(dir, logFileName(profile))
  const existing = await readJson<LogFile>(path)
  let records: LogRecord[] = []
  if (existing.ok) {
    if (!Array.isArray(existing.value?.records)) throw new OwnLogCorruptError(path)
    records = existing.value.records
  } else if (existing.reason === 'corrupt') {
    throw new OwnLogCorruptError(path)
  }
  const file: LogFile = {
    version: 1,
    installId: profile.installId,
    owner: { name: profile.name, initials: profile.initials },
    records: [...records, ...recs]
  }
  await writeJsonAtomic(path, file)
}

export async function readCaseLogs(caseDir: string): Promise<{ files: LogFiles; corrupt: string[] }> {
  const dir = logDir(caseDir)
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { files: [], corrupt: [] }
    throw err
  }
  const files: LogFiles = []
  const corrupt: string[] = []
  for (const name of names.filter((n) => /^log-.+\.json$/.test(n) && !n.includes('.corrupt-')).sort()) {
    const r = await readJson<LogFile>(join(dir, name))
    if (!r.ok) {
      if (r.reason === 'corrupt') corrupt.push(name)
      continue
    }
    const v = r.value
    if (!v || typeof v.installId !== 'string' || !Array.isArray(v.records)) {
      corrupt.push(name)
      continue
    }
    files.push({ installId: v.installId, records: v.records })
  }
  return { files, corrupt }
}

interface Ordered {
  rec: LogRecord
  installId: string
  index: number
}

function ordered(files: LogFiles): Ordered[] {
  const all: Ordered[] = []
  for (const f of files) f.records.forEach((rec, index) => all.push({ rec, installId: f.installId, index }))
  return all.sort(
    (a, b) =>
      Date.parse(a.rec.at) - Date.parse(b.rec.at) ||
      (a.installId < b.installId ? -1 : a.installId > b.installId ? 1 : 0) ||
      a.index - b.index
  )
}

export function resolveEntries(files: LogFiles): Entry[] {
  const entries = new Map<string, Entry>()
  const deleted = new Set<string>()
  for (const { rec } of ordered(files)) {
    if (deleted.has(rec.entryId)) continue
    if (rec.kind === 'create') {
      if (entries.has(rec.entryId)) continue
      entries.set(rec.entryId, {
        id: rec.entryId,
        ...rec.values,
        timekeeper: rec.timekeeper,
        actualSeconds: actualSeconds(rec.values),
        createdAt: rec.at,
        updatedAt: rec.at,
        updatedBy: rec.by
      })
    } else if (rec.kind === 'update') {
      const cur = entries.get(rec.entryId)
      if (!cur) continue
      entries.set(rec.entryId, {
        ...cur,
        ...rec.values,
        actualSeconds: actualSeconds(rec.values),
        updatedAt: rec.at,
        updatedBy: rec.by
      })
    } else {
      entries.delete(rec.entryId)
      deleted.add(rec.entryId)
    }
  }
  return [...entries.values()]
}

export function entryHistory(files: LogFiles, entryId: string): LogRecord[] {
  return ordered(files)
    .filter((o) => o.rec.entryId === entryId)
    .map((o) => o.rec)
}
