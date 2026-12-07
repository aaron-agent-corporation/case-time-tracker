// Controller behaviour when local or folder writes fail or hang. Separate file: it mocks jsonFile.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AppController } from '../../src/main/controller'
import { toLocalIso } from '../../src/core/time'
import type { Prompt } from '../../src/shared/api'
import { setTimeout as sleep } from 'node:timers/promises'

const io = vi.hoisted(() => ({ failBackup: false, failTimer: false, hang: null as Promise<void> | null }))
vi.mock('../../src/core/jsonFile', async (orig) => {
  const m = await orig<typeof import('../../src/core/jsonFile')>()
  return {
    ...m,
    writeJsonAtomic: async (path: string, data: unknown) => {
      if (io.failBackup && /backup\.json$/.test(path)) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
      if (io.failTimer && /timer\.json$/.test(path)) throw Object.assign(new Error('file locked'), { code: 'EBUSY' })
      if (io.hang && /Smith[\\/]\.timeledger[\\/]log-/.test(path)) await io.hang // a hung network drive
      return m.writeJsonAtomic(path, data)
    }
  }
})

const MIN = 60_000
const T0 = new Date(2026, 11, 7, 12, 0, 0).getTime()
const iso = (ms: number) => toLocalIso(new Date(ms))

let root: string
let ud: string
let loc: string
let S: string
let A: string
let clock: number
let prompts: Prompt[]
let ctl: AppController

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  io.failBackup = false
  io.failTimer = false
  root = await fs.mkdtemp(join(tmpdir(), 'ctlf-'))
  ud = join(root, 'ud')
  loc = join(root, 'Clients')
  S = join(loc, 'Smith')
  A = join(loc, 'Adams')
  await fs.mkdir(S, { recursive: true })
  await fs.mkdir(A, { recursive: true })
  clock = T0
  prompts = []
  ctl = await AppController.create({
    userDataDir: ud,
    now: () => new Date(clock),
    pickFolder: async () => loc,
    pickOfficeFile: async () => null,
    pickSavePath: async () => null,
    trash: async () => undefined,
    setLoginItem: () => undefined
  })
  ctl.onPrompt((p) => prompts.push(p))
  await ctl.init()
  await ctl.setupProfile('Alice Adams', 'AA')
  await ctl.addLocation()
  await ctl.settle()
})

afterEach(async () => {
  io.failBackup = false
  io.failTimer = false
  io.hang = null
  await ctl.settle()
  ctl.dispose()
  vi.useRealTimers()
  await fs.rm(root, { recursive: true, force: true })
})

/** Quits and starts the app again on the same computer (same settings, backup and timer files). */
async function restart(): Promise<void> {
  await ctl.settle()
  ctl.dispose()
  ctl = await AppController.create({
    userDataDir: ud,
    now: () => new Date(clock),
    pickFolder: async () => loc,
    pickOfficeFile: async () => null,
    pickSavePath: async () => null,
    trash: async () => undefined,
    setLoginItem: () => undefined
  })
  ctl.onPrompt((p) => prompts.push(p))
  await ctl.init()
  await ctl.settle()
}

const timerFile = async () => JSON.parse(await fs.readFile(join(ud, 'timer.json'), 'utf8')).running

describe('a finished span is never lost when saving it fails (I1)', () => {
  it('stop: a failed backup write leaves the timer running and reports the error; a retry saves the span', async () => {
    await ctl.startTimer(S)
    clock += 10 * MIN
    io.failBackup = true
    await expect(ctl.stopTimer()).rejects.toThrow('disk full')
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S }, start: iso(T0) })
    expect(await timerFile()).toMatchObject({ caseRef: { key: S }, start: iso(T0) })
    expect(prompts.filter((p) => p.type === 'describe')).toEqual([])
    io.failBackup = false
    await ctl.stopTimer()
    expect((await ctl.getState()).running).toBeNull()
    expect((await ctl.listEntries(S)).entries).toMatchObject([{ start: iso(T0), end: iso(T0 + 10 * MIN) }])
  })

  it('switch: a failed save of the old span keeps the old timer running and does not start the new one', async () => {
    await ctl.startTimer(S)
    clock += 10 * MIN
    io.failBackup = true
    await expect(ctl.startTimer(A)).rejects.toThrow('disk full')
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S }, start: iso(T0) })
    expect(await timerFile()).toMatchObject({ caseRef: { key: S } })
  })

  it('switch: a failed save also leaves an open idle question open (the timer did not change)', async () => {
    await ctl.startTimer(S)
    clock += 20 * MIN
    await ctl.idleTick(16 * 60)
    clock += 10 * MIN
    await ctl.idleTick(3)
    expect((await ctl.getState()).timerPrompts.map((p) => p.type)).toEqual(['idle'])
    io.failBackup = true
    await expect(ctl.startTimer(A)).rejects.toThrow('disk full')
    expect((await ctl.getState()).timerPrompts.map((p) => p.type)).toEqual(['idle'])
    io.failBackup = false
    await ctl.answerIdle('keep')
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S }, start: iso(T0) })
  })

  it('idle stop-at-idle: a failed save leaves the timer running', async () => {
    await ctl.startTimer(S)
    clock += 20 * MIN
    await ctl.idleTick(16 * 60)
    clock += 10 * MIN
    await ctl.idleTick(3)
    io.failBackup = true
    await expect(ctl.answerIdle('stop-at-idle')).rejects.toThrow('disk full')
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S }, start: iso(T0) })
  })
})

describe('time saved before the timer file could be updated is never counted twice', () => {
  it('stop: after a restart the timer is not running again and the time is saved once', async () => {
    await ctl.startTimer(S)
    clock += 10 * MIN
    io.failTimer = true
    await expect(ctl.stopTimer()).rejects.toThrow(/time was saved/)
    expect(await timerFile()).toMatchObject({ caseRef: { key: S }, start: iso(T0) }) // the file still says running
    io.failTimer = false
    clock += 30 * MIN
    await restart()
    expect((await ctl.getState()).running).toBeNull()
    expect(await timerFile()).toBeNull()
    await ctl.stopTimer() // nothing to stop
    expect((await ctl.listEntries(S)).entries).toMatchObject([{ start: iso(T0), end: iso(T0 + 10 * MIN) }])
  })

  it('switch: after a restart neither timer is running, and a note says why', async () => {
    await ctl.startTimer(S)
    clock += 10 * MIN
    io.failTimer = true
    await expect(ctl.startTimer(A)).rejects.toThrow(/time was saved/)
    io.failTimer = false
    await restart()
    const s = await ctl.getState()
    expect(s.running).toBeNull()
    expect(s.warnings.some((w) => w.includes('Smith') && /already been saved/.test(w))).toBe(true)
    expect((await ctl.listEntries(S)).entries).toHaveLength(1)
    expect((await ctl.listEntries(A)).entries).toHaveLength(0)
  })

  it('idle discard: after a restart the time before the idle break is saved once', async () => {
    await ctl.startTimer(S)
    clock += 20 * MIN
    await ctl.idleTick(16 * 60)
    clock += 10 * MIN
    await ctl.idleTick(3)
    io.failTimer = true
    await expect(ctl.answerIdle('discard-idle')).rejects.toThrow(/time was saved/)
    io.failTimer = false
    await restart()
    expect((await ctl.getState()).running).toBeNull()
    expect((await ctl.listEntries(S)).entries).toHaveLength(1)
  })

  it('a timer still running normally is kept across a restart', async () => {
    await ctl.stopTimer()
    await ctl.startTimer(S)
    clock += 10 * MIN
    await restart()
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S }, start: iso(T0) })
    expect((await ctl.getState()).warnings.some((w) => /already been saved/.test(w))).toBe(false)
  })

  it('is still stopped after a restart when clearing the timer file fails again', async () => {
    await ctl.startTimer(S)
    clock += 10 * MIN
    io.failTimer = true
    await expect(ctl.stopTimer()).rejects.toThrow(/time was saved/)
    await restart() // the timer file still can't be written
    expect((await ctl.getState()).running).toBeNull()
    io.failTimer = false
    await restart()
    expect((await ctl.getState()).running).toBeNull()
    expect((await ctl.listEntries(S)).entries).toHaveLength(1)
  })
})

describe('a menu-bar action that fails says so in the window', () => {
  it('a failed Stop shows why, and the message goes once the timer changes', async () => {
    await ctl.startTimer(S)
    clock += 10 * MIN
    io.failBackup = true
    expect(await ctl.fromTray('Stop', () => ctl.stopTimer())).toBe(false)
    const shown = (await ctl.getState()).warnings
    expect(shown.some((w) => /Stop.*menu bar.*didn't work.*disk full/.test(w))).toBe(true)
    expect((await ctl.getState()).running).toMatchObject({ caseRef: { key: S } }) // still running, as the message says
    io.failBackup = false
    expect(await ctl.fromTray('Stop', () => ctl.stopTimer())).toBe(true)
    expect((await ctl.getState()).warnings.some((w) => /menu bar/.test(w))).toBe(false)
  })

  it('the message also goes when the timer is then stopped from the window', async () => {
    await ctl.startTimer(S)
    clock += 10 * MIN
    io.failBackup = true
    await ctl.fromTray('Stop', () => ctl.stopTimer())
    io.failBackup = false
    await ctl.stopTimer()
    expect((await ctl.getState()).warnings.some((w) => /menu bar/.test(w))).toBe(false)
  })
})

describe('a hung network drive never freezes the timer (I5)', () => {
  const within = <T,>(p: Promise<T>) => Promise.race([p.then(() => 'done'), sleep(1000).then(() => 'blocked')])

  it('stop, start and switch resolve while the case folder write hangs; the entry is written once the drive is back', async () => {
    let release!: () => void
    io.hang = new Promise<void>((r) => (release = r))
    await ctl.startTimer(S)
    clock += 10 * MIN
    expect(await within(ctl.stopTimer())).toBe('done')
    expect(prompts.filter((p) => p.type === 'describe')).toHaveLength(1)
    await ctl.startTimer(S)
    clock += 5 * MIN
    expect(await within(ctl.startTimer(A))).toBe('done') // switching saves the Smith span, still hung
    expect((await ctl.getState()).running?.caseRef.key).toBe(A)
    expect((await ctl.getState()).pendingCount).toBe(2)
    release()
    await ctl.settle()
    expect((await ctl.getState()).pendingCount).toBe(0)
    const log = (await fs.readdir(join(S, '.timeledger'))).find((n) => n.startsWith('log-AA-'))!
    expect(JSON.parse(await fs.readFile(join(S, '.timeledger', log), 'utf8')).records).toHaveLength(2)
  })
})

