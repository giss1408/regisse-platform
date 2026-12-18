import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test } from 'vitest'
import SignIn from '../src/pages/SignIn.jsx'
import { fakeAuth, pair } from './fakeAuth.js'

async function fill({ identifier = '+491700000001', password = 'a-password', code = '123456' } = {}) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText(/téléphone ou e-mail/i), identifier)
  await user.type(screen.getByLabelText(/mot de passe/i), password)
  if (code) await user.type(screen.getByLabelText(/code/i), code)
  return user
}

describe('sign-in page', () => {
  test('asks for an identifier, a password and the authenticator code', () => {
    render(<SignIn />)
    expect(screen.getByLabelText(/espace/i)).toBeTruthy()
    expect(screen.getByLabelText(/téléphone ou e-mail/i)).toBeTruthy()
    expect(screen.getByLabelText(/mot de passe/i)).toBeTruthy()
    expect(screen.getByLabelText(/code/i)).toBeTruthy()
  })

  test('Fidelia agent sign-in does not ask for a code and sends the agent app', async () => {
    const calls = fakeAuth({ 'POST /v1/login': () => [200, pair('agent')] })
    render(<SignIn />)
    const user = userEvent.setup()
    await user.selectOptions(screen.getByLabelText(/espace/i), 'fidelia_agent')
    await user.type(screen.getByLabelText(/téléphone ou e-mail/i), '+2250700000001')
    await user.type(screen.getByLabelText(/mot de passe/i), 'a-password')
    expect(screen.queryByLabelText(/code/i)).toBeNull()
    await user.click(screen.getByRole('button', { name: /se connecter/i }))
    await waitFor(() => expect(calls[0].body).toMatchObject({ product: 'fidelia', app: 'agent' }))
  })

  test('a wrong code shows its sentence, not the raw code', async () => {
    fakeAuth({ 'POST /v1/login': () => [401, { detail: 'invalid_totp' }] })
    render(<SignIn />)
    const user = await fill()
    await user.click(screen.getByRole('button', { name: /se connecter/i }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/code de l’application/i)
    expect(screen.queryByText(/invalid_totp/)).toBeNull()
  })

  test('a temporary password goes on to choosing a new one', async () => {
    fakeAuth({ 'POST /v1/login': () => [200, { ...pair('admin'), must_change_password: true }] })
    render(<SignIn />)
    const user = await fill()
    await user.click(screen.getByRole('button', { name: /se connecter/i }))
    await waitFor(() => expect(screen.getByLabelText(/nouveau mot de passe/i)).toBeTruthy())
  })

  test('shows the notice it is given, such as an expired session', () => {
    render(<SignIn notice="Votre session a expiré. Reconnectez-vous." />)
    expect(screen.getByText(/session a expiré/i)).toBeTruthy()
  })
})
