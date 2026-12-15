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
| Create or reset staff | yes | no | no |

A *fresh code* is a password and authenticator check (`POST /v1/step-up`) at most 5 minutes old. A note is at least 10 characters.

The team's web console (`console/`) shows each role only the actions it may do in this table; the server enforces them.

`support` is meant for the phone inbox app. It can run nothing while its password is still the temporary one. Only a `super_admin`
creates, resets or switches off a `support` account: that last action is how a lost phone is shut out.

Fidelia's backend enrols its own `merchant`, `cashier` and `agent` through the service key (`service_staff_roles`); its `admin` and `super_admin` are created only by a `super_admin` of `auth`.
