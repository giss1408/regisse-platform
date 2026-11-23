# Kit auth client and guards: Implementation Plan (plan 1 of 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One auth-service client (sync and async) and one "fresh proof + live session" guard in `regisse_kit`, replacing the three copies in scolaris, supermarket and fidelia, with one failure rule.

**Architecture:** A sans-IO core in `regisse_kit.authclient` decides endpoints, payloads and how answers are read; `AuthClient` (sync) and `AsyncAuthClient` are thin httpx wrappers around it. `regisse_kit.guards` combines the existing `Principal.require_step_up` with a live session check. `regisse_kit.testing.FakeAuth` is an httpx `MockTransport` fake of the auth service that the kit's and the products' tests share. Each product keeps a few lines of glue (its settings, its error classes).

**Tech Stack:** Python 3.11+, httpx, pytest (+ pytest-asyncio in the kit, pytest-django in supermarket).

**Spec:** `docs/superpowers/specs/2026-11-23-kit-modules-design.md` (modules M1 and M1b, distribution and versioning, adoption order). Plans 2 to 4 (erasure policy M2; errors and config M3+M4; app factory and starter M5) are written after this plan lands: they reuse `FakeAuth` and the conventions set here.

## Global Constraints

- Kit rules: framework-neutral core with thin adapters; extract from the most mature copy and move its tests with it; adopt one module in one product at a time, each behind a passing test; semver; products pin exact versions; a breaking change is a major version.
- The kit owns no tables. Python 3.11+ for the kit; products run 3.11 (fidelia), 3.12 (auth, scolaris), 3.13 (supermarket).
- Failure rule (the same everywhere): a decision about money or access **fails closed**. `session` has three answers: `ALIVE`, `ENDED`, `UNKNOWN`. `UNKNOWN` (auth unreachable or answering nonsense) -> **503 `sso_unavailable`** (retryable); `ENDED` -> **401 `sso_session_ended`**; stale fresh-proof -> **403 `step_up_required`**. Display-only lookups are best effort (empty value). Erasure reports "retry later" (`False`).
- The only override is an explicit `fail_open` argument a product passes from its own setting: **off by default, logged on every use** (owner decision 2026-11-23). Fidelia keeps `FIDELIA_SSO_MONEY_FAIL_CLOSED` and supermarket `SSO_MONEY_FAIL_CLOSED`, defaults unchanged.
- One `erase(phone=..., user_id=...)` sends exactly one of them (the auth service accepts either).
- The sync client is a real sync client (no `asyncio.run` around the async one).
- Nothing logs a token, a session id, a phone number or a service key.
- Releases: git tag `kit-vX.Y.Z` in the platform repo plus `regisse_kit.__version__`; each product asserts a minimum kit version in a test and pins the exact tag in CI.
- flariane is out of this plan. Adoption order: scolaris, then supermarket, then fidelia. Work on a branch in each repo (`platform/kit-authclient`), commit locally, never push or merge without being asked.

## Review Focus

Inputs and conditions the spec implies but the happy-path tests would not exercise (each has its test in the task named):

1. Auth answers 200 with a body that is not JSON, or JSON without `active`: must be `UNKNOWN`, never `ALIVE` (Task 2).
2. The service key is wrong or rotated, so auth answers 401/403 to every call: `UNKNOWN` plus one warning that names the status only; money actions then answer 503, never "session ended" (Task 3).
3. Auth is slow or times out (`httpx.ReadTimeout`, `ConnectError`): `UNKNOWN`, never an exception to the caller, for sync and async alike (Task 3).
4. Secrets in logs: token, sid, phone and service key never appear in any log line, success or failure (Task 3).
5. `session()` called with neither or both of `token` and `sid`, and a client with an empty URL or key: the first is a `ValueError` (programming error), the second answers `UNKNOWN` and `erase` answers `None` (Task 3).

---

### Task 1: Versioning and release script

**Files:**
- Modify: `kit/src/regisse_kit/__init__.py` (`__version__ = "0.2.0"`, add `require_version`)
- Create: `kit/tests/test_version.py`, `infra/scripts/release-kit.sh`
- Modify: `kit/README.md` (one "Releasing" paragraph)

**Interfaces:**
- Produces: `regisse_kit.require_version(minimum: str) -> None` (raises `RuntimeError("regisse_kit X is older than the required Y")`; compares dotted numeric versions).

- [ ] **Step 1: Failing test** in `kit/tests/test_version.py`: `test_require_version_accepts_current_and_older` (`require_version("0.1.0")` and `require_version(regisse_kit.__version__)` pass), `test_require_version_refuses_newer` (`require_version("99.0.0")` raises `RuntimeError` mentioning both versions), `test_version_is_semver` (matches `^\d+\.\d+\.\d+$`).
- [ ] **Step 2:** `cd kit && python -m pytest tests/test_version.py -q` -> FAIL (`require_version` missing).
- [ ] **Step 3: Implement** `require_version` in `__init__.py`; `infra/scripts/release-kit.sh <X.Y.Z>`: refuses a dirty tree, refuses when `__version__` differs from the argument, runs the kit tests, then creates the annotated tag `kit-v<X.Y.Z>` (never pushes; prints the push command).
- [ ] **Step 4:** the kit suite passes (`cd kit && python -m pytest -q`); `bash -n infra/scripts/release-kit.sh`.
- [ ] **Step 5: Commit** (`kit: version 0.2.0, require_version, release script`).

### Task 2: Auth client core (sans-IO)

**Files:**
- Create: `kit/src/regisse_kit/authclient/__init__.py` (re-exports), `kit/src/regisse_kit/authclient/_core.py`
- Test: `kit/tests/authclient/test_core.py`
- Modify: `kit/pyproject.toml` (extra `authclient = ["httpx>=0.27"]`; add `httpx` to `dev` if missing)

**Interfaces:**
- Produces (all in `regisse_kit.authclient`):
  - `class Alive(enum.Enum)`: `ALIVE`, `ENDED`, `UNKNOWN`.
  - `@dataclass(frozen=True) class AuthClientConfig(url: str, service_key: str, check_timeout: float = 3, call_timeout: float = 5, enrol_timeout: float = 10)` with `configured` property (both set) and `base` (url without trailing `/`).
  - `class AuthUnavailable(Exception)`; `class AuthRefused(Exception)` with `.code: str`, `.status: int`.
  - `@dataclass(frozen=True) class Call(method: str, path: str, json: dict | None, timeout: float)`.
  - Builders: `session_call(cfg, *, token=None, sid=None) -> Call` (ValueError unless exactly one), `enrol_call(cfg, *, phone, display_name, role, allow_existing=False)`, `remove_call(cfg, user_id)`, `erase_call(cfg, *, phone=None, user_id=None)` (ValueError unless exactly one), `display_name_call(cfg, user_id)`.
  - Readers: `read_session(status, body) -> Alive`, `read_enrol(status, body) -> str` (user id; raises `AuthRefused` on 4xx with `body["detail"]` as code, `AuthUnavailable` on 5xx or nonsense), `read_remove(status) -> bool`, `read_erase(status, body) -> bool`, `read_display_name(status, body) -> str` (at most 150 characters).
  - `service_headers(cfg) -> dict[str, str]` (`{"X-Service-Key": ...}`).

- [ ] **Step 1: Failing tests** in `test_core.py` with the platform's exact values: `session_call(token="t")` is `POST /v1/introspect` with json `{"token": "t"}` and timeout 3; `session_call(sid="s")` is `POST /v1/sessions/check` with `{"sid": "s"}`; `session_call()` and `session_call(token="t", sid="s")` raise `ValueError`; `enrol_call` is `POST /v1/service/staff` with keys `phone, display_name, role, allow_existing`; `remove_call` is `DELETE /v1/service/staff/<id>`; `erase_call(phone="0701020304")` is `POST /v1/service/erase` with `{"phone": ...}`, with `user_id` it sends `{"user_id": ...}` as a string, with both or neither `ValueError`; `display_name_call` is `GET /v1/service/users/<id>`. `read_session`: `(200, {"active": True})` -> `ALIVE`; `(200, {"active": False})` -> `ENDED`; `(200, {})`, `(200, "<html>")`, `(200, None)`, `(401, {...})`, `(403, ...)`, `(404, ...)`, `(500, ...)` -> `UNKNOWN`. `read_enrol(201, {"user_id": "u1"}) == "u1"`; `(409, {"detail": "phone_taken"})` raises `AuthRefused` with `code == "phone_taken"`; `(500, ...)` and `(201, {})` raise `AuthUnavailable`. `read_display_name(200, {"display_name": "A" * 400})` has length 150; `{"display_name": None}` gives `""`.
- [ ] **Step 2:** `cd kit && python -m pytest tests/authclient/test_core.py -q` -> FAIL (module missing).
- [ ] **Step 3: Implement** the core in `_core.py` as plain functions and dataclasses (no httpx import in this file); `__init__.py` re-exports the names above.
- [ ] **Step 4:** tests pass.
- [ ] **Step 5: Commit** (`kit: authclient core (sans-IO)`).

### Task 3: Sync and async clients

**Files:**
- Create: `kit/src/regisse_kit/authclient/client.py`
- Modify: `kit/src/regisse_kit/authclient/__init__.py` (export `AuthClient`, `AsyncAuthClient`)
- Test: `kit/tests/authclient/test_client.py`

**Interfaces:**
- Consumes: Task 2's `AuthClientConfig`, `Call`, builders, readers, `Alive`, `service_headers`.
- Produces:
  - `AuthClient(config: AuthClientConfig, *, transport: httpx.BaseTransport | None = None)` and `AsyncAuthClient(config, *, transport: httpx.AsyncBaseTransport | None = None)`, same methods (async ones are `async def`):
    - `session(*, token: str | None = None, sid: str | None = None) -> Alive`: never raises except `ValueError` for bad arguments; not configured, transport error, timeout, any non-200 or unreadable body -> `UNKNOWN`.
    - `enrol_staff(*, phone: str, display_name: str, role: str, allow_existing: bool = False) -> str`: raises `AuthUnavailable` (not configured, transport error, 5xx) or `AuthRefused`.
    - `remove_staff(user_id: str) -> bool`: best effort, never raises.
    - `erase(*, phone: str | None = None, user_id: str | None = None) -> bool | None`: `None` not configured, `True` auth answered, `False` retry later (never raises).
    - `display_name(user_id: str) -> str`: `""` on any failure.
  - Logger `regisse_kit.authclient`: operation name and HTTP status only.

- [ ] **Step 1: Failing tests** in `test_client.py`, one parametrized suite run against both clients (sync wrapper helper that runs the async one with `asyncio.run` only inside the test): `session` returns `ALIVE`/`ENDED` for 200 `{"active": true/false}`; Review Focus 1 (200 with an HTML body, and 200 `{}` -> `UNKNOWN`); Review Focus 2 (401 and 403 -> `UNKNOWN`, exactly one `WARNING` record containing `status 401` and not the key); Review Focus 3 (transport raising `httpx.ConnectError` and `httpx.ReadTimeout` -> `UNKNOWN`, `erase` -> `False`, `remove_staff` -> `False`, `display_name` -> `""`, `enrol_staff` raises `AuthUnavailable`); Review Focus 4 (`caplog` over every case above: none of the token, sid, phone, service key strings appear in any record text or args); Review Focus 5 (neither/both of `token` and `sid` raise `ValueError`; `AuthClientConfig(url="", service_key="")` gives `session` `UNKNOWN`, `erase` `None`, `enrol_staff` `AuthUnavailable`); the request carries header `X-Service-Key` and the endpoint of Task 2; `enrol_staff` 409 `phone_taken` raises `AuthRefused` with that code; `erase(phone=...)` sends exactly `{"phone": ...}`.
- [ ] **Step 2:** `cd kit && python -m pytest tests/authclient/test_client.py -q` -> FAIL.
- [ ] **Step 3: Implement** the two classes in `client.py`: build the `httpx.Client`/`AsyncClient` per call from the `Call` (timeout from the call, `base_url=config.base`, the given `transport`), read the answer with the Task 2 readers, catch `httpx.HTTPError` and `ValueError` (bad JSON) as unavailable; the sync and async methods share all decisions through the core.
- [ ] **Step 4:** tests pass; the whole kit suite still passes.
- [ ] **Step 5: Commit** (`kit: AuthClient and AsyncAuthClient`).

### Task 4: FakeAuth for tests

**Files:**
- Create: `kit/src/regisse_kit/testing/__init__.py`, `kit/src/regisse_kit/testing/fake_auth.py`
- Test: `kit/tests/authclient/test_fake_auth.py`

**Interfaces:**
- Consumes: Task 3's clients.
- Produces: `class FakeAuth(service_key: str = "svc-key")` with `.transport` (an `httpx.MockTransport`, usable by both clients), `.config(url: str = "http://auth.test") -> AuthClientConfig`, `.add_session(*, token: str | None = None, sid: str | None = None, active: bool = True)`, attribute `.down: bool` (every call raises `httpx.ConnectError`), `.rejects_key: bool` (every call answers 401), `.staff: dict[str, dict]`, `.erased: list[dict]`, `.calls: list[tuple[str, str]]` (method, path). It answers the five endpoints of Task 2 and 401 when the `X-Service-Key` header is wrong.

- [ ] **Step 1: Failing tests:** the sync and async clients against `FakeAuth` end to end: an added active session is `ALIVE`, an inactive one `ENDED`, an unknown token `ENDED`; `down = True` gives `UNKNOWN`; `rejects_key = True` gives `UNKNOWN`; `enrol_staff` records the member and a second enrol of the same phone raises `AuthRefused("phone_taken")`; `erase(user_id=...)` appends to `.erased`.
- [ ] **Step 2:** run the file -> FAIL (module missing).
- [ ] **Step 3: Implement** `FakeAuth` with a single `httpx.MockTransport` handler routing on method and path.
- [ ] **Step 4:** tests pass.
- [ ] **Step 5: Commit** (`kit: testing.FakeAuth`).

### Task 5: Guards

**Files:**
- Create: `kit/src/regisse_kit/guards.py`
- Test: `kit/tests/test_guards.py`

**Interfaces:**
- Consumes: `Principal` (`regisse_kit.sso`; fields `sid`, `amr`, `auth_time`), `Alive`, `AuthClient`, `AsyncAuthClient`.
- Produces: `class GuardError(Exception)` with `.code: str`, `.status: int` (`step_up_required` 403, `sso_session_ended` 401, `sso_unavailable` 503); `require_fresh_and_alive(principal: Principal, client: AuthClient, *, max_age_seconds: int, amr: str, token: str | None = None, fail_open: bool = False) -> None` and `async def require_fresh_and_alive_async(principal, client: AsyncAuthClient, *, max_age_seconds, amr, token=None, fail_open=False) -> None`. The session is checked by `token` when given (online introspection of the token, what fidelia and supermarket do) and by `principal.sid` otherwise (scolaris).

- [ ] **Step 1: Failing tests** with `FakeAuth` and a `Principal` built with `auth_time=now`: fresh + alive passes; `amr` missing or `auth_time` older than `max_age_seconds` raises `GuardError("step_up_required", 403)` and makes no call to auth; ended session raises `GuardError("sso_session_ended", 401)`; `FakeAuth.down` raises `GuardError("sso_unavailable", 503)`; the same with `fail_open=True` passes and logs one WARNING (`fail_open used`) with no personal data; `rejects_key` behaves as down; `token=` uses `/v1/introspect`, otherwise `/v1/sessions/check` (assert on `FakeAuth.calls`); sync and async variants behave identically.
- [ ] **Step 2:** run -> FAIL.
- [ ] **Step 3: Implement** `guards.py` (the async variant mirrors the sync one; the decision table lives in one private function both call).
- [ ] **Step 4:** tests pass.
- [ ] **Step 5: Commit** (`kit: guards.require_fresh_and_alive`).

### Task 6: Kit docs, CI and the 0.2.0 tag

**Files:**
- Modify: `kit/README.md` (module list with extras and the failure-rule table), `.github/workflows/ci.yml` (kit job already installs `kit[dev]`: add a step running `python -c "import regisse_kit.authclient, regisse_kit.guards, regisse_kit.testing"` after `pip install ./kit[authclient]` alone, to prove the extra is self-sufficient)
- Modify: `next_steps.md` (a new entry for kit 0.2.0, under the NEXT FREE step number: other sessions write steps there too, so read the file's last step first and rebase before committing)

- [ ] **Step 1:** write the README section and the CI step; add the `next_steps.md` entry (what exists, how to adopt, that the tag is local until pushed).
- [ ] **Step 2:** `cd kit && python -m pytest -q` and, in a fresh venv, `pip install ./kit[authclient]` then the import line above; both pass.
- [ ] **Step 3:** `infra/scripts/release-kit.sh 0.2.0` creates the local tag `kit-v0.2.0`.
- [ ] **Step 4: Commit** (`kit 0.2.0: authclient, guards, testing.FakeAuth`). Pushing the branch and the tag is the owner's call; products' CI pins `kit-v0.2.0` only once it is pushed.

### Task 7: Adopt in scolaris

**Files (repo `scolaris`, branch `platform/kit-authclient`):**
- Modify: `backend/app/services/auth_client.py` (becomes glue: `def client() -> AsyncAuthClient` built from `get_settings().auth_url/service_key`; `enrol_staff`, `remove_staff`, `session_active` removed), `backend/app/deps.py` (both `require_recent_password` bodies call `require_fresh_and_alive_async(self.principal, client(), max_age_seconds=get_settings().step_up_seconds, amr="pwd")` and map `GuardError` to `Forbidden("step_up_required")`, `Unauthorized("sso_session_ended")`, `Unavailable("sso_unavailable")`), the router that enrols staff (call `client().enrol_staff(...)`, map `AuthRefused("phone_taken")` to `Conflict("phone_taken")`, other `AuthRefused` to `BadRequest("auth_refused")`, `AuthUnavailable` to `Unavailable`), `backend/Dockerfile` (extras `sso,fastapi,observability,authclient`), `.github/workflows/*.yml` (platform checkout `ref: kit-v0.2.0`), `app/lib/core/errors.dart` (`needsStepUp` also true for `sso_session_ended`; French messages: `sso_session_ended` -> "Votre session a pris fin. Reconnectez-vous.", `sso_unavailable` -> "Service momentanément indisponible. Réessayez dans un instant.", and `sso_unavailable` must NOT trigger the password re-entry)
- Modify tests: those that stub `auth_client.session_active` use `FakeAuth` through `client()` (monkeypatch `app.services.auth_client.client`); the assertions on `session_ended` / 403 become `sso_session_ended` / 401; add `test_money_action_when_auth_is_down_answers_503_sso_unavailable`
- Create: `backend/tests/test_kit_version.py` (`regisse_kit.require_version("0.2.0")`)

**Interfaces:**
- Consumes: kit 0.2.0 (`AsyncAuthClient`, `AuthClientConfig`, `FakeAuth`, `require_fresh_and_alive_async`, `GuardError`, `AuthRefused`, `AuthUnavailable`).

- [ ] **Step 1:** create the branch; write the new tests first (503 when `FakeAuth.down`; 401 `sso_session_ended` when the session is inactive; enrolment mapping) and watch them fail against the current code.
- [ ] **Step 2:** replace the client and the two guards as listed; delete what the kit now owns.
- [ ] **Step 3:** backend suite green (`cd scolaris/backend && python -m pytest -q`, Postgres on port 5440 as its Makefile says); ruff clean if configured.
- [ ] **Step 4:** Flutter: add the two cases to the existing errors test, then `cd scolaris/app && flutter analyze && flutter test`; both pass.
- [ ] **Step 5:** `tests/e2e_scolaris.sh` in the platform repo still passes against the rebuilt image (needs the local stack restarted: ask the owner before running it).
- [ ] **Step 6: Commit** (`scolaris: use regisse_kit.authclient and guards`).

### Task 8: Adopt in supermarket

**Files (repo `supermarket-app`, branch `platform/kit-authclient`):**
- Modify: `backend/accounts/sso.py` (keep the public names `session_alive(token) -> bool | None`, `sid_alive(sid) -> bool | None`, `display_name(uuid) -> str`, `erase_identity(uuid) -> bool | None`, `enrol_staff(phone, name, role) -> str` raising `EnrolError`, `remove_staff(uuid) -> bool`, `login_at_auth` as thin shims over one module-level `AuthClient` built from `settings.SSO_AUTH_URL` and `settings.SSO_SERVICE_KEY`; `login_at_auth` stays as it is, it is supermarket-only; when the kit is not installed the shims keep today's "not configured" answers), `backend/payments/serializers.py::_sso_step_up` (call `require_fresh_and_alive(principal, sso.client(), max_age_seconds=300, amr="pwd", token=principal.token, fail_open=not settings.SSO_MONEY_FAIL_CLOSED)`; map `GuardError` to the existing `StepUpRequiredError`, `SessionEndedError`, `SsoUnavailableError`), `backend/Dockerfile.platform` (extras `sso,django,authclient`), `.github/workflows/ci.yml` (platform checkout `ref: kit-v0.2.0`)
- Modify tests: `tests/accounts/test_sso_client.py` keeps only the glue behaviour (settings mapping, `EnrolError` codes, the shims' `None`/`False`/`""` answers); the full client behaviour is now the kit's; stubs of `accounts.sso.session_alive` stay valid because the names are kept
- Create: `backend/tests/test_kit_version.py` (skipped when the kit is absent)

**Interfaces:**
- Consumes: kit 0.2.0 (`AuthClient`, `AuthClientConfig`, `FakeAuth`, `require_fresh_and_alive`, `GuardError`, `AuthRefused`, `AuthUnavailable`).

- [ ] **Step 1:** branch from `main`; write `test_money_write_when_auth_is_down_answers_503_unless_fail_open_is_set` against `FakeAuth.down` (default 503 `sso_unavailable`; with `SSO_MONEY_FAIL_CLOSED=False` the write goes through) and watch it fail where it does not already pass.
- [ ] **Step 2:** replace the bodies by the shims and the guard as listed.
- [ ] **Step 3:** full CI sequence as run before: `ruff check .`, `ruff format --check .`, `mypy .`, `pytest --cov`, accounts coverage gate >= 85 (with the kit installed from the sibling path), and again without the kit installed (non-SSO tests pass).
- [ ] **Step 4: Commit** (`supermarket: use regisse_kit.authclient and guards`).

### Task 9: Adopt in fidelia

**Files (repo `fidelia/fidelia-BE`, branch `platform/kit-authclient` from `main`):**
- Modify: `backend-api/app/core/sso.py` (`session_alive(token) -> bool | None` and `erase_identity(phone_e164) -> bool | None` stay as shims over one `AsyncAuthClient` built from `FIDELIA_SSO_AUTH_URL` and `FIDELIA_SSO_SERVICE_KEY`; import guarded by `try: from regisse_kit.authclient import ...` so Render's image without the kit still imports the module), `backend-api/app/core/security.py::require_step_up` (the checker calls `require_fresh_and_alive_async(user["principal"], client, max_age_seconds=max_age_seconds, amr="totp" if user["role"] == "admin" else "pwd", token=user["token"], fail_open=os.getenv("FIDELIA_SSO_MONEY_FAIL_CLOSED", "1") == "0")` and maps `GuardError` to `HTTPException` with the same status and detail codes as today: 403 `step_up_required`, 401 `sso_session_ended`, 503 `sso_unavailable`), `backend-api/Dockerfile.platform` (extras `sso,authclient`)
- Modify tests: stubs of `sso.session_alive` stay valid; add `test_step_up_route_answers_503_when_auth_is_down` using `FakeAuth`
- Create: `backend-api/tests/test_kit_version.py`

**Interfaces:**
- Consumes: kit 0.2.0 (`AsyncAuthClient`, `AuthClientConfig`, `FakeAuth`, `require_fresh_and_alive_async`, `GuardError`).

- [ ] **Step 1:** branch from `main`; write the 503 test first and the "module imports without the kit" test (`monkeypatch.setitem(sys.modules, "regisse_kit", None)` then import `app.core.sso`).
- [ ] **Step 2:** replace the bodies by the shims and the guard as listed.
- [ ] **Step 3:** run the targeted suites in the python 3.11 container with the locked dependencies (`tests/test_sso.py`, `tests/test_observability.py`, the export and wallet tests that use `step_up`), then the full suite in the background (about 25 minutes); both pass.
- [ ] **Step 4: Commit** (`fidelia: use regisse_kit.authclient and guards`).

### Task 10: Close out

**Files:**
- Modify: platform `next_steps.md` (a new entry under the next free step number: adoption results, with test counts and the lines removed per product), the design doc (status line: phase 1 done; plans 2 to 4 pending)

- [ ] **Step 1:** count the lines removed per product (`git diff --stat main` in each repo) and write them in the `next_steps.md` entry with the three suites' results.
- [ ] **Step 2:** confirm the success measures of the spec for this phase: the three client files are glue only, one kit test file pins the failure rule (`test_guards.py`), no product has its own variant.
- [ ] **Step 3: Commit** (`docs: kit authclient adoption results`). Then write plan 2 (erasure policy M2).
