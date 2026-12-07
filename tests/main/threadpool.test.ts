import { describe, it, expect, afterEach } from 'vitest'
import { THREADPOOL_BANNER, THREADPOOL_SIZE } from '../../src/main/threadpool'
import config from '../../electron.vite.config'

const saved = process.env.UV_THREADPOOL_SIZE
afterEach(() => {
  if (saved === undefined) delete process.env.UV_THREADPOOL_SIZE
  else process.env.UV_THREADPOOL_SIZE = saved
})

describe('I/O thread pool size', () => {
  it('raises Node\'s pool so a hung network share can\'t take every thread', () => {
    delete process.env.UV_THREADPOOL_SIZE
    new Function(THREADPOOL_BANNER)()
    expect(process.env.UV_THREADPOOL_SIZE).toBe(String(THREADPOOL_SIZE))
    expect(THREADPOOL_SIZE).toBeGreaterThanOrEqual(16)
  })
  it('keeps a size set from outside', () => {
    process.env.UV_THREADPOOL_SIZE = '64'
    new Function(THREADPOOL_BANNER)()
    expect(process.env.UV_THREADPOOL_SIZE).toBe('64')
  })
  it('is set before anything else runs: the build puts it first in the main bundle', () => {
    const main = (config as { main: { build: { rollupOptions: { output: { banner: string } } } } }).main
    expect(main.build.rollupOptions.output.banner).toBe(THREADPOOL_BANNER)
  })
})
