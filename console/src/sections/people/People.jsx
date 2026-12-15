import { useState } from 'react'
import { ErrorBox, Field } from '../../ui.jsx'
import { useAction } from '../../useAction.js'
import { findPerson } from './api.js'
import { normalizeIdentifier } from './identifier.js'
import { access } from '../../permissions.js'
import Frozen from './Frozen.jsx'
import PersonCard from './PersonCard.jsx'
import PhoneChanges from './PhoneChanges.jsx'

export default function People({ role }) {
  const [text, setText] = useState('')
  const [query, setQuery] = useState(null)
  const [person, setPerson] = useState(null)
  const [tab, setTab] = useState('search')
  const lookup = useAction()
  const tabs = [
    ['search', 'Chercher une personne'],
    ...(access(role, 'review_phone_change') !== 'no' ? [['changes', 'Changements de numéro']] : []),
    ...(access(role, 'enable') !== 'no' ? [['frozen', 'Comptes désactivés']] : []),
  ]

  const load = (q) =>
    lookup.run(async () => {
      setPerson(await findPerson(q))
    })

  const submit = (e) => {
    e.preventDefault()
    const q = normalizeIdentifier(text)
    if (!q) return
    setQuery(q)
    setPerson(null)
    load(q)
  }

  return (
    <section>
      <h1>Personnes</h1>
      {tabs.length > 1 && (
        <div className="tabs" role="tablist">
          {tabs.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {tab === 'changes' && <PhoneChanges onShowFrozen={() => setTab('frozen')} />}
      {tab === 'frozen' && <Frozen />}
      {tab === 'search' && (
        <>
          <form className="row search" onSubmit={submit}>
            <Field label="Téléphone ou e-mail">
              <input value={text} onChange={(e) => setText(e.target.value)} autoFocus />
            </Field>
            <button disabled={lookup.busy}>Chercher</button>
          </form>
          <ErrorBox error={lookup.error} />
          {person && <PersonCard person={person} role={role} reload={() => load(query)} />}
        </>
      )}
    </section>
  )
}
