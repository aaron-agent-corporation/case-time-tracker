import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { displayNames, scanLocations } from '../../src/core/discovery'
import type { CaseRef } from '../../src/core/types'

let root: string
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'discovery-'))
})
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function mk(...parts: string[]): Promise<string> {
  const p = path.join(root, ...parts)
  await fs.mkdir(p, { recursive: true })
  return p
}

describe('scanLocations', () => {
  it('lists only immediate subdirectories, ignoring files and dot-names', async () => {
    const loc = await mk('Clients')
    await mk('Clients', 'Smith')
    await mk('Clients', 'Jones')
    await mk('Clients', '.hidden')
    await mk('Clients', 'Smith', 'nested')
    await fs.writeFile(path.join(loc, 'notes.txt'), 'x')
    const r = await scanLocations([{ path: loc, excluded: [] }])
    expect(r.cases.map((c) => c.name)).toEqual(['Jones', 'Smith'])
    expect(r.cases[0]).toEqual({
      key: path.resolve(loc, 'Jones'),
      name: 'Jones',
      locationPath: loc,
    })
    expect(r.unavailableLocations).toEqual([])
  })

  it('lists excluded folders in folders but not in cases; new folders are included', async () => {
    const loc = await mk('Clients')
    await mk('Clients', 'Smith')
    await mk('Clients', 'Old')
    await mk('Clients', 'Brand New')
    const r = await scanLocations([{ path: loc, excluded: ['Old'] }])
    expect(r.cases.map((c) => c.name)).toEqual(['Brand New', 'Smith'])
    expect(r.folders).toEqual([
      { locationPath: loc, name: 'Brand New', excluded: false },
      { locationPath: loc, name: 'Old', excluded: true },
      { locationPath: loc, name: 'Smith', excluded: false },
    ])
  })

  it('sorts naturally and case-insensitively', async () => {
    const loc = await mk('L')
    for (const n of ['case 10', 'Case 2', 'alpha']) await mk('L', n)
    const r = await scanLocations([{ path: loc, excluded: [] }])
    expect(r.cases.map((c) => c.name)).toEqual(['alpha', 'Case 2', 'case 10'])
  })

  it('reports a missing location as unavailable and keeps scanning', async () => {
    const good = await mk('Good')
    await mk('Good', 'Smith')
    const missing = path.join(root, 'nope')
    const r = await scanLocations([
      { path: missing, excluded: [] },
      { path: good, excluded: [] },
    ])
    expect(r.unavailableLocations).toEqual([missing])
    expect(r.cases.map((c) => c.name)).toEqual(['Smith'])
  })

  it('reports a location that is a file as unavailable', async () => {
    const f = path.join(root, 'file.txt')
    await fs.writeFile(f, 'x')
    const r = await scanLocations([{ path: f, excluded: [] }])
    expect(r.unavailableLocations).toEqual([f])
    expect(r.cases).toEqual([])
  })

  it('keeps same-named folders in two locations as distinct cases', async () => {
    const a = await mk('Dropbox', 'Clients')
    const b = await mk('Drive', 'Clients')
    await mk('Dropbox', 'Clients', 'Smith')
    await mk('Drive', 'Clients', 'Smith')
    const r = await scanLocations([
      { path: a, excluded: [] },
      { path: b, excluded: [] },
    ])
    expect(r.cases).toHaveLength(2)
    expect(new Set(r.cases.map((c) => c.key)).size).toBe(2)
  })
})

describe('displayNames', () => {
  const ref = (locationPath: string, name: string): CaseRef => ({
    key: `${locationPath}/${name}`,
    name,
    locationPath,
  })

  it('leaves unique names alone', () => {
    const a = ref('/x/Dropbox/Clients', 'Smith')
    const b = ref('/x/Dropbox/Clients', 'Jones')
    const m = displayNames([a, b])
    expect(m.get(a.key)).toBe('Smith')
    expect(m.get(b.key)).toBe('Jones')
  })

  it('adds the last two location segments to colliding names only', () => {
    const a = ref('/x/Dropbox/Clients', 'Smith')
    const b = ref('/y/Drive/Clients', 'smith')
    const c = ref('/y/Drive/Clients', 'Jones')
    const m = displayNames([a, b, c])
    expect(m.get(a.key)).toBe('Smith (Dropbox/Clients)')
    expect(m.get(b.key)).toBe('smith (Drive/Clients)')
    expect(m.get(c.key)).toBe('Jones')
  })

  it('handles Windows separators and trailing slashes', () => {
    const a = ref('C:\\Users\\a\\Dropbox\\Clients\\', 'Smith')
    const b = ref('D:\\Drive\\Clients', 'Smith')
    const m = displayNames([a, b])
    expect(m.get(a.key)).toBe('Smith (Dropbox/Clients)')
    expect(m.get(b.key)).toBe('Smith (Drive/Clients)')
  })
})
