# Scolaris and supermarket in the browser: design

Date: 2026-11-27. Status: waiting for the owner's approval. Size: a project.

## Intent
Before the infrastructure goes live, people can use each service in a browser or in the mobile app, with the same account and the same data. Scolaris first, then supermarket.

## Goals
- Every screen and feature of both Flutter apps works in a browser, on a phone and on a computer.
- Both run locally on the platform: `http://scolaris.localhost` and `http://supermarket.localhost`.
- The same build and container work later at `scolaris.regisse.com` and `supermarket.regisse.com` (settings of the host change, the app code does not).
- Android and iOS behave as before.

## Parity rule (owner, 2026-11-27)
Each mobile function is provided 1:1 in the web wherever a browser can do it. Where it cannot, give the common-sense substitute; nothing disappears without the screen saying what to do instead. Prefer the simple solution over extra machinery.

| On the phone | In the browser |
|---|---|
| Supermarket raises screen brightness for the loyalty card | a line asking to raise it; keeping the screen awake still works where the browser allows |
| "Open settings" for location | how to allow location in the browser |
| Secure storage for the sign-in | Scolaris: the tab's session storage; supermarket: browser storage |
| Gallery for the school logo | the browser's file chooser |
| Call, WhatsApp, copy buttons | the same links and clipboard (a computer needs an app able to call) |

## Non-goals
- Public hosting, DNS, Cloudflare, HTTPS certificates (the go-live step).
- Other products. Staff web pages for supermarket beyond the existing `/admin/` and `/platform/`.
- A new desktop layout, search engine visibility, push notifications, offline use of Scolaris (the app has none today), Flutter upgrade (stays 3.24.2).

## Anti-goals (failure even if it "works")
- A second copy of any screen or business rule.
- A weaker security level for the mobile apps, or a login/API route opened wider than the web app needs.
- A user signed out at random because two tabs renewed the same login.
- Shopping lists silently lost.

## Approaches
| | Gives | Costs |
|---|---|---|
| **A. Flutter web from the same code (chosen by the owner)** | one code base, all features | first visit about 2-3 MB (estimate, to be measured); not searchable |
| B. New Next.js web apps | light, searchable | every screen rewritten, two versions to maintain |
| C. A for Scolaris, B for supermarket | fast public pages for shoppers | supermarket rewritten and maintained twice |

## How it fits together
```
browser -> shared Caddy: <product>.localhost
             /auth/<allowed route>  -> auth-web
             API                    -> <product>-web
             everything else        -> <product>-site   (new: static files of the web build)
```
One address per product, so no CORS change in `auth` or the products.

| | Scolaris | Supermarket |
|---|---|---|
| App API prefix | `/api/*`, prefix removed before `scolaris-web` | `/api/v1/*`, unchanged; `/api/v1/staff/*` answers 404 |
| Host header sent to the API | the API host | the web host (added to `ALLOWED_HOSTS`, so image links point to the web address) |
| Images | served by the API | `/media/*` from the product's `media` volume |
| Body limit | 6 MB | 6 MB |

**Sign-in routes on the web host:** only `/auth/v1/{login,refresh,logout,register,activate,step-up,password/change,password/reset-request}`, `/auth` removed, Host set to the auth host. Any other `/auth` path answers 404. If an app turns out to call another route, add that one route.
Never reachable on a web host: internal routes, `/metrics`, API documentation (`/docs`, `/openapi.json`, `/api/schema/`), incoming webhooks, and supermarket's Django `/admin/` and `/platform/` pages. (The Scolaris team's API routes under `/api/v1/platform/*` stay: the app uses them and the API protects them.)

**Build and container.** In each product: `app/web/`, a multi-stage Dockerfile (pinned Flutter 3.24.2 image, then a pinned static web server), a `site` service in `compose.platform.yaml` (non-root, read-only, no capabilities, health check, small memory limit), and the Caddy snippet in `deploy/`, copied to `platform/infra/conf.d/<product>-web.caddy`.
The build gets relative API addresses; the app resolves them against the page's own address at run time. Mobile builds keep their full addresses.
No file is loaded from another company's servers: CanvasKit and fonts are served by the container (`--no-web-resources-cdn`, fonts bundled). CanvasKit renderer on every browser.
The start page and service worker files are not cached by the browser, so a new release is picked up.

**Security headers** on both web hosts: a Content-Security-Policy limited to the site itself (plus what Flutter needs to run WebAssembly and styles), no framing, `nosniff`, strict referrer policy. Location permission allowed for the supermarket site only.

## Scolaris changes
- Replace the `dart:io` use in `core/errors.dart` with code that works on both.
- Logo: tell PNG from JPEG by the file's first bytes (in a browser the file path has no extension).
- **Sign-in lasts as long as the tab** (decided): the refresh token goes in `sessionStorage` on the web, secure storage on phones. This applies to staff, parents and the team. A reload keeps the session; a browser's "reopen closed tab" or session restore may also bring it back, so the sign-out button remains the way to leave a shared computer. A duplicated tab must not reuse the token (auth ends a session when a refresh token is used twice): the copy notices that the original is still open, drops its copy and shows the sign-in page, and the original stays signed in.
- A reload returns to the same page (today the router goes through `/splash` and loses it).

## Supermarket changes
- **Database in the browser:** drift on SQLite WebAssembly, chosen by platform; phones keep the native file. `sqlite3.wasm` matching the locked `sqlite3` version, with its checksum pinned. A drift worker built from our code so `fold_search` (accent-free search) exists in the browser. The site sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`.
- Several tabs share one database safely. If the browser can only offer unsafe or memory-only storage, say so on screen; with unsafe storage only one tab may use the app.
- **Shoppers stay signed in** (decided). Only one tab renews the login at a time (browser lock, covering every refresh and logout path). When another tab signs out or changes account, the other tabs reload before showing or sending anything.
- Loyalty card: barcode shown; no brightness control in a browser, so show "increase your screen brightness".
- Location: works in the browser; where the app offers "open settings", the web shows how to allow location in the browser.
- **Images:** from reading the code, nothing serves `/media/` on the platform today, so uploaded images should fail on phones too. Fix: `supermarket-site` mounts `media` read-only and serves it, and the API host's snippet sends `/media/*` there. Confirm the fault before fixing it.

## Both apps
- On wide screens the app sits in a centred column (720 px at most).
- Keep the `#` style of web addresses: page parameters such as a child's name then never reach server logs.
- WhatsApp and phone links open from a click; each is checked in a desktop browser.
- Installable to the home screen with the product's own icon and name.
- The supermarket app still opens, with its lists, when the network is gone.

## Done when
- Existing tests and `flutter analyze` pass; both Android debug builds still succeed.
- New tests cover: file type detection, token storage and duplicated tab, cross-tab renewal, web database search.
- A real-browser journey per product passes against the local platform. Scolaris: sign in as director, record a payment, upload a PNG logo, parent view. Supermarket: browse offers with images, create a list offline then sync, sign in, loyalty card, two tabs.
- No console or Content-Security-Policy errors, no request to another company's server, no overflow at 360 px.
- First-visit download size is measured and reported.
- CI builds the web version of both apps; READMEs say how to run it.

## Left to the builder
File layout, the static web server, the exact Content-Security-Policy, test tooling, wording of the new French messages.

## Before going public (not part of this work)
HTTPS and HSTS, the public host names in the snippets and settings, and, if images move to R2, access headers on that bucket so the web app may load them.

## Branches
`platform/web-clients` in `platform`, `scolaris` (from `platform/observability-hardening`) and `supermarket-app` (from `main`). Local commits only; no push or merge.
