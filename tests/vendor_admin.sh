#!/usr/bin/env bash
# eventAfrik vendor e2e support, through real auth and the real API.
#   vendor_admin.sh seed                      -> VENDOR {"vendor_phone","planner_phone","password"}: two activated organizers
#   vendor_admin.sh verify|suspend "Business name"   -> the platform team's decision
#   vendor_admin.sh event-verify|event-unverify <event id>   -> the "page vérifiée" badge
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/infra"; set -a; source .env; source secrets/e2e_auth.env; set +a
CADDY_IP=$(docker inspect infra-caddy-1 --format '{{(index .NetworkSettings.Networks "infra_net").IPAddress}}')
docker run --rm --network infra_net --add-host "auth-api.${DOMAIN}:${CADDY_IP}" --add-host "eventafrik-api.${DOMAIN}:${CADDY_IP}" -e DOMAIN -e E2E_ADMIN_PHONE -e E2E_ADMIN_PASSWORD -e E2E_ADMIN_TOTP_SECRET \
  -v "$ROOT/tests/vendor_admin.py:/run.py:ro" python:3.12-slim sh -c "pip install -q --no-cache-dir httpx pyotp 2>&1 | grep -v -e notice -e WARNING; python /run.py \"\$@\"" _ "$@" | grep '^VENDOR'
