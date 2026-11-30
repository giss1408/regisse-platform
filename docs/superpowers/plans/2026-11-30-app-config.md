# App Config and Tolerant Clients Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A backend change should not break an installed app, and the server can require an update or switch a feature off without a release.

**Architecture:** Each backend serves a public `app-config` endpoint from one environment variable. Each app wraps its root widget in the same `UpdateGate`, which asks once at startup and fails open. Unknown server values get a safe fallback in the places where they mislead today.

**Tech Stack:** FastAPI (scolaris, fidelia), Django REST framework (supermarket), Flutter 3.24.2.

**Spec:** owner request, 2026-11-30: "One-time app update: tolerate unknown values, and ask the server at startup for the minimum version and enabled features."

## Global Constraints

- Branch `platform/app-config` in every repo touched; local commits; never push or merge.
- Supermarket work happens in `com_regisse/.worktrees/supermarket-app-config`; the main directory keeps its uncommitted web work.
- No new Dart or Python dependencies.
- Contract: `GET <prefix>/app-config?app=<id>&platform=<android|ios|web>` -> `{"min_build": int, "update_url": str|null, "features": {str: bool}}`, no sign-in.
  Prefix: scolaris `/v1`, supermarket `/api/v1`, fidelia `/api`.
- Environment value (`SCO_APP_CONFIG`, supermarket `APP_CONFIG`, `FIDELIA_APP_CONFIG`):
  `{"<app>": {"features": {"x": false}, "android": {"min_build": 3, "update_url": "https://..."}}}`.
  App ids: `scolaris`, `supermarket`, `user`, `retailer`, `admin`. Empty means: block nothing, hide nothing.
  A malformed value stops the start.
- App rule: no answer, an error or a bad body means "block nothing, hide nothing". A missing feature name means enabled. Only `https` update links are opened.
- No caching of the answer; the server stays the authority (switches only hide entry points).
- The shared code is copied, not put in `regisse_kit`: fidelia's Render image and supermarket's stand-alone image run without the kit.

## Review Focus

- Server unreachable or slow at startup: the app opens normally and does not wait.
- Proxy or captive portal answers 200 with HTML: nothing is blocked.
- An update notice arrives while the user is already inside the app: the notice replaces the app; local data is untouched.
- Release built with `--build-number` (fidelia CI): the app compares that number, not pubspec's.
- A new status value while money is in flight: the app keeps waiting; it never says "cancelled" or "failed".

---

### Task 1: Backend endpoint (x3)

**Files:** `app_config.py` + route in scolaris, supermarket (`common/`), fidelia (`app/core/`, `app/api/config.py` area); tests beside each suite; `platform.env.defaults` comment.

**Interfaces:** `parse_app_config(raw: str) -> dict` (raises `ValueError`), `resolve_app_config(config, app, platform) -> {"min_build", "update_url", "features"}`.

- [x] Failing tests: empty config -> defaults; configured app and platform -> values; unknown app/platform -> defaults; features without platform block; malformed JSON, negative or non-int `min_build`, non-https url, non-bool feature -> `ValueError`; endpoint needs no token.
- [x] Implement; supermarket also regenerates `openapi.yaml`.
- [x] Full backend suite green; commit.

### Task 2: `remote_config.dart` and the gate (x5)

**Files:** `lib/core/remote_config.dart` (identical in all apps), `test/remote_config_test.dart`, `main.dart`, the app's build-number source.

**Interfaces:** `RemoteConfig{minBuild, updateUrl, features; requiresUpdate(int build); isEnabled(String); static open; fromJson(Object?)}`, `RemoteConfigScope.of(context)` (open when absent), `UpdateGate({load, buildNumber, title, message, button, theme, openUrl, child})`.

- [x] Failing tests: parsing is tolerant; open on error and timeout; blocks only when `build < minBuild`; child state survives the answer arriving; button only for https; scope default is open; build number matches pubspec.
- [x] Implement, wire `main.dart` with the app's own HTTP client; commit.

### Task 3: Feature switches

scolaris `messages`, `reminders`; supermarket `card`, `payment_numbers`; fidelia user `pay`, `deals`; retailer `collect_payment`, `deals`; admin none. Each: failing widget test (entry hidden when `false`, shown by default), implement, commit.

### Task 4: Unknown values

- [x] Supermarket: regenerate the client with `enumUnknownDefaultCase=true`; unknown `role`, `status`, `provider` parse.
- [x] Scolaris: unknown role sees no staff areas beyond its profile and does not crash.
- [x] Fidelia user: wallet wait keeps polling on an unknown status; unknown layaway status has a neutral label.
- [x] Retailer: unknown payment-request status stays open; unknown role is not the owner; unknown wallet-change and layaway statuses are neutral.
- [x] Admin: no change needed; it only requests check kinds it knows (`AccountsApi.checks(kind)`).

### Task 5: Verify and document

- [x] Every suite and `flutter analyze`, compared with the baseline taken before Task 1; contract written to `platform/docs/app-config.md`.
