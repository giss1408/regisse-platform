# Staging server: step by step

Design: `superpowers/specs/2026-11-30-hetzner-staging-design.md`. Test data only. Who does a step is in brackets: **[you]** in a web
console or on your Mac, **[server]** a command on the server (Claude asks before running any of these).

Never paste a password, token or private key into a chat. Replace `<SERVER_IP>`, `<ADMIN>` (your new user name, e.g. `regis`).

## 1. Before the server [you]

1. An SSH key on your Mac: `ls ~/.ssh/id_ed25519.pub || ssh-keygen -t ed25519`.
2. The encryption key for backups, kept on your Mac only: `brew install age rclone && age-keygen -o ~/regisse-hetzner-backup-key.txt && chmod 600 ~/regisse-hetzner-backup-key.txt`.
   Note the line `public key: age1...`. Keep a copy of the file somewhere safe: without it the backups cannot be read.
3. Cloudflare > R2: create the bucket `regisse-staging-backups`, then an API token with **Object Read & Write limited to that bucket**.
   Note the Access Key ID, the Secret Access Key and your account's S3 endpoint.

## 2. The server [you]

Hetzner Console > Add Server: Germany, **Ubuntu 24.04**, **CPX22**, your public SSH key, name `regisse-staging`.
Firewall (attach it at creation): inbound TCP 22 from **your IP only**, TCP 80 and 443 from anywhere. Nothing else.
Your home IP can change: if SSH stops answering, update the rule.

Cloudflare > DNS for `regisse.com`, **proxy off (grey cloud)**, A records (and AAAA if you use IPv6) to `<SERVER_IP>`:
`auth-api.staging`, `scolaris-api.staging`, `scolaris.staging`.
Proof: `dig +short scolaris.staging.regisse.com` prints `<SERVER_IP>`.

## 3. First setup [server]

The merge to `main` must be done and CI green (images published) before this. Both GitHub repositories must be public: the server
clones them and holds no GitHub token.

First run, as root (creates your user; root login stays open):

```
scp platform/infra/scripts/server-setup.sh root@<SERVER_IP>:/root/
ssh root@<SERVER_IP> "ADMIN_USER=<ADMIN> ADMIN_SSH_KEY='$(cut -d' ' -f1,2 ~/.ssh/id_ed25519.pub)' bash /root/server-setup.sh"
```
Proof: `ssh <ADMIN>@<SERVER_IP> 'sudo -n true && docker ps && swapon --show'` works. **If it does not, stop here**: fix it as root.

Second run, logged in as your user (closes root and password logins):

```
scp platform/infra/scripts/server-setup.sh <ADMIN>@<SERVER_IP>:/tmp/
ssh <ADMIN>@<SERVER_IP> "sudo HARDEN_SSH=1 ADMIN_USER=<ADMIN> bash /tmp/server-setup.sh"
```
Proof: a new `ssh <ADMIN>@<SERVER_IP>` works and `ssh root@<SERVER_IP>` is refused.

```
cd /srv/regisse
git clone https://github.com/giss1408/regisse-platform.git platform
git clone https://github.com/giss1408/scolaris.git scolaris
cd platform/infra
cp staging.env.example .env && chmod 600 .env && nano .env     # ACME_EMAIL, AGE_RECIPIENT, RCLONE_REMOTE=r2:regisse-staging-backups
make init
make up
```
Proof: `docker compose ps` shows caddy, postgres and redis healthy.

## 4. Make the images public [you]

GitHub > your profile > Packages > `auth-backend`, `scolaris-backend`, `scolaris-site` > Package settings > Change visibility >
Public. Proof, on the server: `docker pull ghcr.io/giss1408/auth-backend:$(git -C /srv/regisse/platform rev-parse HEAD)`.

## 5. Databases, settings, web address [server, in `/srv/regisse/platform/infra`]

```
scripts/new-product.sh auth
scripts/make-product-env.sh auth ../auth/.env.platform --defaults ../auth/platform.env.defaults
scripts/add-service-key.sh scolaris
scripts/new-product.sh scolaris --max-body 6MB
scripts/make-product-env.sh scolaris ../../scolaris/.env.platform --defaults ../../scolaris/platform.env.defaults
../../scolaris/deploy/install-web.sh
```
Proof: neither `make-product-env.sh` run prints `EMPTY OR UNRESOLVED`.

## 6. Backups, before the first deploy [server]

A deploy backs up first, and a server refuses local-only backups, so this comes now. Type the R2 values yourself:

```
read -p "Access key id: " ID; read -sp "Secret access key: " SECRET; echo; read -p "S3 endpoint (https://...r2.cloudflarestorage.com): " EP
rclone config create r2 s3 provider=Cloudflare access_key_id="$ID" secret_access_key="$SECRET" endpoint="$EP" acl=private no_check_bucket=true >/dev/null; unset SECRET
scripts/backup.sh
sudo scripts/install-backup-cron.sh
```
Proof: `backup.sh` ends with `pushed to r2:...`; `rclone ls r2:regisse-staging-backups` lists `.age` files only.

## 7. Deploy [server]

```
scripts/deploy.sh auth "$(git -C /srv/regisse/platform rev-parse origin/main)"
scripts/deploy.sh scolaris "$(git -C /srv/regisse/scolaris rev-parse origin/main)"
docker exec -it auth-web python -m app.cli create-admin --phone <your number> --name "<your name>" --role super_admin
```
The last command asks for a password (12+ characters) and prints the authenticator secret: put it in your authenticator app now.

A later version: `git -C /srv/regisse/platform pull --ff-only` (platform scripts and `auth`) or `git -C /srv/regisse/scolaris fetch`, then
`deploy.sh` with the new commit. Back one version: `scripts/deploy.sh scolaris --previous`.
To restart a service by hand, in its folder: `docker compose -f compose.platform.yaml up -d` (Scolaris) or
`docker compose -f compose.deployed.yaml up -d` (in `platform/auth`). The deployed images come from the `.env` that `deploy.sh` wrote there.
The database is not rolled back. If a release removed or renamed columns, restore the backup taken just before it.

## 7b. Adding eventAfrik

Memory: its limits (web 512 MB, site 1 GB for the Status video) push the sum of all limits past the server's 4 GB. Measured use on the Mac
is far lower (about 190 MB and 150 MB), but watch `docker stats` while videos are made.

1. **[you]** Cloudflare DNS, proxy off: `eventafrik.staging` and `eventafrik-api.staging` to `<SERVER_IP>`.
2. **[you]** After CI is green on `main` of eventAfrik: make the packages `eventafrik-backend` and `eventafrik-site` public.
3. **[server]**
```
cd /srv/regisse && git -C platform pull --ff-only && git clone https://github.com/giss1408/eventAfrik.git eventAfrik
cd platform/infra
scripts/new-product.sh eventafrik --max-body 1MB
scripts/add-service-key.sh eventafrik
(cd ../auth && docker compose -f compose.deployed.yaml up -d --wait)      # auth reads the new key: a few seconds without sign-in
scripts/make-product-env.sh eventafrik ../../eventAfrik/.env.platform --defaults ../../eventAfrik/platform.env.defaults
scripts/deploy.sh eventafrik "$(git -C /srv/regisse/eventAfrik rev-parse origin/main)"
../../eventAfrik/deploy/install-web.sh
```
Proof: `make-product-env.sh` prints no `EMPTY OR UNRESOLVED`; `https://eventafrik.staging.regisse.com/healthz` answers 200.

4. **[you]** Give your super admin the role `platform_admin` of product `eventafrik` (auth admin API, `POST /v1/admin/memberships`), then
   open `/equipe` on the site to set the prices and the numbers that receive payments.

`git -C platform pull` moves the platform scripts and proxy files to the latest `main`; auth itself changes only with `deploy.sh auth`.

## 7c. Adding the supermarket

Memory: web 512 MB, maintenance 192 MB, site 64 MB as limits; measured about 190, 45 and 10 MB. Uploaded product images live in the
compose volume `supermarket_media` (shared read-only with the site): it is not in the database backups, so copy it out before you
remove the volume or move servers (`docker run --rm -v supermarket_media:/m -v "$PWD":/b alpine tar czf /b/media.tgz -C /m .`).

1. **[you]** Cloudflare DNS, proxy off: `supermarket.staging` and `supermarket-api.staging` to `<SERVER_IP>`.
2. **[you]** After CI is green on `main` of supermarket-app (the `images` job): make the packages `supermarket-backend` and
   `supermarket-site` public.
3. **[server]** The GitHub repository is called `supeermarket-app`; the folder on the server must be `supermarket-app` (deploy.sh looks there).
```
cd /srv/regisse && git -C platform pull --ff-only && git clone https://github.com/giss1408/supeermarket-app.git supermarket-app
cd platform/infra
scripts/new-product.sh supermarket --max-body 6MB
scripts/add-service-key.sh supermarket
(cd ../auth && docker compose -f compose.deployed.yaml up -d --wait)      # auth reads the new key: a few seconds without sign-in
scripts/make-product-env.sh supermarket ../../supermarket-app/.env.platform --defaults ../../supermarket-app/platform.env.defaults
scripts/deploy.sh supermarket "$(git -C /srv/regisse/supermarket-app rev-parse origin/main)"
../../supermarket-app/deploy/install-web.sh      # both addresses; run it again after any new-product.sh supermarket
```
Proof: `make-product-env.sh` prints no `EMPTY OR UNRESOLVED`; `https://supermarket-api.staging.regisse.com/readyz` and
`https://supermarket.staging.regisse.com/` answer 200.

## 7d. Adding Fidelia (API and worker; the admin web app follows separately)

Test data only: `platform.env.defaults` sets `FIDELIA_ENV=test` and `MOBILE_MONEY_PROVIDER=fake` (simulated payments). Production is a separate,
owner-approved cutover (data move from Render/Neon, real payments, Cloudflare origin secret, apps rebuilt). Memory: web and worker 768 MB
each as limits; measured about 120 MB each. Uploaded media (videos up to 150 MB, converted by the worker with ffmpeg) live in the compose
volume `fidelia_media`, not in the database backups.

1. **[you]** Cloudflare DNS, proxy off: `fidelia-api.staging` to `<SERVER_IP>`.
2. **[you]** After CI is green on `main` of the `fidelia` repository (job `platform-image` in "CI — Build & Security Scan"): make the package `fidelia-backend` public.
3. **[server]** The Fidelia code is the `fidelia` repository (it replaced `djassa-BE`, and its history contains it). The folder keeps its old name,
   `fidelia/fidelia-BE`: deploy.sh looks there, and the compose file finds the kit at `../../../platform/kit`. A server that still has the
   `djassa-BE` clone there only changes its address: `git -C /srv/regisse/fidelia/fidelia-BE remote set-url origin https://github.com/giss1408/fidelia.git && git -C /srv/regisse/fidelia/fidelia-BE fetch`.
   `wire-hooks.sh` without `--restart`: that option would recreate auth from the platform checkout's compose file instead of the deployed one.
```
cd /srv/regisse && git -C platform pull --ff-only && mkdir -p fidelia && git clone https://github.com/giss1408/fidelia.git fidelia/fidelia-BE
cd platform/infra
scripts/new-product.sh fidelia --max-body 160MB
scripts/add-service-key.sh fidelia
scripts/wire-hooks.sh --products fidelia                                     # number-change hook key, both sides (flariane is not on staging)
(cd ../auth && docker compose -f compose.deployed.yaml up -d --wait)      # auth reads the key and the hook: a few seconds without sign-in
scripts/make-product-env.sh fidelia ../../fidelia/fidelia-BE/backend-api/.env.platform --defaults ../../fidelia/fidelia-BE/backend-api/platform.env.defaults
scripts/deploy.sh fidelia "$(git -C /srv/regisse/fidelia/fidelia-BE rev-parse origin/main)"
scripts/wire-hooks.sh --products fidelia --check                             # wrong key 403, right key ok
```
Proof: `make-product-env.sh` prints no `EMPTY OR UNRESOLVED`; `https://fidelia-api.staging.regisse.com/healthz` answers 200 and
`/api/internal/phone-changed` answers 404 there; `--check` reports the fidelia hook OK.

## 7e. Adding Flariane (API and worker; the apps are phones, nothing to host)

Test data only: `platform.env.defaults` sets `FLR_ENV=staging`, WhatsApp and push in `log` mode (nothing is sent), uploads on the server's disk.
The live service on Render is not touched: this is a second, separate instance with its own database. Memory: web 512 MB, worker 384 MB as
limits. Uploaded screenshots live in the compose volume `uploads`, not in the database backups. Sign-in through auth is on (`FLR_SSO_ENABLED=1`).

1. **[you]** Cloudflare DNS, proxy off: `flariane-api.staging` to `<SERVER_IP>`.
2. **[you]** After CI is green on `main` of `flariane` (job `images`): make the package `flariane-backend` public.
3. **[server]**
```
cd /srv/regisse && git -C platform pull --ff-only && git clone https://github.com/giss1408/flariane.git flariane
cd platform/infra
scripts/new-product.sh flariane --max-body 12MB
scripts/add-service-key.sh flariane
scripts/make-product-env.sh flariane ../../flariane/.env.platform --defaults ../../flariane/platform.env.defaults
scripts/wire-hooks.sh --products flariane,fidelia                            # number-change hook key, both sides (drop fidelia if it is not on staging)
(cd ../auth && docker compose -f compose.deployed.yaml up -d --wait)      # auth reads the key and the hook: a few seconds without sign-in
scripts/deploy.sh flariane "$(git -C /srv/regisse/flariane rev-parse origin/main)"
scripts/wire-hooks.sh --products flariane,fidelia --check                    # wrong key 403, right key ok
```
`--max-body 12MB`: a cart screenshot is at most 10 MB (`FLR_MAX_UPLOAD_MB`).
Proof: `make-product-env.sh` prints no `EMPTY OR UNRESOLVED`; `https://flariane-api.staging.regisse.com/healthz` and `/readyz` answer 200;
`/internal/phone-changed` answers 404 there; `--check` reports the flariane hook OK.

4. **[you, on your Mac]** The first super admin. The setup token is `FLR_SETUP_TOKEN` in `/srv/regisse/flariane/.env.platform` on the server: read it there
   and type it when the script asks (never paste it into a chat).
```
cd flariane && FLR_API_BASE_URL=https://flariane-api.staging.regisse.com python3 setup_admin.py
```
It prints the authenticator key to put in your authenticator app. Then run the admin app against staging and sign in:
`cd admin_app && flutter run --dart-define=API_BASE_URL=https://flariane-api.staging.regisse.com --dart-define=AUTH_BASE_URL=https://auth-api.staging.regisse.com`
(the customer app takes the same two flags). The first device of the first admin is approved automatically, later devices are approved from an approved one.
Not on staging yet: metrics (`/metrics` is not in Flariane's `main`), so monitoring does not scrape it; the container logs are collected.

## 7f. Adding Gombos (API, worker and scheduler; the team console is separate)

Test data only: mock messaging, payment and map providers (the Django defaults), identity checked by staff review. Memory: web 512 MB, worker 384 MB,
beat 192 MB as limits. Uploaded verification photos live in the compose volume `verification_data` (private; never in a public folder), not in the
database backups: copy it out before removing the volume or moving servers. Plain PostgreSQL is enough (no `--postgis`).

1. **[you]** Cloudflare DNS, proxy off: `gombos-api.staging` to `<SERVER_IP>`.
2. **[you]** After CI is green on `main` of `mainsUtiles` (job `images`): make the package `gombos-backend` public.
3. **[server]** The GitHub repository is `mainsUtiles`; the folder on the server must be `gombos` (deploy.sh looks there).
```
cd /srv/regisse && git -C platform pull --ff-only && git clone https://github.com/giss1408/mainsUtiles.git gombos
cd platform/infra
scripts/new-product.sh gombos --max-body 6MB
scripts/add-service-key.sh gombos
(cd ../auth && docker compose -f compose.deployed.yaml up -d --wait)      # auth reads the new key: a few seconds without sign-in
scripts/make-product-env.sh gombos ../../gombos/.env.platform --defaults ../../gombos/platform.env.defaults
scripts/deploy.sh gombos "$(git -C /srv/regisse/gombos rev-parse origin/main)"
```
Proof: `make-product-env.sh` prints no `EMPTY OR UNRESOLVED`; `https://gombos-api.staging.regisse.com/healthz` answers 200; `docker compose ps` in
`/srv/regisse/gombos` shows web (healthy), worker and beat running.

4. **[you]** Sign in to the team console as a `platform_admin` of product `gombos`: create the account in the console (Staff > Create) or give an existing
   super admin the role through the auth admin API (`POST /v1/admin/memberships`). The console's address must be in `CONSOLE_CORS_ORIGINS`
   (`platform.env.defaults` assumes `https://regisse-console.onrender.com`: change it there if the console lives elsewhere, then run `make-product-env.sh` again and
   `docker compose -f compose.platform.yaml up -d` in `/srv/regisse/gombos`). The console must also point at `https://gombos-api.staging.regisse.com`
   (`VITE_GOMBOS_API_BASE`) and its CSP must list that host (already so in `console/render.yaml`).
Not on staging yet: metrics (Gombos exposes no `/metrics`), so monitoring does not scrape it; the container logs are collected.

## 8. Checks [you, on your Mac]

```
for u in https://auth-api.staging.regisse.com/healthz https://scolaris-api.staging.regisse.com/healthz https://scolaris.staging.regisse.com/ \
         "https://scolaris.staging.regisse.com/api/v1/app-config?app=scolaris&platform=web"; do curl -s -o /dev/null -w "%{http_code} $u\n" "$u"; done
for p in 22 80 443 2019 5432 6379 8000; do nc -z -G 3 <SERVER_IP> $p 2>/dev/null && echo "open $p" || echo "closed $p"; done
```
Proof: four `200`; only 22, 80 and 443 open.

Rollback drill, once a second version exists: deploy it, run `--previous`, check the site, deploy it again.

## 8b. Monitoring, self-hosted on this server [server, in `/srv/regisse/platform/infra`]

Owner decision 2026-12-07: no outside account. The agent (Alloy) scrapes every API's `/metrics` and the exporters, and collects the
container logs; VictoriaMetrics keeps metrics 30 days, Loki logs 14 days; vmalert evaluates `monitoring/alerts.yaml`; Alertmanager sends
to Telegram; Grafana shows the "Platform overview" dashboard. About 0.6-0.9 GB of memory in all.

```
scripts/make-monitoring.sh     # monitor DB/Redis users, monitoring/.env, Grafana password, Alertmanager file (alerts only in Grafana until Telegram is set)
# copy each API's metrics token into monitoring/.env (AUTH_, SCOLARIS_, EVENTAFRIK_, SUPERMARKET_, FIDELIA_METRICS_TOKEN; see .env.example)
make monitoring-up
```
Grafana [you, on your Mac]: `ssh -N -L 3000:127.0.0.1:3000 regis@<SERVER_IP>`, then http://localhost:3000, user `admin`, password
`GRAFANA_ADMIN_PASSWORD` in `monitoring/.env` (read it on the server; never paste it into a chat). Port 3000 is bound to loopback only.

Telegram [you]: create a bot with @BotFather, write any message to it, open `https://api.telegram.org/bot<TOKEN>/getUpdates` for
`chat.id`. Put `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` into `monitoring/.env` yourself, then `scripts/make-alertmanager.sh` and
`docker compose -f monitoring/compose.yaml --env-file monitoring/.env restart alertmanager`.

Proof: in Grafana > Explore, `up` is 1 for auth, scolaris, eventafrik, supermarket, fidelia, postgres, redis, node, containers; `{host="regisse-staging"}`
in Loki shows log lines; vmalert lists 18 rules. Outside check: monitoring on the box cannot report the box itself down. Add a free
uptime check (UptimeRobot or Healthchecks.io) on `https://auth-api.<DOMAIN>/healthz`.

## 9. Restore from R2 [you, on your Mac; the private key stays there]

Right after a backup, on the server: `/srv/regisse/platform/infra/scripts/table-counts.sh db_scolaris > /tmp/scolaris.counts`.
On the Mac, with the local platform running and an `rclone` remote `r2` set up as in step 6:

```
mkdir -p /tmp/r2-restore && rclone copy r2:regisse-staging-backups /tmp/r2-restore
cd platform/infra
{ grep -v '^BACKUP_DIR=' .env; echo BACKUP_DIR=/tmp/r2-restore; } > /tmp/r2-restore.env && chmod 600 /tmp/r2-restore.env
INFRA_ENV=/tmp/r2-restore.env AGE_IDENTITY=$HOME/regisse-hetzner-backup-key.txt scripts/restore-test.sh --counts /tmp/r2-counts
diff /tmp/r2-counts/db_scolaris.counts <(ssh <ADMIN>@<SERVER_IP> cat /tmp/scolaris.counts) && echo "same rows"
rm -rf /tmp/r2-restore /tmp/r2-restore.env /tmp/r2-counts
```
The restore check takes the newest dump of each database, so use counts taken after that backup.

## 10. Performance run [you on the Mac, one command on the server]

```
cd platform/tests/load && uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python -r requirements.txt
umask 077; nano admin.json        # {"phone": "...", "password": "...", "totp_secret": "..."} of the super admin from step 7
.venv/bin/python seed.py --auth https://auth-api.staging.regisse.com --api https://scolaris-api.staging.regisse.com --admin-file admin.json \
  --create-school-cmd "ssh <ADMIN>@<SERVER_IP> docker exec scolaris-web python -m app.cli create-school" --out accounts.json
```
Wait 15 minutes (sign-in limits), then start the sampler **on the server** and leave it running:
`/srv/regisse/platform/infra/scripts/perf-sample.sh /tmp/server.csv 5`

```
.venv/bin/python load.py --auth https://auth-api.staging.regisse.com --api https://scolaris-api.staging.regisse.com --accounts accounts.json \
  --users 10,25,50,100 --seconds 300 --out requests.csv
```
Stop the sampler (Ctrl-C), then: `scp <ADMIN>@<SERVER_IP>:/tmp/server.csv . && .venv/bin/python report.py requests.csv server.csv`.
Then delete `admin.json` and `accounts.json`. These times are measured from where your Mac is: ask someone in Côte d'Ivoire to try the
site too.

## 11. Stop paying

A powered-off server is still billed. Hetzner Console > the server > Delete, then remove the three DNS records. Backups stay in R2.
