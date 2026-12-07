import { app, dialog, Menu, shell, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { join } from 'node:path'
import { AppController } from './controller'
import { registerIpc } from './ipc'
import { AppTray } from './tray'
import { startMonitors } from './monitors'
import { getMainWindow, broadcast, sendToPrompt, setQuitting, showMainWindow } from './windows'
import { menuTemplate } from './menu'
import { OFFICE_FILE } from '../core/office'
import { IPC } from '../shared/api'

const openDialog = async (opts: OpenDialogOptions): Promise<string | null> => {
  const win = getMainWindow()
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return r.canceled ? null : (r.filePaths[0] ?? null)
}

const saveDialog = async (opts: SaveDialogOptions): Promise<string | null> => {
  const win = getMainWindow()
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  return r.canceled || !r.filePath ? null : r.filePath
}

// Must run before anything reads app.getPath('userData') (single-instance lock, settings): the data folder is
// named after the app name, which otherwise falls back to the package name.
app.setName('Case Time Tracker')

async function main(): Promise<void> {
  app.on('second-instance', () => showMainWindow())
  // The app lives in the tray: closing the window doesn't quit.
  app.on('window-all-closed', () => undefined)
  await app.whenReady()
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(process.platform, app.isPackaged)))

  const ctl = await AppController.create({
    userDataDir: app.getPath('userData'),
    now: () => new Date(),
    pickFolder: () => openDialog({ title: 'Add a case location', properties: ['openDirectory', 'createDirectory'] }),
    pickOfficeFile: () =>
      openDialog({
        title: `Choose the office settings file (${OFFICE_FILE})`,
        properties: ['openFile', 'showHiddenFiles'],
        filters: [{ name: 'Office settings', extensions: ['json'] }]
      }),
    pickSavePath: (defaultName) =>
      saveDialog({
        title: 'Export My Time',
        defaultPath: join(app.getPath('documents'), defaultName),
        filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }]
      }),
    trash: (p) => shell.trashItem(p),
    // Only the installed app registers itself; a dev build would register the bare Electron binary.
    setLoginItem: (on) => {
      if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: on })
    }
  })

  registerIpc(ctl)
  ctl.onState((s) => broadcast(IPC.state, s))
  ctl.onPrompt((p) => {
    // Timer questions (long-running, idle, ask-end-time) travel in the state, so a reload never loses them;
    // here the main window is just brought forward to show them.
    if (p.type === 'describe') sendToPrompt(IPC.prompt, p)
    else showMainWindow()
  })

  showMainWindow()
  try {
    await ctl.init()
  } catch (err) {
    console.error('[main] startup failed', err)
  }

  const tray = new AppTray(ctl, {
    openWindow: () => showMainWindow(),
    quit: () => app.quit()
  })
  const stopMonitors = startMonitors(ctl, () => showMainWindow())

  app.on('activate', () => showMainWindow())
  app.on('before-quit', () => {
    setQuitting()
    stopMonitors()
    tray.dispose()
    ctl.dispose()
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  main().catch((err) => {
    console.error('[main] fatal', err)
    app.quit()
  })
}
