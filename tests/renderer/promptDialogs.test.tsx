// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PromptDialog } from '../../src/renderer/src/components/PromptDialogs'
import { installApi, makeState } from './helpers'
import { toLocalIso } from '../../src/core/time'

const start = '2026-12-06T08:00:00-05:00'

describe('PromptDialogs', () => {
  it('long-running: Yes keeps working', async () => {
    const api = installApi(makeState())
    render(<PromptDialog prompt={{ type: 'long-running', caseName: 'Adams', start, lastConfirmedAt: start }} onDone={() => {}} />)
    expect(screen.getByRole('dialog')).toHaveTextContent(/still working on adams/i)
    await userEvent.click(screen.getByRole('button', { name: /^yes/i }))
    expect(api.answerLongRunning).toHaveBeenCalledWith('still-working')
  })

  it('long-running: Stop and set end time sends the chosen time', async () => {
    const api = installApi(makeState())
    render(<PromptDialog prompt={{ type: 'long-running', caseName: 'Adams', start, lastConfirmedAt: start }} onDone={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /stop and set end time/i }))
    fireEvent.change(screen.getByLabelText(/end date/i), { target: { value: '2026-12-06' } })
    fireEvent.change(screen.getByLabelText(/end time/i), { target: { value: '11:30' } })
    await userEvent.click(screen.getByRole('button', { name: /stop timer/i }))
    const arg = api.answerLongRunning.mock.calls[0][0] as { endAt: string }
    expect(arg.endAt).toMatch(/^2026-12-06T11:30:00[+-]\d\d:\d\d$/)
  })

  it('long-running: an end time before the start is rejected', async () => {
    const api = installApi(makeState())
    render(<PromptDialog prompt={{ type: 'long-running', caseName: 'Adams', start, lastConfirmedAt: start }} onDone={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /stop and set end time/i }))
    fireEvent.change(screen.getByLabelText(/end date/i), { target: { value: '2026-12-06' } })
    fireEvent.change(screen.getByLabelText(/end time/i), { target: { value: '06:00' } })
    await userEvent.click(screen.getByRole('button', { name: /stop timer/i }))
    expect(screen.getByRole('alert')).toHaveTextContent(/after the start/i)
    expect(api.answerLongRunning).not.toHaveBeenCalled()
  })

  it.each([
    [/keep it/i, 'keep'],
    [/discard idle time/i, 'discard-idle'],
    [/stop at when you left/i, 'stop-at-idle']
  ])('idle: %s', async (name, choice) => {
    const api = installApi(makeState())
    render(<PromptDialog prompt={{ type: 'idle', caseName: 'Adams', idleStartedAt: start, idleMinutes: 42 }} onDone={() => {}} />)
    expect(screen.getByRole('dialog')).toHaveTextContent(/away 42 min/i)
    await userEvent.click(screen.getByRole('button', { name }))
    expect(api.answerIdle).toHaveBeenCalledWith(choice)
  })

  it('ask-end-time: sends the end time or discards', async () => {
    const api = installApi(makeState())
    const { unmount } = render(<PromptDialog prompt={{ type: 'ask-end-time', caseName: 'Adams', start, lastConfirmedAt: start }} onDone={() => {}} />)
    fireEvent.change(screen.getByLabelText(/end date/i), { target: { value: '2026-12-06' } })
    fireEvent.change(screen.getByLabelText(/end time/i), { target: { value: '17:00' } })
    await userEvent.click(screen.getByRole('button', { name: /save end time/i }))
    expect((api.answerEndTime.mock.calls[0][0] as string)).toMatch(/^2026-12-06T17:00:00/)
    unmount()
    render(<PromptDialog prompt={{ type: 'ask-end-time', caseName: 'Adams', start, lastConfirmedAt: start }} onDone={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /discard/i }))
    expect(api.answerEndTime).toHaveBeenLastCalledWith('discard')
  })

  describe('the end-time picker starts at the last time you confirmed you were working (M9)', () => {
    // Local 9:30 on Dec 6 (built locally so the test doesn't depend on the machine's time zone).
    const confirmed = toLocalIso(new Date(2026, 11, 6, 9, 30))
    it('ask-end-time', () => {
      installApi(makeState())
      render(<PromptDialog prompt={{ type: 'ask-end-time', caseName: 'Adams', start, lastConfirmedAt: confirmed }} onDone={() => {}} />)
      expect(screen.getByLabelText(/end date/i)).toHaveValue('2026-12-06')
      expect(screen.getByLabelText(/end time/i)).toHaveValue('09:30')
    })
    it('long-running: Stop and set end time', async () => {
      installApi(makeState())
      render(<PromptDialog prompt={{ type: 'long-running', caseName: 'Adams', start, lastConfirmedAt: confirmed }} onDone={() => {}} />)
      await userEvent.click(screen.getByRole('button', { name: /stop and set end time/i }))
      expect(screen.getByLabelText(/end date/i)).toHaveValue('2026-12-06')
      expect(screen.getByLabelText(/end time/i)).toHaveValue('09:30')
    })
    it('one click on Save sends that time, not now', async () => {
      const api = installApi(makeState())
      render(<PromptDialog prompt={{ type: 'ask-end-time', caseName: 'Adams', start, lastConfirmedAt: confirmed }} onDone={() => {}} />)
      await userEvent.click(screen.getByRole('button', { name: /save end time/i }))
      expect(api.answerEndTime).toHaveBeenCalledWith(confirmed)
    })
  })
})
