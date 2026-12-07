import { join } from 'node:path'
import { app, Menu, Tray, nativeImage, type MenuItemConstructorOptions, type NativeImage } from 'electron'
import type { AppController } from './controller'
import { formatDuration } from '../core/time'

const UPDATE_MS = 30_000
const isMac = process.platform === 'darwin'

/**
 * Tray icon from build/ (dev) or the app's resources folder (packaged, see extraResources). On macOS the
 * trayTemplate pair (16 + @2x) is a template image that follows the menu bar's light/dark appearance; on
 * Windows the full-colour app icon is scaled down.
 */
function trayIcon(): NativeImage {
  const dir = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build')
  if (isMac) return nativeImage.createFromPath(join(dir, 'trayTemplate.png'))
  return nativeImage.createFromPath(join(dir, 'icon.png')).resize({ width: 16, height: 16 })
}

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export interface TrayActions {
  openWindow(): void
  quit(): void
}

/** Menu bar (macOS: title shows elapsed time) / system tray (Windows: tooltip) icon and menu. */
export class AppTray {
  private readonly tray: Tray
  private readonly interval: ReturnType<typeof setInterval>
  private readonly unsubscribe: () => void

  constructor(private readonly ctl: AppController, private readonly actions: TrayActions) {
    this.tray = new Tray(trayIcon())
    if (!isMac) this.tray.on('click', () => actions.openWindow())
    this.unsubscribe = ctl.onState(() => void this.update())
    this.interval = setInterval(() => void this.update(), UPDATE_MS)
    void this.update()
  }

  dispose(): void {
    clearInterval(this.interval)
    this.unsubscribe()
    this.tray.destroy()
  }

  /** A failed action opens the window, where the controller shows why (and any question still to answer). */
  private run(what: string, op: () => Promise<void>): void {
    void this.ctl.fromTray(what, op).then((ok) => {
      if (!ok) this.actions.openWindow()
    })
  }

  private async update(): Promise<void> {
    if (this.tray.isDestroyed()) return
    const s = await this.ctl.getState()
    const r = s.running
    const elapsed = r ? formatDuration((Date.now() - Date.parse(r.start)) / 1000) : ''
    if (isMac) this.tray.setTitle(r ? ` ${truncate(r.display, 24)} ${elapsed}` : '')
    this.tray.setToolTip(r ? `${r.display} — ${elapsed}` : 'Case Time Tracker — no timer running')

    const items: MenuItemConstructorOptions[] = r
      ? [
          { label: `● ${truncate(r.display, 40)} — ${elapsed}`, enabled: false },
          { label: 'Stop', click: () => this.run('Stop', () => this.ctl.stopTimer()) }
        ]
      : [{ label: 'No timer running', enabled: false }]
    const recent = this.ctl.recentCases(5).filter((c) => c.key !== r?.caseRef.key)
    if (recent.length) {
      items.push({ type: 'separator' }, { label: 'Recent cases', enabled: false })
      for (const c of recent) {
        items.push({ label: truncate(c.display, 40), click: () => this.run(`Starting ${c.display}`, () => this.ctl.startTimer(c.key)) })
      }
    }
    items.push(
      { type: 'separator' },
      { label: 'Open window', click: () => this.actions.openWindow() },
      { label: 'Quit', click: () => this.actions.quit() }
    )
    this.tray.setContextMenu(Menu.buildFromTemplate(items))
  }
}
