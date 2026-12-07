import { describe, it, expect, vi } from 'vitest'
import { FolderGate } from '../../src/core/folderGate'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
function deferred<T = void>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('FolderGate', () => {
  it('passes results and errors through', async () => {
    const gate = new FolderGate(1000)
    expect(await gate.run('/L', async () => 42)).toBe(42)
    await expect(gate.run('/L', async () => { throw Object.assign(new Error('nope'), { code: 'ENOENT' }) }))
      .rejects.toMatchObject({ code: 'ENOENT' })
    expect(gate.isStuck('/L')).toBe(false)
  })

  it('runs one operation at a time per location, in order', async () => {
    const gate = new FolderGate(1000)
    const first = deferred()
    const order: string[] = []
    const a = gate.run('/L', async () => { order.push('a start'); await first.promise; order.push('a end') })
    const b = gate.run('/L', async () => { order.push('b') })
    await sleep(10)
    expect(order).toEqual(['a start'])
    first.resolve()
    await Promise.all([a, b])
    expect(order).toEqual(['a start', 'a end', 'b'])
  })

  it('lets different locations run at the same time', async () => {
    const gate = new FolderGate(1000)
    const hold = deferred()
    const a = gate.run('/L1', () => hold.promise)
    expect(await gate.run('/L2', async () => 'free')).toBe('free')
    hold.resolve()
    await a
  })

  it('gives up on an operation that takes longer than the timeout, with a filesystem-style error', async () => {
    const gate = new FolderGate(20)
    const hang = deferred()
    await expect(gate.run('/L', () => hang.promise)).rejects.toMatchObject({ code: 'ETIMEDOUT' })
    expect(gate.isStuck('/L')).toBe(true)
    hang.resolve()
  })

  it('refuses new work for a location while its stuck operation is still running, without starting it', async () => {
    const gate = new FolderGate(20)
    const hang = deferred()
    await gate.run('/L', () => hang.promise).catch(() => undefined)
    const fn = vi.fn(async () => 'ran')
    const t0 = Date.now()
    await expect(gate.run('/L', fn)).rejects.toMatchObject({ code: 'ETIMEDOUT' })
    expect(Date.now() - t0).toBeLessThan(15) // fails fast instead of waiting another timeout
    expect(fn).not.toHaveBeenCalled()
    expect(await gate.run('/Other', async () => 'ok')).toBe('ok')
    hang.resolve()
  })

  it('refuses work that was already waiting behind the operation that got stuck', async () => {
    const gate = new FolderGate(20)
    const hang = deferred()
    const stuck = gate.run('/L', () => hang.promise).catch((e) => e)
    const fn = vi.fn(async () => 'ran')
    const waiting = gate.run('/L', fn)
    await expect(waiting).rejects.toMatchObject({ code: 'ETIMEDOUT' })
    expect(fn).not.toHaveBeenCalled()
    expect(await stuck).toMatchObject({ code: 'ETIMEDOUT' })
    hang.resolve()
  })

  it('works again once the stuck operation finally finishes', async () => {
    const gate = new FolderGate(20)
    const hang = deferred()
    await gate.run('/L', () => hang.promise).catch(() => undefined)
    hang.resolve()
    await sleep(0)
    expect(gate.isStuck('/L')).toBe(false)
    expect(await gate.run('/L', async () => 'back')).toBe('back')
  })

  it('also recovers when the stuck operation finally fails', async () => {
    const gate = new FolderGate(20)
    const hang = deferred()
    await gate.run('/L', () => hang.promise).catch(() => undefined)
    hang.reject(Object.assign(new Error('gone'), { code: 'EIO' }))
    await sleep(0)
    expect(await gate.run('/L', async () => 'back')).toBe('back')
  })

  it('treats differently written paths to the same location as one location', async () => {
    const gate = new FolderGate(20)
    const hang = deferred()
    await gate.run('/Cases/', () => hang.promise).catch(() => undefined)
    expect(gate.isStuck('/Cases')).toBe(true)
    hang.resolve()
  })

  it('says when a stuck location answers again', async () => {
    const recovered = vi.fn()
    const gate = new FolderGate(20, recovered)
    const hang = deferred()
    await gate.run('/L', () => hang.promise).catch(() => undefined)
    expect(recovered).not.toHaveBeenCalled()
    hang.resolve()
    await sleep(0)
    expect(recovered).toHaveBeenCalledWith('/L', true)
    await gate.run('/L', async () => 'fine')
    expect(recovered).toHaveBeenCalledTimes(1) // only after being stuck
  })

  it('says the location is back but failing when the stuck operation ends in an error', async () => {
    const recovered = vi.fn()
    const gate = new FolderGate(20, recovered)
    const hang = deferred()
    await gate.run('/L', () => hang.promise).catch(() => undefined)
    hang.reject(Object.assign(new Error('host is down'), { code: 'EHOSTDOWN' }))
    await sleep(0)
    expect(recovered).toHaveBeenCalledWith('/L', false)
    expect(gate.isStuck('/L')).toBe(false)
  })

  it('gives up on work that waited in line longer than the timeout, without running it or marking the location stuck', async () => {
    const gate = new FolderGate(50)
    const slow = () => sleep(35) // slow but answering
    const a = gate.run('/L', slow)
    const b = gate.run('/L', slow)
    const fn = vi.fn(async () => 'late')
    const t0 = Date.now()
    await expect(gate.run('/L', fn)).rejects.toMatchObject({ code: 'ETIMEDOUT' })
    expect(Date.now() - t0).toBeLessThan(65)
    await Promise.all([a, b])
    await sleep(0)
    expect(fn).not.toHaveBeenCalled()
    expect(gate.isStuck('/L')).toBe(false)
    expect(await gate.run('/L', async () => 'next')).toBe('next')
  })
})
