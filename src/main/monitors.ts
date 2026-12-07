import { Notification, powerMonitor } from 'electron'
import type { AppController } from './controller'

const IDLE_POLL_MS = 30_000
const LONG_RUNNING_MS = 60_000

/**
 * Idle polling (every 30 s) and the long-running check (every minute and after wake).
 * Prompts themselves come from the controller; this only feeds it and adds a system notification.
 */
export function startMonitors(ctl: AppController, focusWindow: () => void): () => void {
  const report = (err: unknown) => console.error('[monitors]', err)

  const notify = async () => {
    if (!Notification.isSupported()) return
    const running = (await ctl.getState()).running
    if (!running) return
    const n = new Notification({
      title: `Still working on ${running.display}?`,
      body: 'Your timer has been running a long time. Click to answer.'
    })
    n.on('click', focusWindow)
    n.show()
  }

  const checkLongRunning = (afterWake: boolean) =>
    ctl
      .checkLongRunning({ afterWake })
      .then((fired) => (fired ? notify() : undefined))
      .catch(report)

  const idle = setInterval(() => {
    ctl.idleTick(powerMonitor.getSystemIdleTime()).catch(report)
  }, IDLE_POLL_MS)
  const long = setInterval(() => void checkLongRunning(false), LONG_RUNNING_MS)
  const onResume = () => void checkLongRunning(true)
  powerMonitor.on('resume', onResume)

  return () => {
    clearInterval(idle)
    clearInterval(long)
    powerMonitor.off('resume', onResume)
  }
}
