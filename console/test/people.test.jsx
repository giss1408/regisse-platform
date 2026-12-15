import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import { signIn } from '../src/api/session.js'
import { normalizeIdentifier } from '../src/sections/people/identifier.js'
import People from '../src/sections/people/People.jsx'
import { fakeAuth, pair } from './fakeAuth.js'

const PERSON = { id: '11111111-1111-1111-1111-111111111111', display_name: 'Awa Test', status: 'active', phone_masked: '+49 ••• ••• 01', memberships: [{ product: 'fidelia', role: 'customer' }] }
const STAFF = { ...PERSON, display_name: 'Kofi Staff', memberships: [{ product: 'fidelia', role: 'admin' }] }

async function open(role, routes = {}) {
  const calls = fakeAuth({ 'POST /v1/login': () => [200, pair(role)], 'GET /v1/admin/users/search': () => [200, PERSON], ...routes })
  await signIn({ identifier: '+491700000009', password: 'a-password', totp: '123456' })
  render(<People role={role} />)
  return { user: userEvent.setup(), calls }
}

async function search(user, text) {
  const box = screen.getByLabelText(/téléphone ou e-mail/i)
  if (text) await user.type(box, text)
  await user.click(screen.getByRole('button', { name: /chercher/i }))
}

describe('identifier', () => {
  test.each([
    ['+49 170 000.00-01', { phone: '+491700000001' }],
    ['0049 170 0000001', { phone: '+491700000001' }],
    ['  07 12 34 56 78 ', { phone: '0712345678' }],
    [' Team@Example.test ', { email: 'Team@Example.test' }],
    ['', null],
    ['   ', null],
  ])('%j gives %j', (text, expected) => {
    expect(normalizeIdentifier(text)).toEqual(expected)
  })
})

describe('search', () => {
  test('sends the normalised phone, encoded', async () => {
    const { user, calls } = await open('admin')
    await search(user, '0049 170 0000001')
    expect(await screen.findByText('Awa Test')).toBeTruthy()
    const sent = calls.find((c) => c.path === '/v1/admin/users/search')
    expect(new URLSearchParams(sent.search).get('phone')).toBe('+491700000001')
  })

  test('an empty box sends no request', async () => {
    const { user, calls } = await open('admin')
    await search(user, '')
    expect(calls.filter((c) => c.path === '/v1/admin/users/search')).toHaveLength(0)
  })

  test('user_not_found shows its sentence', async () => {
    const { user } = await open('admin', { 'GET /v1/admin/users/search': () => [404, { detail: 'user_not_found' }] })
    await search(user, '+491700000001')
    expect((await screen.findByRole('alert')).textContent).toMatch(/aucune personne/i)
  })

  test('shows the masked phone as returned and never a token', async () => {
    const { user } = await open('admin')
    await search(user, '+491700000001')
    await screen.findByText('Awa Test')
    const text = document.body.textContent
    expect(text).toContain('+49 ••• ••• 01')
    expect(text).not.toContain('1700000001')
    expect(text).not.toMatch(/access-|refresh-/)
  })
})

describe('what each role is offered', () => {
  const grantOptions = () => within(screen.getByLabelText(/produit/i)).getAllByRole('option').map((o) => o.value)

  test('an admin cannot choose the auth product or a privileged role', async () => {
    const { user } = await open('admin')
    await search(user, '+491700000001')
    await screen.findByText('Awa Test')
    expect(grantOptions()).not.toContain('auth')
    await user.selectOptions(screen.getByLabelText(/produit/i), 'fidelia')
    const roles = within(screen.getByLabelText(/^rôle$/i)).getAllByRole('option').map((o) => o.value)
    expect(roles).toContain('cashier')
    expect(roles).not.toContain('admin')
    expect(roles).not.toContain('super_admin')
  })

  test('a super admin can choose both', async () => {
    const { user } = await open('super_admin')
    await search(user, '+491700000001')
    await screen.findByText('Awa Test')
    expect(grantOptions()).toContain('auth')
    await user.selectOptions(screen.getByLabelText(/produit/i), 'fidelia')
    expect(within(screen.getByLabelText(/^rôle$/i)).getAllByRole('option').map((o) => o.value)).toContain('admin')
  })

  test('support can only switch an ordinary account off', async () => {
    const { user } = await open('support')
    await search(user, '+491700000001')
    await screen.findByText('Awa Test')
    expect(screen.queryByLabelText(/produit/i)).toBeNull()
    expect(screen.queryByRole('button', { name: /terminer les sessions/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /retirer/i })).toBeNull()
    expect(screen.getByRole('button', { name: /désactiver/i })).toBeTruthy()
  })

  test('an admin is not offered to switch off or end the sessions of a staff account', async () => {
    const { user } = await open('admin', { 'GET /v1/admin/users/search': () => [200, STAFF] })
    await search(user, '+491700000002')
    await screen.findByText('Kofi Staff')
    expect(screen.queryByRole('button', { name: /désactiver/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /retirer/i })).toBeNull()
  })
})

describe('actions', () => {
  test('grants a role and searches again', async () => {
    const { user, calls } = await open('admin', { 'POST /v1/admin/memberships': () => [201, { status: 'granted' }] })
    await search(user, '+491700000001')
    await screen.findByText('Awa Test')
    await user.selectOptions(screen.getByLabelText(/produit/i), 'fidelia')
    await user.selectOptions(screen.getByLabelText(/^rôle$/i), 'cashier')
    await user.click(screen.getByRole('button', { name: /donner le rôle/i }))
    await screen.findByText(/rôle donné/i)
    expect(calls.find((c) => c.path === '/v1/admin/memberships').body).toEqual({ user_id: PERSON.id, product: 'fidelia', role: 'cashier' })
    expect(calls.filter((c) => c.path === '/v1/admin/users/search')).toHaveLength(2)
  })

  test('removes a role', async () => {
    const { user, calls } = await open('admin', { 'DELETE /v1/admin/memberships': () => [204] })
    await search(user, '+491700000001')
    await screen.findByText('Awa Test')
    await user.click(screen.getByRole('button', { name: /retirer/i }))
    await screen.findByText(/rôle retiré/i)
    expect(calls.find((c) => c.method === 'DELETE').body).toEqual({ user_id: PERSON.id, product: 'fidelia', role: 'customer' })
  })

  test('a note of 9 characters is refused before sending; 10 is sent', async () => {
    const { user, calls } = await open('admin', { 'POST /v1/admin/users/11111111-1111-1111-1111-111111111111/disable': () => [204] })
    await search(user, '+491700000001')
    await screen.findByText('Awa Test')
    await user.click(screen.getByRole('button', { name: /désactiver/i }))
    await user.type(screen.getByLabelText(/note/i), '123456789')
    await user.click(screen.getByRole('button', { name: /confirmer/i }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/au moins 10/i)
    expect(calls.filter((c) => c.path.endsWith('/disable'))).toHaveLength(0)
    await user.type(screen.getByLabelText(/note/i), '0')
    await user.click(screen.getByRole('button', { name: /confirmer/i }))
    await screen.findByText(/compte désactivé/i)
    expect(calls.find((c) => c.path.endsWith('/disable')).body).toEqual({ note: '1234567890' })
  })

  test('a switched-off account can be given back', async () => {
    const { user, calls } = await open('admin', {
      'GET /v1/admin/users/search': () => [200, { ...PERSON, status: 'disabled' }],
      'POST /v1/admin/users/11111111-1111-1111-1111-111111111111/enable': () => [204],
    })
    await search(user, '+491700000001')
    await screen.findByText('Awa Test')
    await user.click(screen.getByRole('button', { name: /rendre le compte/i }))
    await user.type(screen.getByLabelText(/note/i), 'Appelé sur son numéro habituel')
    await user.click(screen.getByRole('button', { name: /confirmer/i }))
    await screen.findByText(/compte rendu/i)
    expect(calls.some((c) => c.path.endsWith('/enable'))).toBe(true)
  })

  test('ends the sessions', async () => {
    const { user, calls } = await open('admin', { 'POST /v1/admin/users/11111111-1111-1111-1111-111111111111/revoke-sessions': () => [204] })
    await search(user, '+491700000001')
    await screen.findByText('Awa Test')
    await user.click(screen.getByRole('button', { name: /terminer les sessions/i }))
    await screen.findByText(/sessions terminées/i)
    expect(calls.some((c) => c.path.endsWith('/revoke-sessions'))).toBe(true)
  })

  test('a server 403 super_admin_only shows its sentence', async () => {
    const { user } = await open('admin', { 'POST /v1/admin/memberships': () => [403, { detail: 'super_admin_only' }] })
    await search(user, '+491700000001')
    await screen.findByText('Awa Test')
    await user.selectOptions(screen.getByLabelText(/produit/i), 'fidelia')
    await user.selectOptions(screen.getByLabelText(/^rôle$/i), 'cashier')
    await user.click(screen.getByRole('button', { name: /donner le rôle/i }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/réservée à un super administrateur/i)
  })
})
