import People from './sections/people/People.jsx'
import Fidelia from './sections/fidelia/Fidelia.jsx'
import Gombos from './sections/gombos/Gombos.jsx'
import StaffCreator from './sections/staff/StaffCreator.jsx'

// One entry per section of the console. The shell shows a section when the signed-in role may do `minimumAction` (see permissions.js).
export const SECTIONS = [
  { id: 'people', context: 'platform', label: 'Personnes', minimumAction: 'search', Component: People },
  { id: 'staff-accounts', context: 'platform', label: 'Créer un compte', roles: ['super_admin'], Component: StaffCreator },
  { id: 'fidelia', context: 'fidelia_admin', label: 'Fidelia', roles: ['admin'], Component: Fidelia },
  { id: 'fidelia', context: 'fidelia_agent', label: 'Fidelia', roles: ['agent'], Component: Fidelia },
  { id: 'gombos', context: 'gombos_admin', label: 'Gombos', roles: ['platform_admin'], Component: Gombos },
]
