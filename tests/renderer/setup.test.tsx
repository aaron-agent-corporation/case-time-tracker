// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Setup } from '../../src/renderer/src/screens/Setup'
import { installApi, makeState } from './helpers'

const firstRun = () => makeState({ profile: null, locations: [], officeFilePath: null })

describe('Setup', () => {
  it('asks for name and initials, then opens the case folder chooser', async () => {
    const api = installApi(makeState({ profile: null, locations: [], officeFilePath: null }))
    render(<Setup state={firstRun()} />)
    await userEvent.type(screen.getByLabelText(/your name/i), 'Ann Attorney')
    await userEvent.type(screen.getByLabelText(/initials/i), 'aa')
    await userEvent.click(screen.getByRole('button', { name: /choose case folder/i }))
    expect(api.setupProfile).toHaveBeenCalledWith('Ann Attorney', 'aa')
    expect(api.addLocation).toHaveBeenCalledTimes(1)
  })

  it('does not continue without a name and initials', async () => {
    const api = installApi(makeState({ profile: null, locations: [], officeFilePath: null }))
    render(<Setup state={firstRun()} />)
    await userEvent.click(screen.getByRole('button', { name: /choose case folder/i }))
    expect(api.setupProfile).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(/name and initials/i)
  })

  it('shows the error message when the API rejects', async () => {
    installApi(makeState({ profile: null, locations: [], officeFilePath: null }), { setupProfile: async () => { throw new Error('Initials must be letters.') } })
    render(<Setup state={firstRun()} />)
    await userEvent.type(screen.getByLabelText(/your name/i), 'Ann')
    await userEvent.type(screen.getByLabelText(/initials/i), '1')
    await userEvent.click(screen.getByRole('button', { name: /choose case folder/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Initials must be letters.')
  })

  it('with a profile and a case folder but no office: prefilled, shows the reason, and retries the join (C2)', async () => {
    const s = makeState({ officeFilePath: null, locations: ['/cases'], officeError: 'Initials AA are already used by Andy Apple' })
    const api = installApi(s)
    render(<Setup state={s} />)
    expect(screen.getByLabelText(/your name/i)).toHaveValue('Ann Attorney')
    expect(screen.getByRole('alert')).toHaveTextContent(/already used by Andy Apple/)
    await userEvent.clear(screen.getByLabelText(/initials/i))
    await userEvent.type(screen.getByLabelText(/initials/i), 'AL')
    await userEvent.click(screen.getByRole('button', { name: /join office/i }))
    expect(api.setupProfile).toHaveBeenCalledWith('Ann Attorney', 'AL')
    expect(api.addLocation).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: /existing office file/i }))
    expect(api.chooseOfficeFile).toHaveBeenCalled()
  })
})
