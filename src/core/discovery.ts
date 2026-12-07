import { promises as fs } from 'node:fs'
import type { Dirent } from 'node:fs'
import path from 'node:path'
import type { Location } from './localSettings'
import type { CaseRef } from './types'

export interface ScanResult {
  cases: CaseRef[] // included, sorted by name
  folders: { locationPath: string; name: string; excluded: boolean }[] // for the Settings checkboxes
  unavailableLocations: string[]
}

const compareNames = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })

async function isDirectory(parent: string, entry: Dirent): Promise<boolean> {
  if (entry.isDirectory()) return true
  if (!entry.isSymbolicLink()) return false
  try {
    return (await fs.stat(path.join(parent, entry.name))).isDirectory()
  } catch {
    return false
  }
}

export async function scanLocations(locations: Location[]): Promise<ScanResult> {
  const result: ScanResult = { cases: [], folders: [], unavailableLocations: [] }
  for (const loc of locations) {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(loc.path, { withFileTypes: true })
    } catch {
      result.unavailableLocations.push(loc.path)
      continue
    }
    const names: string[] = []
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      if (await isDirectory(loc.path, e)) names.push(e.name)
    }
    names.sort(compareNames)
    for (const name of names) {
      const excluded = loc.excluded.includes(name)
      result.folders.push({ locationPath: loc.path, name, excluded })
      if (!excluded) {
        result.cases.push({
          key: path.resolve(loc.path, name),
          name,
          locationPath: loc.path,
        })
      }
    }
  }
  result.cases.sort((a, b) => compareNames(a.name, b.name))
  return result
}

function locationSuffix(locationPath: string): string {
  // Split on both separators so Windows paths work on any platform.
  return locationPath.split(/[\\/]+/).filter(Boolean).slice(-2).join('/')
}

export function displayNames(cases: CaseRef[]): Map<string, string> {
  const counts = new Map<string, number>()
  for (const c of cases) {
    const k = c.name.toLowerCase()
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  const out = new Map<string, string>()
  for (const c of cases) {
    const collides = (counts.get(c.name.toLowerCase()) ?? 0) > 1
    out.set(c.key, collides ? `${c.name} (${locationSuffix(c.locationPath)})` : c.name)
  }
  return out
}
