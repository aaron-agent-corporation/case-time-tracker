// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EntryForm } from '../../src/renderer/src/components/EntryForm'
import { CaseDetail } from '../../src/renderer/src/screens/CaseDetail'
import { installApi, makeState } from './helpers'
import type { Entry } from '../../src/shared/api'

const who = { name: 'Ann Attorney', initials: 'AA' }
const entry = (id: string, canEdit: boolean, description = 'Work'): Entry & { canEdit: boolean } => ({
  id, canEdit, description, timekeeper: who, updatedBy: who,
  start: '2026-12-06T09:00:00-05:00', end: '2026-12-06T10:00:00-05:00',
  actualSeconds: 3600, createdAt: '2026-12-06T10:00:00-05:00', updatedAt: '2026-12-06T10:00:00-05:00'
})

function setField(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

describe('EntryForm', () => {
  it('rejects end at or before start inline', async () => {
    const onSubmit = vi.fn()
    render(<EntryForm submitLabel="Save" onSubmit={onSubmit} onCancel={() => {}} />)
    setField(/start date/i, '2026-12-06'); setField(/start time/i, '10:00')
    setField(/end date/i, '2026-12-06'); setField(/end time/i, '10:00')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/end time must be after the start/i)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('submits ISO times with the local offset', async () => {
    const onSubmit = vi.fn()
    render(<EntryForm submitLabel="Save" onSubmit={onSubmit} onCancel={() => {}} />)
    setField(/start date/i, '2026-12-06'); setField(/start time/i, '09:15')
    setField(/end date/i, '2026-12-06'); setField(/end time/i, '10:45')
    await userEvent.type(screen.getByLabelText(/description/i), 'Call')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const v = onSubmit.mock.calls[0][0]
    expect(v.start).toMatch(/^2026-12-06T09:15:00[+-]\d\d:\d\d$/)
    expect(v.end).toMatch(/^2026-12-06T10:45:00[+-]\d\d:\d\d$/)
    expect(v.description).toBe('Call')
  })

  it('keeps original start and end exactly when only the description changes', async () => {
    const onSubmit = vi.fn()
    const initial = { start: '2026-12-06T09:00:25-05:00', end: '2026-12-06T09:07:50-05:00', description: 'old' }
    render(<EntryForm initial={initial} submitLabel="Save" onSubmit={onSubmit} onCancel={() => {}} />)
    await userEvent.type(screen.getByLabelText(/description/i), ' more')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSubmit).toHaveBeenCalledWith({ ...initial, description: 'old more' })
  })

  it('shows a rejected submit as an error', async () => {
    render(<EntryForm submitLabel="Save" onSubmit={async () => { throw new Error('Not allowed.') }} onCancel={() => {}}
      initial={{ start: '2026-12-06T09:00:00-05:00', end: '2026-12-06T10:00:00-05:00', description: '' }} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed.')
  })
})

describe('CaseDetail', () => {
  const entries = [entry('mine', true, 'My work'), entry('theirs', false, 'Other work')]

  it('says who edited an entry under its description', async () => {
    const bob = { name: 'Bob Brown', initials: 'BB' }
    const edited = { ...entry('e1', true, 'Edited work'), edited: { by: bob, at: '2026-12-07T08:00:00-05:00', originalStart: '2026-12-06T09:00:00-05:00', originalEnd: '2026-12-06T09:30:00-05:00' } }
    installApi(makeState(), { listEntries: async () => ({ entries: [edited, entry('e2', true, 'Plain work')], fromBackupOnly: false }) })
    render(<CaseDetail caseKey="/c" caseName="Adams" onBack={() => {}} />)
    const row = (await screen.findByText('Edited work')).closest('tr') as HTMLElement
    expect(within(row).getByText('Edited by Bob Brown (BB) on 2026-12-07 8:00 AM; originally 9:00 AM–9:30 AM')).toBeInTheDocument()
    expect(within(screen.getByText('Plain work').closest('tr') as HTMLElement).queryByText(/Edited by/)).toBeNull()
  })

  it('hides edit and delete when canEdit is false', async () => {
    installApi(makeState(), { listEntries: async () => ({ entries, fromBackupOnly: false }) })
    render(<CaseDetail caseKey="/c" caseName="Adams" onBack={() => {}} />)
    const mine = (await screen.findByText('My work')).closest('tr') as HTMLElement
    const theirs = screen.getByText('Other work').closest('tr') as HTMLElement
    expect(within(mine).getByRole('button', { name: /edit/i })).toBeInTheDocument()
    expect(within(mine).getByRole('button', { name: /delete/i })).toBeInTheDocument()
    expect(within(theirs).queryByRole('button', { name: /edit/i })).toBeNull()
    expect(within(theirs).queryByRole('button', { name: /delete/i })).toBeNull()
    expect(within(theirs).getByRole('button', { name: /history/i })).toBeInTheDocument()
  })

  it('asks for confirmation before deleting', async () => {
    const api = installApi(makeState(), { listEntries: async () => ({ entries, fromBackupOnly: false }) })
    render(<CaseDetail caseKey="/c" caseName="Adams" onBack={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /delete/i }))
    expect(api.deleteEntry).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(api.deleteEntry).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /yes, delete/i }))
    expect(api.deleteEntry).toHaveBeenCalledWith('/c', 'mine')
  })

  it('shows the history of an entry', async () => {
    const rec = { kind: 'create', entryId: 'mine', at: '2026-12-06T10:00:00-05:00', by: who, timekeeper: who,
      values: { start: entries[0].start, end: entries[0].end, description: 'My work' } }
    const api = installApi(makeState(), { listEntries: async () => ({ entries, fromBackupOnly: false }), history: vi.fn(async () => [rec]) })
    render(<CaseDetail caseKey="/c" caseName="Adams" onBack={() => {}} />)
    const mine = (await screen.findByText('My work')).closest('tr') as HTMLElement
    await userEvent.click(within(mine).getByRole('button', { name: /history/i }))
    expect(api.history).toHaveBeenCalledWith('/c', 'mine')
    expect(await screen.findByRole('dialog')).toHaveTextContent(/created/i)
  })

  it('calls the description typed on stopping part of creating, and later changes edits', async () => {
    const vals = (description: string) => ({ start: entries[0].start, end: entries[0].end, description })
    const recs = [
      { kind: 'create', entryId: 'mine', at: '2026-12-06T10:00:00-05:00', by: who, timekeeper: who, values: vals('') },
      { kind: 'update', entryId: 'mine', at: '2026-12-06T10:00:09-05:00', by: who, values: vals('My work'), initial: true },
      { kind: 'update', entryId: 'mine', at: '2026-12-06T11:00:00-05:00', by: who, values: vals('My reworded work') }
    ]
    installApi(makeState(), { listEntries: async () => ({ entries, fromBackupOnly: false }), history: vi.fn(async () => recs) })
    render(<CaseDetail caseKey="/c" caseName="Adams" onBack={() => {}} />)
    const mine = (await screen.findByText('My work')).closest('tr') as HTMLElement
    await userEvent.click(within(mine).getByRole('button', { name: /history/i }))
    const items = within(await screen.findByRole('dialog')).getAllByRole('listitem').map((li) => li.textContent)
    expect(items[0]).toMatch(/Created by Ann Attorney/)
    expect(items[1]).toMatch(/Described when the timer stopped by Ann Attorney/)
    expect(items[2]).toMatch(/Edited by Ann Attorney/)
  })

  it('notes entries shown from the local backup', async () => {
    installApi(makeState(), { listEntries: async () => ({ entries, fromBackupOnly: true }) })
    render(<CaseDetail caseKey="/c" caseName="Adams" onBack={() => {}} />)
    expect(await screen.findByText(/local backup/i)).toBeInTheDocument()
  })

  it('adds a manual entry', async () => {
    const api = installApi(makeState(), { listEntries: async () => ({ entries: [], fromBackupOnly: false }) })
    render(<CaseDetail caseKey="/c" caseName="Adams" onBack={() => {}} />)
    await userEvent.click(await screen.findByRole('button', { name: /add manual entry/i }))
    setField(/start date/i, '2026-12-06'); setField(/start time/i, '09:00')
    setField(/end date/i, '2026-12-06'); setField(/end time/i, '09:30')
    await userEvent.click(screen.getByRole('button', { name: /add entry/i }))
    expect(api.addManual).toHaveBeenCalledWith('/c', expect.objectContaining({ description: '' }))
  })
})
