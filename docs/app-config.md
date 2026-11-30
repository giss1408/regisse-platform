# App config: require an update or switch a feature off without a release

Each backend answers one public question that its apps ask once at startup:

```
GET <prefix>/app-config?app=<id>&platform=<android|ios|web>
200 {"min_build": 0, "update_url": null, "features": {}}
```

| Product | Prefix | Setting | App ids | Feature switches |
|---|---|---|---|---|
| Scolaris | `/v1` | `SCO_APP_CONFIG` | `scolaris` | `messages`, `reminders` |
| Supermarket | `/api/v1` | `APP_CONFIG` | `supermarket` | `card`, `payment_numbers` |
| Fidelia | `/api` | `FIDELIA_APP_CONFIG` | `user` | `pay`, `deals` |
| | | | `retailer` | `collect_payment`, `deals` |
| | | | `admin` | none |

## Change it

The value is one line of JSON. Example for Fidelia:

```
FIDELIA_APP_CONFIG={"retailer":{"features":{"collect_payment":false},"android":{"min_build":12,"update_url":"https://example.com/get"}}}
```

On the platform: put the line in the product's `platform.env.defaults`, rebuild `.env.platform` with
`platform/infra/scripts/make-product-env.sh <name> <product>/.env.platform --defaults <product>/platform.env.defaults`
(`.env.platform` is generated: do not edit it), then restart with `docker compose -f compose.platform.yaml up -d`.
Outside the platform (Render, VPS), set the environment variable and restart.

A mistyped value (bad JSON, unknown key, negative number, a link that is not https) stops the backend at startup on purpose. Check the
logs after a change. A mistyped app id or feature name is accepted and does nothing.

## What the apps do with it

- The app opens at once and asks in the background (10 s limit). No answer, an error or an unreadable body: nothing is blocked or hidden.
- `build < min_build`: the app is replaced by an update notice. The button appears only when `update_url` is set. Local data is not touched.
- A feature set to `false` hides its entry points. A feature that is not named stays on.
- The answer is not stored. An app that starts offline shows everything.
- A switch is not a security control: it hides buttons. To really stop something, the server must also refuse it. A web user who types
  the address of a hidden page can still open it.
- Apps built before this change ignore the setting entirely.

## Which number is `min_build`

| App | The build number it compares |
|---|---|
| Fidelia (3 apps) | the number after `+` in `FIDELIA_APP_VERSION`, which `scripts/build-release.sh` passes in. In CI it is the workflow's run number, counted separately per app |
| Scolaris, Supermarket | the number after `+` in `version:` of `pubspec.yaml`; a test keeps the default in step. A build with `--build-number=N` must also pass `--dart-define=APP_BUILD=N` |

Look up the number of the oldest release you still support before raising `min_build`. For a web build, only set `web` after the new
site is deployed: the notice asks the person to reload.

## Rules for backend changes

1. Add, never rename or remove: a response field or route an installed app uses stays until `min_build` has moved past every build
   that needs it.
2. Do not change a field's type, or make an optional request field required.
3. New values of a status, role or kind are tolerated where listed below. Before adding one elsewhere, check how the apps read it.

| App | Tolerated new values |
|---|---|
| Supermarket | every enum in the API contract reads as "unknown"; an unknown payment provider is skipped |
| Scolaris | an unknown role sees only its profile; unknown kinds and methods show their raw name |
| Fidelia customer | an unknown payment status keeps the app waiting; an unknown instalment status shows "En cours de traitement" |
| Fidelia merchant | an unknown payment-request status keeps waiting; unknown wallet-change and instalment statuses show as in progress; only the role `merchant` gets owner screens |

The first two rules are not checked automatically yet.
