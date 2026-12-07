import { useEffect, useState } from 'react'
import type { LogRecord } from '../../../shared/api'
import { wallClock } from '../../../core/time'
import { errorMessage } from '../dateTime'

interface Props {
  caseKey: string
  entryId: string
  onClose: () => void
}

function stamp(iso: string): string {
  const w = wallClock(iso)
  return `${w.date} ${w.time}`
}

function describe(r: LogRecord): string {
  if (r.kind === 'delete') return `Deleted by ${r.by.name}`
  const v = r.values
  const verb = r.kind === 'create' ? 'Created' : r.initial ? 'Described when the timer stopped' : 'Edited'
  const range = `${wallClock(v.start).time} to ${wallClock(v.end).time} on ${wallClock(v.start).date}`
  return `${verb} by ${r.by.name}: ${range}${v.description ? ` - "${v.description}"` : ''}`
}

export function HistoryDialog({ caseKey, entryId, onClose }: Props) {
  const [records, setRecords] = useState<LogRecord[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    window.api
      .history(caseKey, entryId)
      .then((r) => live && setRecords(r))
      .catch((e) => live && setError(errorMessage(e)))
    return () => {
      live = false
    }
  }, [caseKey, entryId])

  return (
    <div className="overlay">
      <div role="dialog" aria-label="Entry history" className="dialog">
        <h2>Entry history</h2>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!records && !error && <p>Loading...</p>}
        {records && records.length === 0 && <p>No history recorded.</p>}
        {records && (
          <ul className="history">
            {records.map((r, i) => (
              <li key={i}>
                <span className="muted">{stamp(r.at)}</span>
                <br />
                {describe(r)}
              </li>
            ))}
          </ul>
        )}
        <div className="button-row">
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}
