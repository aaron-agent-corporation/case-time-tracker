import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadLocalSettings, newProfile, saveLocalSettings } from '../../src/core/localSettings'

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'localsettings-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('localSettings', () => {
  it('returns defaults for an empty dir', async () => {
    const s = await loadLocalSettings(dir)
    expect(s.longRunningMinutes).toBe(180)
    expect(s.idleMinutes).toBe(15)
    expect(s.locations).toEqual([])
    expect(s.profile).toBeNull()
  })

  it('round-trips saved settings', async () => {
    const s = await loadLocalSettings(dir)
    s.profile = newProfile('Aaron', 'aw')
    s.locations = [{ path: '/cases', excluded: ['Archive'] }]
    await saveLocalSettings(dir, s)
    expect(await loadLocalSettings(dir)).toEqual(s)
  })

  it('moves a corrupt file aside, returns defaults and flags recovery', async () => {
    await fs.writeFile(path.join(dir, 'local-settings.json'), '{oops')
    const s = await loadLocalSettings(dir)
    expect(s.idleMinutes).toBe(15)
    expect(s.locations).toEqual([])
    expect(s.recoveredFromCorrupt).toBeDefined()
    expect(path.dirname(s.recoveredFromCorrupt!)).toBe(dir)
    expect(path.basename(s.recoveredFromCorrupt!)).toMatch(/^local-settings\.corrupt-.+\.json$/)
    expect(await fs.readFile(s.recoveredFromCorrupt!, 'utf8')).toBe('{oops')
    await expect(fs.access(path.join(dir, 'local-settings.json'))).rejects.toThrow()
  })

  it('does not persist recoveredFromCorrupt', async () => {
    await fs.writeFile(path.join(dir, 'local-settings.json'), '{oops')
    const s = await loadLocalSettings(dir)
    await saveLocalSettings(dir, s)
    const again = await loadLocalSettings(dir)
    expect(again.recoveredFromCorrupt).toBeUndefined()
    expect(await fs.readFile(path.join(dir, 'local-settings.json'), 'utf8')).not.toContain('recoveredFromCorrupt')
  })

  it('newProfile uppercases and trims initials and makes a uuid', () => {
    const p = newProfile('Aaron', ' aw ')
    expect(p.initials).toBe('AW')
    expect(p.installId).toHaveLength(36)
  })
})
