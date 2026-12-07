import { useEffect, useState } from 'react'
import type { AppState, BillingRule, LocalPrefs } from '../../../shared/api'
import { errorMessage } from '../dateTime'

interface Props {
  state: AppState
  onBack: () => void
}

const DEFAULT_BILLING: BillingRule = { incrementMinutes: 6, rounding: 'up', minimumMinutes: null }
const PRESETS = [6, 15, 1]
const isPositiveInt = (s: string) => /^\d+$/.test(s.trim()) && Number(s) > 0

const describeBilling = (b: BillingRule) =>
  `${b.incrementMinutes} ${b.incrementMinutes === 1 ? 'minute' : 'minutes'} increments, rounded ${
    b.rounding === 'up' ? 'up' : 'to the nearest increment'
  }, ${b.minimumMinutes === null ? 'no minimum' : `${b.minimumMinutes} minute minimum`}`

function Alert({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="error">
      {message}
    </p>
  ) : null
}

function Profile({ state }: { state: AppState }) {
  const p = state.profile
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(p?.name ?? '')
  const [initials, setInitials] = useState(p?.initials ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function save() {
    setError(null)
    setBusy(true)
    try {
      await window.api.setupProfile(name.trim(), initials.trim())
      setEditing(false)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel" aria-labelledby="settings-profile">
      <h2 id="settings-profile">Profile</h2>
      {p ? (
        <p>
          <span>{p.name}</span> (<span>{p.initials}</span>)
        </p>
      ) : (
        <p className="muted">No profile.</p>
      )}
      {editing ? (
        <>
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Your initials
            <input value={initials} maxLength={5} onChange={(e) => setInitials(e.target.value)} />
          </label>
          <Alert message={error} />
          <div className="button-row">
            <button className="primary" disabled={busy} onClick={() => void save()}>
              Save
            </button>
            <button disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="button-row">
          <button
            disabled={!state.canChangeProfile}
            onClick={() => {
              setName(p?.name ?? '')
              setInitials(p?.initials ?? '')
              setError(null)
              setEditing(true)
            }}
          >
            Change name or initials...
          </button>
          {!state.canChangeProfile && p && (
            <span className="muted">Can't be changed after time has been recorded on this computer.</span>
          )}
        </div>
      )}
    </section>
  )
}

function Locations({ state }: { state: AppState }) {
  const [error, setError] = useState<string | null>(null)
  const run = (p: Promise<unknown>) => {
    setError(null)
    p.catch((e) => setError(errorMessage(e)))
  }
  return (
    <section className="panel" aria-labelledby="settings-locations">
      <h2 id="settings-locations">Case Locations</h2>
      <Alert message={error} />
      {state.locations.length === 0 && <p className="muted">No case folder has been chosen yet.</p>}
      <ul className="locations">
        {state.locations.map((loc) => {
          const unreachable = state.unavailableLocations.includes(loc)
          return (
            <li key={loc}>
              <div className="location-head">
                <span className="path">{loc}</span>
                {unreachable && <span className="badge warn">Not reachable</span>}
                <button aria-label={`Remove ${loc}`} onClick={() => run(window.api.removeLocation(loc))}>
                  Remove
                </button>
              </div>
              {state.folders
                .filter((f) => f.locationPath === loc)
                .map((f) => (
                  <label key={f.name} className="check">
                    <input
                      type="checkbox"
                      checked={!f.excluded}
                      onChange={(e) => run(window.api.setExcluded(loc, f.name, !e.target.checked))}
                    />
                    {f.name}
                  </label>
                ))}
            </li>
          )
        })}
      </ul>
      <div className="button-row">
        <button onClick={() => run(window.api.addLocation())}>Add case folder...</button>
      </div>
    </section>
  )
}

function BillingForm({ initial }: { initial: BillingRule }) {
  const preset = PRESETS.includes(initial.incrementMinutes)
  const [choice, setChoice] = useState(preset ? String(initial.incrementMinutes) : 'custom')
  const [custom, setCustom] = useState(preset ? '' : String(initial.incrementMinutes))
  const [rounding, setRounding] = useState(initial.rounding)
  const [useMin, setUseMin] = useState(initial.minimumMinutes !== null)
  const [min, setMin] = useState(String(initial.minimumMinutes ?? 6))
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [rebuilt, setRebuilt] = useState(false)
  const [busy, setBusy] = useState(false)

  const touch = () => {
    setSaved(false)
    setRebuilt(false)
  }

  async function save() {
    const inc = choice === 'custom' ? custom : choice
    if (!isPositiveInt(inc)) return setError('Enter the billing increment as a whole number of minutes.')
    if (useMin && !isPositiveInt(min)) return setError('Enter the minimum as a whole number of minutes.')
    setError(null)
    setBusy(true)
    try {
      await window.api.updateBilling({
        incrementMinutes: Number(inc),
        rounding,
        minimumMinutes: useMin ? Number(min) : null
      })
      setSaved(true)
      setRebuilt(false)
    } catch (e) {
      setSaved(false)
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function rebuild() {
    setError(null)
    setBusy(true)
    try {
      await window.api.rebuildAllLedgers()
      setRebuilt(true)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="billing-form">
      <label>
        Billing increment
        <select
          value={choice}
          onChange={(e) => {
            setChoice(e.target.value)
            touch()
          }}
        >
          <option value="6">6 minutes (tenth of an hour)</option>
          <option value="15">15 minutes</option>
          <option value="1">1 minute</option>
          <option value="custom">Custom...</option>
        </select>
      </label>
      {choice === 'custom' && (
        <label>
          Custom increment minutes
          <input
            type="number"
            min={1}
            value={custom}
            onChange={(e) => {
              setCustom(e.target.value)
              touch()
            }}
          />
        </label>
      )}
      <label>
        Rounding
        <select
          value={rounding}
          onChange={(e) => {
            setRounding(e.target.value as BillingRule['rounding'])
            touch()
          }}
        >
          <option value="up">Round up</option>
          <option value="nearest">Round to nearest</option>
        </select>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={useMin}
          onChange={(e) => {
            setUseMin(e.target.checked)
            touch()
          }}
        />
        Minimum minutes
      </label>
      {useMin && (
        <label>
          Minimum minutes value
          <input
            type="number"
            min={1}
            value={min}
            onChange={(e) => {
              setMin(e.target.value)
              touch()
            }}
          />
        </label>
      )}
      <Alert message={error} />
      <div className="button-row">
        <button className="primary" disabled={busy} onClick={() => void save()}>
          Save billing
        </button>
      </div>
      {saved && (
        <p role="status">
          Billing saved. Existing ledgers keep their old numbers until they are rebuilt.{' '}
          {rebuilt ? (
            'Ledgers rebuilt.'
          ) : (
            <button disabled={busy} onClick={() => void rebuild()}>
              Rebuild all ledgers now
            </button>
          )}
        </p>
      )}
    </div>
  )
}

function Office({ state }: { state: AppState }) {
  const [error, setError] = useState<string | null>(null)
  const { office, isReviewer } = state
  const isRev = (initials: string) => !!office?.reviewers.some((r) => r.toUpperCase() === initials.toUpperCase())

  return (
    <section className="panel" aria-labelledby="settings-office">
      <h2 id="settings-office">Office</h2>
      {state.officeStale && (
        <p className="banner">Office settings file not reachable — using last known settings</p>
      )}
      {!office ? (
        <p className="muted">No office settings have been loaded yet.</p>
      ) : (
        <>
          {isReviewer ? <BillingForm initial={office.billing} /> : <p>Billing: {describeBilling(office.billing)}</p>}
          <h3>Timekeepers and reviewers</h3>
          <Alert message={error} />
          <ul className="timekeepers">
            {office.timekeepers.map((t) => (
              <li key={t.initials}>
                {isReviewer ? (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={isRev(t.initials)}
                      onChange={(e) => {
                        setError(null)
                        window.api.setReviewer(t.initials, e.target.checked).catch((err) => setError(errorMessage(err)))
                      }}
                    />
                    {`${t.name} (${t.initials}) — reviewer`}
                  </label>
                ) : (
                  `${t.name} (${t.initials})${isRev(t.initials) ? ' — reviewer' : ''}`
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <p>
        Office file: <span className="path">{state.officeFilePath ?? 'none'}</span>
      </p>
      <div className="button-row">
        <button onClick={() => window.api.chooseOfficeFile().catch((e) => setError(errorMessage(e)))}>
          Use a different office file…
        </button>
      </div>
      {!office && <Alert message={error} />}
    </section>
  )
}

function Timers({ prefs }: { prefs: LocalPrefs }) {
  const [long, setLong] = useState(String(prefs.longRunningMinutes))
  const [idle, setIdle] = useState(String(prefs.idleMinutes))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => setLong(String(prefs.longRunningMinutes)), [prefs.longRunningMinutes])
  useEffect(() => setIdle(String(prefs.idleMinutes)), [prefs.idleMinutes])

  const save = (p: Partial<LocalPrefs>) => {
    setError(null)
    window.api.setLocalPrefs(p).catch((e) => setError(errorMessage(e)))
  }
  const commit = (value: string, current: number, key: 'longRunningMinutes' | 'idleMinutes') => {
    if (!isPositiveInt(value)) return setError('Enter a whole number of minutes greater than zero.')
    if (Number(value) !== current) save({ [key]: Number(value) })
    else setError(null)
  }

  return (
    <section className="panel" aria-labelledby="settings-timers">
      <h2 id="settings-timers">Timers</h2>
      <label>
        Long-running timer check (minutes)
        <input
          type="number"
          min={1}
          value={long}
          onChange={(e) => setLong(e.target.value)}
          onBlur={() => commit(long, prefs.longRunningMinutes, 'longRunningMinutes')}
        />
      </label>
      <label>
        Idle limit (minutes)
        <input
          type="number"
          min={1}
          value={idle}
          onChange={(e) => setIdle(e.target.value)}
          onBlur={() => commit(idle, prefs.idleMinutes, 'idleMinutes')}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={prefs.launchAtLogin}
          onChange={(e) => save({ launchAtLogin: e.target.checked })}
        />
        Launch at login
      </label>
      <Alert message={error} />
    </section>
  )
}

export function Settings({ state, onBack }: Props) {
  return (
    <main className="settings">
      <div className="header">
        <button onClick={onBack}>Back</button>
        <h1>Settings</h1>
      </div>
      <Profile state={state} />
      <Locations state={state} />
      <Office state={state} />
      <Timers prefs={state.prefs} />
    </main>
  )
}
