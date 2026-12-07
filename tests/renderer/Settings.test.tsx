// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Settings } from '../../src/renderer/src/screens/Settings'
import { installApi, makeState } from './helpers'
import type { AppState } from '../../src/shared/api'

const ann = { name: 'Ann Attorney', initials: 'AA' }
const bob = { name: 'Bob Barrister', initials: 'BB' }
const office = (over = {}) => ({
  version: 1 as const,
  billing: { incrementMinutes: 6, rounding: 'up' as const, minimumMinutes: null },
  reviewers: ['AA'],
  timekeepers: [ann, bob],
  ...over
})
const base = (over: Partial<AppState> = {}) =>
  makeState({
    locations: ['/cases', '/gone'],
    folders: [
      { locationPath: '/cases', name: 'Smith', excluded: false },
      { locationPath: '/cases', name: 'Jones', excluded: true }
    ],
    unavailableLocations: ['/gone'],
    office: office(),
    isReviewer: true,
    officeFilePath: '/cases/.timeledger-office.json',
    ...over
  })
const show = (s: AppState, over: Record<string, unknown> = {}) => {
  const api = installApi(s, over)
  render(<Settings state={s} onBack={() => {}} />)
  return api
}

describe('Settings: changing name and initials (C2)', () => {
  it('is allowed while this install has no entries', async () => {
    const api = show(base({ canChangeProfile: true }))
    const profile = screen.getByRole('region', { name: 'Profile' })
    await userEvent.click(within(profile).getByRole('button', { name: /change name or initials/i }))
    await userEvent.clear(within(profile).getByLabelText(/initials/i))
    await userEvent.type(within(profile).getByLabelText(/initials/i), 'AN')
    await userEvent.click(within(profile).getByRole('button', { name: /save/i }))
    expect(api.setupProfile).toHaveBeenCalledWith('Ann Attorney', 'AN')
  })

  it('shows the error when the new initials are refused', async () => {
    show(base({ canChangeProfile: true }), { setupProfile: vi.fn(async () => { throw new Error('Initials BB are already used by Bob Barrister') }) })
    const profile = screen.getByRole('region', { name: 'Profile' })
    await userEvent.click(within(profile).getByRole('button', { name: /change name or initials/i }))
    await userEvent.click(within(profile).getByRole('button', { name: /save/i }))
    expect(await within(profile).findByRole('alert')).toHaveTextContent(/already used by Bob Barrister/)
  })

  it('is disabled once entries exist', () => {
    show(base({ canChangeProfile: false }))
    const profile = screen.getByRole('region', { name: 'Profile' })
    expect(within(profile).getByRole('button', { name: /change name or initials/i })).toBeDisabled()
  })
})

describe('Settings: profile and locations', () => {
  it('shows the profile read-only', () => {
    show(base())
    const profile = screen.getByRole('region', { name: 'Profile' })
    expect(within(profile).getByText('Ann Attorney')).toBeInTheDocument()
    expect(within(profile).getByText('AA')).toBeInTheDocument()
    expect(within(profile).queryByRole('textbox')).toBeNull()
  })

  it('lists locations with folder checkboxes and labels unreachable ones', async () => {
    const api = show(base())
    expect(screen.getByRole('checkbox', { name: 'Smith' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Jones' })).not.toBeChecked()
    expect(screen.getByText('Not reachable')).toBeInTheDocument()
    expect(screen.getByText('/gone')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Smith' }))
    expect(api.setExcluded).toHaveBeenCalledWith('/cases', 'Smith', true)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Jones' }))
    expect(api.setExcluded).toHaveBeenCalledWith('/cases', 'Jones', false)
  })

  it('adds and removes locations through the API and shows API errors', async () => {
    const api = show(base(), { addLocation: vi.fn(async () => { throw new Error('That folder overlaps an existing location.') }) })
    await userEvent.click(screen.getByRole('button', { name: /add case folder/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('overlaps')
    await userEvent.click(screen.getByRole('button', { name: 'Remove /cases' }))
    expect(api.removeLocation).toHaveBeenCalledWith('/cases')
  })
})

describe('Settings: office', () => {
  it('is read-only for non-reviewers', () => {
    show(base({ isReviewer: false }))
    expect(screen.queryByRole('button', { name: /save billing/i })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: /reviewer/i })).toBeNull()
    expect(screen.getByText(/6 minutes/)).toBeInTheDocument()
    expect(screen.getByText(/rounded up/i)).toBeInTheDocument()
    expect(screen.getByText(/Ann Attorney \(AA\) — reviewer/)).toBeInTheDocument()
    expect(screen.getByText(/Bob Barrister \(BB\)$/)).toBeInTheDocument()
  })

  it('saves billing then offers a ledger rebuild', async () => {
    const api = show(base())
    await userEvent.selectOptions(screen.getByLabelText('Billing increment'), '15')
    await userEvent.selectOptions(screen.getByLabelText('Rounding'), 'nearest')
    await userEvent.click(screen.getByLabelText('Minimum minutes'))
    fireEvent.change(screen.getByLabelText('Minimum minutes value'), { target: { value: '12' } })
    await userEvent.click(screen.getByRole('button', { name: /save billing/i }))
    expect(api.updateBilling).toHaveBeenCalledWith({ incrementMinutes: 15, rounding: 'nearest', minimumMinutes: 12 })
    await userEvent.click(await screen.findByRole('button', { name: 'Rebuild all ledgers now' }))
    expect(api.rebuildAllLedgers).toHaveBeenCalled()
  })

  it('supports custom increments and does not offer rebuild when save fails', async () => {
    const api = show(base(), { updateBilling: vi.fn(async () => { throw new Error('Office file is locked.') }) })
    await userEvent.selectOptions(screen.getByLabelText('Billing increment'), 'custom')
    fireEvent.change(screen.getByLabelText('Custom increment minutes'), { target: { value: '10' } })
    await userEvent.click(screen.getByRole('button', { name: /save billing/i }))
    expect(api.updateBilling).toHaveBeenCalledWith({ incrementMinutes: 10, rounding: 'up', minimumMinutes: null })
    expect(await screen.findByRole('alert')).toHaveTextContent('locked')
    expect(screen.queryByRole('button', { name: 'Rebuild all ledgers now' })).toBeNull()
  })

  it('toggles reviewers and shows a refusal', async () => {
    const api = show(base(), { setReviewer: vi.fn(async () => { throw new Error('There must be at least one reviewer.') }) })
    expect(screen.getByRole('checkbox', { name: /Ann Attorney.*reviewer/i })).toBeChecked()
    await userEvent.click(screen.getByRole('checkbox', { name: /Bob Barrister.*reviewer/i }))
    expect(api.setReviewer).toHaveBeenCalledWith('BB', true)
    expect(await screen.findByRole('alert')).toHaveTextContent('at least one reviewer')
  })

  it('shows the stale notice, the file path, and chooses another office file', async () => {
    const api = show(base({ officeStale: true }))
    expect(screen.getByText('Office settings file not reachable — using last known settings')).toBeInTheDocument()
    expect(screen.getByText('/cases/.timeledger-office.json')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Use a different office file…' }))
    expect(api.chooseOfficeFile).toHaveBeenCalled()
  })
})

describe('Settings: timers', () => {
  it('saves timer prefs', async () => {
    const api = show(base())
    const long = screen.getByLabelText(/long-running/i)
    await userEvent.clear(long)
    await userEvent.type(long, '240')
    await userEvent.tab()
    expect(api.setLocalPrefs).toHaveBeenCalledWith({ longRunningMinutes: 240 })
    const idle = screen.getByLabelText(/idle/i)
    await userEvent.clear(idle)
    await userEvent.type(idle, '20')
    await userEvent.tab()
    expect(api.setLocalPrefs).toHaveBeenCalledWith({ idleMinutes: 20 })
    await userEvent.click(screen.getByLabelText(/launch at login/i))
    expect(api.setLocalPrefs).toHaveBeenCalledWith({ launchAtLogin: true })
  })

  it('rejects invalid minutes without calling the API', async () => {
    const api = show(base())
    const long = screen.getByLabelText(/long-running/i)
    await userEvent.clear(long)
    await userEvent.type(long, '0')
    await userEvent.tab()
    expect(api.setLocalPrefs).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
})
