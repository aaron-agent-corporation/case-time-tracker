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
