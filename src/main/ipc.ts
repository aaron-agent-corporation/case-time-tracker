import { ipcMain } from 'electron'
import type { AppController } from './controller'
import { API_METHODS, IPC, type IpcReply } from '../shared/api'

/** Maps every Api request method to ipcMain.handle. Errors travel as data so the renderer gets the plain message. */
export function registerIpc(ctl: AppController): void {
  for (const m of API_METHODS) {
    const fn = ctl[m] as (...args: unknown[]) => Promise<unknown>
    ipcMain.handle(IPC.invoke(m), async (_e, ...args: unknown[]): Promise<IpcReply<unknown>> => {
      try {
        return { ok: true, value: await fn.apply(ctl, args) }
      } catch (err) {
        const e = err instanceof Error ? err : new Error(String(err))
        return { ok: false, error: e.message, name: e.name }
      }
    })
  }
}
