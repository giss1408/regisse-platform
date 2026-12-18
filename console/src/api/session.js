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
export const FIDELIA_API_BASE = (import.meta.env.VITE_FIDELIA_API_BASE || (import.meta.env.DEV ? 'http://localhost:8000' : '')).trim().replace(/\/+$/, '')
export const PETITGOMBO_API_BASE = (import.meta.env.VITE_PETITGOMBO_API_BASE || (import.meta.env.DEV ? 'http://localhost:8000' : '')).trim().replace(/\/+$/, '')

const REFRESH_KEY = 'regisse-console-refresh'
const CONTEXT_KEY = 'regisse-console-context'
export const SESSION_CONTEXTS = Object.freeze({
  platform: { label: 'Plateforme', product: 'auth', app: 'admin', requiresTotp: true },
  fidelia_admin: { label: 'Fidelia — administration', product: 'fidelia', app: 'admin', requiresTotp: true },
  fidelia_agent: { label: 'Fidelia — agent terrain', product: 'fidelia', app: 'agent', requiresTotp: false },
  petitgombo_admin: { label: 'petitGombo — administration', product: 'petitgombo', app: 'admin', requiresTotp: true },
})
let accessToken = null
let role = null
let context = 'platform'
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

function readContext() {
  try {
    const saved = sessionStorage.getItem(CONTEXT_KEY)
    return Object.hasOwn(SESSION_CONTEXTS, saved) ? saved : 'platform'
  } catch {
    return 'platform'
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
  context = 'platform'
  try {
    sessionStorage.removeItem(REFRESH_KEY)
    sessionStorage.removeItem(CONTEXT_KEY)
  } catch {
    // nothing to clear
  }
  listeners.forEach((fn) => fn(false, reason))
}

function openSession(answer, sessionContext = readContext()) {
  accessToken = answer.access_token
  role = answer.role
  context = Object.hasOwn(SESSION_CONTEXTS, sessionContext) ? sessionContext : 'platform'
  try {
    sessionStorage.setItem(CONTEXT_KEY, context)
  } catch {
    // Private mode: the session lasts until reload.
  }
  writeRefresh(answer.refresh_token)
  listeners.forEach((fn) => fn(true))
}

export const sessionRole = () => role
export const sessionContext = () => context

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
  // `auth` and DRF answer { detail }; petitGombo's own errors answer { error }.
  const detail = body && (body.detail ?? body.error)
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
export async function signIn({ identifier, password, totp, context: selectedContext = 'platform' }) {
  const selected = SESSION_CONTEXTS[selectedContext]
  if (!selected) throw new ApiError(422, 'invalid_context')
  if (selected.requiresTotp && !/^\d{6}$/.test(totp || '')) throw new ApiError(422, 'totp_required')
  const who = identifier.includes('@') ? { email: identifier.trim() } : { phone: identifier.trim() }
  const body = { ...who, password, product: selected.product, app: selected.app }
  if (selected.requiresTotp) body.totp = totp
  const answer = await send('/v1/login', { body })
  if (answer.must_change_password) {
    pending = { access: answer.access_token, refresh: answer.refresh_token, password, context: selectedContext }
    return { mustChangePassword: true }
  }
  pending = null
  openSession(answer, selectedContext)
  return { mustChangePassword: false }
}

// Replaces the temporary password, then renews the session, which issues a token without the "must change" mark.
export async function changePassword(newPassword) {
  if (!pending) throw new ApiError(401, 'expired')
  await send('/v1/password/change', { body: { current_password: pending.password, new_password: newPassword }, bearer: pending.access })
  const nextContext = pending.context
  writeRefresh(pending.refresh)
  pending = null
  try {
    sessionStorage.setItem(CONTEXT_KEY, nextContext)
  } catch {
    // Private mode: nothing to renew from.
  }
  if (!(await renew())) throw new ApiError(401, 'expired')
}

export async function stepUp(password, totp) {
  if (!accessToken) throw new ApiError(401, 'expired')
  const answer = await send('/v1/step-up', { body: { password, ...(totp ? { totp } : {}) }, bearer: accessToken })
  accessToken = answer.access_token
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
      await stepUp(proof.password, proof.totp)
    })().finally(() => {
      stepping = null
    })
  }
  return stepping
}

// An authenticated call to `auth`. A 401 renews the session once and repeats the call once; a 403 `step_up_required` asks for the password
// and code once and repeats the call once. Anything after that is the answer.
export async function call(path, { method = 'GET', body } = {}, attempt = { renewed: false, steppedUp: false }) {
  if (context !== 'platform') throw new ApiError(403, 'wrong_context')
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

async function productRequest(base, path, { method = 'GET', body, form, cache } = {}) {
  const headers = { Authorization: `Bearer ${accessToken}` }
  let payload
  if (form) payload = form
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  let response
  try {
    response = await fetch(`${base}${path}`, { method, headers, body: payload, cache })
  } catch {
    throw new ApiError(0, 'network')
  }
  return decode(response)
}

export async function fideliaCall(path, options = {}, attempt = { renewed: false, steppedUp: false }) {
  if (!context.startsWith('fidelia_')) throw new ApiError(403, 'wrong_context')
  if (!FIDELIA_API_BASE) throw new ApiError(0, 'fidelia_not_configured')
  if (!accessToken && !(await renew())) throw new ApiError(401, 'expired')
  try {
    return await productRequest(FIDELIA_API_BASE, path, options)
  } catch (e) {
    if (e.status === 401 && !attempt.renewed) {
      if (await renew()) return fideliaCall(path, options, { ...attempt, renewed: true })
      throw e
    }
    if (e.status === 403 && e.code === 'step_up_required' && !attempt.steppedUp) {
      await askStepUp()
      return fideliaCall(path, options, { ...attempt, steppedUp: true })
    }
    throw e
  }
}

export async function petitgomboCall(path, options = {}, attempt = { renewed: false, steppedUp: false }) {
  if (context !== 'petitgombo_admin') throw new ApiError(403, 'wrong_context')
  if (!PETITGOMBO_API_BASE) throw new ApiError(0, 'petitgombo_not_configured')
  if (!accessToken && !(await renew())) throw new ApiError(401, 'expired')
  try {
    return await productRequest(PETITGOMBO_API_BASE, path, options)
  } catch (e) {
    if (e.status === 401 && !attempt.renewed) {
      if (await renew()) return petitgomboCall(path, options, { ...attempt, renewed: true })
      throw e
    }
    if (e.status === 403 && e.code === 'step_up_required' && !attempt.steppedUp) {
      await askStepUp()
      return petitgomboCall(path, options, { ...attempt, steppedUp: true })
    }
    throw e
  }
}

export async function petitgomboPhoto(path, attempt = { renewed: false, steppedUp: false }) {
  if (context !== 'petitgombo_admin') throw new ApiError(403, 'wrong_context')
  if (!PETITGOMBO_API_BASE) throw new ApiError(0, 'petitgombo_not_configured')
  if (!accessToken && !(await renew())) throw new ApiError(401, 'expired')
  let response
  try {
    response = await fetch(`${PETITGOMBO_API_BASE}${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    })
  } catch {
    throw new ApiError(0, 'network')
  }
  if (response.ok) return response.blob()
  try {
    await decode(response)
  } catch (e) {
    if (e.status === 401 && !attempt.renewed) {
      if (await renew()) return petitgomboPhoto(path, { ...attempt, renewed: true })
      throw e
    }
    if (e.status === 403 && e.code === 'step_up_required' && !attempt.steppedUp) {
      await askStepUp()
      return petitgomboPhoto(path, { ...attempt, steppedUp: true })
    }
    throw e
  }
  throw new ApiError(response.status, `http_${response.status}`)
}

export async function fideliaUpload(path, file, onProgress) {
  if (!context.startsWith('fidelia_')) throw new ApiError(403, 'wrong_context')
  if (!FIDELIA_API_BASE) throw new ApiError(0, 'fidelia_not_configured')
  if (!accessToken && !(await renew())) throw new ApiError(401, 'expired')
  const sendUpload = () =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `${FIDELIA_API_BASE}${path}`)
      xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`)
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
      xhr.onload = () => resolve(new Response(xhr.responseText, { status: xhr.status }))
      xhr.onerror = () => reject(new ApiError(0, 'network'))
      const form = new FormData()
      form.append('file', file)
      xhr.send(form)
    })
  let response = await sendUpload()
  if (response.status === 401 && (await renew())) response = await sendUpload()
  return decode(response)
}

// Picks up a session kept by a reload (the refresh token in sessionStorage). True when there is one.
export const resume = renew

export async function signOut() {
  const refresh = readRefresh()
  if (refresh) await send('/v1/logout', { body: { refresh_token: refresh } }).catch(() => {})
  dropSession('signed_out')
}
