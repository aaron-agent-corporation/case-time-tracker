import { describe, it, expect } from 'vitest'
import { editNote } from '../../src/core/editNote'
import type { Entry } from '../../src/core/types'

const AA = { name: 'Alice Adams', initials: 'AA' }
const BB = { name: 'Bob Brown', initials: 'BB' }
const entry = (over: Partial<Entry> = {}): Entry => ({
  id: 'e1', timekeeper: AA, description: 'work',
  start: '2026-12-03T14:10:00-05:00', end: '2026-12-03T15:30:00-05:00', actualSeconds: 4800,
  createdAt: '2026-12-03T15:30:00-05:00', updatedAt: '2026-12-03T15:30:00-05:00', updatedBy: AA, ...over
})

describe('editNote', () => {
  it('is empty for an entry nobody edited', () => {
    expect(editNote(entry())).toBe('')
  })
  it('names the editor and when, and the original times when they changed', () => {
    expect(editNote(entry({
      edited: { by: BB, at: '2026-12-07T09:14:00-05:00', originalStart: '2026-12-03T14:10:00-05:00', originalEnd: '2026-12-03T14:52:00-05:00' }
    }))).toBe('Edited by Bob Brown (BB) on 2026-12-07 9:14 AM; originally 2:10 PM–2:52 PM')
  })
  it('leaves out the original times when only the description changed', () => {
    expect(editNote(entry({
      edited: { by: BB, at: '2026-12-07T09:14:00-05:00', originalStart: '2026-12-03T14:10:00-05:00', originalEnd: '2026-12-03T15:30:00-05:00' }
    }))).toBe('Edited by Bob Brown (BB) on 2026-12-07 9:14 AM')
  })
  it('gives the original date when the entry was moved to another day', () => {
    expect(editNote(entry({
      edited: { by: BB, at: '2026-12-07T09:14:00-05:00', originalStart: '2026-12-02T14:10:00-05:00', originalEnd: '2026-12-02T15:30:00-05:00' }
    }))).toBe('Edited by Bob Brown (BB) on 2026-12-07 9:14 AM; originally 2026-12-02 2:10 PM–3:30 PM')
  })
})
