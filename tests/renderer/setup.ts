import { afterEach } from 'vitest'

// Only wire up DOM helpers for jsdom test files; core tests stay in plain node.
if (typeof document !== 'undefined') {
  const { cleanup } = await import('@testing-library/react')
  await import('@testing-library/jest-dom/vitest')
  afterEach(() => cleanup())
}
