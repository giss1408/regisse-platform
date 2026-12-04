#!/usr/bin/env bash
# REAL-BROWSER JOURNEY for the supermarket in the browser (see e2e_supermarket_web.mjs). Needs infra, auth and the supermarket (API and site)
# running, deploy/web.caddy installed in infra/conf.d, system Chrome and Node. Creates a few throwaway accounts and one throwaway retailer.
# HEADFUL=1 shows the browser window. REUSE=1 runs again on the previous seed. NO_SHARED_WORKER=1 plays a browser without shared workers.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/infra"; set -a; source .env; source secrets/e2e_auth.env; set +a
STATE=$(mktemp -d); chmod 777 "$STATE"; trap 'rm -rf "$STATE"' EXIT
WORK="${E2E_WORK:-${TMPDIR:-/tmp}/regisse-web-e2e}"; mkdir -p "$WORK/shots-supermarket"; rm -f "$WORK"/shots-supermarket/*.png
[ -d "$WORK/node_modules/puppeteer-core" ] || (cd "$WORK" && { [ -f package.json ] || echo '{}' > package.json; } && npm install --no-audit --no-fund puppeteer-core@23 >/dev/null) || exit 1
CADDY_IP=$(docker inspect infra-caddy-1 --format '{{(index .NetworkSettings.Networks "infra_net").IPAddress}}')
export PASSWORD="Market-Pass-2026x"
run_py(){ docker run --rm --network infra_net --add-host "auth-api.${DOMAIN}:${CADDY_IP}" --add-host "supermarket-api.${DOMAIN}:${CADDY_IP}" -e DOMAIN -e PASSWORD -e E2E_ADMIN_PHONE -e E2E_ADMIN_PASSWORD -e E2E_ADMIN_TOTP_SECRET \
  -v "$ROOT/tests/web_seed_supermarket.py:/run.py:ro" -v "$ROOT/../supermarket-app/app/web/icons/Icon-192.png:/logo.png:ro" -v "$STATE:/state" python:3.12-slim sh -c "pip install -q --no-cache-dir httpx pyotp 2>&1 | grep -v -e notice -e WARNING; python /run.py $1"; }
if [ "${REUSE:-0}" != 1 ]; then
  echo "== seeding through the APIs"
  run_py 1 || exit 1
  docker exec supermarket-web python manage.py link_sso_user --auth-user-id "$(cat "$STATE/admin_id")" --role platform_admin --name "Admin Web" || exit 1
  run_py 2 || exit 1
  cp "$STATE/seed.env" "$WORK/supermarket-seed.env"
fi
. "$WORK/supermarket-seed.env"
echo "== the browser journey"
cp "$ROOT/tests/flutter_web.mjs" "$ROOT/tests/e2e_supermarket_web.mjs" "$WORK/"
(cd "$WORK" && SHOTS="$WORK/shots-supermarket" HTTP_PORT="${HTTP_PORT:-8080}" node e2e_supermarket_web.mjs)
