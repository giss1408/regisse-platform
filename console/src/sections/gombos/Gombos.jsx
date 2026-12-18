import { GOMBOS_API_BASE } from '../../api/session.js'
import Catalogue from './pages/Catalogue.jsx'
import Enrolments from './pages/Enrolments.jsx'
import Offers from './pages/Offers.jsx'
import Staff from './pages/Staff.jsx'
import Verifications from './pages/Verifications.jsx'

const NAV = [
  ['enrolments', 'Enrôlements'],
  ['verifications', 'Vérifications'],
  ['offers', 'Offres'],
  ['catalogue', 'Catalogue'],
  ['staff', 'Personnel et appareils'],
]

const PAGES = {
  enrolments: Enrolments,
  verifications: Verifications,
  offers: Offers,
  catalogue: Catalogue,
  staff: Staff,
}

export default function Gombos() {
  if (!GOMBOS_API_BASE) {
    return <p className="error" role="alert">Cette version n’a pas l’adresse de l’API Gombos. Le site doit être construit avec VITE_GOMBOS_API_BASE.</p>
  }
  const hash = window.location.hash || '#/gombos/enrolments'
  const tab = hash.split('/')[2]
  const Page = PAGES[tab] || Enrolments
  return (
    <div className="gombos">
      <nav className="gombos-nav" aria-label="Gombos">
        {NAV.map(([id, label]) => (
          <a key={id} href={`#/gombos/${id}`} className={tab === id ? 'active' : ''}>
            {label}
          </a>
        ))}
      </nav>
      <Page />
    </div>
  )
}
