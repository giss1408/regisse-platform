import People from './sections/people/People.jsx'
import Fidelia from './sections/fidelia/Fidelia.jsx'
import PetitGombo from './sections/petitgombo/PetitGombo.jsx'
import StaffCreator from './sections/staff/StaffCreator.jsx'

// One entry per section of the console. The shell shows a section when the signed-in role may do `minimumAction` (see permissions.js).
export const SECTIONS = [
  { id: 'people', context: 'platform', label: 'Personnes', minimumAction: 'search', Component: People },
  { id: 'staff-accounts', context: 'platform', label: 'Créer un compte', roles: ['super_admin'], Component: StaffCreator },
  { id: 'fidelia', context: 'fidelia_admin', label: 'Fidelia', roles: ['admin'], Component: Fidelia },
  { id: 'fidelia', context: 'fidelia_agent', label: 'Fidelia', roles: ['agent'], Component: Fidelia },
  { id: 'petitgombo', context: 'petitgombo_admin', label: 'petitGombo', roles: ['platform_admin'], Component: PetitGombo },
]
