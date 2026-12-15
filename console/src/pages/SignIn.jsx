import { useState } from 'react'
import { changePassword, signIn } from '../api/session.js'
import { useAction } from '../useAction.js'
import { ErrorBox, Field } from '../ui.jsx'

// Phone or e-mail, password and the authenticator code. A first sign-in with a temporary password goes on to choosing a new one.
export default function SignIn({ notice = '' }) {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [totp, setTotp] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [fresh, setFresh] = useState('')
  const action = useAction()

  const submit = (e) => {
    e.preventDefault()
    action.run(async () => {
      const result = await signIn({ identifier, password, totp })
      if (result.mustChangePassword) setChoosing(true)
    })
  }

  const choose = (e) => {
    e.preventDefault()
    action.run(() => changePassword(fresh))
  }

  return (
    <div className="signin">
      <h1>Console de l’équipe</h1>
      <p className="muted">Réservé à l’équipe. Connexion par mot de passe et code de l’application d’authentification.</p>
      {notice && <p className="notice">{notice}</p>}
      {!choosing ? (
        <form onSubmit={submit}>
          <Field label="Téléphone ou e-mail">
            <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" autoFocus />
          </Field>
          <Field label="Mot de passe">
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="Code de l’application d’authentification" hint="Les 6 chiffres affichés par l’application.">
            <input value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" />
          </Field>
          <button disabled={action.busy || !identifier.trim() || !password}>Se connecter</button>
        </form>
      ) : (
        <form onSubmit={choose}>
          <p>Choisissez un nouveau mot de passe pour continuer.</p>
          <Field label="Nouveau mot de passe" hint="8 caractères au moins.">
            <input type="password" value={fresh} onChange={(e) => setFresh(e.target.value)} autoComplete="new-password" autoFocus />
          </Field>
          <button disabled={action.busy || fresh.length < 8}>Enregistrer</button>
        </form>
      )}
      <ErrorBox error={action.error} />
    </div>
  )
}
