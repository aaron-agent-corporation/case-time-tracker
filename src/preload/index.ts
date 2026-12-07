import { contextBridge, ipcRenderer } from 'electron'
import { API_METHODS, IPC, type Api, type AppState, type IpcReply, type Prompt } from '../shared/api'

const stateSubs = new Set<(s: AppState) => void>()
const promptSubs = new Set<(p: Prompt) => void>()
/** Prompts that arrive before the page subscribes (e.g. at startup) are held and delivered on subscribe. */
const heldPrompts: Prompt[] = []

ipcRenderer.on(IPC.state, (_e, s: AppState) => {
  for (const cb of stateSubs) cb(s)
})
ipcRenderer.on(IPC.prompt, (_e, p: Prompt) => {
  if (promptSubs.size === 0) heldPrompts.push(p)
  else for (const cb of promptSubs) cb(p)
})

const api: Record<string, unknown> = {
  onState(cb: (s: AppState) => void): () => void {
    stateSubs.add(cb)
    return () => {
      stateSubs.delete(cb)
    }
  },
  onPrompt(cb: (p: Prompt) => void): () => void {
    promptSubs.add(cb)
    const held = heldPrompts.splice(0)
    if (held.length) queueMicrotask(() => held.forEach((p) => cb(p)))
    return () => {
      promptSubs.delete(cb)
    }
  }
}

for (const m of API_METHODS) {
  api[m] = async (...args: unknown[]) => {
    const r = (await ipcRenderer.invoke(IPC.invoke(m), ...args)) as IpcReply<unknown>
    if (r.ok) return r.value
    const err = new Error(r.error)
    err.name = r.name
    throw err
  }
}

contextBridge.exposeInMainWorld('api', api as unknown as Api)
