/**
 * Sleep/wake and screen lock wiring for the timer, without Electron imports so it can be tested with a plain
 * EventEmitter in place of powerMonitor.
 */
import type { Prompt } from '../shared/api'

export interface PowerEvents {
  on(event: string, listener: () => void): unknown
  off(event: string, listener: () => void): unknown
}

export interface WakeTarget {
  /** The computer is going to sleep or the screen is locking. */
  suspended(): void
  /** Back from sleep or unlocked: returns the timer prompt it raised, if any. */
  wake(): Promise<Prompt | null>
}

/** System notification text for a timer prompt, matching the dialog it brings up. */
export function notificationFor(p: Prompt): { title: string; body: string } {
  switch (p.type) {
    case 'idle':
      return {
        title: `You were away ${p.idleMinutes} min`,
        body: `The timer on ${p.caseName} kept running. Click to choose what to do with that time.`
      }
    case 'ask-end-time':
      return {
        title: `When did you stop working on ${p.caseName}?`,
        body: 'The timer was still running while the computer was asleep. Click to set the end time.'
      }
    case 'long-running':
      return { title: `Still working on ${p.caseName}?`, body: 'Your timer has been running a long time. Click to answer.' }
    case 'describe':
      return { title: `What did you work on for ${p.caseName}?`, body: 'Click to add a description.' }
  }
}

const SLEEP = ['suspend', 'lock-screen']
const WAKE = ['resume', 'unlock-screen']

export function watchPower(
  pm: PowerEvents,
  ctl: WakeTarget,
  notify: (p: Prompt) => void,
  report: (err: unknown) => void
): () => void {
  const onSleep = () => ctl.suspended()
  const onWake = () =>
    void ctl
      .wake()
      .then((p) => p && notify(p))
      .catch(report)
  for (const e of SLEEP) pm.on(e, onSleep)
  for (const e of WAKE) pm.on(e, onWake)
  return () => {
    for (const e of SLEEP) pm.off(e, onSleep)
    for (const e of WAKE) pm.off(e, onWake)
  }
}
