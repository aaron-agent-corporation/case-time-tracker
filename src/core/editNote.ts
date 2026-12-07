import type { Entry } from './types'
import { wallClock } from './time'

/**
 * One line saying who last edited an entry and when, plus its original times when they changed; empty when
 * nobody edited it. Shown in the app and written to the ledger and My Time exports.
 */
export function editNote(e: Entry): string {
  const m = e.edited
  if (!m) return ''
  const at = wallClock(m.at)
  let note = `Edited by ${m.by.name} (${m.by.initials}) on ${at.date} ${at.time}`
  if (Date.parse(m.originalStart) !== Date.parse(e.start) || Date.parse(m.originalEnd) !== Date.parse(e.end)) {
    const s = wallClock(m.originalStart)
    const day = s.date !== wallClock(e.start).date ? `${s.date} ` : ''
    note += `; originally ${day}${s.time}–${wallClock(m.originalEnd).time}`
  }
  return note
}
