import { useCallback, useEffect, useRef, useState } from 'react'
import { ErrorBox, Field } from '../../../ui.jsx'
import { useAction } from '../../../useAction.js'
import { api, photo } from '../api.js'
import PageControls from '../PageControls.jsx'

const BASE = '/api/v1/admin/petitgombo/verifications'
const LABELS = {
  submitted: 'Envoyée',
  in_review: 'En cours de vérification',
  confirmed: 'Confirmée',
  refused: 'Refusée',
  expired: 'Expirée',
  not_started: 'Non commencée',
}

export default function Verifications() {
  const [kind, setKind] = useState('identities')
  const [status, setStatus] = useState('pending')
  const [page, setPage] = useState(1)
  const [pageData, setPageData] = useState(null)
  const rows = pageData?.results || []
  const [selected, setSelected] = useState(null)
  const [images, setImages] = useState({})
  const urls = useRef(new Set())
  const [identity, setIdentity] = useState({ full_name: '', date_of_birth: '', document_number: '', document_expires_on: '' })
  const [address, setAddress] = useState({
    holder_name: '', reference_number: '', issued_on: '', name_matches: false, address_consistent: false,
  })
  const [reason, setReason] = useState('')
  const [refuseLocation, setRefuseLocation] = useState(false)
  const photoGeneration = useRef(0)
  const { busy: listBusy, error: listError, run: runList } = useAction()
  const detail = useAction()
  const decision = useAction()
  const imageAction = useAction()
  const path = `${BASE}/${kind}`

  const clearImages = () => {
    photoGeneration.current += 1
    urls.current.forEach((url) => URL.revokeObjectURL(url))
    urls.current.clear()
    setImages({})
  }

  const reload = useCallback((pageNumber = page) => runList(async () => {
    setPageData(await api(`${path}?${new URLSearchParams({ status, page: pageNumber })}`))
  }), [runList, path, status, page])

  useEffect(() => {
    reload()
  }, [reload])

  useEffect(() => () => {
    photoGeneration.current += 1
    urls.current.forEach((url) => URL.revokeObjectURL(url))
    urls.current.clear()
  }, [])

  const open = (id) => detail.run(async () => {
    clearImages()
    const generation = photoGeneration.current
    setSelected(null)
    setReason('')
    const record = await api(`${path}/${id}`)
    if (generation !== photoGeneration.current) return
    setSelected(record)
    setIdentity({ full_name: '', date_of_birth: '', document_number: '', document_expires_on: '' })
    setAddress({ holder_name: '', reference_number: '', issued_on: '', name_matches: false, address_consistent: false })
  })

  const openPhoto = (item) => imageAction.run(async () => {
    const generation = photoGeneration.current
    const blob = await photo(`${path}/${selected.id}/photos/${item.id}`)
    if (generation !== photoGeneration.current) return
    const url = URL.createObjectURL(blob)
    urls.current.add(url)
    setImages((current) => ({ ...current, [item.id]: url }))
  })

  const submit = (event, actionName, body) => {
    event.preventDefault()
    decision.run(async () => {
      await api(`${path}/${selected.id}/${actionName}`, { method: 'POST', body })
      clearImages()
      setSelected(null)
      setReason('')
      if (page === 1) await reload(1)
      else setPage(1)
    })
  }

  const identityKind = kind === 'identities'
  const undecided = selected && ['submitted', 'in_review'].includes(selected.status)
  const selectKind = (value) => {
    setSelected(null)
    setReason('')
    clearImages()
    setPage(1)
    setKind(value)
  }
  const selectStatus = (value) => {
    setSelected(null)
    setReason('')
    clearImages()
    setPage(1)
    setStatus(value)
  }
  const closeReview = () => {
    clearImages()
    setSelected(null)
  }
  return (
    <section>
      <h1>Vérifications</h1>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={identityKind} onClick={() => selectKind('identities')}>Identités</button>
        <button role="tab" aria-selected={!identityKind} onClick={() => selectKind('addresses')}>Justificatifs de domicile</button>
      </div>
      <Field label="État">
        <select value={status} onChange={(event) => selectStatus(event.target.value)}>
          <option value="pending">À traiter</option>
          <option value="all">Toutes</option>
          {Object.entries(LABELS).filter(([value]) => !['not_started', 'submitted', 'in_review'].includes(value)).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </Field>
      <ErrorBox error={listError || detail.error} />
      {rows.length ? (
        <table>
          <thead><tr><th>Téléphone</th><th>Document</th><th>État</th><th>Signalements</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td><button className="ghost" onClick={() => open(row.id)}>{row.phone}</button></td>
                <td>{row.document_type}{!identityKind && ` · ${row.commune} / ${row.quartier}`}</td>
                <td>{LABELS[row.status] || row.status}</td>
                <td>{row.flags?.join(', ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : !listBusy && <p className="muted">Aucune vérification dans cette file.</p>}
      <PageControls data={pageData} page={page} onChange={setPage} />

      {selected && (
        <article className="card">
          <h2>{selected.phone} · {selected.document_type}</h2>
          <p>État : {LABELS[selected.status] || selected.status}</p>
          {selected.reason && <p>Motif : {selected.reason}</p>}
          {selected.flags?.length > 0 && <p className="notice">Signalements : {selected.flags.join(', ')}</p>}
          {!identityKind && (
            <>
              <p>Adresse déclarée : {selected.commune} · {selected.quartier}</p>
              {selected.identity_name && <p>Nom sur l’identité confirmée : {selected.identity_name}</p>}
              {selected.position && (
                <p>
                  Position du domicile : {selected.position.lat}, {selected.position.lng} · précision {selected.position.accuracy_m} m
                  {selected.position.mock ? ' · position simulée' : ''} · <a href={selected.position.map_url} target="_blank" rel="noreferrer">Ouvrir la carte</a>
                </p>
              )}
            </>
          )}
          <div className="media-grid">
            {(selected.photos || (selected.photo ? [{ ...selected.photo, label: 'Justificatif' }] : [])).map((item) => (
              <figure className="media" key={item.id}>
                {images[item.id]
                  ? <img src={images[item.id]} alt={item.label || item.kind} />
                  : <div className="placeholder"><span>{item.label || item.kind}</span><button disabled={imageAction.busy} onClick={() => openPhoto(item)}>Afficher la photo</button></div>}
                <figcaption>{item.label || item.kind}</figcaption>
              </figure>
            ))}
          </div>
          <ErrorBox error={decision.error || imageAction.error} />
          {undecided && identityKind && (
            <form className="card" onSubmit={(event) => submit(event, 'confirm', identity)}>
              <h3>Confirmer l’identité</h3>
              <Field label="Nom complet"><input required value={identity.full_name} onChange={(event) => setIdentity({ ...identity, full_name: event.target.value })} /></Field>
              <div className="row search">
                <Field label="Date de naissance"><input type="date" required value={identity.date_of_birth} onChange={(event) => setIdentity({ ...identity, date_of_birth: event.target.value })} /></Field>
                <Field label="Expiration du document"><input type="date" required value={identity.document_expires_on} onChange={(event) => setIdentity({ ...identity, document_expires_on: event.target.value })} /></Field>
              </div>
              <Field label="Numéro du document"><input required value={identity.document_number} onChange={(event) => setIdentity({ ...identity, document_number: event.target.value })} /></Field>
              <div className="row left">
                <button disabled={decision.busy}>Confirmer l’identité</button>
                <button type="button" className="ghost" onClick={closeReview}>Fermer</button>
              </div>
            </form>
          )}
          {undecided && !identityKind && (
            <form className="card" onSubmit={(event) => submit(event, 'confirm', { ...address, location_id: selected.position?.id })}>
              <h3>Confirmer le justificatif</h3>
              <p className="muted">L’identité doit être confirmée et la position doit rester celle que vous avez examinée.</p>
              <Field label="Nom du titulaire"><input required value={address.holder_name} onChange={(event) => setAddress({ ...address, holder_name: event.target.value })} /></Field>
              <Field label="Numéro de référence"><input required value={address.reference_number} onChange={(event) => setAddress({ ...address, reference_number: event.target.value })} /></Field>
              <Field label="Date d’émission"><input type="date" required value={address.issued_on} onChange={(event) => setAddress({ ...address, issued_on: event.target.value })} /></Field>
              <label className="check"><input type="checkbox" checked={address.name_matches} onChange={(event) => setAddress({ ...address, name_matches: event.target.checked })} /> Le nom correspond à l’identité.</label>
              <label className="check"><input type="checkbox" checked={address.address_consistent} onChange={(event) => setAddress({ ...address, address_consistent: event.target.checked })} /> L’adresse correspond à la position.</label>
              <div className="row left">
                <button disabled={decision.busy || !selected.position?.id}>Confirmer le justificatif et la position</button>
                <button type="button" className="ghost" onClick={closeReview}>Fermer</button>
              </div>
            </form>
          )}
          {undecided && (
            <form className="note" onSubmit={(event) => submit(event, 'refuse', { reason, ...(identityKind ? {} : { refuse_location: refuseLocation }) })}>
              <Field label="Motif de refus"><textarea value={reason} onChange={(event) => setReason(event.target.value)} required maxLength={500} /></Field>
              {!identityKind && <label className="check"><input type="checkbox" checked={refuseLocation} onChange={(event) => setRefuseLocation(event.target.checked)} /> Refuser aussi la position du domicile.</label>}
              <div className="row left"><button className="danger" disabled={decision.busy || !reason.trim()}>Refuser</button></div>
            </form>
          )}
          {!undecided && <button className="ghost" onClick={closeReview}>Fermer</button>}
        </article>
      )}
    </section>
  )
}
