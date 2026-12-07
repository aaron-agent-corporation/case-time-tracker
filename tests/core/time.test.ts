import { describe, it, expect, afterEach } from 'vitest'
import { toLocalIso } from '../../src/core/time'

const origTz = process.env.TZ
afterEach(() => {
  if (origTz === undefined) delete process.env.TZ
  else process.env.TZ = origTz
})

describe('toLocalIso', () => {
  it('uses local wall time with negative offset (America/New_York, winter)', () => {
    process.env.TZ = 'America/New_York'
    expect(toLocalIso(new Date('2026-12-06T14:15:00Z'))).toBe('2026-12-06T09:15:00-05:00')
  })
  it('reflects daylight saving offset', () => {
    process.env.TZ = 'America/New_York'
    expect(toLocalIso(new Date('2026-07-06T13:15:00Z'))).toBe('2026-07-06T09:15:00-04:00')
  })
  it('uses +00:00 instead of Z for UTC', () => {
    process.env.TZ = 'UTC'
    expect(toLocalIso(new Date('2026-12-06T09:15:00Z'))).toBe('2026-12-06T09:15:00+00:00')
  })
  it('handles positive and half-hour offsets, dropping milliseconds', () => {
    process.env.TZ = 'Asia/Kolkata'
    expect(toLocalIso(new Date('2026-12-06T03:45:30.789Z'))).toBe('2026-12-06T09:15:30+05:30')
  })
  it('round-trips to the same instant', () => {
    process.env.TZ = 'America/New_York'
    const d = new Date('2026-12-06T14:15:00Z')
    expect(Date.parse(toLocalIso(d))).toBe(d.getTime())
  })
})
