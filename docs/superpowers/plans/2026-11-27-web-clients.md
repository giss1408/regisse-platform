# Scolaris and Supermarket Web Versions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every function of the Scolaris and supermarket Flutter apps works in a browser on the local platform, with the same accounts and data.

**Architecture:** The same Flutter code gets a web target; phone-only parts are chosen per platform with Dart conditional imports. Each product gets a `<product>-site` container with the static build, and the shared Caddy serves app, API and sign-in under one address.

**Tech Stack:** Flutter 3.24.2 / Dart 3.5.2, Riverpod, go_router, dio, drift 2.23.1 (SQLite WebAssembly), `package:web` 1.1.1, Caddy 2.8, Docker Compose, puppeteer-core with system Chrome.

**Spec:** `platform/docs/superpowers/specs/2026-11-27-web-clients-design.md` (read it with this plan).

All paths below are relative to `/Users/regis/Development/com_regisse`.

## Global Constraints

- Branch `platform/web-clients` in `platform` (exists), `scolaris` (create from `platform/observability-hardening`) and `supermarket-app` (create from `main`). Check `git branch --show-current` before editing. Local commits only: no push, no merge. Every commit ends with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Parity rule: each mobile function is provided 1:1 where a browser can do it, otherwise a common-sense substitute that says what to do. Prefer the simple solution.
- Android and iOS behave as before (the one exception, Task 4 Step 5, is a bug fix). Existing tests and `flutter analyze` stay green; both Android debug builds succeed.
- Flutter stays 3.24.2. Web build flags: `--release --csp --no-web-resources-cdn --web-renderer canvaskit`. Hash (`#`) addresses: never call `usePathUrlStrategy`.
- No request to another company's server from the web apps. Fonts and CanvasKit come from the site container.
- Local addresses: `http://scolaris.localhost:8080`, `http://supermarket.localhost:8080` (`HTTP_PORT=8080`, `DOMAIN=localhost`). No DNS, HTTPS or public hosting.
- Body limit 6 MB on both web hosts. Centred column at most 720 px, web only.
- Web build addresses: Scolaris `API_BASE_URL=/api`, `AUTH_BASE_URL=/auth`; supermarket `API_BASE_URL=/`, `AUTH_BASE_URL=/auth`.
- Sign-in routes allowed on a web host, exactly: `/auth/v1/{login,refresh,logout,register,activate,step-up,password/change,password/reset-request}`.
- Containers: non-root, read-only, `cap_drop: [ALL]`, `no-new-privileges`, health check, network `infra_net`, no published ports.
- Never commit secrets; `.env.platform` stays ignored. Do not run `down -v` or remove volumes. Do not touch flariane or fidelia containers or repos.
- Light tests (owner's preference): the tests written here, the existing suites, one browser journey per product.
- New user-visible text is French (supermarket: in `lib/l10n/app_fr.arb`).
- Before any container step: Docker Desktop is running (`docker info` answers) and `make up` in `platform/infra` has been run. If `make up` would recreate postgres (see `platform/next_steps.md` Step 36), run `platform/infra/scripts/make-pg-tls.sh` first.

## Review Focus

1. **Opening or reloading with no network** (Scolaris today deletes the saved sign-in in that case): the person stays signed in once the network is back. Task 4.
2. **Two supermarket tabs syncing the same offline list:** the server gets it once. Task 9.
3. **Reload or typed address on a sub-page:** there is a way back, and a bad id (`#/students/abc`) goes home instead of an error screen. Tasks 4 and 10.
4. **Browser that refuses storage** (private mode, blocked site data): the app opens on the sign-in page, never a blank screen. Task 3.
5. **A new release while people have the old one cached:** every file is revalidated, so a reload gets the new version. Task 6.

---

# Part A: Scolaris (usable on its own when finished)

### Task 1: Scolaris builds for the web

**Files:**
- Create: `scolaris/app/web/` (generated), `scolaris/app/env/web.json`, `scolaris/app/tool/build_web.sh`, `scolaris/app/lib/core/base_url.dart`, `scolaris/app/lib/core/net_error.dart`, `net_error_io.dart`, `net_error_web.dart`, `scolaris/app/assets/fonts/Roboto-{Regular,Medium,Bold}.ttf`
- Modify: `scolaris/app/lib/core/config.dart`, `lib/core/errors.dart:1,25`, `pubspec.yaml`
- Test: `scolaris/app/test/web_basics_test.dart`

**Interfaces (produces):**
- `String resolveBase(String configured, {Uri? page})`: a value starting with `/` becomes `page.origin` + value without a trailing slash (`page` defaults to `Uri.base`); anything else is returned unchanged.
- `bool isSocketError(Object? error)` exported by `net_error.dart` (`export 'net_error_io.dart' if (dart.library.js_interop) 'net_error_web.dart';`; the web one returns false).
- `Config.apiBase`, `Config.authBase` become `static String get`, wrapping the same `fromEnvironment` values and defaults in `resolveBase`.

- [ ] **Step 1:** `cd scolaris && git switch -c platform/web-clients platform/observability-hardening`
- [ ] **Step 2: Write the failing tests**

```dart
test('relative addresses are resolved against the page', () {
  final page = Uri.parse('http://scolaris.localhost:8080/#/classes');
  expect(resolveBase('/api', page: page), 'http://scolaris.localhost:8080/api');
  expect(resolveBase('/', page: page), 'http://scolaris.localhost:8080');
  expect(resolveBase('https://scolaris-api.regisse.com', page: page), 'https://scolaris-api.regisse.com');
  expect(resolveBase('', page: page), '');
});
test('a socket failure still reads as no connection', () {
  final e = DioException(requestOptions: RequestOptions(path: '/x'), error: const SocketException('x'));
  expect(userMessage(e), contains('connexion'));
});
```

- [ ] **Step 3:** `cd app && flutter test test/web_basics_test.dart` → FAIL (`resolveBase` undefined).
- [ ] **Step 4:** Implement the interfaces; remove `import 'dart:io'` from `errors.dart`.
- [ ] **Step 5:** `flutter create --platforms=web --project-name scolaris .`, then `git status` and revert everything it changed outside `web/` and `.metadata` (including any new `test/widget_test.dart`). Set name "Scolaris", French `lang`, theme colour `#0F766E` in `web/index.html` and `web/manifest.json`. Replace `web/favicon.png` and `web/icons/*` with the product icon: `flutter test tool/render_icons_test.dart` writes `build/icon-1024.png`; resize with `sips -z <n> <n>`.
- [ ] **Step 6:** Copy the three Roboto files from `$(dirname $(which flutter))/cache/artifacts/material_fonts/`, declare family `Roboto` (weights 400, 500, 700) in `pubspec.yaml` (stops the browser fetching it from Google).
- [ ] **Step 7:** `env/web.json` = `{"API_BASE_URL": "/api", "AUTH_BASE_URL": "/auth"}`; `tool/build_web.sh` (`set -euo pipefail`, `cd` to `app/`, `flutter pub get`, `flutter build web` with the Global Constraints flags and `--dart-define-from-file=env/web.json`).
- [ ] **Step 8:** `flutter analyze && flutter test && bash tool/build_web.sh && flutter build apk --debug --dart-define-from-file=env/staging.json` → no issues, all pass, `✓ Built build/web`, APK built.
- [ ] **Step 9:** `git add -A app && git commit -m "web: Scolaris builds for the browser"`

### Task 2: Logo type from the file's content

**Files:** Create `scolaris/app/lib/core/image_type.dart`; modify `lib/features/setup/logo_sheet.dart:24-25`; test `test/web_basics_test.dart`.

**Interfaces (produces):** `String imageContentType(Uint8List bytes)` → `image/png` when the first 8 bytes are `89 50 4E 47 0D 0A 1A 0A`, else `image/jpeg` (the server refuses anything else by content).

- [ ] **Step 1:** Add tests: the PNG signature → `image/png`; `[0xFF, 0xD8, 0xFF]` → `image/jpeg`; empty list → `image/jpeg`. Run → FAIL.
- [ ] **Step 2:** Implement and use it in `pickFromGallery` (drop the `f.path` test).
- [ ] **Step 3:** `flutter test` → PASS. Commit `fix: logo type is read from the file, not its name`.

### Task 3: Scolaris sign-in lasts as long as the tab

**Files:**
- Create: `scolaris/app/lib/core/tab_token_store.dart`, `token_store_factory.dart`, `token_store_io.dart`, `token_store_web.dart`; `test/tab_token_store_test.dart`; `test_web/tab_locks_test.dart`
- Modify: `lib/core/session.dart:98`, `pubspec.yaml` (`web: 1.1.1`)

**Interfaces (produces):**

```dart
abstract class TabStorage { String? get(String key); void set(String key, String value); void remove(String key); }
abstract class TabLocks { Future<bool> tryHold(String name); } // true: now held until the page goes away
class TabTokenStore implements TokenStore {
  TabTokenStore(TabStorage storage, TabLocks locks, {String Function()? newId});
  static const refreshKey = 'scolaris.refresh_token', tabKey = 'scolaris.tab_id';
}
TokenStore createTokenStore(); // factory: io -> const SecureTokenStore(); web -> TabTokenStore(sessionStorage, Web Locks)
```

Every `read`, `write` and `clear` first awaits this, run once per page:

```dart
final id = _storage.get(tabKey);
if (id != null && await _locks.tryHold('scolaris.tab.$id')) return; // first load or reload
if (id != null) _storage.remove(refreshKey); // the original tab is still open: this page is a copy
final fresh = _newId();
_storage.set(tabKey, fresh);
await _locks.tryHold('scolaris.tab.$fresh');
```

If storage throws, `read` returns null and `write`/`clear` complete without throwing (the token is then kept in memory by the store for this page).

Web locks: `navigator.locks.request(name, {ifAvailable: true}, callback)`; when granted the callback returns a promise that never resolves. Retry every 100 ms for up to 1 s before answering false (a reload may beat the release). No `navigator.locks` → true.

- [ ] **Step 1: Write the failing tests** with `MapStorage` (has `copy()`; a flag makes it throw) and `FakeLocks` (`releaseAll()` stands for the page going away):
  - `a reload keeps the session`: A writes `r1`; `releaseAll()`; new store on the same storage reads `r1`.
  - `a duplicated tab gets no token and the original keeps it`: A writes `r1`; B on `storage.copy()` with the same locks reads null, its storage has no `refreshKey` and a different `tabKey`; A still reads `r1`.
  - `clear removes only this tab's token`.
  - `a browser that refuses storage still opens`: throwing storage: `read()` is null; `write('r')` completes; `read()` is `r`.
- [ ] **Step 2:** `flutter test test/tab_token_store_test.dart` → FAIL.
- [ ] **Step 3:** Implement; `tokenStoreProvider` returns `createTokenStore()`.
- [ ] **Step 4:** Add `test_web/tab_locks_test.dart`: first `tryHold('t')` true, second false.
- [ ] **Step 5:** `flutter test && flutter test --platform chrome test_web && bash tool/build_web.sh` → PASS, built.
- [ ] **Step 6:** Commit `web: sign-in lasts as long as the browser tab`.

### Task 4: Reload keeps the page, and no network keeps the sign-in

**Files:** Create `scolaris/app/lib/core/pending_location.dart`; modify `lib/router.dart`, `lib/app.dart`, `lib/core/session.dart` (`restore`); test `test/reload_test.dart`.

**Interfaces (produces):**
- `bool allowedFor(SessionState s, String location)`: signed in only; never `/`, `/splash`, `/login`; team → under `/admin`; parent → under `/parent`; staff → neither.
- `class PendingLocation { void remember(String location); String? take(SessionState s); }` (`take` empties it and returns it only if `allowedFor`), provided by `pendingLocationProvider`.

Behaviour: the router remembers the address when it sends a loading session to `/splash`. When the session goes from loading to signed in, the app lands on the role's home (as today) and after that frame `push`es the remembered address, so a back button exists. Loading → signed out drops it. Routes with an `:id` redirect to `/` when it is not an integer; `errorBuilder` shows the home redirect for unknown addresses.

- [ ] **Step 1: Write the failing tests**
  - `allowedFor`: parent may `/parent/child/5`, not `/students/5`; staff may `/students/5`, not `/admin`; nobody `/login`.
  - widget, start address `/classes` (`tester.binding.platformDispatcher.defaultRouteNameTestValue`), a session controller that starts loading then signs a director in: `ClassesPage` is shown with a `BackButton`.
  - widget, start address `/students/abc`, signed-in director: `ShellPage`, no exception.
  - unit, real `SessionController` with `MemoryTokenStore()..value = 'r1'` and an auth Dio that fails with `DioExceptionType.connectionError`: after `restore()`, `store.value == 'r1'`, status `signedOut`, `notice` contains `connexion`.
- [ ] **Step 2:** `flutter test test/reload_test.dart` → FAIL (the last one shows the token deleted).
- [ ] **Step 3:** Implement `PendingLocation` and the router and app changes.
- [ ] **Step 4:** Run the first three tests → PASS.
- [ ] **Step 5:** In `restore()`, when renewing fails for `offline`, `timeout` or `server`, show the signed-out page with that message and keep the stored token (this also fixes phones).
- [ ] **Step 6:** `flutter test && flutter analyze` → PASS. Commit `fix: reload returns to the page; no network no longer erases the sign-in`.

### Task 5: Centred column on wide screens

**Files:** Create `scolaris/app/lib/core/web_frame.dart`; modify `lib/app.dart` (`builder:`); test `test/web_frame_test.dart`.

**Interfaces (produces):** `class WebFrame extends StatelessWidget { const WebFrame({super.key, required this.child, this.enabled = kIsWeb}); static const maxWidth = 720.0; }`. When enabled and wider than 720, it centres the child at 720 on the page colour **and** overrides `MediaQuery.size.width` to 720, so the shell does not switch to its side rail inside the column.

- [ ] **Step 1:** Tests: surface 1200 px, enabled → child's `MediaQuery` width and render width are 720; disabled → 1200; surface 360, enabled → 360. Run → FAIL.
- [ ] **Step 2:** Implement, wire into `ScolarisApp`. `flutter test` → PASS. Commit `web: centred column on computers`.

### Task 6: Scolaris site container and web address

**Files:**
- Create: `scolaris/app/Dockerfile.web`, `app/Caddyfile.web`, `app/.dockerignore`, `scolaris/deploy/web.caddy`, `platform/tests/test_web_hosts.sh`
- Modify: `scolaris/compose.platform.yaml`

**Interfaces (produces):** container `scolaris-site`, port 8080, `GET /healthz` → 200; `test_web_hosts.sh <product>` (reused in Task 11).

Test script: on a throwaway Docker network, one stub Caddy with the aliases `auth-web`, `<product>-web`, `<product>-site` answering `api {host} {uri}` on :8000 and `site {host} {uri}` on :8080; an edge Caddy using `platform/infra/Caddyfile` plus the product's `deploy/web.caddy` (set up like `test_new_product_caddy.sh`); `curl` with `Host: <product>.localhost`. Clean up on exit.

- [ ] **Step 1: Write the script with the Scolaris expectations**

| Request | Expected |
|---|---|
| `/` and `/main.dart.js` | `site` |
| `/auth/v1/login`, and each other allowed sign-in route | `api auth-api.localhost /v1/...` |
| `/auth/v1/me`, `/auth/v1/admin/relay-queue`, `/auth/v1/service/staff`, `/auth/.well-known/jwks.json`, `/auth` | 404 |
| `/api/v1/me`, `/api/v1/platform/schools` | `api scolaris-api.localhost /v1/...` |
| `/api/webhooks/whatsapp`, `/api/docs`, `/api/openapi.json`, `/api/metrics`, `/api/internal/x`, `/api//internal/x` | 404 |
| `/internal/x`, `/metrics` | `site` (never an API) |
| `POST /api/v1/school/logo` with 7 MB | 413 |

- [ ] **Step 2:** `bash platform/tests/test_web_hosts.sh scolaris` → FAIL (no snippet).
- [ ] **Step 3:** `deploy/web.caddy` (header comment: how to install, production host `scolaris.regisse.com`): site `http://scolaris.localhost`, `encode`, the 6 MB guard as in `conf.d/scolaris.caddy`, one `route` block in this order: allowed sign-in paths (`uri strip_prefix /auth`, `auth-web:8000`, `header_up Host auth-api.localhost`); `/auth`, `/auth/*` → 404; `/api/v1/*` (strip `/api`, `scolaris-web:8000`, Host `scolaris-api.localhost`); `/api`, `/api/*` → 404; everything else `scolaris-site:8080`. The API is an allow list (`/v1` only).
- [ ] **Step 4:** Script → all PASS.
- [ ] **Step 5:** `Dockerfile.web`: stage 1 `ghcr.io/cirruslabs/flutter:3.24.2@sha256:<from docker buildx imagetools inspect>` (copy `pubspec.*`, `flutter pub get`, copy the rest, `bash tool/build_web.sh`); stage 2 the `caddy:2.8-alpine@sha256:...` line of `platform/infra/compose.yaml`, `RUN cp /usr/bin/caddy /usr/local/bin/site-server` (the copy drops the file capability, which cannot run with `cap_drop: ALL`), `Caddyfile.web`, `/srv`, `USER 10001:10001`, `XDG_CONFIG_HOME=/tmp XDG_DATA_HOME=/tmp`, `HEALTHCHECK` on `/healthz`. If the Flutter image tag does not exist, stop and report. `.dockerignore`: `build/`, `.dart_tool/`, `android/`, `ios/`, `test/`, `test_web/`, `integration/`.
- [ ] **Step 6:** `Caddyfile.web`: `admin off`, `auto_https off`, `:8080`, `/healthz`, `file_server` on `/srv`, headers on every response: `Cache-Control: no-cache` (Flutter file names carry no version), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and a `Content-Security-Policy` starting from `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob: data:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` (Task 7 may only widen it with `'self'`-side sources).
- [ ] **Step 7:** Add service `site` to the compose file (`container_name: scolaris-site`, `build: {context: ./app, dockerfile: Dockerfile.web}`, `mem_limit: 64m`, `cpus: 0.5`, `tmpfs: [/tmp]`, `pids_limit: 100`, hardening from Global Constraints).
- [ ] **Step 8:** `make -C scolaris up && cp scolaris/deploy/web.caddy platform/infra/conf.d/scolaris-web.caddy && (cd platform/infra && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile)`; then `curl -sI -H 'Host: scolaris.localhost' http://127.0.0.1:8080/` → 200 with the headers; `/main.dart.js` has `Cache-Control: no-cache`; `docker exec scolaris-site id -u` → 10001; container healthy.
- [ ] **Step 9:** Commit in `scolaris` (`web: site container and web address`) and `platform` (`test: web host routing`).

### Task 7: Scolaris browser journey, CI, docs

**Files:**
- Create: `platform/tests/flutter_web.mjs`, `e2e_scolaris_web.mjs`, `e2e_scolaris_web.sh`
- Modify: `scolaris/.github/workflows/ci.yml` (app job), `scolaris/README.md`

**Interfaces (produces):** `flutter_web.mjs` exports `launch(host)`, `open(page, url)` (waits for the app and clicks `flt-semantics-placeholder`), `tap(page, label)`, `fill(page, label, value)`, `waitText(page, text, timeoutMs)`, `watch(page)` → `{errors, foreignRequests, bytes}`, `shot(page, name)` (360×740).

- [ ] **Step 1:** The shell script runs `e2e_scolaris.py` parts 1 and 2 as `e2e_scolaris.sh` does (director and parent password `Ecole-Pass-2026x`), then runs the journey with `DIRECTOR_PHONE`, `PARENT_PHONE`, from a scratch directory holding `puppeteer-core`.
- [ ] **Step 2: Journey checks** (each prints PASS/FAIL, non-zero exit on any FAIL):
  1. director signs in; the dashboard shows.
  2. five reloads: still signed in each time.
  3. `window.open(location.href)` (copies session storage): the copy shows sign-in; the original reloads and is still signed in.
  4. a new tab shows sign-in.
  5. reload on a student's page: same page, back button works.
  6. record a cash payment: a receipt number `REC-` shows.
  7. upload a PNG logo through the file chooser: the saved message shows.
  8. fresh browser context, parent signs in: the child shows.
  - also, on the student's page, the WhatsApp button opens a new tab on `wa.me` (that tab is left out of check 9), and the call button raises no error.
  9. across all pages: no console or CSP error, no request to a host other than `scolaris.localhost`.
  10. print the first-visit transferred bytes (empty cache).
  11. a screenshot of every visited page at 360 px; open them and confirm nothing is cut off or unreadable.
- [ ] **Step 3:** `bash platform/tests/e2e_scolaris_web.sh` → all PASS. Fix what fails (systematic-debugging), then rerun the whole script.
- [ ] **Step 4:** CI app job: add `flutter test --platform chrome test_web` and `bash tool/build_web.sh`. README: how to build, run on the platform, the tab sign-in rule, the measured size.
- [ ] **Step 5:** Commit in both repositories.

---

# Part B: Supermarket

### Task 8: Supermarket builds for the web, with its database in the browser

**Files:**
- Create in `supermarket-app/app/`: `web/` (generated), `web/sqlite3.wasm`, `web/sqlite3.wasm.sha256`, `web_worker/drift_worker.dart`, `env/web.json`, `tool/build_web.sh`, `lib/core/config/base_url.dart`, `lib/core/db/open_connection.dart`, `open_connection_native.dart`, `open_connection_web.dart`, `storage_safety.dart`, `lib/core/ui/web_storage_gate.dart`, `assets/fonts/Roboto-{Regular,Medium,Bold}.ttf`
- Modify: `lib/core/db/database_provider.dart`, `search_functions.dart`, `lib/core/config/app_config.dart`, `lib/app.dart`, `lib/l10n/app_fr.arb`, `pubspec.yaml`, `.gitignore`
- Test: `test/core/web_basics_test.dart`, `test/core/ui/web_storage_gate_test.dart`

**Interfaces (produces):**
- `resolveBase`, exactly as in Task 1 (this app's own copy: products do not import each other).
- `AppConfig.apiBaseUrl`, `authBaseUrl` become getters through `resolveBase`.
- `void registerSearchFunctions(CommonDatabase db)` importing `package:sqlite3/common.dart`.
- `enum StorageSafety { safe, memoryOnly, blockedOtherTab }`
- `Future<StorageSafety> decideStorage(String implementation, Future<bool> Function() holdOnlyTab)`: `inMemory` → `memoryOnly`; `unsafeIndexedDb` → `safe` if `holdOnlyTab()`, else `blockedOtherTab`; any other → `safe` (`holdOnlyTab` not called).
- `QueryExecutor openConnection({required void Function(StorageSafety) onStorage})`, native or web by conditional export. Web: `WasmDatabase.open(databaseName: 'supermarket', sqlite3Uri: Uri.parse('sqlite3.wasm'), driftWorkerUri: Uri.parse('drift_worker.js'), localSetup: registerSearchFunctions)` inside `LazyDatabase`; when blocked, report it and never complete (nothing is read or written). The only-tab lock is Web Lock `supermarket.db`.
- `webStorageProvider` (`StateProvider<StorageSafety>`, default `safe`); `WebStorageGate({required Widget child})`.
- l10n: `webStorageMemoryOnly` = "Votre navigateur ne garde pas les données : vos listes seront perdues à la fermeture de cet onglet."; `webStorageOtherTab` = "L'application est déjà ouverte dans un autre onglet. Fermez-le, puis rechargez cette page."

- [ ] **Step 1:** `cd supermarket-app && git switch -c platform/web-clients main`
- [ ] **Step 2: Failing tests:** the four `resolveBase` expectations of Task 1 with host `supermarket.localhost:8080`; `decideStorage` for `opfsShared` (safe, lock never asked), `unsafeIndexedDb` with true and false, `inMemory`; gate: `safe` shows only the child, `memoryOnly` shows the child and the message, `blockedOtherTab` shows the message and not the child. Run → FAIL.
- [ ] **Step 3:** Implement. `database_provider.dart` keeps `appDatabaseProvider` and passes `onStorage` to the provider (deferred with `Future.microtask`).
- [ ] **Step 4:** `flutter create --platforms=web --project-name supermarket_app .`; revert changes outside `web/` and `.metadata`; name, colours (`#0050AA`), icons from `assets/brand/logo_mark.png`.
- [ ] **Step 5:** Download `https://github.com/simolus3/sqlite3.dart/releases/download/sqlite3-2.9.4/sqlite3.wasm` into `web/`, write its `shasum -a 256` line to `web/sqlite3.wasm.sha256`. If that release asset does not exist, stop and report. Roboto as in Task 1 Step 6.
- [ ] **Step 6:** Worker: `void main() => WasmDatabase.workerMainForOpen(setupAllDatabases: registerSearchFunctions);`. `tool/build_web.sh`: check the checksum, `flutter pub get`, `dart run build_runner build --delete-conflicting-outputs`, `dart compile js -O4 -o web/drift_worker.js web_worker/drift_worker.dart`, `flutter build web` with the constraint flags and `env/web.json` = `{"API_BASE_URL": "/", "AUTH_BASE_URL": "/auth"}`. Ignore `web/drift_worker.js*` in git.
- [ ] **Step 7:** `dart format --set-exit-if-changed . && flutter analyze && flutter test --exclude-tags golden && bash tool/build_web.sh && flutter build apk --debug --dart-define-from-file=env/dev.json` → all clean, built.
- [ ] **Step 8:** Commit `web: supermarket builds for the browser with a SQLite database`.

### Task 9: Several tabs, one account, one database

**Files:**
- Create in `app/lib/core/web_tabs/`: `cross_tab.dart`, `cross_tab_factory.dart`, `cross_tab_io.dart`, `cross_tab_web.dart`; `test/support/fake_cross_tab.dart`, `test/core/web_tabs_test.dart`, `test_web/cross_tab_test.dart`
- Modify: `lib/core/auth/auth_interceptor.dart`, `session_controller.dart`, `lib/core/sync/sync_coordinator.dart`, `lib/core/api/api_provider.dart`, `lib/app.dart`, `test/support/auth_harness.dart`, `pubspec.yaml` (`web: 1.1.1`)

**Interfaces (produces):**

```dart
const sessionLock = 'supermarket.session', syncLock = 'supermarket.sync';
abstract class CrossTab {
  Future<T> exclusive<T>(String name, Future<T> Function() body); // one holder per name across tabs; NOT reentrant
  String? readOwner();               // account the stored session belongs to, null when signed out
  void writeOwner(String? userId);   // localStorage key 'supermarket.session_owner'
  Stream<void> get ownerChanges;     // another tab changed it
  void reload();
}
class LocalCrossTab implements CrossTab; // phones: exclusive returns body() directly, owner in memory, no events
CrossTab createCrossTab();  final crossTabProvider;
bool mustReload(Session session, String? owner); // owner != (session is SignedIn ? session.user.id : null)
```

Rules:
- **Renewal:** the interceptor's whole `_doRefresh` runs under `sessionLock`. `onSessionExpired` is called **after** the lock is released (it takes the lock itself).
- **Every change of session** (`_establish`, `_clearLocal`) takes `sessionLock`, then the existing guard; the epoch invalidation stays synchronous before the first await. Inside, `writeOwner` comes **first**, before the database or token store change; a rollback restores the previous owner.
- `signOut`: the server logout (read token, call) runs under `sessionLock`, released before `_clearLocal`.
- `restore`: sets the owner to the stored user under the lock. In the online path, the rotated refresh token is written to the store inside the same lock as the refresh.
- **Stale tab:** signed in and `readOwner()` differs → the interceptor sends nothing with its token (reject, `DioExceptionType.cancel`), does not refresh, calls `reload()`; `updateName` returns false.
- **Sync:** `SyncCoordinator` gets `CrossTab? tabs` (default `LocalCrossTab()`) and runs each pass, including reading the session, under `syncLock`.
- The app listens to `ownerChanges` and reloads when `mustReload`.

- [ ] **Step 1: Failing tests.** `FakeCrossTab(SharedBrowser)`: shared owner, a real per-name queue, counts `reload()`. Give the harness an optional shared `InMemoryTokenStore`.
  - `two tabs renewing together never reuse a refresh token`: two auth-mode harnesses sharing store and browser, same signed-in user; `/v1/refresh` answers 401 if a token is presented twice; both get a 401 on `/api/v1/me/card` at once → both requests succeed, both stay `SignedIn`, the presented tokens are distinct.
  - `an expired session still signs out without deadlock`: refresh answers 401 → state `Guest` within the test timeout.
  - `a tab left behind by an account change sends nothing`: tab signed in as 1, `browser.owner = '2'` → the request fails with `cancel`, the adapter recorded no request, `reload` called once.
  - `two tabs syncing push each change once`: shared database, one pending `createList`, `run(force: true)` on two coordinators sharing the browser → exactly one POST `/api/v1/lists`.
  - `mustReload`: signed in 1/owner `1` false; signed in 1/null true; guest/null false; guest/`2` true.
- [ ] **Step 2:** `flutter test test/core/web_tabs_test.dart` → FAIL.
- [ ] **Step 3:** Implement. Web: `navigator.locks.request(name, callback)`; owner in `localStorage`; `storage` events for that key; `location.reload()`. No `navigator.locks` → run the body directly. A browser that refuses `localStorage` must not throw here: the owner is then kept in memory.
- [ ] **Step 4:** `test_web/cross_tab_test.dart`: two `exclusive('x', ...)` bodies never overlap.
- [ ] **Step 5:** `flutter test --exclude-tags golden && flutter test --platform chrome test_web && flutter analyze && bash tool/build_web.sh` → PASS (existing session and sync race tests unchanged).
- [ ] **Step 6:** Commit `web: tabs share one login and one sync safely`.

### Task 10: Browser substitutes in the supermarket app

**Files:** Create `lib/core/device/platform_support.dart`, `lib/core/ui/web_frame.dart`, `lib/core/ui/home_leading.dart`; modify `card_screen.dart`, `pay_screen.dart`, `stores_screen.dart`, `lib/app.dart`, `lib/l10n/app_fr.arb`; tests in `test/features/card/`, `test/features/stores/`, `test/core/router_test.dart`, `test/core/ui/web_frame_test.dart`.

**Interfaces (produces):**
- `final canBoostBrightnessProvider = Provider<bool>((_) => !kIsWeb);` and `canOpenSettingsProvider` likewise.
- `WebFrame` as specified in Task 5 (this app's copy), wrapped around `WebStorageGate`.
- `Widget? homeLeading(BuildContext context)`: null if `context.canPop()`, else an `IconButton` (home icon, tooltip `actionHome` = "Accueil") going to `Routes.offers`. Used by the app bars of `/card` and `/pay`.
- l10n: `cardBrightnessHint` = "Augmentez la luminosité de votre écran."; `storesLocationBrowserHelp` = "Autorisez la localisation pour ce site dans les réglages de votre navigateur."

- [ ] **Step 1: Failing tests:** card with `canBoostBrightnessProvider` false shows the hint, true does not; stores with `canOpenSettingsProvider` false and a permanent refusal shows the help text and no "Ouvrir les réglages"; router opened directly at `/card` and at `/pay` shows the home button, which leads to offers; the three `WebFrame` cases of Task 5.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `flutter test --exclude-tags golden && flutter analyze` → PASS.
- [ ] **Step 5:** Commit `web: browser equivalents for brightness, settings and navigation`.

### Task 11: Supermarket site container, web address and images

**Files:** Create in `supermarket-app/`: `app/Dockerfile.web`, `app/Caddyfile.web`, `app/.dockerignore`, `deploy/web.caddy`, `deploy/api.caddy`; modify `compose.platform.yaml`, `platform.env.defaults`, `platform/tests/test_web_hosts.sh`.

**Interfaces (consumes):** `test_web_hosts.sh <product>` and the container pattern of Task 6.

- [ ] **Step 1: Confirm the image fault before fixing.** With the stack up: `docker exec supermarket-web sh -c 'mkdir -p /app/media/uploads && echo probe > /app/media/uploads/probe.txt'`, then `curl -s -o /dev/null -w '%{http_code}' -H 'Host: supermarket-api.localhost' http://127.0.0.1:8080/media/uploads/probe.txt` → expect 404. Record the result; if it is 200, skip the API-host change and say so.
- [ ] **Step 2: Add the supermarket expectations** to the script: sign-in routes as Task 6; `/api/v1/offers`, `/api/v1/me` → `api supermarket.localhost /api/v1/...`; `/api/v1/staff`, `/api/v1/staff/products`, `/api/v1//staff/products` → 404; `/api/schema/`, `/api/internal/x`, `/admin/`, `/platform/`, `/metrics` → `site`; `/media/uploads/a.jpg` → `site`; 7 MB → 413. Run → FAIL.
- [ ] **Step 3:** `deploy/web.caddy` (same shape as Scolaris): sign-in allow list; `/api/v1/staff`, `/api/v1/staff/*` → 404; `/api/v1/*` → `supermarket-web:8000` keeping the Host; the rest, `/media/*` included, → `supermarket-site:8080`. Script → PASS.
- [ ] **Step 4:** `Dockerfile.web` and `.dockerignore` as Task 6 Step 5 (also copy `packages/` before `flutter pub get`).
- [ ] **Step 5:** `Caddyfile.web` as Task 6 Step 6 with `geolocation=(self)`, plus `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`; `/media/*` served from `/srv-media` with `Content-Security-Policy: default-src 'none'; sandbox` and `nosniff`.
- [ ] **Step 6:** Compose service `site` (as Task 6 Step 7, name `supermarket-site`, `volumes: ["media:/srv-media:ro"]`). `platform.env.defaults`: `ALLOWED_HOSTS=${PUBLIC_HOST},supermarket.${DOMAIN},supermarket-web` with a comment for production.
- [ ] **Step 7:** `deploy/api.caddy`: the current `platform/infra/conf.d/supermarket.caddy` plus, before its API proxy, `/media/*` → `supermarket-site:8080`.
- [ ] **Step 8:** Regenerate the env (`platform/infra/scripts/make-product-env.sh supermarket supermarket-app/.env.platform --defaults supermarket-app/platform.env.defaults`), `docker compose -f supermarket-app/compose.platform.yaml up -d --build --wait`, copy both snippets to `conf.d/supermarket-web.caddy` and `conf.d/supermarket.caddy`, reload Caddy.
- [ ] **Step 9:** Verify: the probe file now returns 200 on both hosts; `/api/v1/offers` on the web host returns JSON; headers present; site healthy and non-root; `bash platform/tests/smoke_supermarket_platform.sh` shows no new failure compared with a run before this task; remove the probe file.
- [ ] **Step 10:** Commit both repositories (`web: supermarket site, web address, images served`).

### Task 12: Supermarket browser journey, CI, records

**Files:** Create `platform/tests/web_seed_supermarket.py`, `e2e_supermarket_web.mjs`, `e2e_supermarket_web.sh`; modify `supermarket-app/.github/workflows/ci.yml` (app job), `supermarket-app/app/README.md`, `platform/next_steps.md`, `docs/platform/MIGRATION_PLAN.md`.

- [ ] **Step 1:** Seed through the real APIs, following `e2e_supermarket.py` / `e2e_supermarket_2.py` for the admin, retailer, staff and customer (register, relay code, activate): one store, one product with an uploaded image, one published flyer with one offer (payload shapes in `backend/openapi.yaml`), one payment method.
- [ ] **Step 2: Journey checks** (with `flutter_web.mjs`):
  1. a guest sees the offer; its image answers 200 from `supermarket.localhost`.
  2. searching without the accent finds an accented product name (browser database function).
  3. customer signs in; reload keeps the session.
  4. offline: create a list with one item; online: the server has that list exactly once.
  5. offline reload (after one earlier reload): the app opens and shows the list.
  6. loyalty card shows a code and the brightness line; reload on it offers the home button.
  7. second tab is signed in and shows the list; sign out in it: the first tab becomes a guest and shows no list.
  8. no console or CSP error; no foreign request; first-visit bytes printed; screenshots at 360 px reviewed.
- [ ] **Step 3:** `bash platform/tests/e2e_supermarket_web.sh` → all PASS. Also run once with a phone profile without `SharedWorker` (`evaluateOnNewDocument(() => delete window.SharedWorker)`): lists persist after reload, or the one-tab message appears in a second tab.
- [ ] **Step 4:** CI app job: `flutter test --platform chrome test_web`, `bash tool/build_web.sh`. README section.
- [ ] **Step 5: Whole-work verification:** both apps' `flutter analyze` and tests, both Android debug builds, both web builds, `test_web_hosts.sh` for both, both journeys, `bash platform/tests/e2e_scolaris.sh`. Report each result, the two first-visit sizes, and anything not verified (real phones, Safari, public hosting).
- [ ] **Step 6:** Add the step to `platform/next_steps.md` (built, verified, not done) and the status line to `docs/platform/MIGRATION_PLAN.md`. Commit in each repository.
