import type { BillingRule, EntryValues } from './types'

/** Elapsed whole seconds between two ISO instants (DST-safe: compares instants, not wall clock). */
export function actualSeconds(v: EntryValues): number {
  return Math.round((Date.parse(v.end) - Date.parse(v.start)) / 1000)
}

/** Billed time in whole minutes under the rule. Integer math only. */
export function billedMinutes(actualSecs: number, rule: BillingRule): number {
  if (actualSecs <= 0) return 0
  const incSecs = rule.incrementMinutes * 60
  const increments =
    rule.rounding === 'up'
      ? Math.ceil(actualSecs / incSecs)
      : Math.floor((actualSecs + incSecs / 2) / incSecs)
  const minutes = increments * rule.incrementMinutes
  return rule.minimumMinutes === null ? minutes : Math.max(minutes, rule.minimumMinutes)
}

/** Minutes as decimal hours: 2 decimals, a trailing zero trimmed, at least 1 decimal. */
export function formatHours(minutes: number): string {
  const hundredths = Math.round((minutes * 100) / 60)
  const whole = Math.floor(hundredths / 100)
  const frac = String(hundredths % 100).padStart(2, '0')
  return `${whole}.${frac.endsWith('0') ? frac[0] : frac}`
}
