import { useState } from 'react'
import type { AppState } from '../../../shared/api'
import { errorMessage } from '../dateTime'

/**
 * First run, and every start until this install has joined (or created) an office settings file. Joining can
 * fail (initials already used by someone else, a folder where the office file can't be written), so the
 * user stays here with the reason until it succeeds.
 */
export function Setup({ state }: { state: AppState | null }) {
  const [name, setName] = useState(state?.profile?.name ?? '')
  const [initials, setInitials] = useState(state?.profile?.initials ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const locations = state?.locations ?? []
  const hasProfile = !!state?.profile

  async function run(fn: () => Promise<void>) {
    setError(null)
    setBusy(true)
    try {
      await fn()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || !initials.trim()) return setError('Please enter your name and initials.')
    void run(async () => {
      // With a case folder already chosen, setupProfile retries joining the office.
      await window.api.setupProfile(name.trim(), initials.trim())
      if (locations.length === 0) await window.api.addLocation()
    })
  }

  const shown = error ?? state?.officeError ?? null

  return (
    <main className="setup">
      <h1>Welcome to Case Time Tracker</h1>
      <p>Tell us who you are, then choose the folder that holds your case folders (for example, your Dropbox cases folder).</p>
      <form onSubmit={submit}>
        <label>
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <label>
          Your initials
          <input value={initials} maxLength={5} onChange={(e) => setInitials(e.target.value)} />
        </label>
        {locations.length > 0 && (
          <p className="muted">
            Case folder: <span className="path">{locations.join(', ')}</span>
          </p>
        )}
        {shown && (
          <p role="alert" className="error">
            {shown}
          </p>
        )}
        <div className="button-row">
          <button type="submit" className="primary" disabled={busy}>
            {locations.length > 0 ? 'Join office' : 'Choose case folder...'}
          </button>
          {locations.length > 0 && (
            <button type="button" disabled={busy} onClick={() => void run(() => window.api.addLocation())}>
              Add another case folder...
            </button>
          )}
          {hasProfile && (
            <button type="button" disabled={busy} onClick={() => void run(() => window.api.chooseOfficeFile())}>
              Use an existing office file...
            </button>
          )}
        </div>
      </form>
    </main>
  )
}
