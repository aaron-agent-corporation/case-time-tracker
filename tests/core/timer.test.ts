import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MIN_SPAN_SECONDS, TimerStore, idleOutcome, needsLongRunningPrompt } from '../../src/core/timer'
import { toLocalIso } from '../../src/core/time'
import type { CaseRef } from '../../src/core/types'

const A: CaseRef = { key: '/cases/A', name: 'A', locationPath: '/cases' }
const B: CaseRef = { key: '/cases/B', name: 'B', locationPath: '/cases' }
const T0 = new Date(2026, 11, 6, 9, 0, 0)
const at = (min: number, sec = 0) => new Date(T0.getTime() + (min * 60 + sec) * 1000)

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'timer-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('TimerStore', () => {
  it('starts not running when no file exists', async () => {
    const s = await TimerStore.load(dir)
    expect(s.running).toBeNull()
    expect(s.recoveredFromCorrupt).toBeUndefined()
  })

  it('start on B while A runs returns A span and B runs', async () => {
    const s = await TimerStore.load(dir)
    expect(await s.start(A, T0)).toBeNull()
    const span = await s.start(B, at(10))
    expect(span).toEqual({ caseRef: A, start: toLocalIso(T0), end: toLocalIso(at(10)) })
    expect(s.running).toEqual({ caseRef: B, start: toLocalIso(at(10)), lastConfirmedAt: toLocalIso(at(10)) })
  })

  it('start on the already-running case is a no-op', async () => {
    const s = await TimerStore.load(dir)
    await s.start(A, T0)
    expect(await s.start(A, at(5))).toBeNull()
    expect(s.running?.start).toBe(toLocalIso(T0))
  })

  it('stop returns the span; stop after 30s returns null but stops', async () => {
    const s = await TimerStore.load(dir)
    await s.start(A, T0)
    expect(await s.stop(at(0, 30))).toBeNull()
    expect(s.running).toBeNull()
    await s.start(A, T0)
    expect(await s.stop(at(0, MIN_SPAN_SECONDS))).toEqual({ caseRef: A, start: toLocalIso(T0), end: toLocalIso(at(1)) })
  })

  it('switching after a short span discards it but switches', async () => {
    const s = await TimerStore.load(dir)
    await s.start(A, T0)
    expect(await s.start(B, at(0, 30))).toBeNull()
    expect(s.running?.caseRef).toEqual(B)
  })

  it('stop with nothing running returns null', async () => {
    const s = await TimerStore.load(dir)
    expect(await s.stop(T0)).toBeNull()
  })

  it('stop with end before start throws and keeps running', async () => {
    const s = await TimerStore.load(dir)
    await s.start(A, at(10))
    await expect(s.stop(T0)).rejects.toThrow()
    expect(s.running).not.toBeNull()
  })

  it('survives reload (crash recovery)', async () => {
    const s = await TimerStore.load(dir)
    await s.start(A, T0)
    const s2 = await TimerStore.load(dir)
    expect(s2.running).toEqual(s.running)
    await s2.stop(at(5))
    expect((await TimerStore.load(dir)).running).toBeNull()
  })

  it('confirm and restartFrom update timestamps', async () => {
    const s = await TimerStore.load(dir)
    await s.start(A, T0)
    await s.confirm(at(100))
    expect(s.running).toEqual({ caseRef: A, start: toLocalIso(T0), lastConfirmedAt: toLocalIso(at(100)) })
    await s.restartFrom(at(200))
    expect(s.running).toEqual({ caseRef: A, start: toLocalIso(at(200)), lastConfirmedAt: toLocalIso(at(200)) })
    expect((await TimerStore.load(dir)).running).toEqual(s.running)
  })

  it('confirm/restartFrom with nothing running are no-ops', async () => {
    const s = await TimerStore.load(dir)
    await s.confirm(T0)
    await s.restartFrom(T0)
    expect(s.running).toBeNull()
  })

  it('relink moves the running timer to a renamed case folder and persists it', async () => {
    const s = await TimerStore.load(dir)
    await s.start(A, T0)
    const moved: CaseRef = { key: '/cases/A renamed', name: 'A renamed', locationPath: '/cases' }
    await s.relink(B.key, moved) // not the running case: no-op
    expect(s.running?.caseRef).toEqual(A)
    await s.relink(A.key, moved)
    expect(s.running).toEqual({ caseRef: moved, start: toLocalIso(T0), lastConfirmedAt: toLocalIso(T0) })
    expect((await TimerStore.load(dir)).running?.caseRef).toEqual(moved)
  })

  it('moves a corrupt file aside and starts not running', async () => {
    await fs.writeFile(path.join(dir, 'timer.json'), '{not json')
    const s = await TimerStore.load(dir)
    expect(s.running).toBeNull()
    expect(s.recoveredFromCorrupt).toMatch(/timer\.corrupt-\d+\.json$/)
    const files = await fs.readdir(dir)
    expect(files).not.toContain('timer.json')
    expect(files.some((f) => f.startsWith('timer.corrupt-'))).toBe(true)
  })
})

describe('needsLongRunningPrompt', () => {
  it('is false at 179, true at 181, strict at 180, reset by confirm', async () => {
    const s = await TimerStore.load(dir)
    await s.start(A, T0)
    const r = s.running!
    expect(needsLongRunningPrompt(r, at(179), 180)).toBe(false)
    expect(needsLongRunningPrompt(r, at(180), 180)).toBe(false)
    expect(needsLongRunningPrompt(r, at(181), 180)).toBe(true)
    await s.confirm(at(181))
    expect(needsLongRunningPrompt(s.running!, at(182), 180)).toBe(false)
    expect(needsLongRunningPrompt(s.running!, at(181 + 181), 180)).toBe(true)
  })
})

describe('idleOutcome', () => {
  const r = { caseRef: A, start: toLocalIso(T0), lastConfirmedAt: toLocalIso(T0) }
  it('keep', () => {
    expect(idleOutcome(r, at(20), at(40), 'keep')).toEqual({ save: null, keepRunning: true, restartAt: null })
  })
  it('discard-idle saves up to idle start and restarts now', () => {
    const now = at(40)
    expect(idleOutcome(r, at(20), now, 'discard-idle')).toEqual({
      save: { caseRef: A, start: r.start, end: toLocalIso(at(20)) },
      keepRunning: true,
      restartAt: now
    })
  })
  it('stop-at-idle saves and stops', () => {
    expect(idleOutcome(r, at(20), at(40), 'stop-at-idle')).toEqual({
      save: { caseRef: A, start: r.start, end: toLocalIso(at(20)) },
      keepRunning: false,
      restartAt: null
    })
  })
  it('idle start before running start saves nothing', () => {
    expect(idleOutcome(r, at(-5), at(40), 'stop-at-idle').save).toBeNull()
    expect(idleOutcome(r, at(-5), at(40), 'discard-idle').save).toBeNull()
  })
  it('short saved span is null', () => {
    expect(idleOutcome(r, at(0, 30), at(40), 'stop-at-idle').save).toBeNull()
  })
})
