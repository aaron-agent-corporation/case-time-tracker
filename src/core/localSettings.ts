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
  const r = await readJson<Partial<LocalSettings>>(join(dir, FILE_NAME))
  if (!r.ok || typeof r.value !== 'object' || r.value === null) return defaultLocalSettings()
  return { ...defaultLocalSettings(), ...r.value }
}

export function saveLocalSettings(dir: string, s: LocalSettings): Promise<void> {
  return writeJsonAtomic(join(dir, FILE_NAME), s)
}

export function newProfile(name: string, initials: string): Profile {
  return { name: name.trim(), initials: initials.trim().toUpperCase(), installId: randomUUID() }
}
