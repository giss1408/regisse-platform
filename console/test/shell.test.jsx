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
