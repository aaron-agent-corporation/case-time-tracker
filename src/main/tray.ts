import { Menu, Tray, nativeImage, type MenuItemConstructorOptions, type NativeImage } from 'electron'
import type { AppController } from './controller'
import { formatDuration } from '../core/time'

const UPDATE_MS = 30_000
const isMac = process.platform === 'darwin'

/**
 * Placeholder clock icon drawn in code (Task 13 adds real icons): black + alpha as a macOS template
 * image, a solid blue on Windows. 32 px bitmap at scale factor 2 (16 pt).
 */
function placeholderIcon(): NativeImage {
  const size = 32
  const c = size / 2
  const [r, g, b] = isMac ? [0, 0, 0] : [30, 100, 200]
  const buf = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - c
      const dy = y + 0.5 - c
      const d = Math.hypot(dx, dy)
      const ring = d <= 14 && d >= 11
      const hourHand = Math.abs(dx) <= 1.2 && dy <= 0 && dy >= -8
      const minuteHand = Math.abs(dy) <= 1.2 && dx >= 0 && dx <= 6
      if (ring || hourHand || minuteHand) {
        const i = (y * size + x) * 4
        // BGRA (the bitmap layout Electron expects); alpha last either way
        buf[i] = b
        buf[i + 1] = g
        buf[i + 2] = r
        buf[i + 3] = 255
      }
    }
  }
  const img = nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 2 })
  if (isMac) img.setTemplateImage(true)
  return img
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
    this.tray = new Tray(placeholderIcon())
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

  private run(p: Promise<unknown>): void {
    // A refused action (e.g. an end time is needed first) is explained in the window.
    p.catch(() => this.actions.openWindow())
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
          { label: 'Stop', click: () => this.run(this.ctl.stopTimer()) }
        ]
      : [{ label: 'No timer running', enabled: false }]
    const recent = this.ctl.recentCases(5).filter((c) => c.key !== r?.caseRef.key)
    if (recent.length) {
      items.push({ type: 'separator' }, { label: 'Recent cases', enabled: false })
      for (const c of recent) {
        items.push({ label: truncate(c.display, 40), click: () => this.run(this.ctl.startTimer(c.key)) })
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
