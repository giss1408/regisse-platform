# One shared library for all products: extracting the common modules into `regisse_kit`

Status: **draft for the owner's approval** (2026-11-23). Nothing in this document is built yet.

## Intent and why

The owner runs several products on one platform (fidelia, supermarket, scolaris, flariane, immoizi later) and wants **one library of modules, shared by all of them**. Three reasons, all of them wanted:

1. **Less duplicated code.** Code that does the same job is copied into each product and drifts.
2. **One consistent failure rule.** What a product does when the auth service is unreachable is a security rule. Today it is decided three times, three ways.
3. **A cheaper next product.** A new product should start from proven building blocks and a starter, not from copying a sibling.

The library already exists: `regisse_kit` (`platform/kit`, version 0.1.0, 72 tests). This design is about making it THE shared home: what moves into it, in what order, how products adopt it, and how it is versioned and installed.

## What exists today (facts, read from the code on 2026-11-23)

**The kit now:** crypto and key rotation (`crypto`, `keyring`), one-time codes, phone helpers, passwords, webhook signatures, SSO token verification with `Principal.require_step_up` (`sso`), health endpoints, security headers, redaction and observability for FastAPI and Django (`observability`, `django_observability`, `redact`, `headers`), DB URL helper. It owns no tables.

**Duplicated across products:**

| Duplicate | Where | Size | How they differ |
|---|---|---|---|
| Client for the auth service (session check, enrol/remove staff, erase a person, display name) | fidelia `app/core/sso.py` (109 lines, async), supermarket `accounts/sso.py` (200, sync), scolaris `app/services/auth_client.py` (59, async) | ~370 lines | Config source (env vars / Django settings / pydantic); fidelia erases by phone, supermarket by user id (auth accepts either); outage handling: see the next row |
| "Step-up and live session" guard on money and access actions | fidelia `core/security.py::require_step_up`, scolaris `deps.py` (twice), supermarket `payments/serializers.py` | 4 places | Same two checks (token proves a fresh factor, session still alive at auth); the first is already in the kit, the combination is repeated. **They differ when auth is unreachable:** fidelia and supermarket answer **503 `sso_unavailable`** (retryable) unless a switch is set (`FIDELIA_SSO_MONEY_FAIL_CLOSED=0` / `SSO_MONEY_FAIL_CLOSED=False`, default closed); scolaris has no switch and its client returns False for "unreachable", so the guard answers **403 `session_ended`**: the user cannot tell a temporary outage from being signed out. When the session really ended, fidelia answers 401 `sso_session_ended`, scolaris 403 `session_ended` |
| Erasure retry queue (tell auth a person was erased, retry later) | fidelia `services/auth_erase.py` (93 lines), supermarket `accounts/erasures.py` (69) | 160 lines | Same backoff (2^n minutes, capped at 6 h), max age, outcome counts; different storage (SQLAlchemy / Django ORM) and identity (sealed phone / auth user id) |
| Domain error classes and handlers | scolaris `app/errors.py`, auth `app/errors.py` | ~55 lines each | Identical in shape; auth also counts denials as security events |
| Fail-closed configuration checks | auth `app/config.py`, scolaris `app/config.py` (fidelia has its own in `edge.py`) | ~40 lines each | Same idea (weak keys, short secrets, dev defaults); different field names |
| App wiring: headers, observability, error handlers, health | auth `main.py`, scolaris `main.py` | ~10 lines each | Order and arguments must be right every time |

**Not duplicated (stay in the products):** Wave payments (only fidelia integrates it), tontine, loyalty, report cards, receipts, listings, anything with the product's own tables or rules.

**How products install the kit today:** each Dockerfile does `COPY --from=kit . /kit` and `pip install "/kit[extras]"` from a sibling checkout (`additional_contexts: kit: ../platform/kit`), with a comment "pin by git tag once the kit has a remote". The kit has **no release tags**, so nothing pins a version; GitHub CI of a product cannot install it (private repo, needs a read token); fidelia's Render build uses a plain Dockerfile without the kit and must keep working.

## Goals

- One library, `regisse_kit`, with modules chosen per product through extras (`[sso]`, `[fastapi]`, `[django]`, `[observability]`, `[authclient]`...). Not several packages.
- Each duplicate above is replaced by ONE implementation in the kit, with its tests, and deleted from the products (a product keeps at most a few lines of glue: its settings and its tables).
- The failure rule for calls to the auth service is written once, in one place, with a test that proves it.
- A new product can be started from a documented starter that wires the kit's pieces together.
- Versioned releases: products pin an exact kit version; upgrades are deliberate.

## Non-goals

- Moving product logic (Wave, tontine, grades, receipts, listings) or any table into the kit. The kit owns no tables (platform rule).
- Rewriting supermarket to async. The kit supports sync and async callers.
- A plugin system, a public package, publishing to PyPI.
- Moving flariane (live) in this first wave.

## Anti-goals (this would be a failure even if it technically works)

- A kit so general that product code becomes harder to read than the copy it replaced.
- Breaking a product's build outside the platform (fidelia on Render without the kit).
- Shared code that logs a token, a phone number or a service key.
- One product's upgrade of the kit forcing the others to move at the same time.

## Constraints

- Kit rules (skill `regisse-platform`): framework-neutral core with thin adapters; extract from the most mature copy and move its tests with it; adopt one module in one product at a time, each behind a passing test; semver; products pin exact versions; a breaking change is a major version.
- Python 3.11+ for the kit; products run 3.11 (fidelia), 3.12 (auth, scolaris), 3.13 (supermarket).
- Both call styles: fidelia and scolaris are async (FastAPI), supermarket is sync (Django on gunicorn WSGI, 3 workers: a blocking call to auth holds a worker).
- Product CI cannot install the kit until it has a distribution path (see "Distribution").

## Approaches considered

- **A. One module at a time, from the most mature copy, one product at a time. (chosen, with a small C at the end)** Slower, each step small, reviewable and reversible; fixes the failure rule early, which is the riskiest piece.
- **B. One big "kit 0.2" with everything, then migrate the three products in a sweep.** Faster on paper; a bug in the shared client lands in three products at once and one review covers thousands of lines. Rejected.
- **C. An app-factory layer first.** The most direct way to cheaper new products, but it abstracts before the duplicates are merged, so it would be built on unproven pieces. Done last, only from pieces A has proven.

The owner's decision: **one library of modules for all products** (approach A's structure).

## Design

### Modules, in order of extraction

| # | Module (extra) | What it holds | Replaces |
|---|---|---|---|
| M1 | `regisse_kit.authclient` (`[authclient]`, needs httpx) | Operations against the auth service: `session_active(token or sid)`, `enrol_staff`, `remove_staff`, `erase(phone or user_id)`, `display_name`, and for the guard below. A shared core decides endpoints, payloads and how to read answers; `AuthClient` (sync) and `AsyncAuthClient` are thin wrappers. Config is passed in (`AuthClientConfig(url, service_key, timeouts)`), so each product keeps its own settings style. `regisse_kit.testing.FakeAuth` is a fake auth service for products' tests. | the 3 copies |
| M1b | `regisse_kit.guards` | `require_fresh_and_alive(principal, max_age, amr, client)`: the token proves a fresh factor (existing `Principal.require_step_up`) AND the session is alive at auth; fails closed. Thin adapters raise the product's own error (FastAPI `HTTPException`/domain error, DRF `PermissionDenied`). | the 4 guards |
| M2 | `regisse_kit.erasure` | The policy only: `delay(attempts)`, `max_age()`, outcome counters, and `process(store, call, now)` where `store` is a small protocol the product implements over its own table (`due`, `done`, `reschedule`, `give_up`, `purge`). | the 2 outboxes |
| M3 | `regisse_kit.errors` (`[fastapi]`) | `DomainError` family, handlers (validation errors never echo the input; denials counted as security events). A DRF twin only if supermarket's `common/errors.py` proves identical in intent. | scolaris and auth copies |
| M4 | `regisse_kit.config` | Pure checks returning a list of problems (key is 32 random bytes, keys differ, secret has a minimum length, https URL, no dev default); products' validators call them and raise their own error. | auth and scolaris validators |
| M5 | `regisse_kit.fastapi.create_app` and the starter in `platform/template/` | One call installing security headers, observability, error handlers and health with the right order; a working starter product using the kit (auth verification, config checks, guarded route, tests, Dockerfile, compose). Built only from M1-M4 after they are proven. | the wiring, the "copy a sibling" habit |

### Failure rule (the consistent rule)

| Kind of call | If auth is unreachable | Why |
|---|---|---|
| Decides money or access (`session_active` behind step-up, any guard) | **Fail closed, and say so distinctly.** `session_active` has THREE answers: alive, ended, unknown. Unknown (auth unreachable) -> **503 `sso_unavailable`** (retryable, "try again"); ended -> **401 `sso_session_ended`** ("sign in again") | A refused withdrawal is a retry; an allowed one with a dead session is a loss; and the user must know which of the two happened (scolaris today cannot tell them) |
| Display-only (`display_name`) | Best effort: empty value, logged without personal data | Nobody is harmed by a missing name |
| Erasure notice (`erase`) | Report "retry later" (False); the product queues it (M2) | The local deletion stands either way |
| Enrol / remove staff | Raise a clear "auth unavailable" error to the caller; remove is best effort and logged | The admin can retry |

The only override is an explicit **`fail_open`** argument a product passes from its own setting, off by default, logged on every use. Fidelia (`FIDELIA_SSO_MONEY_FAIL_CLOSED`) and supermarket (`SSO_MONEY_FAIL_CLOSED`) have this switch today, default closed; scolaris would gain the same capability, also off. The error codes become the same in all products (503 `sso_unavailable`, 401 `sso_session_ended`), which changes scolaris's answer from 403 `session_ended` (its Flutter app must handle the two codes).

### Distribution and versioning (my calls, see list below)

- The kit stays in the platform repo (`platform/kit`); a release is a git tag `kit-vX.Y.Z` plus `regisse_kit.__version__`.
- Docker builds on the platform keep the sibling-path context for development; CI and any build outside the platform install `regisse-kit[extras] @ git+https://github.com/<owner>/regisse-platform@kit-vX.Y.Z#subdirectory=kit` with a read-only token (`PLATFORM_READ_TOKEN`, already used by supermarket's CI).
- Each product has a test asserting a minimum kit version, so a stale checkout fails loudly, and pins the exact version it was tested with.
- Minor versions add modules; breaking changes are major; products upgrade on their own branches.

### Adoption, per module and per product

1. In the kit: write the module from the most mature copy, with its tests (including the failure-rule tests and `FakeAuth`); kit CI green; tag a release.
2. In ONE product, on a branch `platform/kit-<module>`: replace the local code by the kit's, delete the copy, move or delete the product tests that only tested the copy, keep the product's behaviour tests. Product suite green, plus lint and type checks.
3. Merge that product; then the next. Order: **scolaris** (newest, smallest), **supermarket**, **fidelia** (largest, async and sync both covered by then). auth itself adopts M3 and M4 last. flariane waits for its own plan.

### Measures of success

- The three auth-client files shrink to a handful of glue lines each (or disappear); the two erasure files shrink to the store class.
- One test file in the kit pins the failure rule; no product has its own variant.
- A starter product passes its own tests and `check --deploy`-style checks, and runs behind Caddy using only kit pieces, in under an hour of work.
- No product needs another product's checkout to build in CI.

## Risks

- A shared bug reaches every adopter: mitigated by one product at a time, exact pins, and the kit's own contract tests against `FakeAuth`.
- The sync/async split doubles wrappers: mitigated by a sans-IO core (the wrappers only move bytes).
- Fidelia's Render image has no kit: the product keeps its SSO code optional (`try: import regisse_kit`); a kit-based path must degrade the same way.
- More kit means more reliance on kit availability in CI: needs `PLATFORM_READ_TOKEN` in every product repo that installs it.

## Left to the builder

Exact class and function names; whether `guards` is a module or part of `authclient`; the store protocol's method signatures; how `FakeAuth` is run (in-process transport vs. a tiny ASGI app); the structure of the starter beyond what M5 lists.

## My calls (the owner can overrule any of them)

1. **Order:** M1+M1b, M2, then M3+M4, then M5 (least risk last).
2. **Distribution:** kit stays in the platform repo with tags `kit-vX.Y.Z` (not a separate repo, not PyPI).
3. **Failure rule:** closed for money and access decisions, with distinct answers for "auth unreachable" (503 `sso_unavailable`) and "session ended" (401 `sso_session_ended`); `fail_open` only as an explicit, logged, per-product argument, off by default.
4. **First wave of products:** scolaris, supermarket, fidelia; auth for M3/M4. flariane later.
5. **Erase API:** one `erase(phone=..., user_id=...)` that sends exactly one of them (the auth service accepts either).
6. **Sync support:** a real sync client, not `asyncio.run` around the async one (it would break inside supermarket's workers).

## Decisions by the owner

1. **Decided (2026-11-23): keep `fail_open`, off by default.** The kit offers it as an explicit argument a product passes from its own setting; it is off unless the owner sets it, and every use is logged. Fidelia and supermarket keep their existing switches (`FIDELIA_SSO_MONEY_FAIL_CLOSED`, `SSO_MONEY_FAIL_CLOSED`) wired to it with unchanged defaults; scolaris gains the same capability, also off.
2. **Open: is flariane (live) out of the first wave?** Proposed: yes (it keeps its own copy until it has its own plan, staging rehearsal and rollback).
