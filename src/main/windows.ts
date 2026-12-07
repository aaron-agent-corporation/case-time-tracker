import { BrowserWindow } from 'electron'
import { join } from 'node:path'
import { IPC } from '../shared/api'

let mainWin: BrowserWindow | null = null
let promptWin: BrowserWindow | null = null
let quitting = false

/** Messages for a window are held until its page has loaded (the preload buffers them for late subscribers). */
const outbox = new WeakMap<BrowserWindow, { ready: boolean; queue: [string, unknown][] }>()

export function setQuitting(): void {
  quitting = true
}

function load(win: BrowserWindow, hash: string): void {
  outbox.set(win, { ready: false, queue: [] })
  win.webContents.on('did-finish-load', () => {
    const box = outbox.get(win)
    if (!box) return
    box.ready = true
    for (const [channel, payload] of box.queue.splice(0)) win.webContents.send(channel, payload)
  })
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
}

function send(win: BrowserWindow | null, channel: string, payload: unknown): void {
  if (!win || win.isDestroyed()) return
  const box = outbox.get(win)
  if (box && !box.ready) {
    // Only the latest state matters; prompts are all kept.
    if (channel === IPC.state) box.queue = box.queue.filter(([c]) => c !== IPC.state)
    box.queue.push([channel, payload])
  } else {
    win.webContents.send(channel, payload)
  }
}

const webPreferences = () => ({
  preload: join(__dirname, '../preload/index.js'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true
})

export function getMainWindow(): BrowserWindow | null {
  return mainWin && !mainWin.isDestroyed() ? mainWin : null
}

/** The main window; closing it hides it (the app keeps running in the tray) unless quitting. */
export function showMainWindow(): BrowserWindow {
  let win = getMainWindow()
  if (!win) {
    win = new BrowserWindow({ width: 1000, height: 720, title: 'Case Time Tracker', show: false, webPreferences: webPreferences() })
    win.on('close', (e) => {
      if (!quitting) {
        e.preventDefault()
        win?.hide()
      }
    })
    win.on('closed', () => {
      mainWin = null
    })
    win.once('ready-to-show', () => win?.show())
    mainWin = win
    load(win, '')
    return win
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  return win
}

/** Small always-on-top "What did you work on?" window (route #/prompt). Separate from the main window. */
export function showPromptWindow(): BrowserWindow {
  if (promptWin && !promptWin.isDestroyed()) {
    promptWin.show()
    return promptWin
  }
  const win = new BrowserWindow({
    width: 440,
    height: 260,
    title: 'What did you work on?',
    alwaysOnTop: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    webPreferences: webPreferences()
  })
  win.on('closed', () => {
    promptWin = null
  })
  win.once('ready-to-show', () => win.show())
  promptWin = win
  load(win, '/prompt')
  return win
}

export function sendToMain(channel: string, payload: unknown): void {
  send(getMainWindow(), channel, payload)
}

export function sendToPrompt(channel: string, payload: unknown): void {
  send(showPromptWindow(), channel, payload)
}

export function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) send(win, channel, payload)
}
