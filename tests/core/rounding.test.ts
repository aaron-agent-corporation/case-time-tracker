import { describe, expect, test } from 'vitest'
import { actualSeconds, billedMinutes, formatHours } from '../../src/core/rounding'

const r = (inc: number, rounding: 'up' | 'nearest' = 'up', min: number | null = null) => ({
  incrementMinutes: inc,
  rounding,
  minimumMinutes: min
})

describe('rounding', () => {
  test('round up to tenths', () => {
    expect(billedMinutes(1, r(6))).toBe(6)
    expect(billedMinutes(360, r(6))).toBe(6)
    expect(billedMinutes(361, r(6))).toBe(12)
  })
  test('nearest, half rounds up', () => {
    expect(billedMinutes(8 * 60, r(6, 'nearest'))).toBe(6)
    expect(billedMinutes(9 * 60, r(6, 'nearest'))).toBe(12)
  })
  test('quarter hours and one-minute', () => {
    expect(billedMinutes(16 * 60, r(15))).toBe(30)
    expect(billedMinutes(90, r(1))).toBe(2)
  })
  test('minimum applies only to non-zero time', () => {
    expect(billedMinutes(60, r(6, 'up', 12))).toBe(12)
    expect(billedMinutes(0, r(6, 'up', 12))).toBe(0)
  })
  test('formatHours', () => {
    expect(formatHours(6)).toBe('0.1')
    expect(formatHours(15)).toBe('0.25')
    expect(formatHours(30)).toBe('0.5')
    expect(formatHours(60)).toBe('1.0')
    expect(formatHours(2)).toBe('0.03')
  })
  test('actualSeconds across DST uses instants', () => {
    expect(
      actualSeconds({
        start: '2026-11-01T01:30:00-04:00',
        end: '2026-11-01T01:30:00-05:00',
        description: ''
      })
    ).toBe(3600)
  })
})
