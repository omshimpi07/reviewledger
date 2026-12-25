import { useEffect, useState } from 'react'
import { Layers, RefreshCw } from 'lucide-react'
import styles from './App.module.css'

export function App() {
  const [attempt, retry] = useState(0)
  const [state, setState] = useState('Checking API…')
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
    fetch('/health', { signal }).then(async response => {
      if (!response.ok || (await response.json()).data.status !== 'ok') throw Error()
      if (!controller.signal.aborted) setState('API online')
    }).catch(() => {
      if (!controller.signal.aborted) setState('API unavailable')
    })
    return () => controller.abort()
  }, [attempt])
  return <>
    <header><Layers color="#608cff" aria-hidden />ReviewLedger</header>
    <main className={styles.content}>
      <small>Service status</small>
      <h1>Technical review workspace</h1>
      <p>This check confirms the Express server is reachable.</p>
      <section>
        <span role="status">{state}</span>
        <button disabled={state === 'Checking API…'} onClick={() => {
          setState('Checking API…')
          retry(n => n + 1)
        }}><RefreshCw size={15} aria-hidden />Check again</button>
      </section>
    </main>
  </>
}
