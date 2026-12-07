import { useState } from 'react'
import type { IdleChoice, TimerPrompt } from '../../../shared/api'
import { errorMessage, partsToIso, toParts, type DateTimeParts } from '../dateTime'
import { DateTimeFields } from './DateTimeFields'

interface Props {
  prompt: TimerPrompt
  onDone: () => void
}

/** Runs an API answer; shows its error message and keeps the dialog open if it fails. */
function useAnswer(onDone: () => void) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function answer(fn: () => Promise<void>) {
    setBusy(true)
    setError(null)
    try {
      await fn()
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return { error, setError, busy, answer }
}

function EndTimePicker({
  start,
  initialEnd,
  confirmLabel,
  busy,
  onConfirm,
  onInvalid,
  extra
}: {
  start: string
  /** Where the picker starts: the last time the user confirmed working, so one click never bills the gap. */
  initialEnd: string
  confirmLabel: string
  busy: boolean
  onConfirm: (endAt: string) => void
  onInvalid: (msg: string) => void
  extra?: React.ReactNode
}) {
  const [end, setEnd] = useState<DateTimeParts>(() => toParts(new Date(initialEnd)))
  function confirm() {
    const iso = partsToIso(end)
    if (!iso) return onInvalid('Enter the end date and time.')
    if (Date.parse(iso) <= Date.parse(start)) return onInvalid('The end time must be after the start time.')
    onConfirm(iso)
  }
  return (
    <>
      <DateTimeFields label="End" value={end} onChange={setEnd} />
      <div className="button-row">
        <button className="primary" disabled={busy} onClick={confirm}>
          {confirmLabel}
        </button>
        {extra}
      </div>
    </>
  )
}

function Shell({ title, error, children }: { title: string; error: string | null; children: React.ReactNode }) {
  return (
    <div className="overlay">
      <div role="dialog" aria-label={title} className="dialog">
        <h2>{title}</h2>
        {children}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}

export function PromptDialog({ prompt, onDone }: Props) {
  const { error, setError, busy, answer } = useAnswer(onDone)
  const [picking, setPicking] = useState(false)

  switch (prompt.type) {
    case 'long-running':
      return (
        <Shell title={`Still working on ${prompt.caseName}?`} error={error}>
          <p>This timer has been running for a long time.</p>
          {!picking ? (
            <div className="button-row">
              <button className="primary" disabled={busy} onClick={() => answer(() => window.api.answerLongRunning('still-working'))}>
                Yes, still working
              </button>
              <button disabled={busy} onClick={() => setPicking(true)}>
                Stop and set end time
              </button>
            </div>
          ) : (
            <EndTimePicker
              start={prompt.start}
              initialEnd={prompt.lastConfirmedAt}
              confirmLabel="Stop timer"
              busy={busy}
              onInvalid={setError}
              onConfirm={(endAt) => answer(() => window.api.answerLongRunning({ endAt }))}
            />
          )}
        </Shell>
      )
    case 'idle': {
      const choose = (c: IdleChoice) => answer(() => window.api.answerIdle(c))
      return (
        <Shell title={`You were away ${prompt.idleMinutes} min`} error={error}>
          <p>The timer on {prompt.caseName} kept running. What should happen to that time?</p>
          <div className="button-column">
            <button className="primary" disabled={busy} onClick={() => choose('keep')}>
              Keep it
            </button>
            <button disabled={busy} onClick={() => choose('discard-idle')}>
              Discard idle time
            </button>
            <button disabled={busy} onClick={() => choose('stop-at-idle')}>
              Stop at when you left
            </button>
          </div>
        </Shell>
      )
    }
    case 'ask-end-time':
      return (
        <Shell title={`When did you stop working on ${prompt.caseName}?`} error={error}>
          <p>The timer was still running. Choose the real end time, or discard this time.</p>
          <EndTimePicker
            start={prompt.start}
            initialEnd={prompt.lastConfirmedAt}
            confirmLabel="Save end time"
            busy={busy}
            onInvalid={setError}
            onConfirm={(endAt) => answer(() => window.api.answerEndTime(endAt))}
            extra={
              <button disabled={busy} onClick={() => answer(() => window.api.answerEndTime('discard'))}>
                Discard this time
              </button>
            }
          />
        </Shell>
      )
  }
}
