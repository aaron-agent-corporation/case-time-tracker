import { Notification, powerMonitor } from 'electron'
import type { AppController } from './controller'
import type { Prompt } from '../shared/api'
import { notificationFor, watchPower } from './power'

const IDLE_POLL_MS = 30_000
const LONG_RUNNING_MS = 60_000

/**
 * Idle polling (every 30 s), the long-running check (every minute), and sleep/lock handling (time asleep or
 * locked counts as time away). Prompts come from the controller; this feeds it and adds a system notification
 * worded for the prompt that was shown.
 */
export function startMonitors(ctl: AppController, focusWindow: () => void): () => void {
  const report = (err: unknown) => console.error('[monitors]', err)

  const notify = (p: Prompt) => {
    if (!Notification.isSupported()) return
    const n = new Notification(notificationFor(p))
    n.on('click', focusWindow)
    n.show()
  }

  const checkLongRunning = () =>
    ctl
      .checkLongRunning()
      .then(async (fired) => {
        const r = fired ? (await ctl.getState()).running : null
        if (r) notify({ type: 'long-running', caseName: r.display, start: r.start, lastConfirmedAt: r.lastConfirmedAt })
      })
      .catch(report)

  const idle = setInterval(() => {
    ctl.idleTick(powerMonitor.getSystemIdleTime()).catch(report)
  }, IDLE_POLL_MS)
  const long = setInterval(() => void checkLongRunning(), LONG_RUNNING_MS)
  const stopPower = watchPower(powerMonitor, ctl, notify, report)

  return () => {
    clearInterval(idle)
    clearInterval(long)
    stopPower()
  }
}
