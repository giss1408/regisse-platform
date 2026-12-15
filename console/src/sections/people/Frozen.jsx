import { useEffect, useState } from 'react'
import { DONE } from '../../messages.js'
import { ErrorBox } from '../../ui.jsx'
import { useAction } from '../../useAction.js'
import { enable, listFrozen } from './api.js'
import NoteForm from './NoteForm.jsx'

const REASONS = { not_me: 'Ce n’était pas moi', disabled: 'Désactivé par l’équipe', unknown: 'Raison inconnue' }
const day = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—')

export default function Frozen() {
  const [rows, setRows] = useState(null)
  const [giving, setGiving] = useState(null)
  const [done, setDone] = useState('')
  const load = useAction()
  const act = useAction()

  const refresh = () =>
    load.run(async () => {
      setRows(await listFrozen())
    })

  useEffect(() => {
    refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div>
      <h2>Comptes désactivés</h2>
      <ErrorBox error={load.error} />
      {rows && rows.length === 0 && <p className="muted">Aucun compte désactivé.</p>}
      {rows && rows.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Personne</th>
              <th>Numéro</th>
              <th>Produits</th>
              <th>Raison</th>
              <th>Depuis</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.display_name}</td>
                <td>{r.phone_masked}</td>
                <td>{r.products.join(', ')}</td>
                <td>{REASONS[r.reason] || REASONS.unknown}</td>
                <td>{day(r.since)}</td>
                <td>
                  <button disabled={act.busy} onClick={() => setGiving(r)}>
                    Rendre
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {giving && (
        <div className="card">
          <p>Rendre le compte de {giving.display_name} après avoir appelé la personne.</p>
          <NoteForm
            busy={act.busy}
            onCancel={() => setGiving(null)}
            onSubmit={(note) =>
              act.run(async () => {
                await enable(giving.id, note)
                setDone(DONE.enabled)
                setGiving(null)
                await refresh()
              })
            }
          />
        </div>
      )}
      <ErrorBox error={act.error} />
      {done && !act.error && <p className="ok" role="status">{done}</p>}
    </div>
  )
}
