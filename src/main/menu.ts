import type { MenuItemConstructorOptions } from 'electron'

/**
 * The application menu: an Edit menu (so copy, paste and undo work in text fields) and Quit. Reload and the
 * developer tools are only in development builds: reloading the installed app's window is never needed.
 */
export function menuTemplate(platform: NodeJS.Platform, isPackaged: boolean): MenuItemConstructorOptions[] {
  const dev: MenuItemConstructorOptions[] = isPackaged
    ? []
    : [{ label: 'Develop', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }] }]
  if (platform === 'darwin') {
    return [
      {
        role: 'appMenu',
        submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }]
      },
      { role: 'editMenu' },
      { role: 'windowMenu' },
      ...dev
    ]
  }
  return [{ label: 'File', submenu: [{ role: 'quit' }] }, { role: 'editMenu' }, ...dev]
}
