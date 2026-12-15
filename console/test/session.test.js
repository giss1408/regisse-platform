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
    expect(await s.signIn(login)).toEqual({ mustChangePassword: true })
    expect(s.sessionRole()).toBeNull()
    expect(sessionStorage.getItem('regisse-console-refresh')).toBeNull()
    await s.changePassword('a-new-long-password')
    expect(calls.find((c) => c.path === '/v1/password/change').body).toEqual({ current_password: 'a-password', new_password: 'a-new-long-password' })
    expect(s.sessionRole()).toBe('admin')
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
