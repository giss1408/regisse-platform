import { useEffect, useState } from 'react'
import { AUTH_BASE, onSessionChange, resume, sessionContext, sessionRole, signOut } from './api/session.js'
import { sentence } from './messages.js'
import { access } from './permissions.js'
import { SECTIONS } from './sections.js'
import ConfigurationError from './pages/ConfigurationError.jsx'
import SignIn from './pages/SignIn.jsx'
import StepUpDialog from './pages/StepUpDialog.jsx'

// Hash routes: a static site needs no server rewrite rules for them.
function useHash() {
  const [hash, setHash] = useState(window.location.hash || '')
  useEffect(() => {
    const on = () => setHash(window.location.hash || '')
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return hash
}

export default function App({ authBase = AUTH_BASE }) {
  const [session, setSession] = useState(authBase ? 'checking' : 'out')
  const [notice, setNotice] = useState('')
  const hash = useHash()

  useEffect(() => {
    if (!authBase) return undefined
    const off = onSessionChange((signedIn, reason) => {
      setSession(signedIn ? 'in' : 'out')
      setNotice(!signedIn && reason === 'expired' ? sentence('expired') : '')
    })
    resume()
      .then((ok) => setSession(ok ? 'in' : 'out'))
      .catch(() => setSession('out'))
    return off
  }, [authBase])

  // A build without the auth service's address cannot sign anyone in: say so rather than show a form that never works.
  if (!authBase) return <ConfigurationError />
  if (session === 'checking') return <p className="center muted">Chargement…</p>
  if (session === 'out') return <SignIn notice={notice} />

  const role = sessionRole()
  const context = sessionContext()
  const sectionRole = context === 'fidelia_admin' && role === 'super_admin' ? 'admin' : role
  const sections = SECTIONS.filter((s) => {
    if (s.context !== context) return false
    if (s.roles) return s.roles.includes(sectionRole)
    return access(role, s.minimumAction) !== 'no'
  })
  const current = sections.find((s) => hash.startsWith(`#/${s.id}`)) || sections[0]
  return (
    <div className="shell">
      <header className="top">
      <strong className="brand">Console de l’équipe · {context === 'platform' ? 'Plateforme' : context === 'petitgombo_admin' ? 'petitGombo' : 'Fidelia'}</strong>
        <nav>
          {sections.map((s) => (
            <a key={s.id} href={`#/${s.id}`} className={s === current ? 'active' : ''}>
              {s.label}
            </a>
          ))}
        </nav>
        <span className="muted role">{role}</span>
        <button className="ghost" onClick={signOut}>
          Se déconnecter
        </button>
      </header>
      <main>
        {current ? <current.Component role={sectionRole} /> : <p className="muted">Aucun écran disponible pour cet espace et ce rôle.</p>}
      </main>
      <StepUpDialog />
    </div>
  )
}
