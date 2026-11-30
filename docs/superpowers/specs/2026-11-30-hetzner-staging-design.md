# Staging on Hetzner (sign-in and Scolaris): design

Date: 2026-11-30. Status: waiting for the owner's approval. Size: a project.
Covers phases 0 and 1 of the rollout, on staging only. Narrows Phase 1 of `docs/platform/MIGRATION_PLAN.md`.

## Intent

All products should end up online as something a customer can use. First: run sign-in and Scolaris on one rented server, learn how it
performs, and only then create production.

## Goals

- Scolaris works in a browser and in the Android app against the staging server, over HTTPS.
- A new version is deployed with one command, and the previous one can be brought back.
- A database backup leaves the server encrypted and has been restored once.
- A repeatable load test says whether this server size is enough, and what production needs.

## Non-goals

- Production, real schools, real pupil data, real payments or automatic WhatsApp.
- Other products. Google Play release. Cloudflare proxy and firewall rules for it (production).
- Monitoring dashboards and alerts (the monitoring stack needs about 768 MB; it comes with production).

## Anti-goals (failure even if it "works")

- A secret in git, in an image or in a chat.
- A database or Redis port reachable from the internet.
- Anything built on the server.
- Local development changing behaviour.

## Facts this relies on

- Owner decisions: option A, staging on CPX22 (2 vCPU, 4 GB, 80 GB, x86). Germany is the proposed location.
- `regisse.com` already uses Cloudflare name servers; its mail records are Cloudflare email routing. No nameserver move is needed.
- `new-product.sh` serves a product's API at `<product>-api.<DOMAIN>`.
- `auth` and `scolaris-web` run `alembic upgrade head` when they start.
- The GitHub repositories are public.

## Approaches

| | Gives | Costs |
|---|---|---|
| **A. Compose on one server, images built by GitHub (chosen by the owner)** | reuses the platform scripts, rollback by image tag | one server |
| B. Coolify or Dokploy | deploy by clicking | another layer in 4 GB; proxy and database scripts redone |
| C. k3s | failover across servers | too much to run alone |

## Design

### Names (DNS only, not proxied)

`DOMAIN=staging.regisse.com`, so no platform script changes its naming.

| Name | Serves |
|---|---|
| `auth-api.staging.regisse.com` | sign-in, for the phone app |
| `scolaris-api.staging.regisse.com` | Scolaris API, for the phone app |
| `scolaris.staging.regisse.com` | Scolaris in the browser |

Caddy gets Let's Encrypt certificates itself. Cloudflare's free certificate does not cover two levels, which is why the records are
not proxied. Production will use one-level names behind the proxy.

### Server

A script `platform/infra/scripts/server-setup.sh`, safe to run twice, on Ubuntu 24.04: a non-root sudo user, SSH keys only, no root
login, unattended security updates, fail2ban, Docker with the Compose plugin, 2 GB swap, bounded container logs. The Hetzner Cloud
Firewall allows 22 from the owner's address and 80 and 443 from anywhere. It is the firewall that counts: Docker's published ports
bypass `ufw`.

### Memory on 4 GB

`PG_MEM_LIMIT=1g`, `PG_SHARED_BUFFERS=256MB`, `PG_EFFECTIVE_CACHE_SIZE=1GB`, `REDIS_MAXMEMORY=256mb`.
Limits: Postgres 1024, Redis 768, Caddy 256, auth 576, Scolaris 576 = 3200 MB, which leaves under 1 GB for the system, plus the swap.

### Images and deployment

- GitHub Actions in `platform` and `scolaris` build `auth-backend`, `scolaris-backend` and `scolaris-site` after the tests pass on
  `main`, and push them to `ghcr.io/giss1408/...` tagged with the commit.
- Compose files take the image name from a variable and keep today's local name as the default.
- The server holds clones of `platform` and `scolaris` side by side, for compose files and scripts only. `deploy.sh` checks out the
  Scolaris commit it deploys; for `auth` it takes only that commit's compose file, so the platform scripts stay current. It starts with
  `--no-build`.
- The owner makes the three packages public, so the server holds no GitHub token. Before that, check that no image contains an env
  file or key (`.dockerignore`, and a look inside the image).
- `platform/infra/scripts/deploy.sh <product> <commit>` on the server: back up the product database, pull, start, wait until healthy,
  record the commit. If it is not healthy, report it and start the previous commit.
- Deploys are started from the owner's machine over SSH. GitHub does not log in to the server.

### Rollback and migrations

An older image cannot run `alembic upgrade head` against a database that already has a newer revision: it stops with an unknown
revision. Both start commands therefore skip migrations when `RUN_MIGRATIONS=0`, and `deploy.sh --rollback` sets it. Migrations must
only add (`platform/docs/app-config.md`). A release that breaks that rule is rolled back by restoring the backup taken before it.

### Settings and secrets

Generated on the server with the existing scripts (`make init`, `new-product.sh`, `add-service-key.sh`, `make-product-env.sh`).
`SCO_ENV=staging` stays, so test numbers work and WhatsApp stays in `log` mode (sends nothing). The web proxy file takes the host
names from `DOMAIN` instead of `scolaris.localhost`, and the local default stays.

### Backups

The existing `backup.sh`, nightly by cron, encrypted with an `age` key whose private half never reaches the server, copied to a
Cloudflare R2 bucket with a token limited to that bucket. `restore-test.sh` runs once, from the R2 copy.

### Test data and the Android app

A platform administrator (authenticator code) and invented schools, staff and pupils, created by a seeding script. `env/staging.json`
points at the staging names (today it equals production). A staging APK is installed by hand; release signing belongs to production.

### Performance test

A script run from the owner's Mac against staging, with sign-in done once beforehand so the sign-in rate limits are not what is
measured. Data: 3 schools with 500 pupils each. Traffic: mostly reading (dashboard, pupil list, a pupil's account, timetable) and some
writing (payments, attendance). Steps of 10, 25, 50 and 100 simultaneous users, 5 minutes each. A second script on the server records
CPU, memory and swap.

Proposed pass line at **50 simultaneous users** (a proposal; the owner changes it if more is expected):

| Measure | Pass |
|---|---|
| Requests answered within 800 ms | at least 95 % |
| Failed requests | under 1 % |
| Memory used | under 85 %, no steady swapping |
| CPU, average over the step | under 70 % |

The result is a short report with a recommendation for the production size. Times measured from Germany do not show what a user in
Côte d'Ivoire feels: someone there should try the staging site before production.

## What the owner does

1. Create the server (Ubuntu 24.04, CPX22, own public SSH key, the firewall above).
2. Add three DNS records (A, and AAAA if used) at Cloudflare, proxy off.
3. Create the R2 bucket and its token, and an `age` key pair; keep the private key off the server.
4. Make the three GitHub packages public.
5. Approve every command run on the server.

## Done when

- The three names load over HTTPS; only ports 22, 80 and 443 answer from outside.
- Sign-in and a payment entry work in the browser and in the staging APK.
- Deploy and rollback have each been run once.
- A backup from R2 restores into a scratch database with matching row counts.
- The performance report exists.

## Left to the builder

Load test tool (preferring one that needs no new service), workflow layout, script internals.

## Cost

CPX22 €19.99 a month in Germany, excluding VAT (Hetzner's page, 2026-11-30). A powered-off server is still billed; delete it when not
needed.
