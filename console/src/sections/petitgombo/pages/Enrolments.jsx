import { useCallback, useEffect, useState } from 'react'
import { ErrorBox, Field } from '../../../ui.jsx'
import { useAction } from '../../../useAction.js'
import { api } from '../api.js'
import PageControls from '../PageControls.jsx'

const BASE = '/api/v1/admin/petitgombo/enrolments'
const LABELS = {
  pending: 'En attente',
  held: 'En vérification',
  approved: 'À envoyer',
  code_sent: 'Numéro envoyé',
  completed: 'Terminée',
  refused: 'Refusée',
  expired: 'Expirée',
  locked: 'Bloquée',
}

export default function Enrolments() {
  const [status, setStatus] = useState('pending')
  const [page, setPage] = useState(1)
  const [pageData, setPageData] = useState(null)
  const rows = pageData?.results || []
  const [selected, setSelected] = useState(null)
  const [reason, setReason] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const { busy: listBusy, error: listError, run: runList } = useAction()
  const detail = useAction()
  const action = useAction()

  const reload = useCallback((pageNumber = page) => runList(async () => {
    setPageData(await api(`${BASE}?${new URLSearchParams({ status, page: pageNumber })}`))
  }), [runList, status, page])

  useEffect(() => {
    reload()
  }, [reload])

  const open = (id) => detail.run(async () => {
    setWhatsapp('')
    setSelected(await api(`${BASE}/${id}`))
  })

  const run = (name, body) => action.run(async () => {
    const result = await api(`${BASE}/${selected.id}/${name}`, { method: 'POST', ...(body ? { body } : {}) })
    if (name === 'send') {
      setWhatsapp(result.whatsapp_url)
    } else {
      setSelected(result)
      setReason('')
      if (page === 1) await reload(1)
      else setPage(1)
    }
  })

  return (
    <section>
      <h1>Demandes d’enrôlement</h1>
      <Field label="État">
        <select value={status} onChange={(event) => {
          setSelected(null)
          setWhatsapp('')
          setReason('')
          setPage(1)
          setStatus(event.target.value)
        }}>
          <option value="pending">En attente</option>
          <option value="held">En vérification</option>
          <option value="approved">À envoyer</option>
          <option value="code_sent">Numéro envoyé</option>
        </select>
      </Field>
      <ErrorBox error={listError || detail.error} />
      {rows.length ? (
        <table>
          <thead><tr><th>Téléphone</th><th>Rôle</th><th>État</th><th>Appareil</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td><button className="ghost" onClick={() => open(row.id)}>{row.phone}</button></td>
                <td>{row.role}</td>
                <td>{LABELS[row.status] || row.status}</td>
                <td>{row.device_model} · {row.platform}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : !listBusy && <p className="muted">Aucune demande dans cette file.</p>}
      <PageControls data={pageData} page={page} onChange={setPage} />
      {selected && (
        <article className="card">
          <h2>{selected.phone} · {LABELS[selected.status] || selected.status}</h2>
          <p>Type : {selected.kind === 'new_device' ? 'Nouvel appareil' : 'Nouveau compte'} · {selected.role}</p>
          <p>Contrôle d’intégrité : {selected.integrity_verdict || 'Non vérifié'}</p>
          {selected.flags?.length > 0 && <p className="notice">Signalements : {selected.flags.join(', ')}</p>}
          {selected.reason && <p>Motif : {selected.reason}</p>}
          <ErrorBox error={action.error} />
          {whatsapp && <p><a href={whatsapp} target="_blank" rel="noreferrer" onClick={() => setWhatsapp('')}>Ouvrir WhatsApp pour envoyer le numéro</a></p>}
          <div className="row left">
            {(selected.status === 'pending' || selected.status === 'held') && (
              <>
                <button disabled={action.busy} onClick={() => run('approve')}>Approuver</button>
                {selected.status === 'pending' && (
                  <form className="inline-action" onSubmit={(event) => { event.preventDefault(); run('hold', { reason }) }}>
                    <input aria-label="Motif de mise en vérification" value={reason} onChange={(event) => setReason(event.target.value)} required maxLength={500} />
                    <button disabled={action.busy || !reason.trim()}>Mettre en vérification</button>
                  </form>
                )}
                <form className="inline-action" onSubmit={(event) => { event.preventDefault(); run('refuse', { reason }) }}>
                  <input aria-label="Motif de refus" value={reason} onChange={(event) => setReason(event.target.value)} required maxLength={500} />
                  <button className="danger" disabled={action.busy || !reason.trim()}>Refuser</button>
                </form>
              </>
            )}
            {(selected.status === 'approved' || selected.status === 'code_sent') && (
              <button disabled={action.busy} onClick={() => run('send')}>Envoyer par WhatsApp</button>
            )}
            <button className="ghost" onClick={() => setSelected(null)}>Fermer</button>
          </div>
        </article>
      )}
    </section>
  )
}
