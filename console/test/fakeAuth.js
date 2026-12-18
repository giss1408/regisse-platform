import { vi } from 'vitest'

// A stand-in for `auth`: routes keyed "METHOD /path", each returning [status, body] from the parsed request body and the bearer sent.
// Every call is recorded, so a test can assert what was sent and with which token.
export function fakeAuth(routes) {
  const calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, { method = 'GET', body, headers = {}, cache } = {}) => {
      const { pathname, search } = new URL(url)
      const sent = typeof body === 'string' ? JSON.parse(body) : body
      const bearer = (headers.Authorization || '').replace(/^Bearer /, '') || null
      calls.push({ method, origin: new URL(url).origin, path: pathname, search, body: sent, bearer, cache })
      const handler = routes[`${method} ${pathname}${search}`] || routes[`${method} ${pathname}`]
      const [status, json] = handler ? await handler(sent, bearer) : [404, { detail: 'not_found' }]
      return new Response(json === undefined ? null : JSON.stringify(json), { status })
    }),
  )
  return calls
}

// A token pair as `auth` returns it from /v1/login and /v1/refresh.
export const pair = (role, n = 1) => ({ access_token: `access-${n}`, refresh_token: `refresh-${n}`, token_type: 'bearer', role })

// A fresh copy of the session module (it keeps its state in module variables).
export async function freshSession() {
  vi.resetModules()
  return import('../src/api/session.js')
}
