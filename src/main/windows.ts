import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { IPC } from '../shared/api'
import { Outbox } from './outbox'

let mainWin: BrowserWindow | null = null
let promptWin: BrowserWindow | null = null
let quitting = false

/** Messages for a window are held while its page is loading (first load, reload, or after a renderer crash). */
const outbox = new WeakMap<BrowserWindow, Outbox>()

export function setQuitting(): void {
  quitting = true
}

function load(win: BrowserWindow, hash: string): void {
  const box = new Outbox((channel, payload) => {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }, IPC.state)
  outbox.set(win, box)
  win.webContents.on('did-start-loading', () => box.loading())
  win.webContents.on('did-finish-load', () => box.loaded())
  let lastCrash = 0
  win.webContents.on('render-process-gone', (_e, details) => {
    box.crashed()
    if (win.isDestroyed() || details.reason === 'clean-exit') return
    // Reload once (the reloaded page fetches the current state itself); don't loop on a page that keeps crashing.
    const now = Date.now()
    if (now - lastCrash > 10_000) win.webContents.reload()
    lastCrash = now
  })
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
}

function send(win: BrowserWindow | null, channel: string, payload: unknown): void {
  if (!win || win.isDestroyed()) return
  const box = outbox.get(win)
  if (box) box.post(channel, payload)
  else win.webContents.send(channel, payload)
}

const webPreferences = () => ({
  preload: join(__dirname, '../preload/index.js'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  devTools: !app.isPackaged
})

export function getMainWindow(): BrowserWindow | null {
  return mainWin && !mainWin.isDestroyed() ? mainWin : null
}

/** The main window; closing it hides it (the app keeps running in the tray) unless quitting. */
export function showMainWindow(): BrowserWindow {
  let win = getMainWindow()
  if (!win) {
    win = new BrowserWindow({
      width: 1000,
      height: 720,
      title: 'Case Time Tracker',
      show: false,
      autoHideMenuBar: true, // Windows: the File/Edit bar shows on Alt; its shortcuts always work
      webPreferences: webPreferences()
    })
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

export function sendToPrompt(channel: string, payload: unknown): void {
  send(showPromptWindow(), channel, payload)
}

export function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) send(win, channel, payload)
}
