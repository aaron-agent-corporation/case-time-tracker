import { useEffect, useState } from 'react'
import type { Prompt } from '../../shared/api'
import { useAppState } from './useAppState'
import { Setup } from './screens/Setup'
import { CaseList } from './screens/CaseList'
import { CaseDetail } from './screens/CaseDetail'
import { Settings } from './screens/Settings'
import { MyTime } from './screens/MyTime'
import { Prompt as DescribePrompt } from './screens/Prompt'
import { PromptDialog } from './components/PromptDialogs'

type MainPrompt = Exclude<Prompt, { type: 'describe' }>
type View = { name: 'list' } | { name: 'case'; key: string } | { name: 'settings' } | { name: 'mytime' }

function useHash(): string {
  const [hash, setHash] = useState(window.location.hash)
  useEffect(() => {
    const on = () => setHash(window.location.hash)
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return hash
}

export function App() {
  const hash = useHash()
  return hash === '#/prompt' ? <DescribePrompt /> : <MainWindow />
}

function MainWindow() {
  const { state, error } = useAppState()
  const [view, setView] = useState<View>({ name: 'list' })
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  const [prompts, setPrompts] = useState<MainPrompt[]>([])

  useEffect(
    () =>
      window.api.onPrompt((p) => {
        if (p.type !== 'describe') setPrompts((q) => [...q, p])
      }),
    []
  )

  if (error) return <p role="alert" className="error">{error}</p>
  if (!state) return <p className="muted">Loading...</p>
  // Until this install has joined (or created) an office file, stay on Setup: running without one would bill
  // with the default rule and could use someone else's initials.
  if (!state.profile || !state.officeFilePath) return <Setup state={state} />

  const warnings = state.warnings.filter((w) => !dismissed.has(w))
  const openCase = view.name === 'case' ? state.cases.find((c) => c.key === view.key) : undefined

  return (
    <>
      {warnings.length > 0 && (
        <div className="warnings" role="status">
          <ul>
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <button onClick={() => setDismissed((d) => new Set([...d, ...warnings]))}>Dismiss</button>
        </div>
      )}
      {view.name === 'settings' ? (
        <Settings state={state} onBack={() => setView({ name: 'list' })} />
      ) : view.name === 'mytime' ? (
        <MyTime state={state} onBack={() => setView({ name: 'list' })} />
      ) : view.name === 'case' && openCase ? (
        <CaseDetail caseKey={openCase.key} caseName={openCase.display} onBack={() => setView({ name: 'list' })} />
      ) : (
        <CaseList
          state={state}
          onOpenCase={(key) => setView({ name: 'case', key })}
          onSettings={() => setView({ name: 'settings' })}
          onMyTime={() => setView({ name: 'mytime' })}
        />
      )}
      {prompts[0] && <PromptDialog prompt={prompts[0]} onDone={() => setPrompts((q) => q.slice(1))} />}
    </>
  )
}
