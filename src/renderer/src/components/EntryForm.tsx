import { useState } from 'react'
import type { EntryValues } from '../../../shared/api'
import { errorMessage, isoToParts, partsToIso, toParts, type DateTimeParts } from '../dateTime'
import { DateTimeFields } from './DateTimeFields'

interface Props {
  initial?: EntryValues
  submitLabel: string
  onSubmit: (v: EntryValues) => void | Promise<void>
  onCancel: () => void
}

const EMPTY_TIME = (): DateTimeParts => ({ date: toParts(new Date()).date, time: '' })

export function EntryForm({ initial, submitLabel, onSubmit, onCancel }: Props) {
  const [start, setStart] = useState<DateTimeParts>(initial ? isoToParts(initial.start) : EMPTY_TIME)
  const [end, setEnd] = useState<DateTimeParts>(initial ? isoToParts(initial.end) : EMPTY_TIME)
  const [description, setDescription] = useState(initial?.description ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    // Untouched fields keep the original ISO string, so a description-only edit never alters times (seconds included).
    const same = (a: DateTimeParts, b: string | undefined) => !!b && a.date === isoToParts(b).date && a.time === isoToParts(b).time
    const s = initial && same(start, initial.start) ? initial.start : partsToIso(start)
    const en = initial && same(end, initial.end) ? initial.end : partsToIso(end)
    if (!s || !en) return setError('Enter a start and an end date and time.')
    if (Date.parse(en) <= Date.parse(s)) return setError('The end time must be after the start time.')
    setError(null)
    setBusy(true)
    try {
      await onSubmit({ start: s, end: en, description: description.trim() })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="entry-form" onSubmit={submit}>
      <DateTimeFields label="Start" value={start} onChange={setStart} />
      <DateTimeFields label="End" value={end} onChange={setEnd} />
      <label>
        Description
        <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="button-row">
        <button type="submit" className="primary" disabled={busy}>
          {submitLabel}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
