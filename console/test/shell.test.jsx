import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import App from '../src/App.jsx'
import { fakeAuth, pair } from './fakeAuth.js'

const routes = (role, extra = {}) => ({ 'POST /v1/login': () => [200, pair(role)], ...extra })

async function signIn(role, extra) {
  const calls = fakeAuth(routes(role, extra))
  render(<App />)
  const user = userEvent.setup()
  await user.type(await screen.findByLabelText(/téléphone ou e-mail/i), '+491700000001')
  await user.type(screen.getByLabelText(/mot de passe/i), 'a-password')
  await user.type(screen.getByLabelText(/code/i), '123456')
  await user.click(screen.getByRole('button', { name: /se connecter/i }))
  return { user, calls }
}

describe('shell', () => {
  test('signed out shows the sign-in page', async () => {
    fakeAuth({})
    render(<App />)
    expect(await screen.findByLabelText(/téléphone ou e-mail/i)).toBeTruthy()
  })

  test('a build without the auth address shows the configuration error', () => {
    render(<App authBase="" />)
    expect(screen.getByRole('alert').textContent).toMatch(/VITE_AUTH_BASE/)
    expect(screen.queryByLabelText(/mot de passe/i)).toBeNull()
  })

  for (const role of ['super_admin', 'admin', 'support']) {
    test(`${role} sees the People section`, async () => {
      await signIn(role)
      expect(await screen.findByRole('link', { name: /personnes/i })).toBeTruthy()
    })
  }

  test('only a platform super admin sees the global staff account creator', async () => {
    await signIn('super_admin')
    expect(await screen.findByRole('link', { name: 'Créer un compte' })).toBeTruthy()
  })

  test('the global creator requires fresh proof and shows one-time petitGombo credentials', async () => {
    const calls = fakeAuth({
      'POST /v1/login': () => [200, pair('super_admin')],
      'POST /v1/step-up': () => [200, { access_token: 'access-fresh' }],
      'POST /v1/admin/staff': (_body, bearer) => bearer === 'access-fresh'
        ? [201, { temporary_password: 'once-pass', totp: { secret: 'once-key' } }]
        : [403, { detail: 'step_up_required' }],
    })
    render(<App />)
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(/téléphone ou e-mail/i), '+2250700000001')
    await user.type(screen.getByLabelText(/mot de passe/i), 'a-password')
    await user.type(screen.getByLabelText(/code/i), '123456')
    await user.click(screen.getByRole('button', { name: /se connecter/i }))
    await user.click(await screen.findByRole('link', { name: 'Créer un compte' }))
    await user.type(screen.getByLabelText('Nom de la personne'), 'Awa Admin')
    await user.type(screen.getByLabelText(/téléphone ou e-mail/i), '+2250700000002')
    await user.click(screen.getByRole('button', { name: 'Créer le compte' }))
    await screen.findByRole('dialog')
    await user.type(screen.getByLabelText(/mot de passe/i), 'a-password')
    await user.type(screen.getByLabelText(/code/i), '654321')
    await user.click(screen.getByRole('button', { name: /confirmer/i }))

    expect(await screen.findByText('once-pass')).toBeTruthy()
    expect(screen.getByText('once-key')).toBeTruthy()
    expect(calls.find((call) => call.path === '/v1/admin/staff').body).toEqual({
      display_name: 'Awa Admin',
      product: 'petitgombo',
      role: 'platform_admin',
      phone: '+2250700000002',
    })
    await user.click(screen.getByRole('button', { name: /effacer les identifiants/i }))
    expect(screen.queryByText('once-pass')).toBeNull()
    expect(screen.queryByText('once-key')).toBeNull()
  })

  test('petitGombo admin sees only the petitGombo back office', async () => {
    const calls = fakeAuth({ 'POST /v1/login': () => [200, pair('platform_admin')] })
    render(<App />)
    const user = userEvent.setup()
    await user.selectOptions(await screen.findByLabelText(/espace/i), 'petitgombo_admin')
    await user.type(screen.getByLabelText(/téléphone ou e-mail/i), '+2250700000001')
    await user.type(screen.getByLabelText(/mot de passe/i), 'a-password')
    await user.type(screen.getByLabelText(/code/i), '123456')
    await user.click(screen.getByRole('button', { name: /se connecter/i }))
    expect(await screen.findByRole('heading', { name: 'Demandes d’enrôlement' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Personnel et appareils' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /personnes/i })).toBeNull()
    expect(calls[0].body).toMatchObject({ product: 'petitgombo', app: 'admin' })
  })

  test('Fidelia super admin gets only the Fidelia administration screens', async () => {
    const calls = fakeAuth({
      'POST /v1/login': () => [200, pair('super_admin')],
      'GET /api/admin/venues?include_samples=true': () => [200, []],
    })
    render(<App />)
    const user = userEvent.setup()
    await user.selectOptions(await screen.findByLabelText(/espace/i), 'fidelia_admin')
    await user.type(screen.getByLabelText(/téléphone ou e-mail/i), '+2250700000001')
    await user.type(screen.getByLabelText(/mot de passe/i), 'a-password')
    await user.type(screen.getByLabelText(/code/i), '123456')
    await user.click(screen.getByRole('button', { name: /se connecter/i }))
    expect(await screen.findByRole('heading', { name: 'Commerces' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /personnes/i })).toBeNull()
    expect(calls.find((c) => c.path === '/api/admin/venues')?.bearer).toBe('access-1')
  })

  test('Fidelia agent gets only agent navigation', async () => {
    const calls = fakeAuth({ 'POST /v1/login': () => [200, pair('agent')] })
    render(<App />)
    const user = userEvent.setup()
    await user.selectOptions(await screen.findByLabelText(/espace/i), 'fidelia_agent')
    await user.type(screen.getByLabelText(/téléphone ou e-mail/i), '+2250700000001')
    await user.type(screen.getByLabelText(/mot de passe/i), 'a-password')
    await user.click(screen.getByRole('button', { name: /se connecter/i }))
    expect(await screen.findByRole('heading', { name: 'Inscrire un commerce' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Mes commerces' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Inscriptions' })).toBeNull()
    expect(calls[0].body).toMatchObject({ product: 'fidelia', app: 'agent' })
  })

  test('Fidelia user enrolment uses shared step-up and keeps API audiences separate', async () => {
    let attempts = 0
    const calls = fakeAuth({
      'POST /v1/login': () => [200, pair('super_admin')],
      'POST /v1/step-up': () => [200, { access_token: 'access-fresh' }],
      'GET /api/admin/venues?include_samples=true': () => [200, []],
      'POST /api/admin/users/roles': (body, bearer) => {
        attempts += 1
        return bearer === 'access-fresh'
          ? [200, { phone_masked: '07 •• •• 88 88', roles: ['agent'], venue_id: null }]
          : [403, { detail: 'step_up_required' }]
      },
    })
    render(<App />)
    const user = userEvent.setup()
    await user.selectOptions(await screen.findByLabelText(/espace/i), 'fidelia_admin')
    await user.type(screen.getByLabelText(/téléphone ou e-mail/i), '+2250700000001')
    await user.type(screen.getByLabelText(/mot de passe/i), 'a-password')
    await user.type(screen.getByLabelText(/code/i), '123456')
    await user.click(screen.getByRole('button', { name: /se connecter/i }))
    await user.click(await screen.findByRole('link', { name: 'Utilisateurs' }))
    await user.type(await screen.findByLabelText('Numéro de téléphone'), '0788888888')
    await user.selectOptions(screen.getByLabelText('Rôle'), 'agent')
    await user.click(screen.getByRole('button', { name: 'Ajouter' }))
    await screen.findByRole('dialog')
    await user.type(screen.getByLabelText(/mot de passe/i), 'a-password')
    await user.type(screen.getByLabelText(/code/i), '654321')
    await user.click(screen.getByRole('button', { name: /confirmer/i }))

    expect(await screen.findByText(/07 •• •• 88 88/)).toBeTruthy()
    expect(attempts).toBe(2)
    const stepUp = calls.find((c) => c.path === '/v1/step-up')
    const roleRequest = calls.filter((c) => c.path === '/api/admin/users/roles')
    expect(stepUp).toMatchObject({ origin: 'http://localhost:8080', bearer: 'access-1', body: { password: 'a-password', totp: '654321' } })
    expect(roleRequest).toHaveLength(2)
    expect(roleRequest.every((c) => c.origin === 'http://localhost:8000')).toBe(true)
    expect(roleRequest.map((c) => c.bearer)).toEqual(['access-1', 'access-fresh'])
    expect(roleRequest[0].body).toEqual({ phone: '0788888888', role: 'agent' })
  })

  test('a refused refresh returns to sign-in with the session-expired sentence', async () => {
    sessionStorage.setItem('regisse-console-refresh', 'refresh-old')
    fakeAuth({ 'POST /v1/refresh': () => [401, { detail: 'invalid_token' }] })
    render(<App />)
    expect(await screen.findByLabelText(/mot de passe/i)).toBeTruthy()
    expect(screen.getByText(/session a expiré/i)).toBeTruthy()
  })

  test('a session kept by a reload is picked up', async () => {
    sessionStorage.setItem('regisse-console-refresh', 'refresh-old')
    fakeAuth({ 'POST /v1/refresh': () => [200, pair('admin', 2)] })
    render(<App />)
    expect(await screen.findByRole('link', { name: /personnes/i })).toBeTruthy()
  })

  test('a reload resumes the selected Fidelia context, not the platform context', async () => {
    sessionStorage.setItem('regisse-console-refresh', 'refresh-old')
    sessionStorage.setItem('regisse-console-context', 'fidelia_admin')
    fakeAuth({
      'POST /v1/refresh': () => [200, pair('super_admin', 2)],
      'GET /api/admin/venues?include_samples=true': () => [200, []],
    })
    render(<App />)
    expect(await screen.findByRole('link', { name: 'Commerces' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: /personnes/i })).toBeNull()
  })

  test('sign-out clears the session and shows sign-in', async () => {
    const { user } = await signIn('admin', { 'POST /v1/logout': () => [204] })
    await user.click(await screen.findByRole('button', { name: /se déconnecter/i }))
    expect(await screen.findByLabelText(/mot de passe/i)).toBeTruthy()
    expect(sessionStorage.getItem('regisse-console-refresh')).toBeNull()
  })
})

describe('step-up dialog', () => {
  async function trigger(extra) {
    const { user, calls } = await signIn('admin', extra)
    await screen.findByRole('link', { name: /personnes/i })
    const { call } = await import('../src/api/session.js')
    const result = call('/v1/admin/x', { method: 'POST' }).then(
      (v) => ({ ok: v }),
      (e) => ({ error: e }),
    )
    return { user, result, calls }
  }

  test('opens on step_up_required and repeats the call once with the proof', async () => {
    const { user, result } = await trigger({
      'POST /v1/admin/x': (_b, bearer) => (bearer === 'access-fresh' ? [200, { done: true }] : [403, { detail: 'step_up_required' }]),
      'POST /v1/step-up': () => [200, { access_token: 'access-fresh' }],
    })
    const dialog = await screen.findByRole('dialog')
    await user.type(screen.getByLabelText(/mot de passe/i), 'a-password')
    await user.type(screen.getByLabelText(/code/i), '654321')
    await user.click(screen.getByRole('button', { name: /confirmer/i }))
    expect(await result).toEqual({ ok: { done: true } })
    await waitFor(() => expect(dialog.isConnected).toBe(false))
  })

  test('cancelling does not repeat the call', async () => {
    const { user, result, calls } = await trigger({ 'POST /v1/admin/x': () => [403, { detail: 'step_up_required' }] })
    await screen.findByRole('dialog')
    await user.click(screen.getByRole('button', { name: /annuler/i }))
    expect((await result).error.code).toBe('step_up_cancelled')
    expect(calls.filter((c) => c.path === '/v1/admin/x')).toHaveLength(1)
  })
})
