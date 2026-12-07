/**
 * Node does file work on a small pool of threads (4 by default), sized once on first use. A network share
 * that stops answering can block a thread per call, and once every thread is blocked even saves to this
 * computer wait. The folder gate (core/folderGate.ts) limits a hung location to one thread; a bigger pool
 * leaves plenty for everything else.
 *
 * It must run before anything else, so the build puts THREADPOOL_BANNER on the first line of the main
 * bundle (electron.vite.config.ts), ahead of every module, Electron included.
 */
export const THREADPOOL_SIZE = 16
export const THREADPOOL_BANNER = `if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = '${THREADPOOL_SIZE}';`
