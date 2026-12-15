// The only module that talks to the platform sign-in service (`auth`).
//
// Sign-in is product "auth", app "admin": password and authenticator code. The access token lives in memory only; the refresh token lives in
// sessionStorage, so a reload keeps the session but closing the tab ends it (this console can end sessions and move accounts, so it must
// not outlive the tab on a shared computer). The role name is kept exactly as `auth` returns it.

// The auth service's address, no trailing slash. Required in a build (empty = the site shows a configuration error); a local dev server
// and the tests default to a local auth service.
export function resolveAuthBase(env) {
  const configured = (env.VITE_AUTH_BASE || '').trim().replace(/\/+$/, '')
  if (configured) return configured
  return env.DEV ? 'http://localhost:8080' : ''
}
export const AUTH_BASE = resolveAuthBase(import.meta.env)

const REFRESH_KEY = 'regisse-console-refresh'
let accessToken = null
let role = null
let renewing = null
let stepping = null
let pending = null // a temporary-password sign-in, waiting for the new password
let stepUpHandler = null
const listeners = new Set()

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message || code || `Erreur ${status}`)
    this.status = status
    this.code = code
  }
}

function readRefresh() {
  try {
    return sessionStorage.getItem(REFRESH_KEY)
  } catch {
    return null
  }
}

function writeRefresh(token) {
  try {
    sessionStorage.setItem(REFRESH_KEY, token)
  } catch {
    // Private mode: the session lasts until reload.
  }
}

function dropSession(reason) {
  accessToken = null
  role = null
  try {
    sessionStorage.removeItem(REFRESH_KEY)
  } catch {
    // nothing to clear
  }
  listeners.forEach((fn) => fn(false, reason))
}

function openSession(answer) {
  accessToken = answer.access_token
  role = answer.role
  writeRefresh(answer.refresh_token)
  listeners.forEach((fn) => fn(true))
}

export const sessionRole = () => role

export function onSessionChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function setStepUpHandler(fn) {
  stepUpHandler = fn
}

async function decode(response) {
  const text = await response.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  if (response.ok) return body
  const detail = body && body.detail
  if (typeof detail === 'string') throw new ApiError(response.status, detail)
  throw new ApiError(response.status, Array.isArray(detail) ? 'invalid_input' : `http_${response.status}`)
}

async function send(path, { method = 'POST', body, bearer } = {}) {
  const headers = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (bearer) headers.Authorization = `Bearer ${bearer}`
  let response
  try {
    response = await fetch(`${AUTH_BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    throw new ApiError(0, 'network')
  }
  return decode(response)
}

// Refresh tokens are single use: concurrent renewals share one request, or the server would read the second as a stolen token.
function renew() {
  if (!renewing) {
    renewing = (async () => {
      const refresh = readRefresh()
      if (!refresh) return false
      try {
        openSession(await send('/v1/refresh', { body: { refresh_token: refresh } }))
        return true
      } catch (e) {
        if (e.status === 401) dropSession('expired')
        return false
      }
    })().finally(() => {
      renewing = null
    })
  }
  return renewing
}

// Signs in. The authenticator code is required and checked before anything is sent. Answers { mustChangePassword: true } (and opens no
// session) when the password is a temporary one: choose the new one with changePassword().
export async function signIn({ identifier, password, totp }) {
  if (!/^\d{6}$/.test(totp || '')) throw new ApiError(422, 'totp_required')
  const who = identifier.includes('@') ? { email: identifier.trim() } : { phone: identifier.trim() }
  const answer = await send('/v1/login', { body: { ...who, password, product: 'auth', app: 'admin', totp } })
  if (answer.must_change_password) {
    pending = { access: answer.access_token, refresh: answer.refresh_token, password }
    return { mustChangePassword: true }
  }
  pending = null
  openSession(answer)
  return { mustChangePassword: false }
}

// Replaces the temporary password, then renews the session, which issues a token without the "must change" mark.
export async function changePassword(newPassword) {
  if (!pending) throw new ApiError(401, 'expired')
  await send('/v1/password/change', { body: { current_password: pending.password, new_password: newPassword }, bearer: pending.access })
  writeRefresh(pending.refresh)
  pending = null
  if (!(await renew())) throw new ApiError(401, 'expired')
}

// One step-up at a time: calls that need it together share the dialog and the check (an authenticator code works once).
function askStepUp() {
  if (!stepUpHandler) throw new ApiError(403, 'step_up_required')
  if (!stepping) {
    stepping = (async () => {
      let proof
      try {
        proof = await stepUpHandler()
      } catch {
        throw new ApiError(0, 'step_up_cancelled')
      }
      const answer = await send('/v1/step-up', { body: { password: proof.password, totp: proof.totp }, bearer: accessToken })
      accessToken = answer.access_token
    })().finally(() => {
      stepping = null
    })
  }
  return stepping
}

// An authenticated call to `auth`. A 401 renews the session once and repeats the call once; a 403 `step_up_required` asks for the password
// and code once and repeats the call once. Anything after that is the answer.
export async function call(path, { method = 'GET', body } = {}, attempt = { renewed: false, steppedUp: false }) {
  if (!accessToken && !(await renew())) throw new ApiError(401, 'expired')
  try {
    return await send(path, { method, body, bearer: accessToken })
  } catch (e) {
    if (e.status === 401 && !attempt.renewed) {
      if (await renew()) return call(path, { method, body }, { ...attempt, renewed: true })
      throw e
    }
    if (e.status === 403 && e.code === 'step_up_required' && !attempt.steppedUp) {
      await askStepUp()
      return call(path, { method, body }, { ...attempt, steppedUp: true })
    }
    throw e
  }
}

// Picks up a session kept by a reload (the refresh token in sessionStorage). True when there is one.
export const resume = renew

export async function signOut() {
  const refresh = readRefresh()
  if (refresh) await send('/v1/logout', { body: { refresh_token: refresh } }).catch(() => {})
  dropSession('signed_out')
}
