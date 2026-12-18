# Back-office roles of the `auth` product

All three sign in to the `admin` app with a password and an authenticator code.

| Action | `super_admin` | `admin` | `support` |
|---|---|---|---|
| Read the WhatsApp queue (all products), send | yes | yes | yes |
| Send a code a second time | yes | yes | fresh code |
| Reject a request | yes | yes | fresh code |
| Send a password reset | fresh code | fresh code | fresh code |
| Send an activation to an account that has no password yet | yes | yes | fresh code |
| Find a person | yes | yes | yes |
| Switch an ordinary account off | yes | yes | fresh code and a note |
| Switch a staff account off | yes | not `auth` staff | no |
| Switch an account on, number-change reviews, end sessions | yes | yes | no |
| Grant or remove roles | yes | not privileged ones | no |
| Create or reset staff | fresh code | no | no |

A *fresh code* is a password and authenticator check (`POST /v1/step-up`) at most 5 minutes old. A note is at least 10 characters.

The team's web console (`console/`) shows each role only the actions it may do in this table; the server enforces them.

## Fidelia console

The Fidelia installer screens use a separate `fidelia` audience token. A Fidelia `admin` or `super_admin` signing in to
`product=fidelia`, `app=admin` may use the installer management screens (shops, partner requests, deletion requests, Fidelia users, and app
errors). An `agent` signing in to `product=fidelia`, `app=agent` may enrol a shop and view shops enrolled by that agent. Fidelia's API
enforces these permissions; a Platform (`product=auth`) token is not accepted by Fidelia.

`support` is meant for the phone inbox app. It can run nothing while its password is still the temporary one. Only a `super_admin`
creates, resets or switches off a `support` account: that last action is how a lost phone is shut out.

Fidelia's backend enrols its own `merchant`, `cashier` and `agent` through the service key (`service_staff_roles`); its `admin` and `super_admin` are created only by a `super_admin` of `auth`.

## petitGombo console

The petitGombo back office signs in to `product=petitgombo`, `app=admin`, as `platform_admin`, with an authenticator code. This role is
created by an `auth` super admin and is separate from petitGombo's local mobile staff accounts and their device approval.
The petitGombo API uses `AUTH_SERVICE_KEYS_JSON` for live session introspection; its service key must match `SSO_SERVICE_KEY` on the product
backend. Introspection includes the signed app, authenticator proof, authentication time and temporary-password state.
