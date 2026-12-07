import { useEffect, useState } from 'react'
import type { Prompt as PromptT } from '../../../shared/api'
import { formatDuration } from '../../../core/time'
import { errorMessage } from '../dateTime'

type Describe = Extract<PromptT, { type: 'describe' }>

/** The small "What did you work on?" window (#/prompt). Handles queued prompts one at a time. */
export function Prompt() {
  const [queue, setQueue] = useState<Describe[]>([])
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(
    () =>
      window.api.onPrompt((p) => {
        if (p.type === 'describe') setQueue((q) => [...q, p])
      }),
    []
  )

  const current = queue[0]
  if (!current) return <main className="prompt-window">Waiting...</main>

  async function save(description: string) {
    setBusy(true)
    setError(null)
    try {
      await window.api.setDescription(current.caseKey, current.entryId, description)
      setText('')
      if (queue.length <= 1) window.close()
      setQueue((q) => q.slice(1))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="prompt-window">
      <h1>{current.caseName}</h1>
      <p className="muted">{formatDuration(current.actualSeconds)} worked</p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save(text.trim())
        }}
      >
        <label>
          What did you work on?
          <input value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="button-row">
          <button type="submit" className="primary" disabled={busy}>
            Save
          </button>
          <button type="button" disabled={busy} onClick={() => void save('')}>
            Skip
          </button>
        </div>
      </form>
    </main>
  )
}
