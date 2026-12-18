import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { resume } from '../src/api/session.js'
import { AgentEnrol, AgentShops } from '../src/sections/fidelia/pages/Agent.jsx'
import AppErrors from '../src/sections/fidelia/pages/AppErrors.jsx'
import Deletions from '../src/sections/fidelia/pages/Deletions.jsx'
import PartnerRequests from '../src/sections/fidelia/pages/PartnerRequests.jsx'
import ShopDetail from '../src/sections/fidelia/pages/ShopDetail.jsx'
import Shops from '../src/sections/fidelia/pages/Shops.jsx'
import { fakeAuth, pair } from './fakeAuth.js'

async function fideliaAs(role, routes = {}) {
  sessionStorage.clear()
  sessionStorage.setItem('regisse-console-refresh', 'refresh-1')
  sessionStorage.setItem('regisse-console-context', role === 'agent' ? 'fidelia_agent' : 'fidelia_admin')
  const calls = fakeAuth({ 'POST /v1/refresh': () => [200, pair(role)], ...routes })
  await resume()
  return calls
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Fidelia pages', () => {
  test('partner approval stays disabled until all required checks are selected', async () => {
    const request = {
      id: 3,
      phone: '+2250744556677',
      contact_name: 'Awa Kone',
      shop_name: 'Chez Awa',
      category: 'maquis',
      commune: 'Abobo',
      wallet_provider: 'wave',
      wallet_number: '+2250744556677',
      status: 'pending',
      created_at: '2026-10-04T09:00:00',
    }
    const calls = await fideliaAs('admin', {
      'GET /api/admin/partner-requests?status=pending': () => [200, [request]],
      'POST /api/admin/partner-requests/3/approve': () => [200, { id: 41, name: 'Chez Awa' }],
    })
    const user = userEvent.setup()
    render(<PartnerRequests />)

    const approve = await screen.findByRole('button', { name: 'Approuver et créer le commerce' })
    const checks = screen.getAllByRole('checkbox')
    expect(checks).toHaveLength(3)
    expect(approve.disabled).toBe(true)
    for (const check of checks) await user.click(check)
    expect(approve.disabled).toBe(false)
    await user.click(approve)

    expect(calls.find((call) => call.path === '/api/admin/partner-requests/3/approve').body.checks.sort()).toEqual([
      'called',
      'shop_seen',
      'wallet_name_matches',
    ])
    expect(window.location.hash).toBe('#/fidelia/shops/41')
  })

  test('partner errors keep French guidance and hide unknown API codes', async () => {
    let attempts = 0
    const request = {
      id: 3,
      phone: '+2250744556677',
      contact_name: 'Awa Kone',
      shop_name: 'Chez Awa',
      category: 'maquis',
      commune: 'Abobo',
      wallet_provider: null,
      wallet_number: null,
      status: 'pending',
      created_at: '2026-10-04T09:00:00',
    }
    await fideliaAs('admin', {
      'GET /api/admin/partner-requests?status=pending': () => [200, [request]],
      'POST /api/admin/partner-requests/3/approve': () =>
        ++attempts === 1
          ? [409, { detail: 'Ce numero gere deja un commerce : Maquis Autre' }]
          : [500, { detail: 'upstream_failure' }],
    })
    const user = userEvent.setup()
    render(<PartnerRequests />)
    const approve = await screen.findByRole('button', { name: 'Approuver et créer le commerce' })
    for (const check of screen.getAllByRole('checkbox')) await user.click(check)

    await user.click(approve)
    expect(await screen.findByText('Ce numero gere deja un commerce : Maquis Autre')).toBeTruthy()
    await user.click(approve)
    expect(await screen.findByText('L’action n’a pas abouti. Vérifiez les informations et réessayez.')).toBeTruthy()
    expect(screen.queryByText('upstream_failure')).toBeNull()
  })

  test('partner rejection sends its internal note', async () => {
    const request = {
      id: 3,
      phone: '+2250744556677',
      contact_name: 'Awa Kone',
      shop_name: 'Chez Awa',
      category: 'maquis',
      commune: 'Abobo',
      status: 'pending',
      created_at: '2026-10-04T09:00:00',
    }
    const calls = await fideliaAs('admin', {
      'GET /api/admin/partner-requests?status=pending': () => [200, [request]],
      'POST /api/admin/partner-requests/3/reject': () => [200, { ...request, status: 'rejected' }],
    })
    vi.spyOn(window, 'prompt').mockReturnValue('Adresse non validée')
    render(<PartnerRequests />)

    await userEvent.click(await screen.findByRole('button', { name: 'Refuser' }))
    await waitFor(() => expect(calls.some((call) => call.path === '/api/admin/partner-requests/3/reject')).toBe(true))
    expect(calls.find((call) => call.path === '/api/admin/partner-requests/3/reject').body).toEqual({ note: 'Adresse non validée' })
  })

  test('account deletion cancellation sends no destructive request', async () => {
    const request = {
      id: 7,
      phone: '+2250700000003',
      role: 'cashier',
      venue_id: 2,
      venue_name: 'Chez Tantie',
      reason: 'Je quitte le commerce',
      status: 'pending',
      created_at: '2026-10-09T09:00:00',
    }
    const calls = await fideliaAs('admin', {
      'GET /api/admin/deletion-requests?status=pending': () => [200, [request]],
      'POST /api/admin/deletion-requests/7/reject': () => [200, { ...request, status: 'rejected' }],
    })
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    vi.spyOn(window, 'prompt').mockReturnValue('appelé')
    const user = userEvent.setup()
    render(<Deletions />)

    await user.click(await screen.findByRole('button', { name: 'Supprimer le compte' }))
    await user.click(screen.getByRole('button', { name: 'Refuser' }))
    expect(calls.some((call) => call.path === '/api/admin/deletion-requests/7/done')).toBe(false)
    await waitFor(() => expect(calls.some((call) => call.path === '/api/admin/deletion-requests/7/reject')).toBe(true))
    expect(calls.find((call) => call.path === '/api/admin/deletion-requests/7/reject').body).toEqual({ note: 'appelé' })
  })

  test('agent enrolment sends the required merchant phone with shop details', async () => {
    const calls = await fideliaAs('agent', {
      'POST /api/admin/venues': (body) => [
        201,
        {
          id: 9,
          name: body.name,
          category: body.category,
          commune: body.commune,
          merchant_phone_masked: '07 •• •• 77 77',
          pay_code: null,
        },
      ],
    })
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    const user = userEvent.setup()
    render(<AgentEnrol />)
    await user.type(screen.getByLabelText('Nom'), 'Superette Agent')
    await user.type(screen.getByLabelText('Commune'), 'Cocody')
    await user.type(screen.getByLabelText(/Numéro du gérant/), '0777777777')
    await user.click(screen.getByRole('button', { name: 'Inscrire le commerce' }))

    expect(await screen.findByText('Superette Agent est inscrit')).toBeTruthy()
    expect(calls.find((call) => call.path === '/api/admin/venues' && call.method === 'POST').body).toEqual({
      category: 'maquis',
      points_per_100: 1,
      name: 'Superette Agent',
      commune: 'Cocody',
      merchant_phone: '0777777777',
    })
  })

  test('an agent only loads the shops they enrolled', async () => {
    const calls = await fideliaAs('agent', {
      'GET /api/agent/venues': () => [
        200,
        [{ id: 9, name: 'Superette Agent', category: 'superette', commune: 'Cocody', payout_provider: 'wave', merchant_phone_masked: '07 •• •• 77 77', pay_code: 'abc' }],
      ],
    })
    render(<AgentShops />)

    expect(await screen.findByText('Superette Agent')).toBeTruthy()
    expect(screen.getByText('Wave')).toBeTruthy()
    expect(calls.find((call) => call.path === '/api/agent/venues').origin).toBe('http://localhost:8000')
  })

  test('app error filters send the selected app and date range', async () => {
    const calls = await fideliaAs('admin', {
      'GET /api/admin/client-events?days=7': () => [200, []],
      'GET /api/admin/client-events?days=7&app=retailer': () => [200, []],
      'GET /api/admin/client-events?days=30&app=retailer': () => [
        200,
        [
          {
            fingerprint: 'failure-1',
            app: 'retailer',
            occurrences: 2,
            kind: 'crash',
            message: 'Erreur simulée',
            latest_version: '1.0.0',
            last_seen: '2026-10-09T09:00:00',
            reports: 2,
            first_seen: '2026-10-08T09:00:00',
            stack: null,
          },
        ],
      ],
    })
    const user = userEvent.setup()
    render(<AppErrors />)
    await user.selectOptions((await screen.findAllByRole('combobox'))[0], 'retailer')
    await user.selectOptions(screen.getAllByRole('combobox')[1], '30')

    expect(await screen.findByText('Erreur simulée')).toBeTruthy()
    expect(calls.some((call) => call.path === '/api/admin/client-events' && call.search === '?days=30&app=retailer')).toBe(true)
  })

  test('shop creation sends only filled fields and navigates to the new shop', async () => {
    const calls = await fideliaAs('admin', {
      'GET /api/admin/venues': () => [200, []],
      'POST /api/admin/venues': () => [201, { id: 12 }],
    })
    const user = userEvent.setup()
    render(<Shops />)
    await user.type(await screen.findByRole('searchbox'), 'Chez Awa')
    await user.selectOptions(screen.getAllByRole('combobox')[0], 'maquis')
    await waitFor(() =>
      expect(calls.some((call) => call.path === '/api/admin/venues' && call.search.includes('q=Chez+Awa') && call.search.includes('category=maquis'))).toBe(true),
    )
    await user.click(await screen.findByRole('button', { name: 'Nouveau commerce' }))
    await user.type(screen.getByLabelText('Nom'), 'Chez Awa')
    await user.type(screen.getByLabelText('Commune'), 'Abobo')
    await user.click(screen.getByRole('button', { name: 'Créer le commerce' }))
    await waitFor(() => expect(calls.some((call) => call.path === '/api/admin/venues' && call.method === 'POST')).toBe(true))

    expect(calls.find((call) => call.path === '/api/admin/venues' && call.method === 'POST').body).toEqual({
      category: 'maquis',
      points_per_100: 1,
      name: 'Chez Awa',
      commune: 'Abobo',
    })
    expect(window.location.hash).toBe('#/fidelia/shops/12')
  })

  test('shop edits send changed fields and an optional merchant link', async () => {
    const calls = await fideliaAs('admin', {
      'GET /api/admin/venues/9': () => [200, { id: 9, name: 'Chez Awa', category: 'maquis', commune: 'Abobo', points_per_100: 1 }],
      'GET /api/admin/venues/9/media': () => [200, []],
      'PATCH /api/admin/venues/9': (body) => [200, { id: 9, ...body }],
    })
    const user = userEvent.setup()
    render(<ShopDetail id={9} />)

    await screen.findByRole('heading', { name: 'Chez Awa' })
    await user.clear(screen.getByLabelText('Nom'))
    await user.type(screen.getByLabelText('Nom'), 'Chez Awa rénové')
    await user.type(screen.getByLabelText(/Lier un commerçant/), '0777777777')
    await user.click(screen.getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(calls.some((call) => call.path === '/api/admin/venues/9' && call.method === 'PATCH')).toBe(true))

    expect(calls.find((call) => call.path === '/api/admin/venues/9' && call.method === 'PATCH').body).toMatchObject({
      name: 'Chez Awa rénové',
      merchant_phone: '0777777777',
    })
  })

  test('media reorder and deletion send the full ordered ids and confirm removal', async () => {
    const media = [
      { id: 4, kind: 'image', status: 'ready', thumb_url: '/thumb-4', large_url: '/large-4' },
      { id: 5, kind: 'image', status: 'ready', thumb_url: '/thumb-5', large_url: '/large-5' },
    ]
    const calls = await fideliaAs('admin', {
      'GET /api/admin/venues/9': () => [200, { id: 9, name: 'Chez Awa', category: 'maquis', commune: 'Abobo' }],
      'GET /api/admin/venues/9/media': () => [200, media],
      'PUT /api/admin/venues/9/media/order': () => [200, media],
      'DELETE /api/admin/venues/9/media/4': () => [204],
      'PATCH /api/admin/venues/9': (body) => [200, { id: 9, ...body }],
    })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const user = userEvent.setup()
    render(<ShopDetail id={9} />)

    await user.click((await screen.findAllByTitle('Reculer'))[0])
    await user.click((await screen.findAllByTitle('Supprimer'))[0])

    expect(calls.find((call) => call.path.endsWith('/media/order')).body).toEqual({ ids: [5, 4] })
    expect(calls.some((call) => call.path.endsWith('/media/4') && call.method === 'DELETE')).toBe(true)
    expect(window.confirm).toHaveBeenCalledWith('Supprimer ce média ? Les clients ne le verront plus.')
  })
})
