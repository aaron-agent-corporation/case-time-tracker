import { useCallback, useEffect, useState } from 'react'
import type { Entry } from '../../../shared/api'
import { formatDuration, wallClock } from '../../../core/time'
import { editNote } from '../../../core/editNote'
import { errorMessage } from '../dateTime'
import { EntryForm } from '../components/EntryForm'
import { HistoryDialog } from '../components/HistoryDialog'

type Row = Entry & { canEdit: boolean }

interface Props {
  caseKey: string
  caseName: string
  onBack: () => void
}

export function CaseDetail({ caseKey, caseName, onBack }: Props) {
  const [entries, setEntries] = useState<Row[] | null>(null)
  const [fromBackupOnly, setFromBackupOnly] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [historyFor, setHistoryFor] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await window.api.listEntries(caseKey)
      setEntries([...r.entries].sort((a, b) => Date.parse(b.start) - Date.parse(a.start)))
      setFromBackupOnly(r.fromBackupOnly)
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [caseKey])

  useEffect(() => {
    void load()
  }, [load])

  async function remove(id: string) {
    try {
      await window.api.deleteEntry(caseKey, id)
      setConfirming(null)
      await load()
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <main className="case-detail">
      <div className="header">
        <button onClick={onBack}>Back</button>
        <h1>{caseName}</h1>
        {!adding && <button onClick={() => setAdding(true)}>Add manual entry</button>}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {fromBackupOnly && (
        <p className="banner">This case folder could not be read. These entries come from this computer's local backup.</p>
      )}
      {adding && (
        <section className="panel">
          <EntryForm
            submitLabel="Add entry"
            onCancel={() => setAdding(false)}
            onSubmit={async (v) => {
              await window.api.addManual(caseKey, v)
              setAdding(false)
              await load()
            }}
          />
        </section>
      )}
      {entries && entries.length === 0 && <p className="muted">No time recorded for this case yet.</p>}
      {entries && entries.length > 0 && (
        <table className="entries">
          <thead>
            <tr>
              <th>Date</th>
              <th>Who</th>
              <th>Start</th>
              <th>End</th>
              <th>Time</th>
              <th>Description</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {entries.map((e) =>
              editing === e.id ? (
                <tr key={e.id}>
                  <td colSpan={7}>
                    <EntryForm
                      initial={e}
                      submitLabel="Save changes"
                      onCancel={() => setEditing(null)}
                      onSubmit={async (v) => {
                        await window.api.updateEntry(caseKey, e.id, v)
                        setEditing(null)
                        await load()
                      }}
                    />
                  </td>
                </tr>
              ) : (
                <tr key={e.id}>
                  <td>{wallClock(e.start).date}</td>
                  <td>{e.timekeeper.initials}</td>
                  <td>{wallClock(e.start).time}</td>
                  <td>{wallClock(e.end).time}</td>
                  <td>{formatDuration(e.actualSeconds)}</td>
                  <td>
                    {e.description}
                    {e.edited && <span className="edited">{editNote(e)}</span>}
                  </td>
                  <td className="actions">
                    {confirming === e.id ? (
                      <>
                        <span>Delete this entry?</span>
                        <button className="danger" onClick={() => void remove(e.id)}>
                          Yes, delete
                        </button>
                        <button onClick={() => setConfirming(null)}>Cancel</button>
                      </>
                    ) : (
                      <>
                        {e.canEdit && <button onClick={() => setEditing(e.id)}>Edit</button>}
                        {e.canEdit && <button onClick={() => setConfirming(e.id)}>Delete</button>}
                        <button onClick={() => setHistoryFor(e.id)}>History</button>
                      </>
                    )}
                  </td>
                </tr>
              )
            )}
          </tbody>
        </table>
      )}
      {historyFor && <HistoryDialog caseKey={caseKey} entryId={historyFor} onClose={() => setHistoryFor(null)} />}
    </main>
  )
}
