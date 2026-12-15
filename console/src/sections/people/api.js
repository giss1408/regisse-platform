import { call } from '../../api/session.js'

const ADMIN = '/v1/admin'

export function findPerson(query) {
  return call(`${ADMIN}/users/search?${new URLSearchParams(query)}`)
}

export const grantRole = ({ userId, product, role }) => call(`${ADMIN}/memberships`, { method: 'POST', body: { user_id: userId, product, role } })
export const removeRole = ({ userId, product, role }) => call(`${ADMIN}/memberships`, { method: 'DELETE', body: { user_id: userId, product, role } })
export const disable = (userId, note) => call(`${ADMIN}/users/${userId}/disable`, { method: 'POST', body: { note } })
export const enable = (userId, note) => call(`${ADMIN}/users/${userId}/enable`, { method: 'POST', body: { note } })
export const endSessions = (userId) => call(`${ADMIN}/users/${userId}/revoke-sessions`, { method: 'POST' })
