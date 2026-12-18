import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { resume } from '../src/api/session.js'
import Enrolments from '../src/sections/petitgombo/pages/Enrolments.jsx'
import Verifications from '../src/sections/petitgombo/pages/Verifications.jsx'
import { fakeAuth, pair } from './fakeAuth.js'

async function petitgomboAs(routes = {}) {
  sessionStorage.clear()
  sessionStorage.setItem('regisse-console-refresh', 'refresh-1')
  sessionStorage.setItem('regisse-console-context', 'petitgombo_admin')
  const calls = fakeAuth({ 'POST /v1/refresh': () => [200, pair('platform_admin')], ...routes })
  await resume()
  return calls
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('petitGombo pages', () => {
  test('enrolment queue can move through pages', async () => {
    const calls = await petitgomboAs({
      'GET /api/v1/admin/petitgombo/enrolments?status=pending&page=1': () => [
        200,
        {
          count: 21,
          next: '?page=2',
          previous: null,
          results: [{ id: 'one', phone: '+2250700000001', role: 'jobber', status: 'pending', device_model: 'Test', platform: 'android' }],
        },
      ],
      'GET /api/v1/admin/petitgombo/enrolments?status=pending&page=2': () => [
        200,
        { count: 21, next: null, previous: '?page=1', results: [] },
      ],
    })
    const user = userEvent.setup()
    render(<Enrolments />)

    await screen.findByText('+2250700000001')
    await user.click(screen.getByRole('button', { name: 'Suivant' }))

    await waitFor(() => {
      expect(calls.some((call) => call.path.endsWith('/enrolments') && call.search === '?status=pending&page=2')).toBe(true)
    })
    expect(screen.getByRole('button', { name: 'Précédent' }).disabled).toBe(false)
  })

  test('held enrolments cannot be held a second time', async () => {
    const pending = {
      id: 'one',
      phone: '+2250700000001',
      role: 'jobber',
      status: 'pending',
      device_model: 'Test',
      platform: 'android',
    }
    const held = { ...pending, status: 'held', reason: 'À rappeler' }
    await petitgomboAs({
      'GET /api/v1/admin/petitgombo/enrolments?status=pending&page=1': () => [
        200,
        { count: 1, next: null, previous: null, results: [pending] },
      ],
      'GET /api/v1/admin/petitgombo/enrolments/one': () => [200, pending],
      'POST /api/v1/admin/petitgombo/enrolments/one/hold': () => [200, held],
    })
    const user = userEvent.setup()
    render(<Enrolments />)

    await user.click(await screen.findByRole('button', { name: '+2250700000001' }))
    await user.type(await screen.findByLabelText('Motif de mise en vérification'), 'À rappeler')
    await user.click(screen.getByRole('button', { name: 'Mettre en vérification' }))

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Mettre en vérification' })).toBeNull())
  })

  test('closing a verification review revokes its private photo URL', async () => {
    const revoked = vi.fn()
    const NativeURL = URL
    class TestURL extends NativeURL {
      static createObjectURL = vi.fn(() => 'blob:private-photo')
      static revokeObjectURL = revoked
    }
    vi.stubGlobal('URL', TestURL)
    await petitgomboAs({
      'GET /api/v1/admin/petitgombo/verifications/identities?status=pending&page=1': () => [
        200,
        {
          count: 1,
          next: null,
          previous: null,
          results: [{ id: 'review-1', phone: '+2250700000001', status: 'confirmed', document_type: 'cni', flags: [] }],
        },
      ],
      'GET /api/v1/admin/petitgombo/verifications/identities/review-1': () => [
        200,
        {
          id: 'review-1',
          phone: '+2250700000001',
          status: 'confirmed',
          document_type: 'cni',
          flags: [],
          photos: [{ id: 'photo-1', kind: 'id_front', label: 'Recto du document' }],
        },
      ],
      'GET /api/v1/admin/petitgombo/verifications/identities/review-1/photos/photo-1': () => [200, { image: 'private' }],
    })
    const user = userEvent.setup()
    render(<Verifications />)

    await user.click(await screen.findByRole('button', { name: '+2250700000001' }))
    await user.click(await screen.findByRole('button', { name: 'Afficher la photo' }))
    await screen.findByRole('img', { name: 'Recto du document' })
    await user.click(screen.getByRole('button', { name: 'Fermer' }))

    await waitFor(() => expect(revoked).toHaveBeenCalledWith('blob:private-photo'))
  })
})
