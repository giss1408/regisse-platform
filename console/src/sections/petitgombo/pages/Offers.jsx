import { useCallback, useEffect, useState } from 'react'
import { ErrorBox, Field } from '../../../ui.jsx'
import { useAction } from '../../../useAction.js'
import { api } from '../api.js'
import PageControls from '../PageControls.jsx'

const BASE = '/api/v1/admin/petitgombo/offers'
const LABELS = {
  in_review: 'À modérer',
  published: 'Publiée',
  refused: 'Refusée',
  withdrawn: 'Retirée',
  closed: 'Terminée',
  draft: 'Brouillon',
}

export default function Offers() {
  const [status, setStatus] = useState('in_review')
  const [page, setPage] = useState(1)
  const [pageData, setPageData] = useState(null)
  const rows = pageData?.results || []
  const [selected, setSelected] = useState(null)
  const [reason, setReason] = useState('')
  const { busy: listBusy, error: listError, run: runList } = useAction()
  const detail = useAction()
  const action = useAction()

  const reload = useCallback((pageNumber = page) => runList(async () => {
    setPageData(await api(`${BASE}?${new URLSearchParams({ status, page: pageNumber })}`))
  }), [runList, status, page])
  useEffect(() => {
    reload()
  }, [reload])

  const open = (id) => detail.run(async () => setSelected(await api(`${BASE}/${id}`)))
  const decide = (name, body) => action.run(async () => {
    const updated = await api(`${BASE}/${selected.id}/${name}`, { method: 'POST', ...(body ? { body } : {}) })
    setSelected(updated)
    setReason('')
    if (page === 1) await reload(1)
    else setPage(1)
  })

  return (
    <section>
      <h1>Modération des offres</h1>
      <Field label="État">
        <select value={status} onChange={(event) => {
          setSelected(null)
          setPage(1)
          setStatus(event.target.value)
        }}>
          <option value="in_review">À modérer</option>
          <option value="all">Toutes</option>
          {Object.entries(LABELS).filter(([value]) => !['in_review', 'draft'].includes(value)).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </Field>
      <ErrorBox error={listError || detail.error} />
      {rows.length ? (
        <table>
          <thead><tr><th>Envoyée</th><th>Téléphone</th><th>Offre</th><th>Début</th><th>Montant</th><th>État</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{row.sent_at ? new Date(row.sent_at).toLocaleDateString('fr-FR') : '—'}</td>
                <td><button className="ghost" onClick={() => open(row.id)}>{row.phone}</button></td>
                <td>{row.category_name}</td>
                <td>{new Date(row.starts_at).toLocaleString('fr-FR')}</td>
                <td>{Number(row.pay_xof).toLocaleString('fr-FR')} FCFA</td>
                <td>{LABELS[row.status] || row.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : !listBusy && <p className="muted">Aucune offre dans cette file.</p>}
      <PageControls data={pageData} page={page} onChange={setPage} />

      {selected && (
        <article className="card">
          <h2>{selected.category_name} · {LABELS[selected.status] || selected.status}</h2>
          <dl className="facts">
            <dt>Téléphone</dt><dd>{selected.phone}</dd>
            <dt>Début</dt><dd>{new Date(selected.starts_at).toLocaleString('fr-FR')}</dd>
            <dt>Durée</dt><dd>{selected.duration_minutes} min</dd>
            <dt>Montant</dt><dd>{Number(selected.pay_xof).toLocaleString('fr-FR')} FCFA</dd>
            <dt>Quartier</dt><dd>{selected.commune} · {selected.quartier}</dd>
          </dl>
          {selected.duties?.length > 0 && <p>Tâches : {selected.duties.join(', ')}</p>}
          {selected.note && <p>Précision : {selected.note}</p>}
          {selected.flag_texts?.length > 0 && <div className="notice"><strong>Signalements</strong><ul>{selected.flag_texts.map((flag) => <li key={flag}>{flag}</li>)}</ul></div>}
          {selected.reason && <p>Motif : {selected.reason}</p>}
          <ErrorBox error={action.error} />
          {selected.status === 'in_review' && (
            <>
              <div className="row left">
                <button disabled={action.busy} onClick={() => decide('publish')}>Publier</button>
                <button className="ghost" onClick={() => setSelected(null)}>Fermer</button>
              </div>
              <form className="note" onSubmit={(event) => { event.preventDefault(); decide('refuse', { reason }) }}>
                <Field label="Motif de refus"><textarea value={reason} onChange={(event) => setReason(event.target.value)} required maxLength={500} /></Field>
                <button className="danger" disabled={action.busy || !reason.trim()}>Refuser</button>
              </form>
            </>
          )}
          {selected.status !== 'in_review' && <button className="ghost" onClick={() => setSelected(null)}>Fermer</button>}
        </article>
      )}
    </section>
  )
}
