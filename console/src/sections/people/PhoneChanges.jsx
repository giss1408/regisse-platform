import { useEffect, useState } from 'react'
import { DONE } from '../../messages.js'
import { ErrorBox, Field } from '../../ui.jsx'
import { useAction } from '../../useAction.js'
import { activateNow, listPhoneChanges, notMe } from './api.js'
import NoteForm from './NoteForm.jsx'

const STATUSES = [
  ['open', 'À suivre'],
  ['scheduled', 'Programmés'],
  ['requested', 'Demandés'],
  ['all', 'Tous'],
]

const day = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—')

export default function PhoneChanges({ onShowFrozen }) {
  const [status, setStatus] = useState('open')
  const [rows, setRows] = useState(null)
  const [step, setStep] = useState(null) // { id, kind: 'activate' | 'notme' }
  const [done, setDone] = useState('')
  const load = useAction()
  const act = useAction()

  const refresh = (s = status) =>
    load.run(async () => {
      setRows(await listPhoneChanges(s))
    })

  useEffect(() => {
    refresh(status)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  const finish = async (message) => {
    setDone(message)
    setStep(null)
    await refresh()
  }

  return (
    <div>
      <h2>Changements de numéro</h2>
      <Field label="Statut">
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          {STATUSES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <ErrorBox error={load.error} />
      {rows && rows.length === 0 && <p className="muted">Aucun changement de numéro à suivre.</p>}
      {rows && rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Personne</th>
              <th>Produit</th>
              <th>Statut</th>
              <th>Nouveau numéro</th>
              <th>Ancien numéro</th>
              <th>Effectif</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.display_name}</td>
                <td>{r.product}</td>
                <td>{r.status}</td>
                <td>{r.new_phone_masked}</td>
                <td>{r.old_phone_masked || '—'}</td>
                <td>{day(r.effective_at)}</td>
                <td>
                  {r.status === 'scheduled' && (
                    <button disabled={act.busy} onClick={() => setStep({ id: r.id, kind: 'activate' })}>
                      Activer maintenant
                    </button>
                  )}{' '}
                  {(r.status === 'scheduled' || r.status === 'requested') && (
                    <button className="danger" disabled={act.busy} onClick={() => setStep({ id: r.id, kind: 'notme' })}>
                      Ce n’était pas moi
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {step?.kind === 'activate' && (
        <div className="card">
          <p>Après avoir appelé la personne sur le numéro qu’elle utilisait : le nouveau numéro prend effet tout de suite.</p>
          <NoteForm busy={act.busy} onCancel={() => setStep(null)} onSubmit={(note) => act.run(async () => { await activateNow(step.id, note); await finish(DONE.activated) })} />
        </div>
      )}
      {step?.kind === 'notme' && (
        <div className="card">
          <p>Le changement est annulé, le compte est gelé et ses sessions sont terminées. Vous pourrez le rendre après avoir appelé la personne.</p>
          <div className="row">
            <button className="ghost" onClick={() => setStep(null)}>
              Annuler
            </button>
            <button disabled={act.busy} onClick={() => act.run(async () => { await notMe(step.id); await finish(DONE.frozen) })}>
              Confirmer
            </button>
          </div>
        </div>
      )}
      <ErrorBox error={act.error} />
      {done && !act.error && (
        <p className="ok" role="status">
          {done}{' '}
          {done === DONE.frozen && (
            <button className="ghost" onClick={onShowFrozen}>
              Comptes désactivés
            </button>
          )}
        </p>
      )}
    </div>
  )
}
