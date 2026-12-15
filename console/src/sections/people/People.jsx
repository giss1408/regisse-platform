import { useState } from 'react'
import { ErrorBox, Field } from '../../ui.jsx'
import { useAction } from '../../useAction.js'
import { findPerson } from './api.js'
import { normalizeIdentifier } from './identifier.js'
import PersonCard from './PersonCard.jsx'

export default function People({ role }) {
  const [text, setText] = useState('')
  const [query, setQuery] = useState(null)
  const [person, setPerson] = useState(null)
  const lookup = useAction()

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
      <form className="row search" onSubmit={submit}>
        <Field label="Téléphone ou e-mail">
          <input value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        </Field>
        <button disabled={lookup.busy}>Chercher</button>
      </form>
      <ErrorBox error={lookup.error} />
      {person && <PersonCard person={person} role={role} reload={() => load(query)} />}
    </section>
  )
}
