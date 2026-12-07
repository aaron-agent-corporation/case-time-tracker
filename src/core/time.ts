import type { Iso } from './types'

const p2 = (n: number) => String(n).padStart(2, '0')

/** Local wall time with the machine's UTC offset, seconds precision, e.g. 2026-12-06T09:15:00-05:00. */
export function toLocalIso(d: Date): Iso {
  const off = -d.getTimezoneOffset()
  const sign = off < 0 ? '-' : '+'
  const abs = Math.abs(off)
  return (
    `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}` +
    `T${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}` +
    `${sign}${p2(Math.floor(abs / 60))}:${p2(abs % 60)}`
  )
}

/**
 * Date and 12-hour time as written in the ISO string itself (its own recorded offset),
 * never converted through the machine's time zone.
 */
export function wallClock(iso: Iso): { date: string; time: string } {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(iso)
  if (!m) throw new Error(`Invalid ISO timestamp: ${iso}`)
  const h24 = Number(m[2])
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return { date: m[1], time: `${h12}:${m[3]} ${h24 < 12 ? 'AM' : 'PM'}` }
}

/** Whole seconds as h:mm (seconds truncated), e.g. 3900 -> "1:05". */
export function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(Math.max(0, totalSeconds) / 60)
  return `${Math.floor(mins / 60)}:${p2(mins % 60)}`
}

const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`

/** Monday–Sunday week containing the machine-local date of `today`. Lives here (no Node imports) so the renderer can use it. */
export function weekRange(today: Date): { from: string; to: string } {
  const daysSinceMonday = (today.getDay() + 6) % 7
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysSinceMonday)
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 6)
  return { from: ymd(from), to: ymd(to) }
}
