# Back-office console, stage 1 (platform screens) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A web console where a team member signs in once to `auth` and, by role, finds people, grants and removes roles, reviews number changes and switches accounts on and off.

**Architecture:** A static React and Vite app in `regisse-platform/console`. One `api` module talks to `auth` and handles refresh and step-up; a pure `access(role, action)` table mirrors `auth/docs/ROLES.md`; sections declare their roles and the shell builds the menu. `auth` gets one small change first: an exact-origin CORS allow-list, so a browser on another address can call it.

**Tech Stack:** React 19, Vite, Vitest with Testing Library and jsdom (same versions as `fidelia/apps/installer`); Python, FastAPI and pytest for the CORS change.

**Spec:** `docs/superpowers/specs/2026-12-15-back-office-console-design.md`

Stage 2 (moving the Fidelia installer screens in) is a separate plan, written after stage 1 is reviewed.

## Global Constraints

- Branch `console/stage-1`, cut from `console/design`. Never commit on `main`. Nothing is pushed, merged or deployed without the owner's yes.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- `regisse-platform` is public: no secrets, tokens, real phone numbers or real hosts in code, tests or docs. Use `+49 170 0000001`-style fake numbers and `console.example.test`.
- Tokens: access token in memory only; refresh token in `sessionStorage` under key `regisse-console-refresh`; nothing else stored.
- Sign-in sends `{ product: "auth", app: "admin", totp }` to `${AUTH_BASE}/v1/login`. The authenticator code is required (six digits) and checked before anything is sent.
- The console keeps the exact role name from the sign-in answer (`super_admin`, `admin`, `support`). It never merges them.
- Interface language is French (the team and the installer use French), sentence case, plain verbs. All sentences live in `src/messages.js`.
- A concurrent refresh must share one request (refresh tokens are single use; a second use ends the session).
- Run the console tests with `cd console && npm test`. Run the auth tests with `cd auth && make test`.

## Review Focus

- Two screens call the API at the moment the access token expires: only one refresh request goes out, both calls succeed.
- The step-up dialog is cancelled or the code is wrong: the action is not repeated, no loop, and the person sees a sentence. A second `step_up_required` after one retry is shown, not retried.
- The refresh token is refused (401): the console returns to the sign-in page with a sentence, never a blank page.
- Phone search with spaces, dots, a leading `+` or `00`, and with an empty box: no request for an empty box; a clear sentence for `user_not_found`.
- A role the person may not grant (`admin` offered a privileged role, `support` anything) is not in the choices, and a server 403 `super_admin_only` still shows its sentence.
- The token or a full phone number never appears in the page text, the console log, `localStorage` or the URL.

---

### Task 1: CORS allow-list in `auth`

**Files:**
- Modify: `auth/app/config.py`, `auth/app/main.py`, `auth/platform.env.defaults`
- Test: `auth/tests/test_cors.py`

**Interfaces:**
- Produces: setting `cors_origins: str = ""` (env `AUTH_CORS_ORIGINS`, comma-separated exact origins, spaces trimmed, empty entries ignored). Property `cors_origin_list -> list[str]` on `Settings`.

- [ ] **Step 1: Write the failing tests** in `auth/tests/test_cors.py`, using the `client` fixture and `monkeypatch.setenv` plus `get_settings.cache_clear()` the way other tests change settings (read `tests/conftest.py` first). Tests:
  - `test_a_listed_origin_gets_cors_headers`: preflight `OPTIONS /v1/admin/users/search` with `Origin: https://console.example.test`, `Access-Control-Request-Method: GET`, `Access-Control-Request-Headers: authorization` returns `access-control-allow-origin == "https://console.example.test"` and the allowed headers include `authorization`.
  - `test_an_unlisted_origin_gets_nothing`: same preflight from `https://evil.example.test` has no `access-control-allow-origin`.
  - `test_by_default_no_origin_is_allowed`: with `AUTH_CORS_ORIGINS` unset, a request with an `Origin` header gets no `access-control-allow-origin`.
  - `test_credentials_are_never_allowed`: no `access-control-allow-credentials` header in the listed-origin case.
  - `test_the_origin_list_ignores_spaces_and_empty_entries`: `" https://a.example.test, ,https://b.example.test "` gives two origins.
- [ ] **Step 2: Run to verify they fail.** Run: `cd auth && make test ARGS=tests/test_cors.py`. Expected: FAIL (no CORS headers, no `cors_origin_list`).
- [ ] **Step 3: Implement.** Add the setting and `cors_origin_list` in `config.py`. In `create_app()` (`main.py`), add Starlette's `CORSMiddleware` only when the list is non-empty: `allow_origins=list`, `allow_methods=["GET","POST","DELETE"]`, `allow_headers=["Authorization","Content-Type"]`, `allow_credentials=False`, `max_age=600`. Add a commented `# AUTH_CORS_ORIGINS=` line with a one-sentence explanation to `platform.env.defaults`.
- [ ] **Step 4: Run the new tests, then the whole suite.** Run: `cd auth && make test`. Expected: all pass, including the new five.
- [ ] **Step 5: Commit** on branch `console/stage-1`: `git add auth && git commit -m "auth: an exact-origin CORS allow-list for browser consoles"`.

### Task 2: Console scaffold and session

**Files:**
- Create: `console/package.json`, `console/vite.config.js`, `console/index.html`, `console/.gitignore` (`node_modules`, `dist`), `console/src/main.jsx`, `console/src/api/session.js`, `console/test/setup.js`, `console/test/fakeAuth.js`
- Test: `console/test/session.test.js`

**Interfaces:**
- Produces from `src/api/session.js`:
  - `AUTH_BASE: string` (from `VITE_AUTH_BASE`, no trailing slash; empty in a build means a configuration error shown by the shell; `http://localhost:8080` in dev).
  - `signIn({ identifier, password, totp }) -> Promise<{ mustChangePassword: boolean }>`. `identifier` is a phone or an email (contains `@`); the body field is `email` or `phone` accordingly.
  - `changePassword(newPassword) -> Promise<void>`
  - `signOut() -> Promise<void>`
  - `sessionRole() -> string | null`; `onSessionChange(fn) -> unsubscribe`
  - `call(path, { method, body }) -> Promise<any>`: bearer call to `AUTH_BASE + path`; on 401 renews once (single-flight) and repeats once; on 403 `step_up_required` calls the registered step-up handler and repeats once.
  - `setStepUpHandler(fn)` where `fn(): Promise<{ password, totp }>`; a rejection from the handler becomes the call's error.
  - `class ApiError extends Error { status, code }` where `code` is the API's `detail` string.
- Copy the sign-in, refresh, single-flight and step-up behaviour from `fidelia/apps/installer/src/api.js`, changing the product to `auth`, the key to `regisse-console-refresh`, and `api()` to `call()`.

- [ ] **Step 1: Scaffold.** `package.json` copies the installer's dependencies, scripts (`dev` on port 5175, `build`, `lint`, `test`) and engines; name `regisse-console`. `vite.config.js` copies the installer's test block. Run: `cd console && npm install`. Expected: installs without errors.
- [ ] **Step 2: Write failing tests** in `test/session.test.js` against `test/fakeAuth.js` (a `fetch` stub with scripted answers; no network). Tests:
  - `sign-in sends product auth, app admin and the code`; asserts the request body, and that a code that is not six digits sends nothing and throws.
  - `role is kept as returned`: answer role `admin` then `super_admin` gives exactly that.
  - `refresh token goes to sessionStorage only; access token is not stored anywhere`: assert `localStorage` empty and no storage value equals the access token.
  - `two calls with an expired token send one refresh` (Review Focus 1).
  - `a refused refresh clears the session and tells listeners` (Review Focus 3).
  - `step_up_required runs the handler once and repeats the call once`; `a second step_up_required is thrown, not retried`; `a rejected handler throws and does not repeat` (Review Focus 2).
  - `a temporary password answer opens no session until changePassword succeeds`.
- [ ] **Step 3: Run to verify they fail.** Run: `cd console && npm test`. Expected: FAIL (module missing).
- [ ] **Step 4: Implement `src/api/session.js`** per the Interfaces block. `src/main.jsx` mounts a placeholder `<App />` for now.
- [ ] **Step 5: Run tests.** Run: `cd console && npm test && npm run lint`. Expected: all pass, lint clean.
- [ ] **Step 6: Commit:** `git add console && git commit -m "console: scaffold and the session (sign-in, refresh, step-up)"`.

### Task 3: The permission table

**Files:**
- Create: `console/src/permissions.js`
- Test: `console/test/permissions.test.js`

**Interfaces:**
- Produces: `access(role, action) -> 'no' | 'yes' | 'fresh'` and `ACTIONS` (frozen list). Actions: `search`, `disable_ordinary`, `disable_staff`, `enable`, `review_phone_change`, `end_sessions`, `grant_role`, `grant_privileged_role`. `'fresh'` means allowed but only after a step-up. An unknown role or action is `'no'`.
- The values come from the table in `auth/docs/ROLES.md`, and the test cites that file in a comment:
  - `search`: all three `yes`.
  - `disable_ordinary`: `super_admin` yes, `admin` yes, `support` fresh.
  - `disable_staff`: `super_admin` yes, `admin` no, `support` no. (An `admin` may switch off non-`auth` staff, but the console cannot tell which staff a person is without product catalogs; stage 1 hides it. Ruling in the ledger.)
  - `enable`, `review_phone_change`, `end_sessions`: `super_admin` yes, `admin` yes, `support` no.
  - `grant_role`: `super_admin` yes, `admin` yes, `support` no. `grant_privileged_role`: `super_admin` yes, others no.

- [ ] **Step 1: Write the failing test**: a table-driven test with every (role, action) cell, plus unknown role and unknown action give `'no'`.
- [ ] **Step 2: Run to verify it fails.** Run: `cd console && npm test -- permissions`. Expected: FAIL.
- [ ] **Step 3: Implement `permissions.js`** as one frozen lookup object.
- [ ] **Step 4: Run.** Run: `cd console && npm test`. Expected: PASS.
- [ ] **Step 5: Commit:** `git add console && git commit -m "console: the permission table, mirrored from ROLES.md"`.

### Task 4: Shell, sign-in page, step-up dialog, sentences

**Files:**
- Create: `console/src/App.jsx`, `console/src/messages.js`, `console/src/sections.js`, `console/src/ui.jsx`, `console/src/styles.css`, `console/src/pages/SignIn.jsx`, `console/src/pages/StepUpDialog.jsx`, `console/src/pages/ConfigurationError.jsx`
- Test: `console/test/shell.test.jsx`, `console/test/signin.test.jsx`

**Interfaces:**
- Consumes: Task 2 session functions, Task 3 `access`.
- Produces:
  - `messages.js`: `sentence(code, fallback) -> string` mapping API codes (`invalid_credentials`, `invalid_totp`, `totp_not_set_up`, `not_activated`, `account_blocked`, `no_access_to_app`, `login_locked`, `temp_password_expired`, `rate_limited`, `weak_password`, `super_admin_only`, `user_not_found`, `already_member`, `unknown_role`, `membership_not_found`, `cannot_disable_self`, `note_required`, `erased_account`, `step_up_required`) to French sentences. Unknown codes return the fallback, never the raw code.
  - `sections.js`: `SECTIONS = [{ id, label, minimumAction, Component }]`; the shell shows a section when `access(role, minimumAction) !== 'no'`. Stage 1 registers only `people`.
  - `<StepUpDialog />` registered with `setStepUpHandler`; resolves `{password, totp}` or rejects when cancelled.

- [ ] **Step 1: Write failing tests.** `signin.test.jsx`: fields are identifier, password, code; wrong-code sentence is shown; temporary-password answer shows the choose-a-password form. `shell.test.jsx`: signed-out shows the sign-in page; `VITE_AUTH_BASE` empty in a build shows the configuration error; menu shows People for each of the three roles; a refused refresh returns to sign-in with the session-expired sentence (Review Focus 3); the step-up dialog opens on a `step_up_required` answer, and cancelling shows a sentence; sign-out clears and shows sign-in.
- [ ] **Step 2: Run to verify they fail.** Run: `cd console && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** the shell and pages. Design: calm, dense, table-first; one typeface family; sentence case; visible keyboard focus; works down to 360 px wide. Use the installer's `ui.jsx` (`ErrorBox`, `Loading`, `Field`) as the starting point.
- [ ] **Step 4: Run.** Run: `cd console && npm test && npm run lint && npm run build`. Expected: all pass, build succeeds.
- [ ] **Step 5: Commit:** `git add console && git commit -m "console: shell, sign-in, step-up dialog and sentences"`.

### Task 5: People section: find a person and act on them

**Files:**
- Create: `console/src/sections/people/People.jsx`, `console/src/sections/people/PersonCard.jsx`, `console/src/sections/people/api.js`, `console/src/catalog.js`
- Modify: `console/src/sections.js` (register `people`)
- Test: `console/test/people.test.jsx`

**Interfaces:**
- Consumes: `call`, `access`, `sentence`.
- Produces `people/api.js`: `findPerson({ phone, email })` (`GET /v1/admin/users/search`), `grantRole({ userId, product, role })` (`POST /v1/admin/memberships`), `removeRole(...)` (`DELETE /v1/admin/memberships`), `disable(userId, note)`, `enable(userId, note)`, `endSessions(userId)` (`POST /v1/admin/users/{id}/disable|enable|revoke-sessions`).
- `catalog.js`: `ROLE_CATALOG = { <product>: [{ role, privileged }] }` copied from `auth/app/services/accounts.py` (`DEFAULT_PRODUCTS` and `PRIVILEGED_ROLES`); read that file for the exact values. A comment names the file it mirrors. The server stays the authority and rejects an unknown role with `unknown_role`.
- A search box takes a phone or an email (an `@` means email). The phone is sent trimmed with spaces, dots and dashes removed; `00` prefix becomes `+`. An empty box sends nothing.
- The card shows the name, status, masked phone (exactly as the API returns it) and memberships. Buttons appear only when `access(role, action) !== 'no'`; a `fresh` action goes through the step-up handler (`call` already does this); disable and enable ask for a note of at least 10 characters before sending.
- The role chooser lists only roles the person may grant: `grant_privileged_role` is needed for privileged roles and for any `auth` product role.

- [ ] **Step 1: Write failing tests** in `people.test.jsx` against a fake `call`: phone with spaces and `00` is normalised; empty box sends no request; `user_not_found` shows its sentence; an `admin` sees no privileged role and no `auth` product in the chooser, a `super_admin` sees them (Review Focus 5); `support` sees no grant, enable or end-sessions buttons; disable with a 9-character note is refused before sending, with 10 it sends the note; a server 403 `super_admin_only` shows its sentence; the page text never contains a full phone number or the access token (Review Focus 6).
- [ ] **Step 2: Run to verify they fail.** Run: `cd console && npm test -- people`. Expected: FAIL.
- [ ] **Step 3: Implement** the section and register it in `sections.js` with `minimumAction: 'search'`.
- [ ] **Step 4: Run.** Run: `cd console && npm test && npm run lint`. Expected: all pass.
- [ ] **Step 5: Commit:** `git add console && git commit -m "console: find a person, grant and remove roles, switch accounts on and off"`.

### Task 6: People section: number changes and switched-off accounts

**Files:**
- Create: `console/src/sections/people/PhoneChanges.jsx`, `console/src/sections/people/Frozen.jsx`
- Modify: `console/src/sections/people/api.js`, `console/src/sections/people/People.jsx` (two tabs under People)
- Test: `console/test/phone-changes.test.jsx`

**Interfaces:**
- Produces in `api.js`: `listPhoneChanges(status)` (`GET /v1/admin/phone-changes?status=`, status one of `open`, `scheduled`, `requested`, `all`), `activateNow(changeId, note)` (`POST .../activate-now`, body `{ note }`), `notMe(changeId)` (`POST .../not-me`), `listFrozen()` (`GET /v1/admin/frozen-users`).
- The two tabs are shown only when `access(role, 'review_phone_change')` and `access(role, 'enable')` are not `'no'`. Rows show the masked numbers exactly as returned, the status and dates. "Activate now" asks for a note of at least 10 characters. "This wasn't me" asks for confirmation. Both go through the step-up handler. After "not me", the screen says the account is frozen and links to the switched-off list.
- In the frozen list, "Give back" calls `enable(userId, note)`; an `erased_account` answer shows its sentence.

- [ ] **Step 1: Write failing tests**: the tab is hidden for `support`; status filter changes the request; activate-now refuses a short note and sends a long one; step-up retry works once for activate-now; not-me asks for confirmation first; an empty list shows a sentence that says there is nothing to follow, not a blank table.
- [ ] **Step 2: Run to verify they fail.** Run: `cd console && npm test -- phone-changes`. Expected: FAIL.
- [ ] **Step 3: Implement** the two components and the tabs.
- [ ] **Step 4: Run.** Run: `cd console && npm test && npm run lint && npm run build`. Expected: all pass.
- [ ] **Step 5: Commit:** `git add console && git commit -m "console: number-change review and switched-off accounts"`.

### Task 7: Hosting file and docs

**Files:**
- Create: `console/render.yaml`, `console/README.md`
- Modify: `auth/docs/ROLES.md` (one line under the table: who uses the console)

- [ ] **Step 1: Write `render.yaml`**: a free static site named `regisse-console`, `rootDir: console`, `buildCommand: npm ci && npm run lint && npm run build`, publish `./dist`, `VITE_AUTH_BASE` as `sync: false`, headers like the installer's (immutable assets, `X-Frame-Options: DENY`, `noindex`, `no-referrer`, and a Content-Security-Policy whose `connect-src` is `'self'` plus `https:`; the note says to tighten it to the auth origin once known).
- [ ] **Step 2: Write `README.md`**: what the console is, how to run it (`npm install`, `VITE_AUTH_BASE`, `npm run dev`), how to sign in locally, the roles table pointer, and the one server requirement (`AUTH_CORS_ORIGINS` must list the console's origin).
- [ ] **Step 3: Verify.** Run: `cd console && npm run build && npm test`. Expected: build succeeds, all tests pass.
- [ ] **Step 4: Commit:** `git add console auth/docs && git commit -m "console: hosting file and README"`.

### Closing checks

- Run `cd console && npm test && npm run lint && npm run build` and `cd auth && make test`. Expected: all green.
- Search the diff for secrets: `git diff console/design..HEAD | grep -nEi "password=|token=|secret|bearer [a-z0-9]{20,}"`. Expected: no real values (test fixtures only).
- Not part of this plan, to be done only with the owner's yes: pushing the branch, merging, creating the Render site, setting `AUTH_CORS_ORIGINS` on staging, deploying `auth`.

## Status and next steps

Stage 1 is built and merged into `main` (merge commit `944f8d0`). Auth: 201 tests pass. Console: 86 tests pass. Nothing is deployed. Each step below needs the owner's yes before it is done.

### A. Put stage 1 online

1. Create the Render static site from `console/render.yaml` and set `VITE_AUTH_BASE` to the staging `auth` address.
2. Set `AUTH_CORS_ORIGINS` on staging to the console's exact origin.
3. Deploy `auth` to staging with `scripts/deploy.sh auth <commit>`. It backs up, migrates and rolls back if unhealthy.
4. Sign in on staging with a real `super_admin` and check each action once: find a person, grant and remove a role, switch an account off and back on, end sessions, review a number change. Expected: each works, and a fresh-check prompt opens when `auth` asks for one.
5. Tighten the Content-Security-Policy `connect-src` in `render.yaml` from `https:` to the `auth` origin.

### B. Close the gaps found in stage 1

- Not yet seen in a browser or run against a real `auth`: step 4 above covers it. Fix what it shows before moving on.
- `console/src/catalog.js` is a hand copy of the role lists in `auth/app/config.py` and `accounts.py`. Either add an `auth` endpoint that returns the catalog, or add a test that fails when the two differ.
- `admin` does not see switch-off, give-back, end-sessions or remove-role on staff accounts, because the console cannot tell which staff are outside `auth`. Return a staff flag from `users/search` so `admin` gets the actions the server allows.
- Staff creation stays in `team-inbox/tool/staff_gui.py`. Decide whether it moves into the console (it needs `super_admin` and a fresh check).
- The relay queue stays in `team-inbox`. Decide whether it moves in.

### C. Stage 2: the Fidelia installer

Write a separate plan first, from a spec, then build on a new branch.

1. Find out how the installer reaches the Fidelia API from Render today. No CORS setting was found in the platform, so this is unknown.
2. Add the console origin to the Fidelia API's CORS list.
3. Move the installer screens into `console/src/sections/fidelia`, one at a time: shops, partner requests, deletions, agents, app errors, users. Each screen keeps its French text and gets a permission row in `permissions.js` and in `ROLES.md`.
4. Show each section only to roles that cover Fidelia.
5. Retire the installer only with the owner's agreement, after the console has done its job for a trial period.

### D. Later products

Move the other product admins in one by one after Fidelia: flariane, supermarket, scolaris, eventafrik. Each needs its own spec and plan.
