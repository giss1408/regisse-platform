import { PETITGOMBO_API_BASE } from '../../api/session.js'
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

export default function PetitGombo() {
  if (!PETITGOMBO_API_BASE) {
    return <p className="error" role="alert">Cette version n’a pas l’adresse de l’API petitGombo. Le site doit être construit avec VITE_PETITGOMBO_API_BASE.</p>
  }
  const hash = window.location.hash || '#/petitgombo/enrolments'
  const tab = hash.split('/')[2]
  const Page = PAGES[tab] || Enrolments
  return (
    <div className="petitgombo">
      <nav className="petitgombo-nav" aria-label="petitGombo">
        {NAV.map(([id, label]) => (
          <a key={id} href={`#/petitgombo/${id}`} className={tab === id ? 'active' : ''}>
            {label}
          </a>
        ))}
      </nav>
      <Page />
    </div>
  )
}
