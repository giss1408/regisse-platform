import { useCallback, useEffect, useState } from 'react'
import { ErrorBox, Field } from '../../../ui.jsx'
import { useAction } from '../../../useAction.js'
import { api } from '../api.js'

const BASE = '/api/v1/admin/petitgombo/catalogue'
const EMPTY_CATEGORY = {
  id: null, name: '', duties: '', durations_minutes: '', suggested_pay_min: 1000,
  suggested_pay_max: 5000, active: true, position: 0,
}

export default function Catalogue() {
  const [tab, setTab] = useState('categories')
  const [catalogue, setCatalogue] = useState({ categories: [], terms: [], term_kinds: [] })
  const [category, setCategory] = useState(EMPTY_CATEGORY)
  const [term, setTerm] = useState({ id: null, text: '', kind: 'appearance' })
  const { error: loadError, run: runLoad } = useAction()
  const action = useAction()

  const reload = useCallback(() => runLoad(async () => setCatalogue(await api(BASE))), [runLoad])
  useEffect(() => { reload() }, [reload])

  const saveCategory = (event) => {
    event.preventDefault()
    const body = {
      name: category.name.trim(),
      duties: category.duties.split('\n').map((line) => line.trim()).filter(Boolean),
      durations_minutes: category.durations_minutes.split('\n').map((line) => Number(line.trim())).filter(Number.isFinite),
      suggested_pay_min: Number(category.suggested_pay_min),
      suggested_pay_max: Number(category.suggested_pay_max),
      active: category.active,
      position: Number(category.position),
    }
    action.run(async () => {
      await api(category.id ? `${BASE}/categories/${category.id}` : `${BASE}/categories`, {
        method: category.id ? 'PATCH' : 'POST',
        body,
      })
      setCategory(EMPTY_CATEGORY)
      await reload()
    })
  }

  const removeCategory = (item) => {
    if (!window.confirm(`Supprimer la catégorie « ${item.name} » ?`)) return
    action.run(async () => {
      await api(`${BASE}/categories/${item.id}`, { method: 'DELETE' })
      setCategory(EMPTY_CATEGORY)
      await reload()
    })
  }

  const saveTerm = (event) => {
    event.preventDefault()
    action.run(async () => {
      await api(term.id ? `${BASE}/terms/${term.id}` : `${BASE}/terms`, {
        method: term.id ? 'PATCH' : 'POST',
        body: { text: term.text.trim(), kind: term.kind },
      })
      setTerm({ id: null, text: '', kind: catalogue.term_kinds[0]?.value || 'appearance' })
      await reload()
    })
  }

  const removeTerm = (item) => {
    if (!window.confirm(`Supprimer le terme « ${item.text} » ?`)) return
    action.run(async () => {
      await api(`${BASE}/terms/${item.id}`, { method: 'DELETE' })
      setTerm({ id: null, text: '', kind: catalogue.term_kinds[0]?.value || 'appearance' })
      await reload()
    })
  }

  return (
    <section>
      <h1>Catalogue des offres</h1>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'categories'} onClick={() => setTab('categories')}>Catégories</button>
        <button role="tab" aria-selected={tab === 'terms'} onClick={() => setTab('terms')}>Termes de modération</button>
      </div>
      <ErrorBox error={loadError || action.error} />
      {tab === 'categories' ? (
        <>
          <table>
            <thead><tr><th>Catégorie</th><th>Durées</th><th>FCFA conseillés</th><th>Active</th><th /></tr></thead>
            <tbody>{catalogue.categories.map((item) => (
              <tr key={item.id}>
                <td>{item.name}<br /><small>{item.duties.join(', ')}</small></td>
                <td>{item.durations_minutes.join(', ')} min</td>
                <td>{Number(item.suggested_pay_min).toLocaleString('fr-FR')} – {Number(item.suggested_pay_max).toLocaleString('fr-FR')}</td>
                <td>{item.active ? 'Oui' : 'Non'} · {item.position}</td>
                <td><div className="row"><button className="ghost" onClick={() => setCategory({
                  ...item,
                  duties: item.duties.join('\n'),
                  durations_minutes: item.durations_minutes.join('\n'),
                })}>Modifier</button><button className="danger" onClick={() => removeCategory(item)}>Supprimer</button></div></td>
              </tr>
            ))}</tbody>
          </table>
          <form className="card" onSubmit={saveCategory}>
            <h2>{category.id ? 'Modifier une catégorie' : 'Ajouter une catégorie'}</h2>
            <Field label="Nom"><input required maxLength={80} value={category.name} onChange={(event) => setCategory({ ...category, name: event.target.value })} /></Field>
            <Field label="Tâches" hint="Une tâche par ligne."><textarea required rows={5} value={category.duties} onChange={(event) => setCategory({ ...category, duties: event.target.value })} /></Field>
            <Field label="Durées en minutes" hint="Une durée par ligne."><textarea required rows={3} value={category.durations_minutes} onChange={(event) => setCategory({ ...category, durations_minutes: event.target.value })} /></Field>
            <div className="row search">
              <Field label="Minimum conseillé (FCFA)"><input type="number" min="0" required value={category.suggested_pay_min} onChange={(event) => setCategory({ ...category, suggested_pay_min: event.target.value })} /></Field>
              <Field label="Maximum conseillé (FCFA)"><input type="number" min="0" required value={category.suggested_pay_max} onChange={(event) => setCategory({ ...category, suggested_pay_max: event.target.value })} /></Field>
              <Field label="Position"><input type="number" min="0" required value={category.position} onChange={(event) => setCategory({ ...category, position: event.target.value })} /></Field>
            </div>
            <label className="check"><input type="checkbox" checked={category.active} onChange={(event) => setCategory({ ...category, active: event.target.checked })} /> Active</label>
            <div className="row left"><button disabled={action.busy}>Enregistrer</button>{category.id && <button type="button" className="ghost" onClick={() => setCategory(EMPTY_CATEGORY)}>Annuler</button>}</div>
          </form>
        </>
      ) : (
        <>
          <table>
            <thead><tr><th>Terme</th><th>Type</th><th /></tr></thead>
            <tbody>{catalogue.terms.map((item) => (
              <tr key={item.id}>
                <td>{item.text}</td><td>{catalogue.term_kinds.find((kind) => kind.value === item.kind)?.label || item.kind}</td>
                <td><div className="row"><button className="ghost" onClick={() => setTerm(item)}>Modifier</button><button className="danger" onClick={() => removeTerm(item)}>Supprimer</button></div></td>
              </tr>
            ))}</tbody>
          </table>
          <form className="card" onSubmit={saveTerm}>
            <h2>{term.id ? 'Modifier un terme' : 'Ajouter un terme'}</h2>
            <Field label="Terme ou expression"><input required maxLength={80} value={term.text} onChange={(event) => setTerm({ ...term, text: event.target.value })} /></Field>
            <Field label="Type">
              <select value={term.kind} onChange={(event) => setTerm({ ...term, kind: event.target.value })}>
                {catalogue.term_kinds.map((kind) => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
              </select>
            </Field>
            <div className="row left"><button disabled={action.busy}>Enregistrer</button>{term.id && <button type="button" className="ghost" onClick={() => setTerm({ id: null, text: '', kind: 'appearance' })}>Annuler</button>}</div>
          </form>
        </>
      )}
    </section>
  )
}
