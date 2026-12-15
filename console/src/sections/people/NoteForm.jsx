import { useState } from 'react'
import { sentence } from '../../messages.js'
import { ErrorBox, Field } from '../../ui.jsx'

export const MIN_NOTE = 10

// A written note kept in the audit trail: who was called, on which number, what was checked. Nothing is sent below the minimum length.
export default function NoteForm({ busy, onSubmit, onCancel }) {
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const submit = (e) => {
    e.preventDefault()
    if (note.trim().length < MIN_NOTE) {
      setError(sentence('note_required'))
      return
    }
    setError('')
    onSubmit(note.trim())
  }
  return (
    <form onSubmit={submit} className="note">
      <Field label={`Note (${MIN_NOTE} caractères au moins)`} hint="Qui a été appelé, sur quel numéro, ce qui a été vérifié. Elle est gardée dans le journal.">
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={300} autoFocus />
      </Field>
      <div className="row">
        <button type="button" className="ghost" onClick={onCancel}>
          Annuler
        </button>
        <button disabled={busy}>Confirmer</button>
      </div>
      <ErrorBox error={error} />
    </form>
  )
}
