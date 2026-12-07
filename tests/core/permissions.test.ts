import { describe, it, expect } from 'vitest'
import { canEdit } from '../../src/core/permissions'
import type { Entry, OfficeSettings } from '../../src/core/types'

const A = { name: 'Alice Adams', initials: 'AA' }
const B = { name: 'Bob Brown', initials: 'BB' }
const entry: Entry = {
  id: 'e1', start: '2026-12-06T09:00:00-05:00', end: '2026-12-06T10:00:00-05:00', description: 'x',
  timekeeper: A, actualSeconds: 3600, createdAt: '2026-12-06T10:00:00-05:00',
  updatedAt: '2026-12-06T10:00:00-05:00', updatedBy: A
}
const office = (reviewers: string[]): OfficeSettings => ({
  version: 1, billing: { incrementMinutes: 6, rounding: 'up', minimumMinutes: null }, reviewers, timekeepers: []
})

describe('canEdit', () => {
  it('allows the owner by initials', () => expect(canEdit(A, entry, office([]))).toBe(true))
  it('is case-insensitive', () => expect(canEdit({ ...A, initials: 'aa' }, entry, office([]))).toBe(true))
  it('denies another non-reviewer', () => expect(canEdit(B, entry, office([]))).toBe(false))
  it('allows a reviewer', () => expect(canEdit(B, entry, office(['bb']))).toBe(true))
})
