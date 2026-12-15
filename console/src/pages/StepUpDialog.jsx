import { useEffect, useRef, useState } from 'react'
import { setStepUpHandler } from '../api/session.js'
import { Field } from '../ui.jsx'

// Opens when a sensitive action needs a fresh proof. Resolves the password and code, or rejects when cancelled. One request at a time.
export default function StepUpDialog() {
  const [request, setRequest] = useState(null)
  const [password, setPassword] = useState('')
  const [totp, setTotp] = useState('')
  const pending = useRef(null)

  useEffect(() => {
    setStepUpHandler(
      () =>
        new Promise((resolve, reject) => {
          pending.current = { resolve, reject }
          setPassword('')
          setTotp('')
          setRequest(true)
        }),
    )
    return () => setStepUpHandler(null)
  }, [])

  if (!request) return null
  const close = (settle) => {
    const p = pending.current
    pending.current = null
    setRequest(null)
    settle(p)
  }
  return (
    <div className="overlay">
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Vérification"
        onSubmit={(e) => {
          e.preventDefault()
          close((p) => p.resolve({ password, totp }))
        }}
      >
        <h2>Vérification</h2>
        <p className="muted">Cette action demande de confirmer votre mot de passe et votre code.</p>
        <Field label="Mot de passe">
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus />
        </Field>
        <Field label="Code de l’application d’authentification">
          <input value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" />
        </Field>
        <div className="row">
          <button type="button" className="ghost" onClick={() => close((p) => p.reject(new Error('cancelled')))}>
            Annuler
          </button>
          <button disabled={!password || totp.length !== 6}>Confirmer</button>
        </div>
      </form>
    </div>
  )
}
