import { actualSeconds } from './rounding'
import type { EntryValues, Iso } from './types'

/** A date and time with an explicit offset (or Z), as the app writes them, that also parses. */
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/
export const isIso = (v: unknown): v is Iso => typeof v === 'string' && ISO_RE.test(v) && !Number.isNaN(Date.parse(v))

/**
 * Returns an error message, or null when the values are valid. Uses the same rules as reading a case log
 * (changeLog.isLogRecord), so a saved entry can never make its own log unreadable.
 */
export function validateValues(v: EntryValues): string | null {
  if (!isIso(v.start) || !isIso(v.end)) return 'Start and end must be valid date-times.'
  if (typeof v.description !== 'string') return 'The description must be text.'
  if (actualSeconds(v) <= 0) return 'End must be after start.'
  return null
}
