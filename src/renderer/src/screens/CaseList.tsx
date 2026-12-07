import { useState } from 'react'
import type { AppState, CaseRow } from '../../../shared/api'
import { errorMessage, formatClock } from '../dateTime'
import { useElapsedSeconds } from '../useAppState'
import { EntryForm } from '../components/EntryForm'

interface Props {
  state: AppState
  onOpenCase: (key: string) => void
  /** Nav slots filled by the Settings and My Time screens (Task 12). */
  onSettings: () => void
  onMyTime: () => void
}

const hours = (minutes: number) => (minutes / 60).toFixed(1)

function RunningBar({ running, onError }: { running: NonNullable<AppState['running']>; onError: (m: string) => void }) {
  const elapsed = useElapsedSeconds(running.start)
  return (
    <div className="running" data-testid="running">
      <span className="dot" aria-hidden="true" />
      <span className="name">{running.display}</span>
      <span className="clock" aria-label="Elapsed time">
        {formatClock(elapsed)}
      </span>
      <button className="stop" onClick={() => window.api.stopTimer().catch((e) => onError(errorMessage(e)))}>
        Stop
      </button>
    </div>
  )
}

function ManualEntry({ cases, onClose }: { cases: CaseRow[]; onClose: () => void }) {
  const [key, setKey] = useState(cases[0]?.key ?? '')
  return (
    <section className="panel">
      <h2>Manual entry</h2>
      <label>
        Case
        <select value={key} onChange={(e) => setKey(e.target.value)}>
          {cases.map((c) => (
            <option key={c.key} value={c.key}>
              {c.display}
            </option>
          ))}
        </select>
      </label>
      <EntryForm
        submitLabel="Add entry"
        onCancel={onClose}
        onSubmit={async (v) => {
          await window.api.addManual(key, v)
          onClose()
        }}
      />
    </section>
  )
}

export function CaseList({ state, onOpenCase, onSettings, onMyTime }: Props) {
  const [search, setSearch] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [manual, setManual] = useState(false)

  const q = search.trim().toLowerCase()
  const runningKey = state.running?.caseRef.key
  const rows = state.cases.filter(
    (c) => c.key !== runningKey && (!q || c.display.toLowerCase().includes(q) || c.name.toLowerCase().includes(q))
  )

  const start = (key: string) => {
    setError(null)
    window.api.startTimer(key).catch((e) => setError(errorMessage(e)))
  }

  return (
    <main className="case-list">
      <input
        type="search"
        placeholder="Search cases"
        aria-label="Search cases"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {state.running && <RunningBar running={state.running} onError={setError} />}

      {state.cases.length === 0 && (
        <div className="empty">
          <p>{state.locations.length === 0 ? 'No case folder has been chosen yet.' : 'No case folders were found.'}</p>
          <button className="primary" onClick={() => window.api.addLocation().catch((e) => setError(errorMessage(e)))}>
            Add case folder...
          </button>
        </div>
      )}

      <ul className="cases">
        {rows.map((c) => (
          <li key={c.key} data-testid="case-row" className={c.available ? 'case' : 'case unavailable'}>
            <button
              className="case-main"
              aria-label={`Start ${c.display}`}
              disabled={!c.available}
              onClick={() => start(c.key)}
            >
              <span className="name">{c.display}</span>
              {c.available ? (
                <span className="today">today {hours(c.todayMinutes)}</span>
              ) : (
                <span className="today">Folder not found</span>
              )}
            </button>
            <button className="link" aria-label={`Entries for ${c.display}`} disabled={!c.available} onClick={() => onOpenCase(c.key)}>
              Entries
            </button>
          </li>
        ))}
      </ul>
      {state.cases.length > 0 && rows.length === 0 && <p className="muted">No cases match "{search}".</p>}

      {manual && <ManualEntry cases={state.cases.filter((c) => c.available)} onClose={() => setManual(false)} />}

      <footer className="bar">
        <div className="badges">
          {state.pendingCount > 0 && (
            <span className="badge warn">
              {state.pendingCount} {state.pendingCount === 1 ? 'entry' : 'entries'} pending (waiting for a folder)
            </span>
          )}
          {state.ledgerWaiting.length > 0 && (
            <span className="badge warn">Ledger waiting: {state.ledgerWaiting.join(', ')} (open in Excel)</span>
          )}
        </div>
        <div className="button-row">
          {!manual && (
            <button onClick={() => setManual(true)} disabled={!state.cases.some((c) => c.available)}>
              + Manual entry
            </button>
          )}
          <button onClick={onMyTime}>My Time</button>
          <button onClick={onSettings}>Settings</button>
        </div>
      </footer>
    </main>
  )
}
