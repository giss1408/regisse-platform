# Console de l'équipe

One web console for the team. Select a sign-in context before signing in:

- **Plateforme** uses the `auth` product's admin app and shows the People section.
- **Fidelia — administration** uses the Fidelia admin app and shows Fidelia's management screens.
- **Fidelia — agent terrain** uses the Fidelia agent app and only shows agent screens.
- **petitGombo — administration** uses the petitGombo admin app and shows its staff back office.

The contexts use different token audiences. Switching between them requires signing in again; a token is never reused across products.
The server remains authoritative and rejects every action the selected role may not perform. See [`auth/docs/ROLES.md`](../auth/docs/ROLES.md).

## What it does today

**Personnes**
- Find a person by phone or e-mail; see their roles; grant or remove a role; switch the account off or give it back (with a written note);
  end their sessions.
- Number changes: follow them, activate one now after calling the person, or report "this wasn't me".
- Switched-off accounts: see why, and give them back.

The platform super admin can create global staff accounts from **Créer un compte**; temporary credentials are displayed once. petitGombo also
keeps its separate local mobile-staff accounts and device approvals under **Personnel et appareils**. The existing Fidelia installer stays
available during the console trial; do not retire it until the owner approves.

The petitGombo back office includes enrolment review and WhatsApp sending, identity and address verification (including audited private
photos), offer moderation, catalogue and moderation-term editing, and local mobile-staff/device management.

## Run it

```sh
cd console
npm install
VITE_AUTH_BASE=http://localhost:8080 VITE_FIDELIA_API_BASE=http://localhost:8000 VITE_PETITGOMBO_API_BASE=http://localhost:8000 npm run dev   # http://localhost:5175
npm test && npm run lint && npm run build
```

`VITE_AUTH_BASE` is the address of `auth`; `VITE_FIDELIA_API_BASE` and `VITE_PETITGOMBO_API_BASE` are the product API addresses. None should
have a trailing slash. If a production build lacks an address, that service context shows a configuration error.

## What `auth` needs

The browser calls services from another address. Set `AUTH_CORS_ORIGINS` on auth and each product's exact console CORS setting to include the
console origin. API requests use bearer tokens; they do not need cookies or credentials. On petitGombo, set `CONSOLE_CORS_ORIGINS` to the exact
console origin and `SSO_SERVICE_KEY` to the same secret as `AUTH_SERVICE_KEYS_JSON.petitgombo` on auth.

## Sessions

The access token stays in memory. The refresh token is in `sessionStorage` (`regisse-console-refresh`): a reload keeps the active context,
closing the tab ends it. Sensitive actions use `/v1/step-up` and are retried at most once.

## Hosting

`render.yaml` describes a free Render static site. Set all API base URLs there. Its CSP lists the staging API hosts, including petitGombo's
at `petitgombo-api.staging.regisse.com` (the other products' naming pattern; confirm it matches the Caddy route). For another environment,
change each product's host in both `connect-src` and `img-src`. A browser blocks any API host missing from the CSP.
