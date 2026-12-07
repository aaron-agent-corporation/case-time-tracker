import { promises as fs } from 'node:fs'
import path from 'node:path'
import { readJson, writeJsonAtomic } from './jsonFile'
import type { Actor, BillingRule, OfficeSettings } from './types'
import { runDirect, type FolderRunner } from './folderGate'

export const OFFICE_FILE = '.timeledger-office.json'
export const DEFAULT_BILLING: BillingRule = { incrementMinutes: 6, rounding: 'up', minimumMinutes: null }

export class InitialsTakenError extends Error {
  constructor(initials: string, existing: Actor) {
    super(`Initials ${initials} are already used by ${existing.name}`)
    this.name = 'InitialsTakenError'
  }
}

export class NotReviewerError extends Error {
  constructor(initials: string) {
    super(`${initials} is not a reviewer`)
    this.name = 'NotReviewerError'
  }
}

const upper = (s: string) => s.trim().toUpperCase()
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const normActor = (a: Actor): Actor => ({ name: a.name.trim(), initials: upper(a.initials) })

/**
 * The first location holding the office file. Null only when every location was checked and none has one;
 * if a location couldn't be checked (not responding, no permission), throws rather than answer "none", so a
 * second office file is never created next to one that is only out of reach.
 */
export async function findOfficeFile(locationPaths: string[], run: FolderRunner = runDirect): Promise<string | null> {
  const unchecked: string[] = []
  for (const loc of locationPaths) {
    const file = path.join(loc, OFFICE_FILE)
    try {
      await run(loc, () => fs.access(file))
      return file
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') unchecked.push(loc)
    }
  }
  if (unchecked.length > 0) {
    throw new Error(`Couldn't check ${unchecked.join(', ')} for an office settings file. It will be tried again shortly.`)
  }
  return null
}

export async function createOffice(
  locationPath: string,
  creator: Actor
): Promise<{ path: string; office: OfficeSettings }> {
  const me = normActor(creator)
  const office: OfficeSettings = {
    version: 1,
    billing: { ...DEFAULT_BILLING },
    reviewers: [me.initials],
    timekeepers: [me]
  }
  const file = path.join(locationPath, OFFICE_FILE)
  await writeJsonAtomic(file, office)
  return { path: file, office }
}

// Strict read: any failure throws. Never substitutes defaults for an unreadable file.
async function readStrict(file: string): Promise<OfficeSettings> {
  const res = await readJson<OfficeSettings>(file)
  if (!res.ok) throw new Error(`Office settings file is ${res.reason}: ${file}`)
  return res.value
}

export async function joinOffice(file: string, me: Actor): Promise<OfficeSettings> {
  const who = normActor(me)
  const office = await readStrict(file)
  const existing = office.timekeepers.find((t) => upper(t.initials) === who.initials)
  if (existing) {
    if (sameName(existing.name, who.name)) return office
    throw new InitialsTakenError(who.initials, existing)
  }
  const next: OfficeSettings = { ...office, timekeepers: [...office.timekeepers, who] }
  await writeJsonAtomic(file, next)
  return next
}

export async function readOffice(
  file: string,
  cache: OfficeSettings | null
): Promise<{ office: OfficeSettings; stale: boolean }> {
  try {
    return { office: await readStrict(file), stale: false }
  } catch (err) {
    if (cache) return { office: cache, stale: true }
    throw err
  }
}

export async function updateOffice(
  file: string,
  actor: Actor,
  change: (o: OfficeSettings) => OfficeSettings
): Promise<OfficeSettings> {
  const fresh = await readStrict(file)
  const initials = upper(actor.initials)
  if (!fresh.reviewers.some((r) => upper(r) === initials)) throw new NotReviewerError(initials)
  const next = change(fresh)
  await writeJsonAtomic(file, next)
  return next
}

/**
 * A timekeeper with no entries yet changes their name or initials. A name-only change updates their own
 * record; new initials are added (the old record is left alone, since another install of the same person may
 * still use it) and inherit reviewer rights. Initials held by someone else are refused.
 */
export async function changeTimekeeper(file: string, prev: Actor, next: Actor): Promise<OfficeSettings> {
  const was = normActor(prev)
  const who = normActor(next)
  const office = await readStrict(file)
  const isPrev = (t: Actor) => upper(t.initials) === was.initials && sameName(t.name, was.name)
  const holder = office.timekeepers.find((t) => upper(t.initials) === who.initials)
  if (holder && !isPrev(holder) && !sameName(holder.name, who.name)) throw new InitialsTakenError(who.initials, holder)
  let timekeepers = office.timekeepers
  if (who.initials === was.initials) timekeepers = timekeepers.map((t) => (isPrev(t) ? who : t))
  else if (!holder) timekeepers = [...timekeepers, who]
  const reviewer = (i: string) => office.reviewers.some((r) => upper(r) === i)
  const reviewers = reviewer(was.initials) && !reviewer(who.initials) ? [...office.reviewers, who.initials] : office.reviewers
  const next2: OfficeSettings = { ...office, timekeepers, reviewers }
  await writeJsonAtomic(file, next2)
  return next2
}
