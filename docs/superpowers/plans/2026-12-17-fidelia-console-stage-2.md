# Fidelia console, stage 2 implementation plan

**Goal:** Bring the Fidelia installer into `regisse-platform/console` while preserving separate `auth` and `fidelia` token audiences and the existing server-enforced permissions.

**Spec:** `docs/superpowers/specs/2026-12-17-fidelia-console-design.md`

**Branch:** `console/fidelia-stage-2` from `main`. Do not deploy, change staging CORS, or retire the installer without explicit owner approval.

**Source of truth:** `fidelia/apps/installer/src` and `fidelia/backend-api/app`; role mapping and product app roles in `auth/app/config.py` and `fidelia/backend-api/app/core/sso.py`.

## Task 1: Product-context sessions

- [x] Extend the sign-in flow to choose Platform, Fidelia administration, or Fidelia agent.
- [x] Send the matching `{product, app}` to auth. Require a six-digit authenticator code for Platform and Fidelia administration; do not require one for the agent context.
- [x] Keep one active context per tab. Store only its refresh token and non-secret context identifier in `sessionStorage`; keep access tokens in memory. Context changes require a fresh sign-in and clear the previous session.
- [x] Preserve single-flight refresh, temporary-password change, sign-out, and one-time step-up retry.
- [x] Add a Fidelia API call/upload client using `VITE_FIDELIA_API_BASE`; keep auth requests on `VITE_AUTH_BASE`. Test that each bearer token is sent only to its matching service and never appears in URLs or logs.
- [x] Add focused tests for the three contexts, TOTP requirements, resume/sign-out, refresh failure, and audience separation.

## Task 2: Role-aware console shell and shared Fidelia UI

- [x] Extend section metadata and permission tests so Platform exposes only People; Fidelia admin exposes administrator sections; Fidelia agent exposes only enrolment and own shops.
- [x] Keep existing `auth` permission behavior unchanged.
- [x] Add a Fidelia error-message adapter that maps known API errors to French sentences without rendering raw server details or secrets.
- [x] Reuse existing console fields, loading/error states, and step-up dialog where appropriate; retain keyboard and mobile behavior.
- [x] Update `auth/docs/ROLES.md` with a separate Fidelia-console role/action table matching the current backend, without broadening server permissions.

## Task 3: Shops and media

- [x] Port shop search, category/sample filters, list, create, and detail/edit screens to `console/src/sections/fidelia/`.
- [x] Port payment QR generation and media list/upload/order/delete operations.
- [x] Preserve media upload progress and existing server limits; use text confirmation for destructive media deletion.
- [x] Test query filters, edit/create payloads, upload progress/error, and reorder/delete behavior with mocked API calls.

## Task 4: Partner requests and deletions

- [x] Port partner request status filters, required verification checks, approve flow, and reject-with-note flow.
- [x] Port deletion request status filters and existing permanent-deletion confirmation/rejection behavior.
- [x] Keep contact numbers and notes rendered as data, not HTML; retain empty/loading/error states.
- [x] Test required checks before approval, decision payloads, confirmation cancellation, and failure/empty states.

## Task 5: Users, app errors, and agent screens

- [x] Port merchant/agent enrolment, including optional venue link and existing fresh-proof requirement.
- [x] Port grouped app errors with app and date filters.
- [x] Port agent shop enrolment and agent-owned shop list, with agent-only navigation.
- [x] Test step-up, role payloads, filters, agent access boundaries, and empty/failure states.

## Task 6: Configuration, CORS, docs, and validation

- [x] Add `VITE_FIDELIA_API_BASE` to `console/render.yaml` as a required Render-supplied value. Tighten the CSP to the configured auth/API/media origins; confirm the actual deployed media origin before deployment.
- [x] Update `console/README.md` with context sign-in, staging configuration, API CORS requirement, and the installer coexistence/trial rule.
- [x] Run `cd console && npm test && npm run lint && npm run build`.
- [x] Review the diff for accidental changes and secrets. Do not include existing unrelated dirty changes in the Fidelia checkout.
- [ ] After review, ask before adding the console origin to staging `CORS_ORIGINS`, deploying the console, or retiring the installer.
