import { AgentEnrol, AgentShops } from './pages/Agent.jsx'
import { FIDELIA_API_BASE } from '../../api/session.js'
import AppErrors from './pages/AppErrors.jsx'
import Deletions from './pages/Deletions.jsx'
import PartnerRequests from './pages/PartnerRequests.jsx'
import ShopDetail from './pages/ShopDetail.jsx'
import Shops from './pages/Shops.jsx'
import Users from './pages/Users.jsx'

const ADMIN_NAV = [
  ['shops', 'Commerces'],
  ['partners', 'Inscriptions'],
  ['deletions', 'Suppressions'],
  ['users', 'Utilisateurs'],
  ['errors', 'Erreurs des apps'],
]

const AGENT_NAV = [
  ['enrol', 'Inscrire un commerce'],
  ['mine', 'Mes commerces'],
]

function pageFor(hash, role) {
  if (role === 'agent') return hash.endsWith('/mine') ? <AgentShops /> : <AgentEnrol />
  const shop = hash.match(/^#\/fidelia\/shops\/(\d+)/)
  if (shop) return <ShopDetail id={Number(shop[1])} />
  if (hash.startsWith('#/fidelia/partners')) return <PartnerRequests />
  if (hash.startsWith('#/fidelia/deletions')) return <Deletions />
  if (hash.startsWith('#/fidelia/users')) return <Users />
  if (hash.startsWith('#/fidelia/errors')) return <AppErrors />
  return <Shops />
}

export default function Fidelia({ role }) {
  if (!FIDELIA_API_BASE) {
    return <p className="error" role="alert">Cette version n’a pas l’adresse de l’API Fidelia. Le site doit être construit avec VITE_FIDELIA_API_BASE.</p>
  }
  const hash = window.location.hash || '#/fidelia/shops'
  const nav = role === 'agent' ? AGENT_NAV : ADMIN_NAV
  const current = role === 'agent'
    ? hash.endsWith('/mine') ? 'mine' : 'enrol'
    : hash.match(/^#\/fidelia\/shops\/\d+/) ? 'shops' : hash.split('/')[2] || 'shops'

  return (
    <div className="fidelia">
      <nav className="fidelia-nav" aria-label="Fidelia">
        {nav.map(([id, label]) => (
          <a key={id} href={`#/fidelia/${id}`} className={current === id ? 'active' : ''}>
            {label}
          </a>
        ))}
      </nav>
      {pageFor(hash, role)}
    </div>
  )
}
