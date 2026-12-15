# Console de l'équipe

One web console for the team: one sign-in to the platform `auth` service, and the screens shown depend on the signed-in person's role
(`super_admin`, `admin` or `support`, see [`auth/docs/ROLES.md`](../auth/docs/ROLES.md)). The server stays the authority: a screen that
hides an action is a convenience, and `auth` answers 403 for anything a role may not do.

## What it does today

**Personnes**
- Find a person by phone or e-mail; see their roles; grant or remove a role; switch the account off or give it back (with a written note);
  end their sessions.
- Number changes: follow them, activate one now after calling the person, or report "this wasn't me".
- Switched-off accounts: see why, and give them back.

Product screens (the Fidelia installer first) are added later as one section each. Creating staff accounts stays in `team-inbox/tool/staff_gui.py`.

## Run it

```sh
cd console
npm install
VITE_AUTH_BASE=http://localhost:8080 npm run dev   # http://localhost:5175
npm test && npm run lint && npm run build
```

`VITE_AUTH_BASE` is the address of `auth`, with no trailing slash. A build without it shows a configuration error instead of a sign-in form.

## What `auth` needs

The browser calls `auth` from another address, so `auth` must allow this one: set `AUTH_CORS_ORIGINS` to the console's exact origin
(comma-separated for several; empty means none). Bearer tokens only, no cookies, no credentials.

## Sessions

The access token stays in memory. The refresh token is in `sessionStorage` (`regisse-console-refresh`): a reload keeps the session, closing
the tab ends it. A sensitive action asks again for the password and authenticator code (`/v1/step-up`), then repeats once.

## Hosting

`render.yaml` describes a free Render static site. Set `VITE_AUTH_BASE` there.
