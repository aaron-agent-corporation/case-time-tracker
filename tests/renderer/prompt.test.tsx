// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Prompt } from '../../src/renderer/src/screens/Prompt'
import { installApi, makeState } from './helpers'

const describePrompt = { type: 'describe', caseKey: '/cases/A', entryId: 'e1', caseName: 'Adams', actualSeconds: 4500 } as const

describe('Prompt screen', () => {
  beforeEach(() => {
    window.close = vi.fn()
  })

  it('shows the case and duration, and Enter saves the description', async () => {
    const api = installApi(makeState())
    render(<Prompt />)
    await act(async () => api.emitPrompt(describePrompt))
    expect(screen.getByText('Adams')).toBeInTheDocument()
    expect(screen.getByText(/1:15/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/what did you work on/i), 'Drafted motion{Enter}')
    expect(api.setDescription).toHaveBeenCalledWith('/cases/A', 'e1', 'Drafted motion')
    expect(window.close).toHaveBeenCalled()
  })

  it('Skip saves a blank description', async () => {
    const api = installApi(makeState())
    render(<Prompt />)
    await act(async () => api.emitPrompt(describePrompt))
    await userEvent.click(screen.getByRole('button', { name: /skip/i }))
    expect(api.setDescription).toHaveBeenCalledWith('/cases/A', 'e1', '')
  })

  it('keeps the window open and shows the error if saving fails', async () => {
    const api = installApi(makeState(), { setDescription: vi.fn(async () => { throw new Error('Folder is offline.') }) })
    render(<Prompt />)
    await act(async () => api.emitPrompt(describePrompt))
    await userEvent.type(screen.getByLabelText(/what did you work on/i), 'x{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('Folder is offline.')
    expect(window.close).not.toHaveBeenCalled()
  })
})
