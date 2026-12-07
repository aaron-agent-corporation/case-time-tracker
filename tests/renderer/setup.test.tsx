// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Setup } from '../../src/renderer/src/screens/Setup'
import { installApi, makeState } from './helpers'

describe('Setup', () => {
  it('asks for name and initials, then opens the case folder chooser', async () => {
    const api = installApi(makeState({ profile: null }))
    render(<Setup />)
    await userEvent.type(screen.getByLabelText(/your name/i), 'Ann Attorney')
    await userEvent.type(screen.getByLabelText(/initials/i), 'aa')
    await userEvent.click(screen.getByRole('button', { name: /choose case folder/i }))
    expect(api.setupProfile).toHaveBeenCalledWith('Ann Attorney', 'aa')
    expect(api.addLocation).toHaveBeenCalledTimes(1)
  })

  it('does not continue without a name and initials', async () => {
    const api = installApi(makeState({ profile: null }))
    render(<Setup />)
    await userEvent.click(screen.getByRole('button', { name: /choose case folder/i }))
    expect(api.setupProfile).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(/name and initials/i)
  })

  it('shows the error message when the API rejects', async () => {
    installApi(makeState({ profile: null }), { setupProfile: async () => { throw new Error('Initials must be letters.') } })
    render(<Setup />)
    await userEvent.type(screen.getByLabelText(/your name/i), 'Ann')
    await userEvent.type(screen.getByLabelText(/initials/i), '1')
    await userEvent.click(screen.getByRole('button', { name: /choose case folder/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Initials must be letters.')
  })
})
