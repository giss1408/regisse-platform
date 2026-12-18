import { describe, expect, test, vi } from 'vitest'
import { fakeAuth, freshSession, pair } from './fakeAuth.js'

const CODE = '123456'
const login = { identifier: '+491700000001', password: 'a-password', totp: CODE }

async function signedIn(role, extra = {}) {
  const calls = fakeAuth({ 'POST /v1/login': () => [200, pair(role)], ...extra })
  const s = await freshSession()
  await s.signIn(login)
  return { s, calls }
}

describe('sign-in', () => {
  test('sends product auth, app admin and the code', async () => {
    const { calls } = await signedIn('admin')
    expect(calls[0].body).toEqual({ product: 'auth', app: 'admin', phone: '+491700000001', password: 'a-password', totp: CODE })
  })

  test('an email identifier is sent as email', async () => {
    const calls = fakeAuth({ 'POST /v1/login': () => [200, pair('admin')] })
    const s = await freshSession()
    await s.signIn({ ...login, identifier: 'team@example.test' })
    expect(calls[0].body.email).toBe('team@example.test')
    expect(calls[0].body.phone).toBeUndefined()
  })

  test('Fidelia admin sign-in requests the Fidelia audience and keeps its context through refresh', async () => {
    const calls = fakeAuth({
      'POST /v1/login': () => [200, pair('admin')],
      'POST /v1/refresh': () => [200, pair('admin', 2)],
    })
    const s = await freshSession()
    await s.signIn({ ...login, context: 'fidelia_admin' })
    expect(calls[0].body).toMatchObject({ product: 'fidelia', app: 'admin', totp: CODE })
    expect(s.sessionContext()).toBe('fidelia_admin')
    expect(sessionStorage.getItem('regisse-console-context')).toBe('fidelia_admin')
    await s.signOut()
    expect(sessionStorage.getItem('regisse-console-context')).toBeNull()
  })

  test('Fidelia agent sign-in does not send an authenticator code', async () => {
    const calls = fakeAuth({ 'POST /v1/login': () => [200, pair('agent')] })
    const s = await freshSession()
    await s.signIn({ identifier: '+2250700000001', password: 'a-password', context: 'fidelia_agent' })
    expect(calls[0].body).toEqual({ phone: '+2250700000001', password: 'a-password', product: 'fidelia', app: 'agent' })
    expect(s.sessionContext()).toBe('fidelia_agent')
  })

  test('petitGombo admin sign-in uses its own TOTP-protected audience', async () => {
    const calls = fakeAuth({ 'POST /v1/login': () => [200, pair('platform_admin')] })
    const s = await freshSession()
    await s.signIn({ ...login, context: 'petitgombo_admin' })
    expect(calls[0].body).toMatchObject({ product: 'petitgombo', app: 'admin', totp: CODE })
    expect(s.sessionContext()).toBe('petitgombo_admin')
    expect(sessionStorage.getItem('regisse-console-context')).toBe('petitgombo_admin')
  })

  test('refuses invalid session contexts before sending credentials', async () => {
    const calls = fakeAuth({})
    const s = await freshSession()
    await expect(s.signIn({ ...login, context: 'other' })).rejects.toMatchObject({ code: 'invalid_context' })
    expect(calls).toHaveLength(0)
  })

  test('a code that is not six digits sends nothing', async () => {
    const calls = fakeAuth({})
    const s = await freshSession()
    await expect(s.signIn({ ...login, totp: '12345' })).rejects.toMatchObject({ code: 'totp_required' })
    expect(calls).toHaveLength(0)
  })

  test('the role is kept as returned', async () => {
    const { s } = await signedIn('admin')
    expect(s.sessionRole()).toBe('admin')
    const again = await signedIn('super_admin')
    expect(again.s.sessionRole()).toBe('super_admin')
  })

  test('a refused sign-in carries the API code', async () => {
    fakeAuth({ 'POST /v1/login': () => [401, { detail: 'invalid_credentials' }] })
    const s = await freshSession()
    await expect(s.signIn(login)).rejects.toMatchObject({ status: 401, code: 'invalid_credentials' })
  })
})

describe('storage', () => {
  test('the refresh token is in sessionStorage; the access token is stored nowhere', async () => {
    await signedIn('admin')
    expect(sessionStorage.getItem('regisse-console-refresh')).toBe('refresh-1')
    expect(localStorage.length).toBe(0)
    const stored = [...Array(sessionStorage.length).keys()].map((i) => sessionStorage.getItem(sessionStorage.key(i)))
    expect(stored).not.toContain('access-1')
  })
})

describe('renewing', () => {
  test('two calls with an expired token send one refresh', async () => {
    const { s, calls } = await signedIn('admin', {
      'GET /v1/admin/a': (_b, bearer) => (bearer === 'access-2' ? [200, { ok: 'a' }] : [401, { detail: 'expired' }]),
      'GET /v1/admin/b': (_b, bearer) => (bearer === 'access-2' ? [200, { ok: 'b' }] : [401, { detail: 'expired' }]),
      'POST /v1/refresh': () => [200, pair('admin', 2)],
    })
    const [a, b] = await Promise.all([s.call('/v1/admin/a'), s.call('/v1/admin/b')])
    expect([a.ok, b.ok]).toEqual(['a', 'b'])
    expect(calls.filter((c) => c.path === '/v1/refresh')).toHaveLength(1)
  })

  test('a refused refresh clears the session and tells listeners', async () => {
    const { s } = await signedIn('admin', { 'GET /v1/admin/a': () => [401, { detail: 'expired' }], 'POST /v1/refresh': () => [401, { detail: 'invalid_token' }] })
    const heard = vi.fn()
    s.onSessionChange(heard)
    await expect(s.call('/v1/admin/a')).rejects.toMatchObject({ status: 401 })
    expect(heard).toHaveBeenCalledWith(false, 'expired')
    expect(s.sessionRole()).toBeNull()
    expect(sessionStorage.getItem('regisse-console-refresh')).toBeNull()
  })

  test('a Fidelia token cannot call the platform admin API', async () => {
    const calls = fakeAuth({ 'POST /v1/login': () => [200, pair('admin')] })
    const s = await freshSession()
    await s.signIn({ ...login, context: 'fidelia_admin' })
    await expect(s.call('/v1/admin/users/search')).rejects.toMatchObject({ code: 'wrong_context' })
    expect(calls).toHaveLength(1)
  })

  test('the Fidelia API receives a Fidelia-context bearer token', async () => {
    const calls = fakeAuth({
      'POST /v1/login': () => [200, pair('admin')],
      'GET /api/admin/venues': () => [200, []],
    })
    const s = await freshSession()
    await s.signIn({ ...login, context: 'fidelia_admin' })
    expect(await s.fideliaCall('/api/admin/venues')).toEqual([])
    expect(calls[1]).toMatchObject({ path: '/api/admin/venues', bearer: 'access-1' })
    expect(calls[1].origin).toBe('http://localhost:8000')
  })

  test('the petitGombo API requires its own context and sends its audience token', async () => {
    const calls = fakeAuth({
      'POST /v1/login': () => [200, pair('platform_admin')],
      'GET /api/v1/admin/petitgombo/enrolments?status=pending': () => [200, { results: [] }],
    })
    const s = await freshSession()
    await s.signIn({ ...login, context: 'petitgombo_admin' })
    await expect(s.call('/v1/admin/users/search')).rejects.toMatchObject({ code: 'wrong_context' })
    expect(await s.petitgomboCall('/api/v1/admin/petitgombo/enrolments?status=pending')).toEqual({ results: [] })
    expect(calls[1]).toMatchObject({ origin: 'http://localhost:8000', bearer: 'access-1' })
  })

  test('petitGombo error codes sent as { error } reach the page, like { detail } ones', async () => {
    fakeAuth({
      'POST /v1/login': () => [200, pair('platform_admin')],
      'POST /api/v1/admin/petitgombo/staff': () => [409, { error: 'username_taken' }],
      'POST /api/v1/admin/petitgombo/enrolments/1/approve': () => [409, { error: 'invalid_state' }],
      'GET /api/v1/admin/petitgombo/offers': () => [403, { detail: 'forbidden' }],
    })
    const s = await freshSession()
    await s.signIn({ ...login, context: 'petitgombo_admin' })
    await expect(s.petitgomboCall('/api/v1/admin/petitgombo/staff', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 409, code: 'username_taken' })
    await expect(s.petitgomboCall('/api/v1/admin/petitgombo/enrolments/1/approve', { method: 'POST' })).rejects.toMatchObject({ code: 'invalid_state' })
    await expect(s.petitgomboCall('/api/v1/admin/petitgombo/offers')).rejects.toMatchObject({ code: 'forbidden' })
  })

  test('petitGombo photos bypass browser caches and send the audience token', async () => {
    const calls = fakeAuth({
      'POST /v1/login': () => [200, pair('platform_admin')],
      'GET /api/v1/admin/petitgombo/photo': () => [200, { image: true }],
    })
    const s = await freshSession()
    await s.signIn({ ...login, context: 'petitgombo_admin' })
    const blob = await s.petitgomboPhoto('/api/v1/admin/petitgombo/photo')
    expect(blob).toBeInstanceOf(Blob)
    expect(calls[1]).toMatchObject({ bearer: 'access-1', cache: 'no-store' })
  })

  test('a Fidelia media upload sends its bearer to the product API and reports progress', async () => {
    const calls = fakeAuth({ 'POST /v1/login': () => [200, pair('admin')] })
    const s = await freshSession()
    await s.signIn({ ...login, context: 'fidelia_admin' })
    const requests = []
    let responseStatus = 201
    let responseBody = { id: 8, status: 'processing' }
    class FakeXHR {
      constructor() {
        this.upload = {}
        requests.push(this)
      }
      open(method, url) {
        this.method = method
        this.url = url
      }
      setRequestHeader(name, value) {
        this.headers = { ...this.headers, [name]: value }
      }
      send(form) {
        this.form = form
        this.upload.onprogress({ lengthComputable: true, loaded: 50, total: 100 })
        this.status = responseStatus
        this.responseText = JSON.stringify(responseBody)
        this.onload()
      }
    }
    vi.stubGlobal('XMLHttpRequest', FakeXHR)
    const progress = vi.fn()
    const result = await s.fideliaUpload('/api/admin/venues/9/media', new File(['image'], 'photo.jpg'), progress)

    expect(result).toEqual({ id: 8, status: 'processing' })
    expect(requests[0].method).toBe('POST')
    expect(new URL(requests[0].url).origin).toBe('http://localhost:8000')
    expect(requests[0].headers.Authorization).toBe('Bearer access-1')
    expect(requests[0].form.get('file').name).toBe('photo.jpg')
    expect(progress).toHaveBeenCalledWith(0.5)
    responseStatus = 413
    responseBody = { detail: 'Fichier trop lourd : 25 Mo maximum' }
    await expect(s.fideliaUpload('/api/admin/venues/9/media', new File(['image'], 'photo.jpg'))).rejects.toMatchObject({
      status: 413,
      code: 'Fichier trop lourd : 25 Mo maximum',
    })
    expect(calls).toHaveLength(1)
  })
})

describe('step-up', () => {
  const fresh = (calls) => calls.filter((c) => c.path === '/v1/step-up')

  test('step_up_required runs the handler once and repeats the call once', async () => {
    let attempts = 0
    const { s, calls } = await signedIn('admin', {
      'POST /v1/admin/x': (_b, bearer) => (bearer === 'access-fresh' ? [200, { done: true }] : (attempts++, [403, { detail: 'step_up_required' }])),
      'POST /v1/step-up': () => [200, { access_token: 'access-fresh' }],
    })
    const handler = vi.fn(async () => ({ password: 'a-password', totp: CODE }))
    s.setStepUpHandler(handler)
    expect(await s.call('/v1/admin/x', { method: 'POST', body: { n: 1 } })).toEqual({ done: true })
    expect(handler).toHaveBeenCalledTimes(1)
    expect(attempts).toBe(1)
    expect(fresh(calls)).toHaveLength(1)
    expect(fresh(calls)[0].body).toEqual({ password: 'a-password', totp: CODE })
  })

  test('two calls needing step-up at once share one dialog and one step-up', async () => {
    const { s, calls } = await signedIn('admin', {
      'POST /v1/admin/x': (_b, bearer) => (bearer === 'access-fresh' ? [200, { done: true }] : [403, { detail: 'step_up_required' }]),
      'POST /v1/admin/y': (_b, bearer) => (bearer === 'access-fresh' ? [200, { done: true }] : [403, { detail: 'step_up_required' }]),
      'POST /v1/step-up': () => [200, { access_token: 'access-fresh' }],
    })
    const handler = vi.fn(async () => ({ password: 'a-password', totp: CODE }))
    s.setStepUpHandler(handler)
    const both = await Promise.all([s.call('/v1/admin/x', { method: 'POST' }), s.call('/v1/admin/y', { method: 'POST' })])
    expect(both).toEqual([{ done: true }, { done: true }])
    expect(handler).toHaveBeenCalledTimes(1)
    expect(fresh(calls)).toHaveLength(1)
  })

  test('a second step_up_required is thrown, not retried', async () => {
    const { s, calls } = await signedIn('admin', {
      'POST /v1/admin/x': () => [403, { detail: 'step_up_required' }],
      'POST /v1/step-up': () => [200, { access_token: 'access-fresh' }],
    })
    s.setStepUpHandler(async () => ({ password: 'p', totp: CODE }))
    await expect(s.call('/v1/admin/x', { method: 'POST' })).rejects.toMatchObject({ status: 403, code: 'step_up_required' })
    expect(calls.filter((c) => c.path === '/v1/admin/x')).toHaveLength(2)
    expect(fresh(calls)).toHaveLength(1)
  })

  test('a cancelled dialog throws and does not repeat the call', async () => {
    const { s, calls } = await signedIn('admin', { 'POST /v1/admin/x': () => [403, { detail: 'step_up_required' }] })
    s.setStepUpHandler(async () => {
      throw new Error('cancelled')
    })
    await expect(s.call('/v1/admin/x', { method: 'POST' })).rejects.toMatchObject({ code: 'step_up_cancelled' })
    expect(calls.filter((c) => c.path === '/v1/admin/x')).toHaveLength(1)
  })

  test('a wrong password in the dialog throws the API code and does not repeat the call', async () => {
    const { s, calls } = await signedIn('admin', {
      'POST /v1/admin/x': () => [403, { detail: 'step_up_required' }],
      'POST /v1/step-up': () => [401, { detail: 'invalid_credentials' }],
    })
    s.setStepUpHandler(async () => ({ password: 'wrong', totp: CODE }))
    await expect(s.call('/v1/admin/x', { method: 'POST' })).rejects.toMatchObject({ code: 'invalid_credentials' })
    expect(calls.filter((c) => c.path === '/v1/admin/x')).toHaveLength(1)
  })
})

describe('temporary password', () => {
  test('opens no session until the new password is accepted', async () => {
    const calls = fakeAuth({
      'POST /v1/login': () => [200, { ...pair('admin'), must_change_password: true }],
      'POST /v1/password/change': () => [204],
      'POST /v1/refresh': () => [200, pair('admin', 2)],
    })
    const s = await freshSession()
    expect(await s.signIn({ ...login, context: 'fidelia_admin' })).toEqual({ mustChangePassword: true })
    expect(s.sessionRole()).toBeNull()
    expect(sessionStorage.getItem('regisse-console-refresh')).toBeNull()
    await s.changePassword('a-new-long-password')
    expect(calls.find((c) => c.path === '/v1/password/change').body).toEqual({ current_password: 'a-password', new_password: 'a-new-long-password' })
    expect(s.sessionRole()).toBe('admin')
    expect(s.sessionContext()).toBe('fidelia_admin')
    expect(sessionStorage.getItem('regisse-console-context')).toBe('fidelia_admin')
  })
})

describe('sign-out', () => {
  test('ends the session even when the server is unreachable', async () => {
    const { s } = await signedIn('admin', { 'POST /v1/logout': () => [500, { detail: 'boom' }] })
    await s.signOut()
    expect(s.sessionRole()).toBeNull()
    expect(sessionStorage.getItem('regisse-console-refresh')).toBeNull()
  })
})
