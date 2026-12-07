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
