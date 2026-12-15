import { describe, expect, test } from 'vitest'
import { ACTIONS, access } from '../src/permissions.js'

// Mirrors the table in auth/docs/ROLES.md. [super_admin, admin, support]
const TABLE = {
  search: ['yes', 'yes', 'yes'],
  disable_ordinary: ['yes', 'yes', 'fresh'],
  disable_staff: ['yes', 'no', 'no'],
  enable: ['yes', 'yes', 'no'],
  review_phone_change: ['yes', 'yes', 'no'],
  end_sessions: ['yes', 'yes', 'no'],
  grant_role: ['yes', 'yes', 'no'],
  grant_privileged_role: ['yes', 'no', 'no'],
}
const ROLES = ['super_admin', 'admin', 'support']

describe('access', () => {
  test('the table covers every action', () => {
    expect([...ACTIONS].sort()).toEqual(Object.keys(TABLE).sort())
  })

  for (const [action, cells] of Object.entries(TABLE)) {
    ROLES.forEach((role, i) => {
      test(`${role} / ${action} is ${cells[i]}`, () => {
        expect(access(role, action)).toBe(cells[i])
      })
    })
  }

  test('an unknown role or action is no', () => {
    expect(access('operator', 'search')).toBe('no')
    expect(access(null, 'search')).toBe('no')
    expect(access('super_admin', 'delete_everything')).toBe('no')
  })
})
