import { useCallback, useEffect, useRef, useState } from 'react'

// Loads once on mount and on demand; the page decides when to reload.
export function useLoad(load, deps = []) {
  const loadRef = useRef(load)
  const [state, setState] = useState({ key: '', data: null, error: null })
  const [reloadCount, setReloadCount] = useState(0)
  const key = `${JSON.stringify(deps)}:${reloadCount}`
  const reload = useCallback(() => setReloadCount((n) => n + 1), [])

  useEffect(() => {
    loadRef.current = load
  }, [load])

  useEffect(() => {
    let active = true
    Promise.resolve()
      .then(() => loadRef.current())
      .then(
        (data) => active && setState({ key, data, error: null }),
        (error) => active && setState({ key, data: null, error }),
      )
    return () => {
      active = false
    }
  }, [key])

  return {
    data: state.key === key ? state.data : null,
    error: state.key === key ? state.error : null,
    loading: state.key !== key,
    reload,
  }
}

// Runs an action, exposing busy and error for the button that started it.
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const run = async (fn) => {
    setBusy(true)
    setError(null)
    try {
      return await fn()
    } catch (e) {
      setError(e.message || String(e))
      return undefined
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run, setError }
}

export const CATEGORIES = {
  maquis: 'Maquis',
  restaurant: 'Restaurant',
  superette: 'Supérette',
  pharmacy: 'Pharmacie',
  mode: 'Mode',
  beaute: 'Beauté',
  telephonie: 'Téléphonie',
}

export const WALLETS = { wave: 'Wave', orange: 'Orange Money', mtn: 'MTN MoMo', moov: 'Moov Money' }

export const formatDate = (value) =>
  value ? new Date(value.endsWith('Z') || value.includes('+') ? value : `${value}Z`).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—'

export const formatBytes = (n) => (n == null ? '—' : n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} Mo` : `${Math.round(n / 1024)} Ko`)

// Only filled fields are sent: empty strings would erase values.
export function clean(value) {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== '' && v !== undefined))
}
