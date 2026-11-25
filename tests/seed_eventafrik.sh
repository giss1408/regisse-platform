#!/usr/bin/env bash
# Seeds a wedding and a funeral (with guests and one contribution) through auth and the eventAfrik API; prints `SEED {json}` with the invitation tokens.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/infra"; set -a; source .env; source secrets/e2e_auth.env; set +a
CADDY_IP=$(docker inspect infra-caddy-1 --format '{{(index .NetworkSettings.Networks "infra_net").IPAddress}}')
docker run --rm --network infra_net --add-host "auth-api.${DOMAIN}:${CADDY_IP}" --add-host "eventafrik-api.${DOMAIN}:${CADDY_IP}" -e DOMAIN -e E2E_ADMIN_PHONE -e E2E_ADMIN_PASSWORD -e E2E_ADMIN_TOTP_SECRET \
  -v "$ROOT/tests/seed_eventafrik.py:/run.py:ro" python:3.12-slim sh -c "pip install -q --no-cache-dir httpx pyotp 2>&1 | grep -v -e notice -e WARNING; python /run.py" | grep '^SEED '
