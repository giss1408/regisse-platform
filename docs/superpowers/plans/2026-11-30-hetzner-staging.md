# Hetzner Staging (Sign-in and Scolaris) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run sign-in and Scolaris on a CPX22 staging server, deployable and restorable, with a performance report that sizes production.

**Architecture:** GitHub Actions builds three images and pushes them to GHCR. The server holds clones of `platform` and `scolaris` for
compose files and scripts, and `deploy.sh` pulls an image by commit, with rollback. Caddy gets its own certificates.

**Tech Stack:** Ubuntu 24.04, Docker Compose, Caddy 2.8, Postgres 17, Redis 7, GitHub Actions, bash, Python 3.12 (asyncio, httpx), age, rclone.

**Spec:** `platform/docs/superpowers/specs/2026-11-30-hetzner-staging-design.md` (approved 2026-11-30)

## Global Constraints

- Branch `platform/hetzner-staging` in `platform` and `scolaris`; local commits. Merge and push only at the gate in Task 10.
- Ask the owner before every command that runs on the server.
- No secret in git, in an image or in a chat. No database or Redis port reachable from outside. Nothing is built on the server.
- Local development behaves as today: every new variable defaults to today's value.
- `DOMAIN=staging.regisse.com`; `SITE_SCHEME` empty; `HTTP_PORT=80`; `HTTPS_PORT=443`; `CADDY_GLOBAL_OPTS` empty.
- `PG_MEM_LIMIT=1g`, `PG_SHARED_BUFFERS=256MB`, `PG_EFFECTIVE_CACHE_SIZE=1GB`, `REDIS_MAXMEMORY=256mb`.
- Server layout: `/srv/regisse/platform`, `/srv/regisse/scolaris`, `/srv/regisse/state`.
- Images: `ghcr.io/giss1408/auth-backend`, `.../scolaris-backend`, `.../scolaris-site`, tagged with the full commit id of their repo.
- Pass line at 50 simultaneous users: p95 <= 800 ms, errors < 1 %, memory < 85 %, no steady swapping, average CPU < 70 %.

## Review Focus

- A deploy whose new version never becomes healthy: the previous version answers again and the database is usable (Task 6).
- Running server setup or settings generation a second time: no secret changes, no lost service key (Tasks 1, 4).
- SSH hardening on a server where the new user has no key yet: the script refuses and root login stays (Task 4).
- A backup that cannot reach R2 or has no encryption key: non-zero exit and a line in the log, never "success" (Task 7).
- A load run longer than a 10-minute access token: tokens are refreshed, expiry is not counted as an application error (Task 8).

---

### Task 1: Settings generation that suits `auth`

**Files:**
- Modify: `platform/infra/scripts/make-product-env.sh`
- Create: `platform/auth/platform.env.defaults`
- Test: `platform/tests/test_make_product_env.sh`

**Interfaces:**
- Produces: in a defaults file, `KEY=@random-b64` (base64 of 32 random bytes, created once, kept in `<name>.generated.env`) and
  `KEY=@keep` (value copied from the existing destination file; no line if there is none). `@random` is unchanged.

- [ ] **Step 1: Add failing checks** to the shell test, in its existing `ok`/`bad` style:
  `@random-b64` value decodes to 32 bytes; a second run gives the identical value; `@keep` with no destination writes no line; after
  appending `X={"a":"b"}` to the destination and re-running, the line is unchanged; neither marker is reported as empty.
- [ ] **Step 2:** Run `bash platform/tests/test_make_product_env.sh`. Expected: the new checks FAIL, the old ones PASS.
- [ ] **Step 3:** Implement both markers in the script's embedded Python. Update its header comment.
- [ ] **Step 4:** Write `auth/platform.env.defaults`: `AUTH_ENV=staging`, `AUTH_ISSUER=${URL_SCHEME}auth-api.${DOMAIN}${PORT_SUFFIX}`,
  `AUTH_DATABASE_URL=${DATABASE_URL}`, `AUTH_REDIS_URL=${REDIS_URL}`, `AUTH_RATE_LIMIT_STORAGE=${REDIS_URL}`,
  `AUTH_TRUSTED_PROXY_HOPS=1`, `AUTH_FIELD_ENCRYPTION_KEY=@random-b64`, `AUTH_HASH_KEY=@random-b64`, `AUTH_METRICS_TOKEN=@random`,
  `AUTH_SERVICE_KEYS_JSON=@keep`, `AUTH_PRODUCT_HOOKS_JSON=@keep`.
- [ ] **Step 5: Add a check** that generates an `auth` env in a temporary secrets directory (`SECRETS_DIR`, `INFRA_ENV` with
  `DOMAIN=staging.regisse.com`), runs `add-service-key.sh scolaris` on it, regenerates, and asserts the key is still there and that
  `app.config.Settings(_env_file=<file>)` in the auth virtual environment starts without error.
- [ ] **Step 6:** Run the test. Expected: all PASS. Then `bash platform/tests/test_add_service_key.sh`: all PASS.
- [ ] **Step 7: Commit** `feat(infra): settings for auth can be generated, and keep their service keys`

### Task 2: Images by variable, migrations optional

**Files:**
- Modify: `platform/auth/compose.platform.yaml`, `platform/auth/Dockerfile`, `scolaris/compose.platform.yaml`, `scolaris/backend/Dockerfile`
- Create: `platform/tests/test_deploy_config.sh`

**Interfaces:**
- Produces: compose variables `AUTH_IMAGE` (default `auth-backend:local`), `SCOLARIS_IMAGE` (`scolaris-backend:local`),
  `SCOLARIS_SITE_IMAGE` (`scolaris-site:local`), `RUN_MIGRATIONS` (default `1`, passed to `auth-web` and `scolaris-web`).

- [ ] **Step 1: Failing test:** with no variables, `docker compose config` shows the three `:local` names and `RUN_MIGRATIONS: "1"`;
  with them set, it shows the given values for `web`, `scheduler` and `site`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Parameterise the compose files. Change both start commands to
  `[ "${RUN_MIGRATIONS:-1}" = 0 ] || alembic upgrade head && exec uvicorn ...` (arguments unchanged).
- [ ] **Step 4:** Add a test that runs each built image's command with `alembic` and `uvicorn` replaced by stubs on `PATH`: with `0`
  only uvicorn runs; unset, alembic then uvicorn; a failing alembic means uvicorn does not run.
- [ ] **Step 5:** Run the test, then `make up` for both locally and `curl /healthz`. Expected: PASS and 200.
- [ ] **Step 6: Commit** in both repos `feat: images chosen by variable; migrations can be skipped for a rollback`

### Task 3: Web host names and the staging app

**Files:**
- Create: `scolaris/deploy/install-web.sh`
- Modify: `scolaris/app/env/staging.json`, the install comment in `scolaris/deploy/web.caddy`
- Test: `platform/tests/test_scolaris_web_config.sh`

**Interfaces:**
- Produces: `install-web.sh [--print]` reads `DOMAIN` and `SITE_SCHEME` from `${INFRA_ENV:-<platform>/infra/.env}`, writes
  `<platform>/infra/conf.d/scolaris-web.caddy` and reloads Caddy; `--print` writes to stdout only.

- [ ] **Step 1: Failing test:** with `DOMAIN=localhost`, `SITE_SCHEME=http://` the output equals `web.caddy` byte for byte; with the
  staging values the site is `scolaris.staging.regisse.com` without `http://`, the two `header_up Host` lines name
  `auth-api.staging.regisse.com` and `scolaris-api.staging.regisse.com`, no `localhost` remains, and `caddy validate` (image
  `caddy:2.8-alpine`) accepts it.
- [ ] **Step 2:** Run. Expected: FAIL (script missing).
- [ ] **Step 3:** Implement by substituting the three local names.
- [ ] **Step 4:** Set `env/staging.json` to `{"API_BASE_URL": "https://scolaris-api.staging.regisse.com", "AUTH_BASE_URL": "https://auth-api.staging.regisse.com"}`.
- [ ] **Step 5:** Run the test and `bash platform/tests/test_web_hosts.sh scolaris`. Expected: PASS.
- [ ] **Step 6: Commit** `feat: the web address follows the platform domain; staging app settings`

### Task 4: Server setup script

**Files:**
- Create: `platform/infra/scripts/server-setup.sh`, `platform/infra/staging.env.example`
- Test: `platform/tests/test_server_setup.sh`

**Interfaces:**
- Produces: `ADMIN_USER=<name> ADMIN_SSH_KEY='<public key line>' server-setup.sh` run as root; `DRY_RUN=1` prints each change as
  `+ <command>` and changes nothing.

- [ ] **Step 1: Failing test** inside `ubuntu:24.04` with `DRY_RUN=1`: refuses without `ADMIN_USER` or a key starting with
  `ssh-ed25519`/`ssh-rsa`/`ecdsa-`; the plan creates the user with the key, passwordless sudo and the docker group; installs Docker with
  the Compose plugin, `fail2ban`, `unattended-upgrades`, `age`, `rclone`, `git`, `make`, `python3`; creates a 2 GB swap file; sets the
  Docker log limit (`max-size 10m`, `max-file 3`); creates the three `/srv/regisse` directories owned by the admin; sets
  `PermitRootLogin no` and `PasswordAuthentication no` **after** the key step.
- [ ] **Step 2:** Add the safety check: when the admin's `authorized_keys` would be empty, SSH settings are not touched and the exit code is not 0.
- [ ] **Step 3:** Add the repeat check: a real run twice in a systemd-less container (service actions skipped when `SKIP_SERVICES=1`)
  gives one swap entry in `/etc/fstab`, one key line, and exit 0.
- [ ] **Step 4:** Run. Expected: FAIL. Implement. Run again. Expected: PASS.
- [ ] **Step 5:** Write `staging.env.example` with the Global Constraints values and empty `ACME_EMAIL`, `AGE_RECIPIENT`, `RCLONE_REMOTE`.
- [ ] **Step 6: Commit** `feat(infra): server setup script and staging settings example`

### Task 5: Build and publish images

**Files:**
- Create: `platform/infra/scripts/check-image.sh`
- Modify: `platform/.github/workflows/ci.yml`, `scolaris/.github/workflows/ci.yml`
- Test: `platform/tests/test_check_image.sh`

**Interfaces:**
- Produces: `check-image.sh <image>` exits 1 and names the files if `/app`, `/kit` or `/srv` holds `.env*`, `*.pem`, `*.key`, `*.jks`
  or `*.p12`.

- [ ] **Step 1: Failing test:** a tiny image with `/app/.env` is refused and named; a clean one passes. Run: FAIL. Implement: PASS.
- [ ] **Step 2:** Build the three images locally and run the script on each. Expected: PASS (fix `.dockerignore` if not).
- [ ] **Step 3:** Add an `images` job to each workflow: only on a push to `main`, `needs:` all test jobs of that workflow,
  `permissions: {contents: read, packages: write}`, build (kit as a named build context), run `check-image.sh`, push with the commit tag.
- [ ] **Step 4:** Validate both files with `docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.7`. Expected: no findings in new lines.
- [ ] **Step 5: Commit** in both repos `ci: publish checked images from main`

### Task 6: Deploy and rollback

**Files:**
- Create: `platform/infra/scripts/deploy.sh`
- Test: `platform/tests/test_deploy.sh`

**Interfaces:**
- Consumes: Task 2 variables; `backup.sh`.
- Produces: `deploy.sh <auth|scolaris> <commit> [--rollback]`; `deploy.sh <product> --previous` redeploys the recorded previous commit
  with migrations skipped. `auth` sets `AUTH_IMAGE`; `scolaris` sets `SCOLARIS_IMAGE` and `SCOLARIS_SITE_IMAGE`. State in
  `${STATE_DIR:-/srv/regisse/state}`: `<product>.current`, `<product>.previous` (commit ids) and `<product>.env` (the variables in
  force, for a later manual `docker compose --env-file`). Overrides for tests: `ROOT_DIR`, `BACKUP_CMD`.

- [ ] **Step 1: Failing test** with temporary git repositories and a fake `docker` on `PATH` that logs its calls: order is pull, backup,
  checkout, `up -d --no-build --wait`; state files updated only on success; unknown commit or failed pull stops before backup and
  checkout; failed backup stops before `up`; unhealthy `up` restarts the previous commit with `RUN_MIGRATIONS=0`, keeps `.current`
  and exits 1; unhealthy on the first ever deploy exits 1 and says there is nothing to return to; `--rollback` sets
  `RUN_MIGRATIONS=0`; an unknown product is refused.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Wrap the body in `main() { ...; }; main "$@"; exit` because the checkout may rewrite this very script.
  Product directories: `platform/auth`, `scolaris`.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(infra): deploy a commit's images, roll back when unhealthy`

### Task 7: Backups and a restore from R2

**Files:**
- Modify: `platform/infra/scripts/restore-test.sh`
- Create: `platform/infra/scripts/install-backup-cron.sh`, `platform/infra/scripts/table-counts.sh`
- Test: `platform/tests/test_backup_restore.sh`

**Interfaces:**
- Produces: `table-counts.sh <database>` prints `schema.table<TAB>rows` sorted; `restore-test.sh --counts <dir>` also writes
  `<dir>/<db>.counts` in that format before dropping the scratch database; `install-backup-cron.sh` writes `/etc/cron.d/regisse-backup`
  (02:30 UTC, log `/var/log/regisse-backup.log`), `CRON_FILE` overrides the path.

- [ ] **Step 1: Failing test** on the local stack with a throwaway database and a temporary `age` key: backup with `AGE_RECIPIENT` leaves
  only `.age` files; restore with `AGE_IDENTITY` and `--counts` gives counts identical to `table-counts.sh`; with `SITE_SCHEME` empty,
  a missing `AGE_RECIPIENT` or an unreachable `RCLONE_REMOTE` gives a non-zero exit. `age` is needed on the Mac (`brew install age`).
- [ ] **Step 2:** Run. Expected: FAIL. Implement. Run. Expected: PASS, and the throwaway database is gone.
- [ ] **Step 3: Commit** `feat(infra): nightly backup job and a restore check with row counts`

### Task 8: Load test and report

**Files:**
- Create: `platform/tests/load/{seed.py,load.py,report.py,test_report.py,requirements.txt}`, `platform/infra/scripts/perf-sample.sh`
- Modify: `platform/.gitignore` (`tests/load/accounts*.json`)

**Interfaces:**
- `seed.py --auth URL --api URL --admin-file FILE --create-school-cmd CMD --out accounts.json [--schools 3] [--pupils 500]`: each school
  has a director, 2 accountants and 3 teachers activated through the relay (18 accounts, under the sign-in limits), 12 classes, fees,
  pupils and a timetable, all through the API. Phone numbers are test numbers. `accounts.json` is written mode 600.
- `load.py --auth URL --api URL --accounts FILE --users 10,25,50,100 --seconds 300 --out requests.csv`: each virtual user waits 2-5 s
  between requests. Mix: dashboard 25, pupil list 25, pupil account 20, timetable 10, payment 15, attendance 5, each sent with an
  account whose role allows it. One refresh task per account; the users share its token.
- `perf-sample.sh OUT.csv [seconds=5]`: `ts,cpu_pct,mem_used_pct,swap_used_mb,swapin_pages_s` until stopped.
- `report.evaluate(step: StepStats, server: ServerStats) -> list[str]` (empty = pass), with `StepStats(users, p95_ms, error_rate)` and
  `ServerStats(cpu_avg_pct, mem_max_pct, swapping_share)`; `report.py requests.csv server.csv` prints a Markdown table per step.

- [ ] **Step 1: Failing tests** for `evaluate`: `p95_ms=800, error_rate=0.0099, mem=84.9, cpu=69.9, swapping_share=0.5` passes; each of
  `801`, `0.01`, `85`, `70`, `0.51` fails with a line naming that measure; a step with no server samples fails as "not measured".
  Also: HTTP 401 followed by a successful retry after refresh is not an error.
- [ ] **Step 2:** `python -m pytest platform/tests/load -q`. Expected: FAIL. Implement. Expected: PASS.
- [ ] **Step 3:** Run seed (`--schools 1 --pupils 30`) and load (`--users 2 --seconds 720`) against the local stack, so the run crosses
  one token expiry. Expected: error rate 0, a report is printed. Delete the local credentials file.
- [ ] **Step 4: Commit** `test: seeding, load test and pass-line report for staging`

### Task 9: Runbook

**Files:**
- Create: `platform/docs/staging.md`

- [ ] **Step 1:** Write the steps in this order, each with who does it, the command, and what proves it worked: owner creates the server,
  firewall (22 from own address; 80, 443 anywhere), three DNS records (proxy off), R2 bucket and token, `age` key pair; server setup;
  clone both repos; `infra/.env` from the example; `make init`; `make up`; `new-product.sh auth`; generate the `auth` env;
  `add-service-key.sh scolaris`; `new-product.sh scolaris --max-body 6MB`; generate the Scolaris env; `install-web.sh`; rclone remote;
  backup cron and one manual backup; `deploy.sh auth`, `deploy.sh scolaris`; platform admin (`create-admin`); smoke checks; outside
  port check (`nc -z` finds only 22, 80, 443); rollback drill; restore on the owner's Mac from R2 (the private key stays there);
  performance run; how to delete the server.
- [ ] **Step 2:** Check every command and path in it exists in the repo (`bash -n`, `test -f`).
- [ ] **Step 3: Commit** `docs: staging runbook`

### Task 10: Gate, then go live on staging

- [ ] **Step 1:** Run every new shell test, the `kit`, `auth` and Scolaris suites, and the local `e2e_scolaris.sh`. All pass.
- [ ] **Step 2: Ask the owner** to approve merging `platform/hetzner-staging` into `main` in both repos and pushing. On yes: merge, push,
  wait for CI. `platform` first (the Scolaris build uses its kit).
- [ ] **Step 3: Owner** makes the three GHCR packages public and does the account steps of the runbook.
- [ ] **Step 4:** Follow the runbook, asking before each server command.
- [ ] **Step 5: Owner** signs in and records a payment in the browser and in the staging APK
  (`flutter build apk --dart-define-from-file=env/staging.json`).
- [ ] **Step 6:** Write `platform/docs/staging-performance.md` from `report.py`, with a recommendation for the production size and the
  note that times were measured from Germany, not Côte d'Ivoire.
