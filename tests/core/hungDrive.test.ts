import { describe, it, expect, afterEach } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { LocalBackup } from '../../src/core/backup'
import { EntryService } from '../../src/core/entryService'
import { canHang, makeHungFile, release, within } from '../hungFolder'

let root: string
let hungFile: string | null = null
afterEach(async () => {
  if (hungFile) await release(hungFile)
  hungFile = null
  await fs.rm(root, { recursive: true, force: true })
})

describe.skipIf(!canHang)('a case folder on a drive that stops answering', () => {
  it('never uses up the I/O threads: saving time on another folder still works after many tries', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'hung-'))
    const L1 = join(root, 'Share'), L2 = join(root, 'Local')
    const hung = join(L1, 'Hung'), ok = join(L2, 'Ok')
    await fs.mkdir(join(hung, '.timeledger'), { recursive: true })
    await fs.mkdir(ok, { recursive: true })
    hungFile = join(hung, '.timeledger', 'log-BB-other.json')
    makeHungFile(hungFile)

    const backup = await LocalBackup.load(join(root, 'ud'))
    const office = { version: 1 as const, billing: { incrementMinutes: 6, rounding: 'up' as const, minimumMinutes: null }, reviewers: [], timekeepers: [] }
    const svc = new EntryService({
      profile: { name: 'Ann', initials: 'AA', installId: 'i1' }, backup, getOffice: () => office,
      onCaseChanged: () => {}, now: () => new Date(), writeTimeoutMs: 50
    })
    const H = { key: hung, name: 'Hung', locationPath: L1 }
    const O = { key: ok, name: 'Ok', locationPath: L2 }
    const v = { start: '2026-12-01T09:00:00-05:00', end: '2026-12-01T10:00:00-05:00', description: 'x' }

    // Six tries at the hung folder (more than Node's 4 I/O threads), each falling back to the local backup.
    for (let i = 0; i < 6; i++) {
      let r: Awaited<ReturnType<typeof svc.list>> | null = null
      expect(await within(svc.list(H).then((x) => (r = x)), 1000)).toBe('done')
      expect(r!.fromBackupOnly).toBe(true)
    }
    // Recording time on the hung folder is saved locally and doesn't wait for the drive.
    expect(await within(svc.create(H, v), 1000)).toBe('done')
    // A healthy folder elsewhere still saves and reads normally.
    expect(await within(svc.create(O, v), 1000)).toBe('done')
    let okList: Awaited<ReturnType<typeof svc.list>> | null = null
    expect(await within(svc.list(O).then((x) => (okList = x)), 1000)).toBe('done')
    expect(okList!.fromBackupOnly).toBe(false)
    expect(okList!.entries).toHaveLength(1)
    // The hung folder's record waits in the backup; nothing is lost.
    expect(backup.pending().map((p) => p.caseKey)).toContain(hung)
  }, 15_000)
})
