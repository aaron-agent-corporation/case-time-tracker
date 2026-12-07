import { toLocalIso } from '../../core/time'
import type { Iso } from '../../core/types'

const p2 = (n: number) => String(n).padStart(2, '0')

export interface DateTimeParts {
  date: string // YYYY-MM-DD
  time: string // HH:MM
}

/** An instant as the machine's local date and time, for <input type="date|time">. */
export function toParts(d: Date): DateTimeParts {
  return {
    date: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`,
    time: `${p2(d.getHours())}:${p2(d.getMinutes())}`
  }
}

export const isoToParts = (iso: Iso): DateTimeParts => toParts(new Date(iso))

/** Local date + time inputs to an ISO string with the machine's offset; null when incomplete or invalid. */
export function partsToIso(p: DateTimeParts): Iso | null {
  if (!p.date || !p.time) return null
  const d = new Date(`${p.date}T${p.time.length === 5 ? `${p.time}:00` : p.time}`)
  return Number.isNaN(d.getTime()) ? null : toLocalIso(d)
}

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Seconds as h:mm:ss for the running clock. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  return `${Math.floor(s / 3600)}:${p2(Math.floor((s % 3600) / 60))}:${p2(s % 60)}`
}
