import { describe, it, expect, afterEach } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AppController } from '../../src/main/controller'
import { canHang, makeHungFile, release, within } from '../hungFolder'

const MIN = 60_000
let root: string
let ctl: AppController | null = null
let hungFile: string | null = null

afterEach(async () => {
  if (hungFile) await release(hungFile)
  hungFile = null
  if (ctl) {
    await within(ctl.settle(), 5000)
    ctl.dispose()
  }
  ctl = null
  await fs.rm(root, { recursive: true, force: true })
})

describe.skipIf(!canHang)('a case location on a drive that stops answering', () => {
  it('rescans finish, screens fall back to the local backup, and the timer never freezes', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'hungctl-'))
    const share = join(root, 'Share'), local = join(root, 'Local')
    const smith = join(share, 'Smith'), adams = join(share, 'Adams'), jones = join(local, 'Jones')
    for (const d of [smith, adams, jones]) await fs.mkdir(d, { recursive: true })
    let clock = new Date(2026, 11, 7, 9, 0, 0).getTime()
    let pick: string | null = null
    ctl = await AppController.create({
      userDataDir: join(root, 'ud'),
      now: () => new Date(clock),
      pickFolder: async () => pick,
      pickOfficeFile: async () => null,
      pickSavePath: async () => null,
      trash: async (p) => fs.rm(p, { force: true }),
      setLoginItem: () => {},
      log: () => {},
      folderTimeoutMs: 100
    })
    await ctl.init()
    await ctl.setupProfile('Ann Attorney', 'AA')
    pick = share
    await ctl.addLocation()
    pick = local
    await ctl.addLocation()
    await ctl.settle()

    // The share stops answering: reading Smith's time records now blocks forever.
    await fs.mkdir(join(smith, '.timeledger'), { recursive: true })
    hungFile = join(smith, '.timeledger', 'log-BB-other.json')
    makeHungFile(hungFile)

    for (let i = 0; i < 3; i++) expect(await within(ctl.refresh(), 3000)).toBe('done')
    for (let i = 0; i < 6; i++) {
      let r: Awaited<ReturnType<AppController['listEntries']>> | null = null
      expect(await within(ctl.listEntries(smith).then((x) => (r = x)), 2000)).toBe('done')
      expect(r!.fromBackupOnly).toBe(true)
    }
    expect(await within(ctl.myTime({ from: '2026-12-01', to: '2026-12-31', timekeeper: 'AA' }), 3000)).toBe('done')
    // Its cases stay in the list (from the last scan) so timers can still be started on them.
    expect((await ctl.getState()).cases.map((c) => c.name).sort()).toEqual(['Adams', 'Jones', 'Smith'])
    const warnings = (await ctl.getState()).warnings
    expect(warnings.some((w) => w.includes(share) && /not responding/.test(w))).toBe(true)
    expect(warnings.some((w) => w.includes(local) && /not responding/.test(w))).toBe(false)
    // Changing office settings while their folder isn't answering says the change may still land later.
    await expect(ctl.updateBilling({ incrementMinutes: 15, rounding: 'up', minimumMinutes: null }))
      .rejects.toThrow(/isn't responding.*may still be saved/i)

    // Timer actions keep working, on the hung share and on the healthy folder alike.
    for (const c of [adams, jones]) {
      expect(await within(ctl.startTimer(c), 2000)).toBe('done')
      clock += 5 * MIN
      expect(await within(ctl.stopTimer(), 2000)).toBe('done')
    }
    const j = await ctl.listEntries(jones)
    expect(j.fromBackupOnly).toBe(false)
    expect(j.entries).toHaveLength(1)
    const a = await ctl.listEntries(adams)
    expect(a.entries).toHaveLength(1) // saved locally, written to the share once it answers again

    // The share answers again: the waiting time is written there and the warning goes away.
    await release(hungFile)
    hungFile = null
    await new Promise((r) => setTimeout(r, 300))
    await ctl.settle()
    expect((await ctl.getState()).warnings.some((w) => /not responding/.test(w))).toBe(false)
    const logs = (await fs.readdir(join(adams, '.timeledger'))).filter((n) => n.startsWith('log-AA-'))
    expect(logs).toHaveLength(1)
    expect((await ctl.getState()).pendingCount).toBe(0)
  }, 30_000)

  it('starting up while a share is already hung still lists the cases this computer has time for there', async () => {
    root = await fs.mkdtemp(join(tmpdir(), 'hungstart-'))
    const share = join(root, 'Share')
    const adams = join(share, 'Adams')
    await fs.mkdir(adams, { recursive: true })
    await fs.mkdir(join(share, 'Smith'))
    let clock = new Date(2026, 11, 7, 9, 0, 0).getTime()
    const boot = async () => {
      const c = await AppController.create({
        userDataDir: join(root, 'ud'), now: () => new Date(clock), pickFolder: async () => share,
        pickOfficeFile: async () => null, pickSavePath: async () => null, trash: async () => {},
        setLoginItem: () => {}, log: () => {}, folderTimeoutMs: 100
      })
      await within(c.init(), 3000)
      return c
    }
    ctl = await boot()
    await ctl.setupProfile('Ann Attorney', 'AA')
    await ctl.addLocation()
    await ctl.startTimer(adams)
    clock += 5 * MIN
    await ctl.stopTimer()
    await ctl.settle()
    ctl.dispose()

    // Next morning the share hangs: even its office settings file can't be opened.
    hungFile = join(share, '.timeledger-office.json')
    await fs.rm(hungFile)
    makeHungFile(hungFile)
    ctl = await boot()
    const s = await ctl.getState()
    expect(s.cases.find((c) => c.key === adams)).toMatchObject({ available: true })
    expect(s.warnings.some((w) => /not responding/.test(w))).toBe(true)
    expect(await within(ctl.startTimer(adams), 2000)).toBe('done')
    clock += 5 * MIN
    expect(await within(ctl.stopTimer(), 2000)).toBe('done')
    expect((await ctl.listEntries(adams)).entries).toHaveLength(2)
  }, 30_000)
})
