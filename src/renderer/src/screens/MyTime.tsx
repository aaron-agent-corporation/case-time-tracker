import { useEffect, useState } from 'react'
import type { AppState, Entry, MyTimeQuery, MyTimeResult } from '../../../shared/api'
import { formatHours } from '../../../core/rounding'
import { editNote } from '../../../core/editNote'
import { formatDuration, wallClock, weekRange } from '../../../core/time'
import { errorMessage, toParts } from '../dateTime'
import { EntryForm } from '../components/EntryForm'

type MyTimeRow = MyTimeResult['days'][number]['rows'][number]

interface Props {
  state: AppState
  onBack: () => void
}

type Mode = 'today' | 'week' | 'custom'
type Range = { from: string; to: string }
type Opened = { caseKey: string; entry: Entry & { canEdit: boolean } }

const todayRange = (): Range => {
  const date = toParts(new Date()).date
  return { from: date, to: date }
}

function EntryPanel({
  opened,
  onClose,
  onChanged
}: {
  opened: Opened
  onClose: () => void
  onChanged: () => void
}) {
  const { caseKey, entry } = opened
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    try {
      await window.api.deleteEntry(caseKey, entry.id)
      onChanged()
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  if (!entry.canEdit) {
    return (
      <section className="panel">
        <p>
          {entry.description || '(no description)'} — {wallClock(entry.start).date} {wallClock(entry.start).time}–
          {wallClock(entry.end).time} ({formatDuration(entry.actualSeconds)}), {entry.timekeeper.name}
        </p>
        <p className="muted">This entry cannot be edited by you.</p>
        <button onClick={onClose}>Close</button>
      </section>
    )
  }
  return (
    <section className="panel">
      <EntryForm
        initial={entry}
        submitLabel="Save changes"
        onCancel={onClose}
        onSubmit={async (v) => {
          await window.api.updateEntry(caseKey, entry.id, v)
          onChanged()
          onClose()
        }}
      />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="button-row">
        {confirming ? (
          <>
            <span>Delete this entry?</span>
            <button className="danger" onClick={() => void remove()}>
              Yes, delete
            </button>
            <button onClick={() => setConfirming(false)}>Cancel</button>
          </>
        ) : (
          <button onClick={() => setConfirming(true)}>Delete entry</button>
        )}
      </div>
    </section>
  )
}

function Row({ row, onOpen }: { row: MyTimeRow; onOpen: () => void }) {
  const { entry } = row
  return (
    <li>
      <button className="mytime-row" onClick={onOpen}>
        <span className="case">{row.caseDisplay}</span>
        <span className="who">{entry.timekeeper.name}</span>
        <span className="when">
          {wallClock(entry.start).time}–{wallClock(entry.end).time}
        </span>
        <span className="desc">
          {entry.description}
          {entry.edited && <span className="edited">{editNote(entry)}</span>}
        </span>
        <span className="billed">{formatHours(row.billedMinutes)} hrs</span>
        {row.stale && <span className="badge warn">may be out of date</span>}
      </button>
    </li>
  )
}

export function MyTime({ state, onBack }: Props) {
  const own = state.profile?.initials ?? ''
  const [mode, setMode] = useState<Mode>('today')
  const [range, setRange] = useState<Range>(todayRange)
  const [who, setWho] = useState(own)
  const [result, setResult] = useState<MyTimeResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [opened, setOpened] = useState<Opened | null>(null)
  const [reload, setReload] = useState(0)

  const timekeeper = state.isReviewer ? who : own
  const validRange = !!range.from && !!range.to && range.from <= range.to
  const query: MyTimeQuery = { from: range.from, to: range.to, timekeeper }

  useEffect(() => {
    if (!validRange) {
      setResult(null)
      return
    }
    let live = true
    window.api
      .myTime({ from: range.from, to: range.to, timekeeper })
      .then((r) => {
        if (!live) return
        setError(null)
        setResult(r)
      })
      .catch((e) => live && setError(errorMessage(e)))
    return () => {
      live = false
    }
  }, [range.from, range.to, timekeeper, validRange, reload])

  function pick(m: Mode) {
    setMode(m)
    setSaved(null)
    if (m === 'today') setRange(todayRange())
    else if (m === 'week') setRange(weekRange(new Date()))
  }

  async function openRow(row: MyTimeRow) {
    setError(null)
    try {
      const { entries } = await window.api.listEntries(row.caseRef.key)
      const entry = entries.find((e) => e.id === row.entry.id)
      if (!entry) throw new Error('That entry could not be found. It may have been removed.')
      setOpened({ caseKey: row.caseRef.key, entry })
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  async function doExport() {
    setError(null)
    setSaved(null)
    try {
      const path = await window.api.exportMyTime(query)
      if (path) setSaved(`Saved to ${path}`)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const others = state.timekeepers.filter((t) => t.initials.toUpperCase() !== own.toUpperCase())

  return (
    <main className="my-time">
      <div className="header">
        <button onClick={onBack}>Back</button>
        <h1>My Time</h1>
        <button onClick={() => void doExport()} disabled={!validRange}>
          Export
        </button>
      </div>

      <div className="button-row range">
        {(['today', 'week', 'custom'] as const).map((m) => (
          <button key={m} className={mode === m ? 'primary' : ''} aria-pressed={mode === m} onClick={() => pick(m)}>
            {m === 'today' ? 'Today' : m === 'week' ? 'This week' : 'Custom'}
          </button>
        ))}
      </div>
      {mode === 'custom' && (
        <div className="field-row">
          <label>
            From
            <input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
          </label>
          <label>
            To
            <input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          </label>
        </div>
      )}
      {!validRange && <p className="muted">Choose a start date that is on or before the end date.</p>}
      {state.isReviewer && (
        <label>
          Timekeeper
          <select value={who} onChange={(e) => setWho(e.target.value)}>
            <option value={own}>{`Me (${own})`}</option>
            {others.map((t) => (
              <option key={t.initials} value={t.initials}>{`${t.name} (${t.initials})`}</option>
            ))}
            <option value="everyone">Everyone</option>
          </select>
        </label>
      )}

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {saved && <p role="status">{saved}</p>}
      {opened && (
        <EntryPanel
          opened={opened}
          onClose={() => setOpened(null)}
          onChanged={() => setReload((n) => n + 1)}
        />
      )}

      {validRange && result && result.days.length === 0 && <p className="muted">No time recorded for this period.</p>}
      {result?.days.map((day) => (
        <section key={day.date} className="panel day">
          <h2>
            <span>{day.date}</span> <span className="day-total">{formatHours(day.billedMinutes)} hrs</span>
          </h2>
          <ul className="mytime-rows">
            {day.rows.map((row) => (
              <Row key={`${row.caseRef.key}|${row.entry.id}`} row={row} onOpen={() => void openRow(row)} />
            ))}
          </ul>
        </section>
      ))}
      {result && result.days.length > 0 && (
        <p className="period-total">
          <strong>Total: {formatHours(result.billedMinutes)} hrs</strong>
        </p>
      )}
    </main>
  )
}
