// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../../src/renderer/src/App'
import { installApi, makeState, type MockApi } from './helpers'

describe('App: first run (C2)', () => {
  it('stays on Setup and shows why joining the office failed when the initials are taken', async () => {
    const taken = 'Initials AA are already used by Andy Apple'
    let api: MockApi
    api = installApi(makeState({ profile: null, locations: [], officeFilePath: null }), {
      // The profile is saved (and pushed) before the folder is chosen; the join then fails.
      setupProfile: vi.fn(async () => api.emitState(makeState({ locations: [], officeFilePath: null }))),
      addLocation: vi.fn(async () => {
        api.emitState(makeState({ locations: ['/cases'], officeFilePath: null, officeError: taken }))
        throw Object.assign(new Error(taken), { name: 'InitialsTakenError' })
      })
    })
    render(<App />)
    await userEvent.type(await screen.findByLabelText(/your name/i), 'Ann Attorney')
    await userEvent.type(screen.getByLabelText(/initials/i), 'AA')
    await userEvent.click(screen.getByRole('button', { name: /choose case folder/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(taken)
    expect(screen.getByRole('heading', { name: /welcome/i })).toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).toBeNull() // not let into the case list
  })

  it('a profile without an office (e.g. after a restart) opens on Setup with the saved reason', async () => {
    installApi(makeState({ officeFilePath: null, officeError: "Couldn't create the office settings file" }))
    render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn't create the office settings file/i)
    expect(screen.queryByRole('searchbox')).toBeNull()
  })
})
