import { useEffect, useState } from 'react'
import type { AppState } from '../../shared/api'
import { errorMessage } from './dateTime'

/** Current app state from main: fetched once, then pushed on every change. */
export function useAppState(): { state: AppState | null; error: string | null } {
  const [state, setState] = useState<AppState | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    const off = window.api.onState((s) => live && setState(s))
    window.api
      .getState()
      .then((s) => live && setState((cur) => cur ?? s))
      .catch((e) => live && setError(errorMessage(e)))
    return () => {
      live = false
      off()
    }
  }, [])

  return { state, error }
}

/** Ticks once a second; returns elapsed whole seconds since `startIso`. */
export function useElapsedSeconds(startIso: string): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [startIso])
  return Math.max(0, Math.floor((now - Date.parse(startIso)) / 1000))
}
