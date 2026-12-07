import { describe, it, expect, afterEach } from 'vitest'
import { toLocalIso, wallClock, formatDuration } from '../../src/core/time'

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

describe('wallClock', () => {
  it('reads date and 12h time from the ISO string itself, ignoring machine TZ', () => {
    process.env.TZ = 'Asia/Tokyo'
    expect(wallClock('2026-12-06T09:15:00-05:00')).toEqual({ date: '2026-12-06', time: '9:15 AM' })
  })
  it('formats afternoon, noon and midnight', () => {
    expect(wallClock('2026-12-06T13:05:00+00:00').time).toBe('1:05 PM')
    expect(wallClock('2026-12-06T12:00:00-05:00').time).toBe('12:00 PM')
    expect(wallClock('2026-12-06T00:30:00-05:00').time).toBe('12:30 AM')
  })
  it('keeps the recorded date even when UTC date differs', () => {
    expect(wallClock('2026-12-06T23:50:00-05:00').date).toBe('2026-12-06')
  })
  it('throws on a malformed string', () => {
    expect(() => wallClock('nope')).toThrow()
  })
})

describe('formatDuration', () => {
  it('formats seconds as h:mm, truncating seconds', () => {
    expect(formatDuration(3900)).toBe('1:05')
    expect(formatDuration(59)).toBe('0:00')
    expect(formatDuration(36000 + 60 * 7)).toBe('10:07')
  })
})
