import People from './sections/people/People.jsx'

// One entry per section of the console. The shell shows a section when the signed-in role may do `minimumAction` (see permissions.js).
export const SECTIONS = [{ id: 'people', label: 'Personnes', minimumAction: 'search', Component: People }]
