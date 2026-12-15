# Back-office console: design

## Why

The team now manages people through a phone app (team-inbox) and, for Fidelia, a separate web site (the installer). Every product admin screen added later would be one more app to build, host and secure. One web console replaces that: one sign-in, and the screens shown depend on the signed-in person's roles.

## Goals

- One web app, `regisse-platform/console`, signed in through the platform `auth` service (app `admin`, password and authenticator code).
- Stage 1, the platform screens: find a person, grant and remove roles, number-change review, switch an account on or off, end sessions. Every endpoint already exists in `auth` (`/v1/admin/*`).
- Stage 2: the Fidelia installer's screens move in as a Fidelia section (shops, partner requests, deletions, agents, app errors, users). Later products follow one at a time, each as its own section.
- What a person sees follows `auth/docs/ROLES.md`: an action their role may not do is hidden, not greyed out. The server stays the authority and answers 403 anyway.
- Sensitive actions ask for a fresh password and authenticator code (`/v1/step-up`) when the server says so, and then retry.

## Non-goals

- Creating or resetting staff accounts. `staff_gui.py` stays for that (super admin only, shows secrets once).
- The WhatsApp relay queue stays in team-inbox: it is a phone job.
- No new roles, no change to `ROLES.md`, no change to what the server allows.
- No analytics, no server-side rendering, no shared UI library yet.

## Anti-goals

- The console must never keep a token on disk: access token in memory, refresh token in `sessionStorage` (same as the installer).
- It must never show a full phone number or a secret that the API masks.

## Constraints

- React and Vite, same as the installer, so installer pages move across without a rewrite. Static build, free Render static site.
- `regisse-platform` is public: no secrets, no real addresses, in code or tests.
- The browser calls `auth` from another origin, and `auth` has no CORS today. Stage 1 therefore needs one small server change: an exact-origin allow-list (`CORS_ORIGINS`, empty by default, no credentials, bearer tokens only). This is deployed to staging only with the owner's yes.
- Each product API (Fidelia first) must list the console's origin in its own CORS list for stage 2.

## Approaches considered

1. **New app in `regisse-platform/console`, installer screens moved in later.** Chosen by the owner. One stack, one host, shared sign-in code written once.
2. Grow the installer in place: faster start, but platform-wide screens would live in one product's repo.
3. Flutter web inside team-inbox: reuses `regisse_auth`, but heavy pages and poor tables and search.

## Design

**Layout.** `console/` holds `src/api/` (the one place that talks to `auth` and, later, product APIs), `src/session/` (sign-in, refresh, step-up, role), `src/sections/` (one folder per section: `people`, then `fidelia`), `src/ui/` (small shared components). A section declares which roles may see it and which of its actions need a fresh check; the shell builds the menu from that.

**Session.** The sign-in answer carries the role. The console keeps the role name as is (it does not collapse `admin` and `super_admin`) and passes it to a pure `can(role, action)` function that mirrors the table in `ROLES.md`. `support` can sign in but sees only what the table allows it.

**People section (stage 1).**
- Find a person by phone or email (`GET /v1/admin/users/search`): name, status, masked phone, memberships.
- On a found person: grant or remove a role (`POST` and `DELETE /v1/admin/memberships`), switch off or on with a note (`/disable`, `/enable`), end sessions (`/revoke-sessions`). Privileged roles and `auth` staff roles are offered only to a `super_admin`.
- Number changes (`GET /v1/admin/phone-changes`): list by status, "activate now" and "this wasn't me" with a note of at least 10 characters.
- Switched-off accounts (`GET /v1/admin/frozen-users`).

**Errors.** The API's error codes (`super_admin_only`, `user_not_found`, `already_member`, a step-up required code) map to plain sentences in one file. A step-up error opens the password and code dialog, then repeats the action once.

**Stage 2 (Fidelia).** The installer's pages are copied into `sections/fidelia`, their API calls routed through `src/api/`, and their role check replaced by the console's. The installer stays live until its pages are all in the console and the owner agrees to retire it.

## Testing

Vitest and Testing Library, as in the installer. A table-driven test for `can()` against `ROLES.md`. Each screen is tested against a fake API: shown or hidden by role, the step-up retry, the error sentences. No test needs a running `auth`.

## Left to the builder

Exact visual design (calm, dense, table-first), file names inside the folders above, and the step-up error code's name (read from `auth`).

## Delivery

Branch off `main` in `regisse-platform`. Nothing is merged, pushed or deployed without the owner's yes. The CORS change in `auth` has its own test and its own staging deploy request.
