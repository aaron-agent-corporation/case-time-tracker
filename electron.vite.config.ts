import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { THREADPOOL_BANNER } from './src/main/threadpool'

export default defineConfig({
  // The thread-pool size must be set before any module loads (see src/main/threadpool.ts).
  main: { build: { rollupOptions: { output: { banner: THREADPOOL_BANNER } } } },
  preload: {},
  renderer: {
    resolve: { alias: { '@renderer': resolve('src/renderer/src') } },
    plugins: [react()]
  }
})
