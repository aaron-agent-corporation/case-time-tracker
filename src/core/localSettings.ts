import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { readJson, writeJsonAtomic } from './jsonFile'
import type { OfficeSettings, Profile } from './types'

export interface Location {
  path: string
  excluded: string[] // folder names
}

export interface LocalSettings {
  profile: Profile | null
  locations: Location[]
  officeFilePath: string | null
  officeCache: OfficeSettings | null
  longRunningMinutes: number
  idleMinutes: number
  launchAtLogin: boolean
  /** Set by loadLocalSettings when a corrupt file was moved aside; never persisted. */
  recoveredFromCorrupt?: string
}

const FILE_NAME = 'local-settings.json'

export function defaultLocalSettings(): LocalSettings {
  return {
    profile: null,
    locations: [],
    officeFilePath: null,
    officeCache: null,
    longRunningMinutes: 180,
    idleMinutes: 15,
    launchAtLogin: false
  }
}

export async function loadLocalSettings(dir: string): Promise<LocalSettings> {
  const file = join(dir, FILE_NAME)
  const r = await readJson<Partial<LocalSettings>>(file)
  if (!r.ok && r.reason === 'missing') return defaultLocalSettings()
  if (r.ok && typeof r.value === 'object' && r.value !== null && !Array.isArray(r.value)) {
    return { ...defaultLocalSettings(), ...r.value }
  }
  const aside = join(dir, `local-settings.corrupt-${Date.now()}.json`)
  await fs.rename(file, aside)
  return { ...defaultLocalSettings(), recoveredFromCorrupt: aside }
}

export function saveLocalSettings(dir: string, s: LocalSettings): Promise<void> {
  const { recoveredFromCorrupt: _omit, ...persisted } = s
  return writeJsonAtomic(join(dir, FILE_NAME), persisted)
}

export function newProfile(name: string, initials: string): Profile {
  return { name: name.trim(), initials: initials.trim().toUpperCase(), installId: randomUUID() }
}
