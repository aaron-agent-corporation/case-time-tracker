import { expect, test } from 'vitest'
import { validateValues } from '../../src/core/validate'

test('validateValues', () => {
  expect(
    validateValues({ start: '2026-12-06T10:00:00-05:00', end: '2026-12-06T09:00:00-05:00', description: '' })
  ).toMatch(/end.*after.*start/i)
  expect(
    validateValues({ start: '2026-12-06T23:30:00-05:00', end: '2026-12-07T00:30:00-05:00', description: '' })
  ).toBeNull()
})

test('validateValues rejects anything a case log would treat as malformed (M1: a write never corrupts its own log)', () => {
  const ok = { start: '2026-12-06T09:00:00-05:00', end: '2026-12-06T10:00:00-05:00', description: '' }
  expect(validateValues({ ...ok, start: '2026-12-06T09:00' })).toMatch(/valid date/i) // no offset
  expect(validateValues({ ...ok, end: 'Dec 6, 2026 10:00 AM' })).toMatch(/valid date/i)
  expect(validateValues({ ...ok, description: 42 as unknown as string })).toMatch(/description/i)
  expect(validateValues({ ...ok, start: '2026-12-06T09:00:00Z', end: '2026-12-06T10:00:00.250-05:00' })).toBeNull()
})
