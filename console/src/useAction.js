import { useCallback, useState } from 'react'
import { sentence } from './messages.js'

// Runs an async action, keeping "busy" and the sentence of its error. `run` resolves to the action's result, or undefined when it failed.
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = useCallback(async (fn) => {
    setBusy(true)
    setError('')
    try {
      return await fn()
    } catch (e) {
      setError(sentence(e.code))
      return undefined
    } finally {
      setBusy(false)
    }
  }, [])
  const clear = useCallback(() => setError(''), [])
  return { busy, error, run, clear }
}
