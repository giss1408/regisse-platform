// The products and roles the console offers when granting a role. Copied from DEFAULT_PRODUCTS and PRIVILEGED_ROLES in
// auth/app/config.py and auth/app/services/accounts.py: when a product or role is added there, add it here. The server stays the authority and
// answers `unknown_role` or 403 for anything this list gets wrong.
export const PRIVILEGED_ROLES = new Set(['super_admin', 'admin', 'operator', 'viewer', 'pickup', 'agent', 'platform_admin', 'support'])

export const PRODUCT_ROLES = Object.freeze({
  auth: ['super_admin', 'admin', 'support'],
  flariane: ['customer', 'super_admin', 'operator', 'viewer', 'pickup'],
  fidelia: ['customer', 'merchant', 'cashier', 'agent', 'super_admin', 'admin'],
  supermarket: ['customer', 'retailer_staff', 'platform_admin'],
  scolaris: ['director', 'accountant', 'secretary', 'teacher', 'parent', 'platform_admin'],
  eventafrik: ['organizer', 'platform_admin'],
})

// Granting or removing this role takes a super admin (`auth` staff and privileged roles), as the server enforces.
export const needsSuperAdmin = (product, role) => product === 'auth' || PRIVILEGED_ROLES.has(role)
