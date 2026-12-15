# regisse_auth

The client side of the platform sign-in service, for Flutter apps. No screens, no wording, no secrets: each app keeps its own language
and flow and uses this for what must be identical everywhere.

| Piece | What it does |
|---|---|
| `AuthClient` | The calls (`login`, `refresh`, `logout`, `register`, `activate`, `requestPasswordReset`, `changePassword`, `stepUp`, phone change) with the bodies the service expects. Takes one `Post` function, so any HTTP library works; errors pass through as the app's own types. |
| `TokenStore` | Access and refresh tokens, kept in the `KeyValueStore` the app passes in (its own `flutter_secure_storage`, so the package depends on no plugin version). `MemoryKeyValueStore` is for tests. |
| `SessionKeeper` | Stores what the service issues, renews it one request at a time (refresh tokens are single use), signs out. |
| `jwtExpiry`, `isTokenExpired`, `jwtMustChangePassword`, `jwtRole` | What a token says about itself. Never a security check: the server decides. |
| `maskPhone`, `phoneDigits` | How a number is sent and shown. |

Use it as a git dependency pinned to a commit:

    regisse_auth:
      git:
        url: https://github.com/giss1408/regisse-platform.git
        path: kit_dart/regisse_auth
        ref: <commit>

Test: `flutter test`. The package must stay free of anything product-specific.
