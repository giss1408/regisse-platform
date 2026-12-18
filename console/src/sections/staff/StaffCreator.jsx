import { useMemo, useState } from 'react'
import { call } from '../../api/session.js'
import { ErrorBox, Field } from '../../ui.jsx'
import { useAction } from '../../useAction.js'

const ROLES = {
  auth: ['support', 'admin', 'super_admin'],
  flariane: ['operator', 'viewer', 'pickup', 'super_admin'],
  fidelia: ['admin', 'agent', 'super_admin'],
  petitgombo: ['platform_admin'],
  scolaris: ['platform_admin'],
  eventafrik: ['platform_admin'],
  supermarket: ['platform_admin'],
}

const ROLE_NOTES = {
  'auth/support': 'Gère la boîte de réception des codes WhatsApp, sans toucher aux rôles ni aux comptes du personnel.',
  'auth/admin': 'Gère les demandes WhatsApp, les comptes ordinaires et les rôles non privilégiés.',
  'auth/super_admin': 'Contrôle les comptes du service d’identité et peut créer ou réinitialiser le personnel.',
  'flariane/operator': 'Gère les opérations quotidiennes de Flariane.',
  'flariane/viewer': 'Consulte Flariane sans modifier les données.',
  'flariane/pickup': 'Gère les remises de colis aux points de retrait.',
  'flariane/super_admin': 'Rôle le plus élevé de Flariane.',
  'fidelia/admin': 'Gère les opérations et les inscriptions Fidelia.',
  'fidelia/agent': 'Agent terrain Fidelia.',
  'fidelia/super_admin': 'Rôle le plus élevé de Fidelia.',
  'petitgombo/platform_admin': 'Gère le back-office petitGombo. Ce compte est distinct du personnel mobile local.',
  'scolaris/platform_admin': 'Gère les opérations et le relais Scolaris.',
  'eventafrik/platform_admin': 'Gère les opérations EventAfrik.',
  'supermarket/platform_admin': 'Gère les opérations Supermarket.',
}

export default function StaffCreator() {
  const [name, setName] = useState('')
  const [contact, setContact] = useState('')
  const [product, setProduct] = useState('petitgombo')
  const [role, setRole] = useState('platform_admin')
  const [created, setCreated] = useState(null)
  const action = useAction()
  const roles = ROLES[product]
  const selectedRole = roles.includes(role) ? role : roles[0]
  const note = useMemo(() => ROLE_NOTES[`${product}/${selectedRole}`] || '', [product, selectedRole])

  const submit = (event) => {
    event.preventDefault()
    const identifier = contact.trim()
    const payload = {
      display_name: name.trim(),
      product,
      role: selectedRole,
      [identifier.includes('@') ? 'email' : 'phone']: identifier,
    }
    action.run(async () => {
      setCreated(await call('/v1/admin/staff', { method: 'POST', body: payload }))
    })
  }

  if (created) {
    return (
      <section>
        <h1>Compte créé</h1>
        <p className="notice">Ces identifiants ne seront plus affichés après avoir fermé cette page. Remettez-les en personne.</p>
        <dl className="staff-secrets">
          <dt>Compte</dt><dd>{name} · {product} / {selectedRole}</dd>
          <dt>Mot de passe temporaire (valide 72 h)</dt><dd><code>{created.temporary_password}</code></dd>
          {created.totp?.secret && <><dt>Clé de l’application d’authentification</dt><dd><code>{created.totp.secret}</code></dd></>}
        </dl>
        <p className="muted">{created.totp ? 'La personne doit configurer une application d’authentification et changer son mot de passe à la première connexion.' : 'La personne doit changer son mot de passe à la première connexion.'}</p>
        <button onClick={() => setCreated(null)}>Terminer et effacer les identifiants</button>
      </section>
    )
  }

  return (
    <section>
      <h1>Créer un compte du personnel</h1>
      <p className="muted">Réservé au super administrateur. Les identifiants temporaires s’afficheront une seule fois après la création.</p>
      <form className="card" onSubmit={submit}>
        <Field label="Nom de la personne">
          <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="off" required minLength={2} maxLength={80} />
        </Field>
        <Field label="Téléphone ou e-mail" hint="Un identifiant déjà utilisé ne peut pas être réattribué.">
          <input value={contact} onChange={(event) => setContact(event.target.value)} autoComplete="off" required minLength={6} maxLength={254} />
        </Field>
        <Field label="Produit">
          <select value={product} onChange={(event) => { setProduct(event.target.value); setRole(ROLES[event.target.value][0]) }}>
            {Object.keys(ROLES).map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </Field>
        <Field label="Rôle">
          <select value={selectedRole} onChange={(event) => setRole(event.target.value)}>
            {roles.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </Field>
        {note && <p className="notice">{note}</p>}
        <p className="muted">La création demande un mot de passe et un code d’authentification récents. Le serveur vérifie les droits et journalise l’action.</p>
        <button disabled={action.busy || name.trim().length < 2 || !contact.trim()}>{action.busy ? 'Création…' : 'Créer le compte'}</button>
        <ErrorBox error={action.error} />
      </form>
    </section>
  )
}
