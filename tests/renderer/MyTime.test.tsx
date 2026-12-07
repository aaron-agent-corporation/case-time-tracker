// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MyTime } from '../../src/renderer/src/screens/MyTime'
import { installApi, makeState } from './helpers'
import type { AppState, Entry, MyTimeResult } from '../../src/shared/api'

const ann = { name: 'Ann Attorney', initials: 'AA' }
const bob = { name: 'Bob Barrister', initials: 'BB' }
const entry = (id: string, description = 'Work'): Entry => ({
  id, description, timekeeper: ann, updatedBy: ann,
  start: '2026-12-02T09:00:00-05:00', end: '2026-12-02T10:00:00-05:00',
  actualSeconds: 3600, createdAt: '2026-12-02T10:00:00-05:00', updatedAt: '2026-12-02T10:00:00-05:00'
})
const caseRef = { key: '/cases/Smith', name: 'Smith', locationPath: '/cases' }
const caseDisplay = 'Smith'
const result: MyTimeResult = {
  days: [
    { date: '2026-12-02', billedMinutes: 90, rows: [
      { caseRef, caseDisplay, entry: entry('e1', 'Draft motion'), billedMinutes: 60, stale: false },
      { caseRef, caseDisplay, entry: entry('e2', 'Call'), billedMinutes: 30, stale: true }
    ] },
    { date: '2026-12-03', billedMinutes: 6, rows: [{ caseRef, caseDisplay, entry: entry('e3', 'Email'), billedMinutes: 6, stale: false }] }
  ],
  billedMinutes: 96,
  actualSeconds: 7200
}
const state = (over: Partial<AppState> = {}) =>
  makeState({
    office: { version: 1, billing: { incrementMinutes: 6, rounding: 'up', minimumMinutes: null }, reviewers: ['AA'], timekeepers: [ann, bob] },
    timekeepers: [ann, bob],
    ...over
  })
const show = (s: AppState, over: Record<string, unknown> = {}) => {
  const api = installApi(s, { myTime: vi.fn(async () => result), ...over })
  render(<MyTime state={s} onBack={() => {}} />)
  return api
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 2, 12, 0, 0)) // Wed 2026-12-02 local
})
afterEach(() => vi.useRealTimers())

describe('MyTime', () => {
  it('defaults to today for the user\'s own initials', async () => {
    const api = show(state({ isReviewer: false }))
    await screen.findByText('Draft motion')
    expect(api.myTime).toHaveBeenCalledWith({ from: '2026-12-02', to: '2026-12-02', timekeeper: 'AA' })
    expect(screen.queryByLabelText('Timekeeper')).toBeNull()
  })

  it('switches to this week and custom ranges', async () => {
    const api = show(state({ isReviewer: false }))
    await screen.findByText('Draft motion')
    await userEvent.click(screen.getByRole('button', { name: 'This week' }))
    await vi.waitFor(() => expect(api.myTime).toHaveBeenLastCalledWith({ from: '2026-11-30', to: '2026-12-06', timekeeper: 'AA' }))
    await userEvent.click(screen.getByRole('button', { name: 'Custom' }))
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-01' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-15' } })
    await vi.waitFor(() => expect(api.myTime).toHaveBeenLastCalledWith({ from: '2026-11-01', to: '2026-11-15', timekeeper: 'AA' }))
    await userEvent.click(screen.getByRole('button', { name: 'Today' }))
    await vi.waitFor(() => expect(api.myTime).toHaveBeenLastCalledWith({ from: '2026-12-02', to: '2026-12-02', timekeeper: 'AA' }))
  })

  it('groups by day with totals and marks stale rows', async () => {
    show(state())
    const day = (await screen.findByText('2026-12-02')).closest('section')!
    expect(within(day).getByText('1.5 hrs')).toBeInTheDocument()
    expect(within(day).getByText(/may be out of date/)).toBeInTheDocument()
    const day2 = screen.getByText('2026-12-03').closest('section')!
    expect(within(day2).getAllByText('0.1 hrs')).toHaveLength(2) // the row and the day total
    expect(screen.getByText('Total: 1.6 hrs')).toBeInTheDocument()
  })

  it('offers the timekeeper picker, with Everyone, only to reviewers', async () => {
    const api = show(state({ isReviewer: true }))
    await screen.findByText('Draft motion')
    const picker = screen.getByLabelText('Timekeeper')
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['Me (AA)', 'Bob Barrister (BB)', 'Everyone'])
    await userEvent.selectOptions(picker, 'everyone')
    await vi.waitFor(() => expect(api.myTime).toHaveBeenLastCalledWith({ from: '2026-12-02', to: '2026-12-02', timekeeper: 'everyone' }))
    await userEvent.selectOptions(picker, 'BB')
    await vi.waitFor(() => expect(api.myTime).toHaveBeenLastCalledWith({ from: '2026-12-02', to: '2026-12-02', timekeeper: 'BB' }))
  })

  it('exports and reports the saved path; cancel shows nothing', async () => {
    const exportMyTime = vi.fn(async () => '/tmp/My Time.xlsx')
    const api = show(state(), { exportMyTime })
    await screen.findByText('Draft motion')
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    expect(api.exportMyTime).toHaveBeenCalledWith({ from: '2026-12-02', to: '2026-12-02', timekeeper: 'AA' })
    expect(await screen.findByText('Saved to /tmp/My Time.xlsx')).toBeInTheDocument()
    exportMyTime.mockResolvedValueOnce(null as never)
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    await vi.waitFor(() => expect(exportMyTime).toHaveBeenCalledTimes(2))
    expect(screen.queryByText(/Saved to/)).toBeNull()
  })

  it('shows query and export failures', async () => {
    show(state(), { exportMyTime: vi.fn(async () => { throw new Error('Disk full.') }) })
    await screen.findByText('Draft motion')
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Disk full.')
  })

  it('opens an editable row in the entry form and saves through updateEntry', async () => {
    const listEntries = vi.fn(async () => ({ entries: [{ ...entry('e1', 'Draft motion'), canEdit: true }], fromBackupOnly: false }))
    const api = show(state(), { listEntries })
    await userEvent.click(await screen.findByRole('button', { name: /Draft motion/ }))
    expect(listEntries).toHaveBeenCalledWith('/cases/Smith')
    const desc = await screen.findByLabelText(/description/i)
    await userEvent.type(desc, ' v2')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await vi.waitFor(() => expect(api.updateEntry).toHaveBeenCalledWith('/cases/Smith', 'e1', expect.objectContaining({ description: 'Draft motion v2' })))
    await vi.waitFor(() => expect(screen.queryByLabelText(/description/i)).toBeNull())
  })

  it('keeps the form open and shows the error when saving fails', async () => {
    const listEntries = vi.fn(async () => ({ entries: [{ ...entry('e1', 'Draft motion'), canEdit: true }], fromBackupOnly: false }))
    show(state(), { listEntries, updateEntry: vi.fn(async () => { throw new Error('Ledger locked.') }) })
    await userEvent.click(await screen.findByRole('button', { name: /Draft motion/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Ledger locked.')
    expect(screen.getByLabelText(/description/i)).toBeInTheDocument()
  })

  it('deletes after confirmation, and a failed delete stays open with an error', async () => {
    const listEntries = vi.fn(async () => ({ entries: [{ ...entry('e1', 'Draft motion'), canEdit: true }], fromBackupOnly: false }))
    const api = show(state(), { listEntries, deleteEntry: vi.fn(async () => { throw new Error('Nope.') }) })
    await userEvent.click(await screen.findByRole('button', { name: /Draft motion/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete entry' }))
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete' }))
    expect(api.deleteEntry).toHaveBeenCalledWith('/cases/Smith', 'e1')
    expect(await screen.findByRole('alert')).toHaveTextContent('Nope.')
    expect(screen.getByLabelText(/description/i)).toBeInTheDocument()
  })

  it('does not allow editing rows the user cannot edit', async () => {
    const listEntries = vi.fn(async () => ({ entries: [{ ...entry('e1', 'Draft motion'), timekeeper: bob, canEdit: false }], fromBackupOnly: false }))
    show(state(), { listEntries })
    await userEvent.click(await screen.findByRole('button', { name: /Draft motion/ }))
    await screen.findByText(/cannot be edited/i)
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Delete entry' })).toBeNull()
  })
})

describe('MyTime: same-named cases (I7)', () => {
  it('shows each row with its case display name, so two Smith folders look different', async () => {
    const two: MyTimeResult = {
      days: [{ date: '2026-12-02', billedMinutes: 120, rows: [
        { caseRef, caseDisplay: 'Smith (Shared/Clients)', entry: entry('x1', 'One'), billedMinutes: 60, stale: false },
        { caseRef: { key: '/archive/Smith', name: 'Smith', locationPath: '/archive' }, caseDisplay: 'Smith (Shared/Archive)',
          entry: entry('x2', 'Two'), billedMinutes: 60, stale: false }
      ] }],
      billedMinutes: 120,
      actualSeconds: 7200
    }
    show(state(), { myTime: vi.fn(async () => two) })
    expect(await screen.findByText('Smith (Shared/Clients)')).toBeInTheDocument()
    expect(screen.getByText('Smith (Shared/Archive)')).toBeInTheDocument()
  })

  it('lists everyone with time in the picker, including people who haven\'t joined the office', async () => {
    const jordan = { name: 'Jordan Reed', initials: 'JR' }
    show(state({ isReviewer: true, timekeepers: [ann, bob, jordan] }))
    await screen.findByText('Draft motion')
    expect(within(screen.getByLabelText('Timekeeper')).getAllByRole('option').map((o) => o.textContent))
      .toEqual(['Me (AA)', 'Bob Barrister (BB)', 'Jordan Reed (JR)', 'Everyone'])
  })

  it('shows whose time each row is and who edited it', async () => {
    const edited: MyTimeResult = {
      days: [{ date: '2026-12-02', billedMinutes: 66, rows: [
        { caseRef, caseDisplay, entry: { ...entry('e1', 'Draft motion'), timekeeper: bob,
          edited: { by: ann, at: '2026-12-03T08:00:00-05:00', originalStart: '2026-12-02T09:00:00-05:00', originalEnd: '2026-12-02T09:30:00-05:00' } },
          billedMinutes: 60, stale: false },
        { caseRef, caseDisplay, entry: entry('e2', 'Call'), billedMinutes: 6, stale: false }
      ] }],
      billedMinutes: 66, actualSeconds: 3960
    }
    show(state({ isReviewer: true }), { myTime: vi.fn(async () => edited) })
    const first = (await screen.findByText('Draft motion')).closest('li') as HTMLElement
    expect(within(first).getByText('Bob Barrister')).toBeInTheDocument()
    expect(within(first).getByText('Edited by Ann Attorney (AA) on 2026-12-03 8:00 AM; originally 9:00 AM–9:30 AM')).toBeInTheDocument()
    const second = screen.getByText('Call').closest('li') as HTMLElement
    expect(within(second).getByText('Ann Attorney')).toBeInTheDocument()
    expect(within(second).queryByText(/Edited by/)).toBeNull()
  })
})
