import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import { setStepUpHandler, signIn } from '../src/api/session.js'
import People from '../src/sections/people/People.jsx'
import { fakeAuth, pair } from './fakeAuth.js'

const CHANGE = {
  id: 7, product: 'fidelia', status: 'scheduled', display_name: 'Awa Test', user_id: '11111111-1111-1111-1111-111111111111',
  new_phone_masked: '+49 ••• ••• 22', old_phone_masked: '+49 ••• ••• 01', created_at: '2026-12-10T08:00:00Z', effective_at: '2026-12-11T08:00:00Z', relays: {},
}
const FROZEN = { id: '22222222-2222-2222-2222-222222222222', display_name: 'Kofi Test', phone_masked: '+49 ••• ••• 33', products: ['fidelia'], reason: 'not_me', since: '2026-12-12T09:00:00Z' }

async function open(role, routes = {}) {
  const calls = fakeAuth({
    'POST /v1/login': () => [200, pair(role)],
    'GET /v1/admin/phone-changes': () => [200, [CHANGE]],
    'GET /v1/admin/frozen-users': () => [200, [FROZEN]],
    ...routes,
  })
  await signIn({ identifier: '+491700000009', password: 'a-password', totp: '123456' })
  render(<People role={role} />)
  return { user: userEvent.setup(), calls }
}

const tab = (name) => screen.getByRole('tab', { name })

describe('tabs', () => {
  test('support sees no number-change or switched-off tab', async () => {
    await open('support')
    expect(screen.queryByRole('tab', { name: /changements de numéro/i })).toBeNull()
    expect(screen.queryByRole('tab', { name: /comptes désactivés/i })).toBeNull()
  })

  test('an admin sees both', async () => {
    await open('admin')
    expect(tab(/changements de numéro/i)).toBeTruthy()
    expect(tab(/comptes désactivés/i)).toBeTruthy()
  })
})

describe('number changes', () => {
  test('lists the open changes with masked numbers only', async () => {
    const { user } = await open('admin')
    await user.click(tab(/changements de numéro/i))
    expect(await screen.findByText('Awa Test')).toBeTruthy()
    expect(document.body.textContent).toContain('+49 ••• ••• 22')
  })

  test('the status filter changes the request', async () => {
    const { user, calls } = await open('admin')
    await user.click(tab(/changements de numéro/i))
    await screen.findByText('Awa Test')
    await user.selectOptions(screen.getByLabelText(/statut/i), 'scheduled')
    await screen.findByText('Awa Test')
    const searches = calls.filter((c) => c.path === '/v1/admin/phone-changes').map((c) => c.search)
    expect(searches[0]).toBe('?status=open')
    expect(searches.at(-1)).toBe('?status=scheduled')
  })

  test('an empty list says there is nothing to follow', async () => {
    const { user } = await open('admin', { 'GET /v1/admin/phone-changes': () => [200, []] })
    await user.click(tab(/changements de numéro/i))
    expect(await screen.findByText(/aucun changement de numéro à suivre/i)).toBeTruthy()
  })

  test('activate-now refuses a short note and sends a long one', async () => {
    const { user, calls } = await open('admin', { 'POST /v1/admin/phone-changes/7/activate-now': () => [200, { status: 'done', phone_masked: '+49 ••• ••• 22' }] })
    await user.click(tab(/changements de numéro/i))
    await screen.findByText('Awa Test')
    await user.click(screen.getByRole('button', { name: /activer maintenant/i }))
    await user.type(screen.getByLabelText(/note/i), 'too short')
    await user.click(screen.getByRole('button', { name: /confirmer/i }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/au moins 10/i)
    expect(calls.filter((c) => c.path.endsWith('/activate-now'))).toHaveLength(0)
    await user.type(screen.getByLabelText(/note/i), ' enough')
    await user.click(screen.getByRole('button', { name: /confirmer/i }))
    await screen.findByText(/numéro activé/i)
    expect(calls.find((c) => c.path.endsWith('/activate-now')).body).toEqual({ note: 'too short enough' })
  })

  test('a step-up is asked once and the action repeated once', async () => {
    const { user, calls } = await open('admin', {
      'POST /v1/admin/phone-changes/7/activate-now': (_b, bearer) => (bearer === 'access-fresh' ? [200, { status: 'done' }] : [403, { detail: 'step_up_required' }]),
      'POST /v1/step-up': () => [200, { access_token: 'access-fresh' }],
    })
    setStepUpHandler(async () => ({ password: 'a-password', totp: '654321' }))
    await user.click(tab(/changements de numéro/i))
    await screen.findByText('Awa Test')
    await user.click(screen.getByRole('button', { name: /activer maintenant/i }))
    await user.type(screen.getByLabelText(/note/i), 'Appelé sur son ancien numéro')
    await user.click(screen.getByRole('button', { name: /confirmer/i }))
    await screen.findByText(/numéro activé/i)
    expect(calls.filter((c) => c.path.endsWith('/activate-now'))).toHaveLength(2)
    expect(calls.filter((c) => c.path === '/v1/step-up')).toHaveLength(1)
  })

  test('"this wasn’t me" asks for confirmation first, then points to the switched-off list', async () => {
    const { user, calls } = await open('admin', { 'POST /v1/admin/phone-changes/7/not-me': () => [200, { status: 'cancelled' }] })
    await user.click(tab(/changements de numéro/i))
    await screen.findByText('Awa Test')
    await user.click(screen.getByRole('button', { name: /ce n’était pas moi/i }))
    expect(calls.filter((c) => c.path.endsWith('/not-me'))).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: /confirmer/i }))
    expect(await screen.findByText(/compte est gelé/i)).toBeTruthy()
    expect(calls.filter((c) => c.path.endsWith('/not-me'))).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: /comptes désactivés/i }))
    expect(await screen.findByText('Kofi Test')).toBeTruthy()
  })
})

describe('switched-off accounts', () => {
  test('lists them with the reason, and gives one back with a note', async () => {
    const { user, calls } = await open('admin', { 'POST /v1/admin/users/22222222-2222-2222-2222-222222222222/enable': () => [204] })
    await user.click(tab(/comptes désactivés/i))
    const row = (await screen.findByText('Kofi Test')).closest('tr')
    expect(within(row).getByText(/n’était pas moi/i)).toBeTruthy()
    await user.click(within(row).getByRole('button', { name: /rendre/i }))
    await user.type(screen.getByLabelText(/note/i), 'Appelé sur son numéro habituel')
    await user.click(screen.getByRole('button', { name: /confirmer/i }))
    await screen.findByText(/compte rendu/i)
    expect(calls.find((c) => c.path.endsWith('/enable')).body).toEqual({ note: 'Appelé sur son numéro habituel' })
  })

  test('an erased account shows its sentence', async () => {
    const { user } = await open('admin', { 'POST /v1/admin/users/22222222-2222-2222-2222-222222222222/enable': () => [409, { detail: 'erased_account' }] })
    await user.click(tab(/comptes désactivés/i))
    await screen.findByText('Kofi Test')
    await user.click(screen.getByRole('button', { name: /rendre/i }))
    await user.type(screen.getByLabelText(/note/i), 'Appelé sur son numéro habituel')
    await user.click(screen.getByRole('button', { name: /confirmer/i }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/effacé/i)
  })

  test('an empty list says there is nothing', async () => {
    const { user } = await open('admin', { 'GET /v1/admin/frozen-users': () => [200, []] })
    await user.click(tab(/comptes désactivés/i))
    expect(await screen.findByText(/aucun compte désactivé/i)).toBeTruthy()
  })
})
