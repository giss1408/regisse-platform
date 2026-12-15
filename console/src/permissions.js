// What each back-office role may do, mirrored from the table in auth/docs/ROLES.md. This only decides what the screens offer: the server
// answers 403 for anything a role may not do. 'fresh' = allowed after a recent password and authenticator check (the step-up).
const TABLE = Object.freeze({
  search: { super_admin: 'yes', admin: 'yes', support: 'yes' },
  disable_ordinary: { super_admin: 'yes', admin: 'yes', support: 'fresh' },
  // An admin may switch off staff outside `auth`; the console cannot tell which staff a person is, so it offers this to a super admin only.
  disable_staff: { super_admin: 'yes' },
  enable: { super_admin: 'yes', admin: 'yes' },
  review_phone_change: { super_admin: 'yes', admin: 'yes' },
  end_sessions: { super_admin: 'yes', admin: 'yes' },
  grant_role: { super_admin: 'yes', admin: 'yes' },
  grant_privileged_role: { super_admin: 'yes' },
})

export const ACTIONS = Object.freeze(Object.keys(TABLE))

export function access(role, action) {
  const row = Object.hasOwn(TABLE, action) ? TABLE[action] : null
  return (row && Object.hasOwn(row, role) && row[role]) || 'no'
}
