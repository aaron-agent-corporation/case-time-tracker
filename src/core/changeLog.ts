import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import type { Actor, Entry, EntryValues, Iso, Profile } from './types'
import { readJson, writeJsonAtomic } from './jsonFile'
import { actualSeconds } from './rounding'
import { isIso } from './validate'

export type LogRecord =
  | { kind: 'create'; entryId: string; at: Iso; by: Actor; timekeeper: Actor; values: EntryValues }
  /**
   * `initial`: the description typed when the timer stopped. It completes the entry's creation, so it doesn't
   * mark the entry as edited; every other update that changes something does.
   */
  | { kind: 'update'; entryId: string; at: Iso; by: Actor; values: EntryValues; initial?: true }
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

export const logDir = (caseDir: string) => join(caseDir, '.timeledger')

export type RunCommand = (cmd: string, args: string[]) => Promise<unknown>
export interface HideOptions {
  platform?: NodeJS.Platform
  run?: RunCommand
}

const runCommand: RunCommand = (cmd, args) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { windowsHide: true }, (err) => (err ? reject(err) : resolve(undefined)))
  )

/** Windows doesn't treat dot-folders as hidden: mark `.timeledger` hidden there. A failure is logged and ignored. */
export async function hideFolder(dir: string, platform: NodeJS.Platform = process.platform, run: RunCommand = runCommand): Promise<void> {
  if (platform !== 'win32') return
  try {
    await run('attrib', ['+h', dir])
  } catch (err) {
    console.warn(`[timeledger] could not mark ${dir} hidden`, err)
  }
}

/** Creates the case's `.timeledger` folder if needed (hidden on Windows) and returns its path. */
export async function ensureLogDir(caseDir: string, opts: HideOptions = {}): Promise<string> {
  const dir = logDir(caseDir)
  const created = await fs.mkdir(dir, { recursive: true })
  if (created !== undefined) await hideFolder(dir, opts.platform, opts.run)
  return dir
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isActor = (v: unknown): v is Actor => isObject(v) && typeof v.name === 'string' && typeof v.initials === 'string'
const isValues = (v: unknown): v is EntryValues =>
  isObject(v) && isIso(v.start) && isIso(v.end) && typeof v.description === 'string'

/** True when `r` is a well-formed change record (anything else would break resolving the case's entries). */
export function isLogRecord(r: unknown): r is LogRecord {
  if (!isObject(r) || typeof r.entryId !== 'string' || r.entryId === '' || !isIso(r.at) || !isActor(r.by)) return false
  switch (r.kind) {
    case 'create':
      return isActor(r.timekeeper) && isValues(r.values)
    case 'update':
      return isValues(r.values) && (r.initial === undefined || r.initial === true)
    case 'delete':
      return true
    default:
      return false
  }
}

/**
 * A log file's content if it has the expected shape and every record is well formed, else null. A file with
 * any malformed record is treated as corrupt as a whole, like one that doesn't parse.
 */
export function parseLogFile(v: unknown): LogFile | null {
  const f = v as LogFile
  if (!isObject(f) || typeof f.installId !== 'string' || !Array.isArray(f.records)) return null
  if (!f.records.every(isLogRecord)) return null
  return f
}

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical)
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]))
  }
  return v
}
/** Identity of a record for de-duplication (deep equality, independent of key order). */
export const recordKey = (r: LogRecord): string => JSON.stringify(canonical(r))

export async function appendRecords(caseDir: string, profile: Profile, recs: LogRecord[], opts: HideOptions = {}): Promise<void> {
  const dir = await ensureLogDir(caseDir, opts)
  const path = join(dir, logFileName(profile))
  const existing = await readJson<LogFile>(path)
  let records: LogRecord[] = []
  if (existing.ok) {
    const file = parseLogFile(existing.value)
    if (!file) throw new OwnLogCorruptError(path)
    records = file.records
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
    const v = parseLogFile(r.value)
    if (!v) {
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

/**
 * Each entry's records: its create first (the earliest, if a sync tool duplicated it), then its updates and
 * deletes in (at, installId, index) order. Putting the create first means an update whose timestamp sorts
 * before it (another computer's clock is behind, or the same second from an install that sorts first) is
 * still applied. Entries come in the order of their creates; records of an entry with no create come last.
 */
function recordsByEntry(files: LogFiles): LogRecord[][] {
  const creates = new Map<string, LogRecord>()
  const rest = new Map<string, LogRecord[]>()
  for (const { rec } of ordered(files)) {
    if (rec.kind === 'create' && !creates.has(rec.entryId)) creates.set(rec.entryId, rec)
    else rest.set(rec.entryId, [...(rest.get(rec.entryId) ?? []), rec])
  }
  const out: LogRecord[][] = []
  for (const [id, c] of creates) out.push([c, ...(rest.get(id) ?? [])])
  for (const [id, recs] of rest) if (!creates.has(id)) out.push(recs)
  return out
}

const sameInstant = (a: Iso, b: Iso) => Date.parse(a) === Date.parse(b)

export function resolveEntries(files: LogFiles): Entry[] {
  const out: Entry[] = []
  for (const [first, ...later] of recordsByEntry(files)) {
    if (first.kind !== 'create') continue // its create is missing (not synced yet): not shown
    let e: Entry | null = {
      id: first.entryId,
      ...first.values,
      timekeeper: first.timekeeper,
      actualSeconds: actualSeconds(first.values),
      createdAt: first.at,
      updatedAt: first.at,
      updatedBy: first.by
    }
    for (const rec of later) {
      if (rec.kind === 'create') continue // a duplicate
      if (rec.kind === 'delete') {
        e = null
        break
      }
      const timesMoved = !sameInstant(rec.values.start, e.start) || !sameInstant(rec.values.end, e.end)
      const changed = timesMoved || rec.values.description !== e.description
      const edited =
        changed && !rec.initial
          ? { by: rec.by, at: rec.at, originalStart: first.values.start, originalEnd: first.values.end }
          : e.edited
      e = { ...e, ...rec.values, actualSeconds: actualSeconds(rec.values), updatedAt: rec.at, updatedBy: rec.by }
      if (edited) e.edited = edited
    }
    if (e) out.push(e)
  }
  return out
}

/** One entry's records in the order they are applied (its create first). */
export function entryHistory(files: LogFiles, entryId: string): LogRecord[] {
  return recordsByEntry(files).find((recs) => recs[0].entryId === entryId) ?? []
}
