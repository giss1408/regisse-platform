import { useState } from 'react'
import { api } from '../api.js'
import { useAction } from '../lib.js'
import { ErrorBox, Field } from '../ui.jsx'

// Gives a number the right to use Fidelia Pro (a shop's owner) or this site (a field agent). The person is created at `auth`, which sends
// the temporary password on WhatsApp. Suspending, signing out everywhere and removing access are done in `auth`.
export default function Users() {
  const [phone, setPhone] = useState('')
  const [role, setRole] = useState('merchant')
  const [venueId, setVenueId] = useState('')
  const [done, setDone] = useState(null)
  const action = useAction()

  const body = () => ({ phone, role, ...(role === 'merchant' && venueId ? { venue_id: Number(venueId) } : {}) })

  const add = (e) => {
    e.preventDefault()
    setDone(null)
    action.run(async () => {
      setDone(await api('/api/admin/users/roles', { method: 'POST', body: body() }))
    })
  }

  return (
    <section>
      <h1>Ajouter une personne</h1>
      <p className="muted">
        Un commerçant (lié à un commerce) ou un agent terrain. Elle reçoit un mot de passe temporaire sur WhatsApp. Pour suspendre un compte, le déconnecter ou lui retirer
        un accès, utilisez l’espace de gestion des comptes (auth).
      </p>
      <form className="card" onSubmit={add}>
        <Field label="Numéro de téléphone">
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Numéro, ex. 07 12 34 56 78" />
        </Field>
        <Field label="Rôle">
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="merchant">Commerçant</option>
            <option value="agent">Agent terrain</option>
          </select>
        </Field>
        {role === 'merchant' && (
          <Field label="Lier au commerce n°" hint="Voir l’identifiant dans l’adresse de la fiche commerce.">
            <input value={venueId} onChange={(e) => setVenueId(e.target.value.replace(/\D/g, ''))} inputMode="numeric" />
          </Field>
        )}
        <button disabled={action.busy || phone.length < 8}>Ajouter</button>
      </form>
      <ErrorBox error={action.error} />
      {done && (
        <p className="card">
          {done.phone_masked} : {done.roles.join(', ')}
          {done.venue_id ? ` (commerce n°${done.venue_id})` : ''}. Un mot de passe temporaire lui est envoyé sur WhatsApp.
        </p>
      )}
    </section>
  )
}
