import { useState } from 'react'
import { errorMessage } from '../dateTime'

export function Setup() {
  const [name, setName] = useState('')
  const [initials, setInitials] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim() || !initials.trim()) return setError('Please enter your name and initials.')
    setError(null)
    setBusy(true)
    try {
      await window.api.setupProfile(name.trim(), initials.trim())
      await window.api.addLocation()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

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
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          Choose case folder...
        </button>
      </form>
    </main>
  )
}
