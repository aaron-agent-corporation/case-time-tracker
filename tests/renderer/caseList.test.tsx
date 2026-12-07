// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CaseList } from '../../src/renderer/src/screens/CaseList'
import { App } from '../../src/renderer/src/App'
import { caseRow, installApi, makeState } from './helpers'

const noop = () => {}
const props = { onOpenCase: noop, onSettings: noop, onMyTime: noop }

describe('CaseList', () => {
  const cases = [
    caseRow('Smith v. Jones', { todayMinutes: 72 }),
    caseRow('Adams, J.', { todayMinutes: 36 }),
    caseRow('Baker Estate', { display: 'Baker Estate (Probate)' })
  ]

  it('filters by search text without reordering', async () => {
    installApi(makeState({ cases }))
    const state = makeState({ cases })
    render(<CaseList state={state} {...props} />)
    expect(screen.getAllByTestId('case-row').map((r) => r.textContent)).toHaveLength(3)
    await userEvent.type(screen.getByRole('searchbox'), 'baker')
    const rows = screen.getAllByTestId('case-row')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent('Baker Estate (Probate)')
  })

  it('shows display names and today hours', () => {
    installApi(makeState({ cases }))
    render(<CaseList state={makeState({ cases })} {...props} />)
    const row = screen.getByText('Smith v. Jones').closest('[data-testid="case-row"]') as HTMLElement
    expect(within(row).getByText(/today 1\.2/)).toBeInTheDocument()
  })

  it('shows today hours like the rest of the app: 15 min is 0.25, not 0.3 (M8)', () => {
    const quarter = [caseRow('Quarter', { todayMinutes: 15 }), caseRow('Hour', { todayMinutes: 60 })]
    installApi(makeState({ cases: quarter }))
    render(<CaseList state={makeState({ cases: quarter })} {...props} />)
    const row = (name: string) => screen.getByText(name).closest('[data-testid="case-row"]') as HTMLElement
    expect(within(row('Quarter')).getByText('today 0.25')).toBeInTheDocument()
    expect(within(row('Hour')).getByText('today 1.0')).toBeInTheDocument()
  })

  it('starts a case when its row is clicked', async () => {
    const api = installApi(makeState({ cases }))
    render(<CaseList state={makeState({ cases })} {...props} />)
    await userEvent.click(screen.getByRole('button', { name: /start adams, j\./i }))
    expect(api.startTimer).toHaveBeenCalledWith('/cases/Adams, J.')
  })

  it('shows the running case first with a ticking clock and Stop', async () => {
    const start = new Date(Date.now() - 3725_000).toISOString()
    const state = makeState({
      cases,
      running: { caseRef: cases[0], start, lastConfirmedAt: start, display: 'Smith v. Jones' }
    })
    const api = installApi(state)
    render(<CaseList state={state} {...props} />)
    const running = screen.getByTestId('running')
    expect(running).toHaveTextContent('Smith v. Jones')
    expect(running).toHaveTextContent(/1:02:0\d/)
    await userEvent.click(within(running).getByRole('button', { name: /stop/i }))
    expect(api.stopTimer).toHaveBeenCalled()
    // not duplicated in the list below
    expect(screen.getAllByTestId('case-row')).toHaveLength(2)
  })

  it('greys out unavailable cases and cannot start them', async () => {
    const list = [caseRow('Gone', { available: false })]
    const api = installApi(makeState({ cases: list }))
    render(<CaseList state={makeState({ cases: list })} {...props} />)
    const row = screen.getByTestId('case-row')
    expect(row).toHaveTextContent('Folder not found')
    expect(row).toHaveClass('unavailable')
    await userEvent.click(row)
    expect(api.startTimer).not.toHaveBeenCalled()
    expect(within(row).getByRole('button', { name: /start gone/i })).toBeDisabled()
  })

  it('shows pending and ledger-waiting badges only when non-empty', () => {
    installApi(makeState())
    const { rerender } = render(<CaseList state={makeState()} {...props} />)
    expect(screen.queryByText(/pending/i)).toBeNull()
    expect(screen.queryByText(/ledger waiting/i)).toBeNull()
    rerender(<CaseList state={makeState({ pendingCount: 2, ledgerWaiting: ['Smith v. Jones'] })} {...props} />)
    expect(screen.getByText(/2 entries pending/i)).toBeInTheDocument()
    expect(screen.getByText(/ledger waiting: smith v\. jones/i)).toBeInTheDocument()
  })

  it('calls the nav slots', async () => {
    installApi(makeState())
    let hit = ''
    render(<CaseList state={makeState()} onOpenCase={noop} onSettings={() => (hit = 's')} onMyTime={() => (hit += 'm')} />)
    await userEvent.click(screen.getByRole('button', { name: /settings/i }))
    await userEvent.click(screen.getByRole('button', { name: /my time/i }))
    expect(hit).toBe('sm')
  })
})

describe('App', () => {
  it('shows Setup when there is no profile', async () => {
    installApi(makeState({ profile: null }))
    render(<App />)
    expect(await screen.findByLabelText(/your name/i)).toBeInTheDocument()
  })

  it('shows the case list, and a dismissible warnings banner', async () => {
    const api = installApi(makeState({ cases: [caseRow('Adams')], warnings: ['Office file is stale'] }))
    render(<App />)
    expect(await screen.findByText('Adams')).toBeInTheDocument()
    expect(screen.getByText('Office file is stale')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /dismiss/i }))
    expect(screen.queryByText('Office file is stale')).toBeNull()
    await act(async () => api.emitState(makeState({ cases: [caseRow('Adams')], warnings: ['Office file is stale'] })))
    expect(screen.queryByText('Office file is stale')).toBeNull()
  })

  it('shows an asked-for prompt dialog in the main window', async () => {
    const api = installApi(makeState())
    render(<App />)
    await screen.findByRole('searchbox')
    // Timer questions arrive in the state (I6), not as a one-off prompt event.
    await act(async () =>
      api.emitState(makeState({ timerPrompts: [{ type: 'long-running', caseName: 'Adams', start: '2026-12-06T09:00:00-05:00', lastConfirmedAt: '2026-12-06T09:00:00-05:00' }] }))
    )
    expect(screen.getByRole('dialog')).toHaveTextContent(/still working on adams/i)
  })

  it('routes #/prompt to the describe prompt screen', async () => {
    const api = installApi(makeState())
    window.location.hash = '#/prompt'
    render(<App />)
    await act(async () => api.emitPrompt({ type: 'describe', caseKey: 'k', entryId: 'e', caseName: 'Adams', actualSeconds: 600 }))
    expect(screen.getByLabelText(/what did you work on/i)).toBeInTheDocument()
    window.location.hash = ''
  })
})
