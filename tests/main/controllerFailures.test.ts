// Controller behaviour when local or folder writes fail or hang. Separate file: it mocks jsonFile.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AppController } from '../../src/main/controller'
import { toLocalIso } from '../../src/core/time'
import type { Prompt } from '../../src/shared/api'

const io = vi.hoisted(() => ({ failBackup: false }))
vi.mock('../../src/core/jsonFile', async (orig) => {
  const m = await orig<typeof import('../../src/core/jsonFile')>()
  return {
    ...m,
    writeJsonAtomic: async (path: string, data: unknown) => {
      if (io.failBackup && /backup\.json$/.test(path)) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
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
  await ctl.settle()
  ctl.dispose()
  vi.useRealTimers()
  await fs.rm(root, { recursive: true, force: true })
})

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
