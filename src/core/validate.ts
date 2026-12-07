import { actualSeconds } from './rounding'
import type { EntryValues } from './types'

/** Returns an error message, or null when the values are valid. */
export function validateValues(v: EntryValues): string | null {
  if (Number.isNaN(Date.parse(v.start)) || Number.isNaN(Date.parse(v.end))) {
    return 'Start and end must be valid date-times.'
  }
  if (actualSeconds(v) <= 0) return 'End must be after start.'
  return null
}
