import { describe, it, expect, vi } from 'vitest'
import { Outbox } from '../../src/main/outbox'
import { menuTemplate } from '../../src/main/menu'

const STATE = 'api:state'

describe('Outbox: messages wait until the page has loaded, including after a reload or crash (I6)', () => {
  it('holds messages until loaded, keeping only the latest state', () => {
    const send = vi.fn()
    const box = new Outbox(send, STATE)
    box.post(STATE, 1)
    box.post('api:prompt', 'p')
    box.post(STATE, 2)
    expect(send).not.toHaveBeenCalled()
    box.loaded()
    expect(send.mock.calls).toEqual([['api:prompt', 'p'], [STATE, 2]])
    box.post(STATE, 3)
    expect(send).toHaveBeenLastCalledWith(STATE, 3)
  })

  it('a reload starts holding again, so nothing is sent to a page that is not listening yet', () => {
    const send = vi.fn()
    const box = new Outbox(send, STATE)
    box.loaded()
    box.loading()
    box.post(STATE, 'during reload')
    expect(send).not.toHaveBeenCalled()
    box.loaded()
    expect(send).toHaveBeenCalledWith(STATE, 'during reload')
  })

  it('a crashed renderer holds messages until its page loads again', () => {
    const send = vi.fn()
    const box = new Outbox(send, STATE)
    box.loaded()
    box.crashed()
    box.post(STATE, 'x')
    expect(send).not.toHaveBeenCalled()
    box.loaded()
    expect(send).toHaveBeenCalledWith(STATE, 'x')
  })
})

type Item = { role?: string; label?: string; submenu?: Item[] }
const roles = (items: Item[]): string[] =>
  items.flatMap((i) => [...(i.role ? [i.role] : []), ...roles(i.submenu ?? [])])

describe('application menu (I6)', () => {
  for (const platform of ['darwin', 'win32'] as const) {
    it(`${platform}: the installed app has Edit (copy/paste) and Quit but no Reload or DevTools`, () => {
      const r = roles(menuTemplate(platform, true) as Item[])
      expect(r).toEqual(expect.arrayContaining(['editMenu', 'quit']))
      expect(r).not.toEqual(expect.arrayContaining(['reload']))
      for (const bad of ['reload', 'forceReload', 'toggleDevTools', 'viewMenu']) expect(r).not.toContain(bad)
    })
    it(`${platform}: a development build keeps Reload and DevTools`, () => {
      const r = roles(menuTemplate(platform, false) as Item[])
      expect(r).toEqual(expect.arrayContaining(['editMenu', 'quit', 'reload', 'toggleDevTools']))
    })
  }
})
