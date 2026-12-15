import { useState } from 'react'
import { PRODUCT_ROLES, PRIVILEGED_ROLES, needsSuperAdmin } from '../../catalog.js'
import { DONE, sentence } from '../../messages.js'
import { access } from '../../permissions.js'
import { ErrorBox, Field } from '../../ui.jsx'
import { useAction } from '../../useAction.js'
import { disable, enable, endSessions, grantRole, removeRole } from './api.js'

const MIN_NOTE = 10

// A person's `auth` or privileged role makes them staff: only a super admin acts on staff (the server enforces the same).
const isStaff = (person) => person.memberships.some((m) => m.product === 'auth' || PRIVILEGED_ROLES.has(m.role))

function grantable(role) {
  const out = {}
  for (const [product, roles] of Object.entries(PRODUCT_ROLES)) {
    const ok = roles.filter((r) => access(role, needsSuperAdmin(product, r) ? 'grant_privileged_role' : 'grant_role') !== 'no')
    if (ok.length) out[product] = ok
  }
  return out
}

export default function PersonCard({ person, role, reload }) {
  const action = useAction()
  const [done, setDone] = useState('')
  const [noting, setNoting] = useState(null) // 'disable' | 'enable'
  const [note, setNote] = useState('')
  const [noteError, setNoteError] = useState('')
  const options = grantable(role)
  const [product, setProduct] = useState('')
  const [newRole, setNewRole] = useState('')

  const staff = isStaff(person)
  const may = (a) => access(role, a) !== 'no'
  const canSwitchOff = person.status === 'active' && (staff ? may('disable_staff') : may('disable_ordinary'))
  const canGiveBack = person.status !== 'active' && may('enable') && (!staff || may('disable_staff'))
  const canEndSessions = may('end_sessions') && (!staff || may('disable_staff'))

  const run = (fn, message) =>
    action.run(async () => {
      await fn()
      setDone(DONE[message])
      setNoting(null)
      setNote('')
      await reload()
    })

  const submitNote = (e) => {
    e.preventDefault()
    if (note.trim().length < MIN_NOTE) {
      setNoteError(sentence('note_required'))
      return
    }
    setNoteError('')
    if (noting === 'disable') run(() => disable(person.id, note.trim()), 'disabled')
    else run(() => enable(person.id, note.trim()), 'enabled')
  }

  return (
    <div className="card">
      <h2>{person.display_name}</h2>
      <p>
        <span className={`status status-${person.status}`}>{person.status}</span> <span className="muted">{person.phone_masked}</span>
      </p>

      <h3>Rôles</h3>
      {person.memberships.length === 0 && <p className="muted">Aucun rôle.</p>}
      <ul className="roles">
        {person.memberships.map((m) => (
          <li key={`${m.product}/${m.role}`}>
            {m.product} · {m.role}{' '}
            {access(role, needsSuperAdmin(m.product, m.role) ? 'grant_privileged_role' : 'grant_role') !== 'no' && (
              <button className="ghost" aria-label={`Retirer ${m.product} ${m.role}`} disabled={action.busy} onClick={() => run(() => removeRole({ userId: person.id, product: m.product, role: m.role }), 'removed')}>
                Retirer
              </button>
            )}
          </li>
        ))}
      </ul>

      {Object.keys(options).length > 0 && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            if (product && newRole) run(() => grantRole({ userId: person.id, product, role: newRole }), 'granted')
          }}
        >
          <Field label="Produit">
            <select
              value={product}
              onChange={(e) => {
                setProduct(e.target.value)
                setNewRole('')
              }}
            >
              <option value="">Choisir…</option>
              {Object.keys(options).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Rôle">
            <select value={newRole} onChange={(e) => setNewRole(e.target.value)} disabled={!product}>
              <option value="">Choisir…</option>
              {(options[product] || []).map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </Field>
          <button disabled={action.busy || !product || !newRole}>Donner le rôle</button>
        </form>
      )}

      <h3>Compte</h3>
      <div className="row left">
        {canSwitchOff && (
          <button className="danger" disabled={action.busy} onClick={() => setNoting('disable')}>
            Désactiver le compte
          </button>
        )}
        {canGiveBack && (
          <button disabled={action.busy} onClick={() => setNoting('enable')}>
            Rendre le compte à la personne
          </button>
        )}
        {canEndSessions && (
          <button className="ghost" disabled={action.busy} onClick={() => run(() => endSessions(person.id), 'sessions')}>
            Terminer les sessions
          </button>
        )}
      </div>

      {noting && (
        <form onSubmit={submitNote} className="note">
          <Field label={`Note (${MIN_NOTE} caractères au moins)`} hint="Qui a été appelé, sur quel numéro, ce qui a été vérifié. Elle est gardée dans le journal.">
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={300} />
          </Field>
          <div className="row">
            <button type="button" className="ghost" onClick={() => setNoting(null)}>
              Annuler
            </button>
            <button disabled={action.busy}>Confirmer</button>
          </div>
          <ErrorBox error={noteError} />
        </form>
      )}

      {done && !action.error && <p className="ok" role="status">{done}</p>}
      <ErrorBox error={action.error} />
    </div>
  )
}
