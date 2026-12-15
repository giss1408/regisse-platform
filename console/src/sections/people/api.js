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

export const listPhoneChanges = (status) => call(`${ADMIN}/phone-changes?status=${encodeURIComponent(status)}`)
export const activateNow = (changeId, note) => call(`${ADMIN}/phone-changes/${changeId}/activate-now`, { method: 'POST', body: { note } })
export const notMe = (changeId) => call(`${ADMIN}/phone-changes/${changeId}/not-me`, { method: 'POST' })
export const listFrozen = () => call(`${ADMIN}/frozen-users`)
