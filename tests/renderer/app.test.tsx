// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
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

describe('App: open timer questions come from the state (I6)', () => {
  const ask = { type: 'ask-end-time' as const, caseName: 'Smith', start: '2026-12-06T08:00:00-05:00', lastConfirmedAt: '2026-12-06T08:00:00-05:00' }

  it('shows the dialog for a question already open when the window (re)loads, with no prompt event', async () => {
    installApi(makeState({ timerPrompts: [ask] }))
    render(<App />)
    expect(await screen.findByRole('dialog')).toHaveTextContent(/when did you stop working on smith/i)
  })

  it('closes the dialog when the state says the question was answered, and shows the next one', async () => {
    const api = installApi(makeState({ timerPrompts: [ask] }))
    render(<App />)
    await screen.findByRole('dialog')
    act(() =>
      api.emitState(makeState({ timerPrompts: [{ type: 'long-running', caseName: 'Adams', start: ask.start, lastConfirmedAt: ask.start }] }))
    )
    expect(await screen.findByRole('dialog')).toHaveTextContent(/still working on adams/i)
    act(() => api.emitState(makeState({ timerPrompts: [] })))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a prompt event alone does not open a second copy of the dialog', async () => {
    const api = installApi(makeState({ timerPrompts: [ask] }))
    render(<App />)
    await screen.findByRole('dialog')
    act(() => api.emitPrompt(ask))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })
})
