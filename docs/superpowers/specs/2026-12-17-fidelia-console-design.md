# Fidelia in the back-office console

## Context

Stage 1 moved platform account administration into `console/`. The Fidelia installer is a separate React/Vite static site with administrator and field-agent screens. This stage brings those screens into the console without weakening the product API's audience, role, or step-up checks.

## Goals

- Move the Fidelia installer features into a `Fidelia` section of `console/`: shops and media, partner requests, account deletion requests, user enrolment, and app errors.
- Preserve the agent workflow: enrol a shop and list shops enrolled by that agent.
- Keep the French UI and existing server-side validation and confirmation steps.
- Keep API tokens in memory, refresh tokens in `sessionStorage`, and never put tokens in URLs or logs.
- Keep the existing installer running during a trial. Retiring it is a separate owner decision.

## Authentication and authorization

The platform and Fidelia APIs require different token audiences. A platform `auth` token must never be sent to Fidelia, and a Fidelia token must never be sent to `auth` platform-admin endpoints.

The console therefore has explicit sign-in contexts:

- **Plateforme**: `product=auth`, `app=admin`; exposes the existing People section.
- **Fidelia — administration**: `product=fidelia`, `app=admin`; exposes administrator pages. `admin` and `super_admin` both have Fidelia administrator capabilities, matching the backend's existing mapping.
- **Fidelia — agent terrain**: `product=fidelia`, `app=agent`; exposes only shop enrolment and the agent's own shops.

Changing context ends the current session and requires a sign-in for the selected context. Do not silently exchange tokens or assume that a role in one product grants a session in another. An account with memberships in both products may use both contexts.

The server remains authoritative. The UI hides sections and actions outside the selected app/role, while Fidelia and auth continue to enforce each request. Administrator account-role changes use the existing fresh-authentication flow. Existing irreversible deletion confirmation and decision-note behavior is retained.

## Fidelia screens and API

| Section | Roles | Existing capability |
|---|---|---|
| Commerces and fiche commerce | Fidelia admin | Search/filter/list, create/edit, payment QR, upload/reorder/delete photos and videos |
| Inscriptions | Fidelia admin | Review, approve with required checks, reject with a note |
| Suppressions de compte | Fidelia admin | Review pending/done/rejected requests; confirm permanent deletion or reject with a reason |
| Utilisateurs | Fidelia admin | Enrol merchant or agent, optionally link a merchant to a venue; fresh proof for role changes |
| Erreurs des apps | Fidelia admin | Filter grouped reports by app and date range |
| Inscrire un commerce / Mes commerces | Fidelia agent | Enrol a shop in person and see shops attributed to the agent |

Use the existing Fidelia API routes and preserve payloads. Keep API and auth base URLs in build-time configuration; do not hardcode staging or production values. Media uploads retain progress reporting and use the returned API/media URLs.

## Browser and deployment requirements

- The console makes bearer-token requests to both auth and Fidelia. No cookies or credentials are needed for these API calls.
- The Fidelia API must include the exact console origin in `CORS_ORIGINS`; add it to staging only after the stage is reviewed and approved for deployment.
- The static-site CSP must permit auth, the Fidelia API, and any media origin actually returned by the API. Do not use a blanket `https:` allow rule in the final CSP.
- Stage 2 does not change production hosting or retire the existing installer.

## Verification

- Unit/component tests cover context-specific sign-in, token audience isolation, role-gated navigation, step-up retry, and each migrated screen's principal action and failure/empty states.
- Test file and media upload behavior using mocks; no test needs production data, live accounts, or a running API.
- Run console tests, lint, and production build. Exercise the staging console with test accounts only after an approved deployment.
