#!/usr/bin/env bash
# REAL-BROWSER JOURNEY for Scolaris in the browser (see e2e_scolaris_web.mjs). Needs infra, auth (with the scolaris product) and scolaris (API and
# site) running, deploy/web.caddy installed in infra/conf.d, system Chrome and Node. Creates a throwaway school.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/infra"; set -a; source .env; source secrets/e2e_auth.env; set +a
STATE=$(mktemp -d); chmod 777 "$STATE"; trap 'rm -rf "$STATE"' EXIT
WORK="${E2E_WORK:-${TMPDIR:-/tmp}/regisse-web-e2e}"; mkdir -p "$WORK/shots"; rm -f "$WORK"/shots/*.png
[ -d "$WORK/node_modules/puppeteer-core" ] || (cd "$WORK" && { [ -f package.json ] || echo '{}' > package.json; } && npm install --no-audit --no-fund puppeteer-core@23 >/dev/null) || exit 1
CADDY_IP=$(docker inspect infra-caddy-1 --format '{{(index .NetworkSettings.Networks "infra_net").IPAddress}}')
export DIRECTOR_PHONE="07$(printf '%08d' $((RANDOM*RANDOM % 100000000)))"
export PARENT_PHONE="05$(printf '%08d' $((RANDOM*RANDOM % 100000000)))"
export TEACHER_PHONE="07$(printf '%08d' $((RANDOM*RANDOM % 100000000)))"
# JOURNEY=school runs the school-settings journey instead (e2e_scolaris_school.mjs).
# SEED_ONLY=1 creates the school and its accounts, then stops.
# HEADFUL=1 shows the browser window.
# REUSE=1 runs the journey again on the accounts of the previous run (no new school).
[ "${REUSE:-0}" = 1 ] && . "$WORK/phones.env"
printf 'export DIRECTOR_PHONE=%s\nexport PARENT_PHONE=%s\nexport TEACHER_PHONE=%s\n' "$DIRECTOR_PHONE" "$PARENT_PHONE" "$TEACHER_PHONE" > "$WORK/phones.env"
run_py(){ docker run --rm --network infra_net --add-host "auth-api.${DOMAIN}:${CADDY_IP}" --add-host "scolaris-api.${DOMAIN}:${CADDY_IP}" -e DOMAIN -e DIRECTOR_PHONE -e PARENT_PHONE -e TEACHER_PHONE -e E2E_ADMIN_PHONE -e E2E_ADMIN_PASSWORD -e E2E_ADMIN_TOTP_SECRET \
  -v "$ROOT/tests/e2e_scolaris.py:/run.py:ro" -v "$STATE:/state" python:3.12-slim sh -c "pip install -q --no-cache-dir httpx pyotp 2>&1 | grep -v -e notice -e WARNING; python /run.py $1"; }
# JOURNEY=onboarding: only a team account is prepared; the school is created and activated by the browser itself.
if [ "${JOURNEY:-web}" = onboarding ]; then
  run_py 1 >"$WORK/seed.log" 2>&1 || { tail -20 "$WORK/seed.log"; exit 1; }
  read -r TEAM_PHONE TEAM_SECRET TEAM_STEP < "$STATE/admin"
  export TEAM_PHONE TEAM_SECRET TEAM_STEP
  cp "$ROOT/tests/flutter_web.mjs" "$ROOT/tests/e2e_scolaris_onboarding.mjs" "$WORK/"
  (cd "$WORK" && PASSWORD="Ecole-Pass-2026x" SHOTS="$WORK/shots" HTTP_PORT="${HTTP_PORT:-8080}" node e2e_scolaris_onboarding.mjs)
  exit
fi

if [ "${REUSE:-0}" != 1 ]; then
echo "== the school, its director and a parent (the API scenario of e2e_scolaris.py)"
run_py 1 >"$WORK/seed.log" 2>&1 || { tail -20 "$WORK/seed.log"; exit 1; }
docker exec scolaris-web python -m app.cli create-school --name "Ecole E2E" --city Abidjan --director-name "Directrice E2E" --director-phone "$DIRECTOR_PHONE" --year 2026-2027 --starts 2026-09-14 --ends 2027-06-30 >>"$WORK/seed.log" 2>&1 || { tail -20 "$WORK/seed.log"; exit 1; }
run_py 2 >>"$WORK/seed.log" 2>&1 || { grep -E "FAIL|passed" "$WORK/seed.log" | tail -20; echo "seeding failed: $WORK/seed.log"; exit 1; }
grep -E "passed, [0-9]+ failed" "$WORK/seed.log"
fi
[ "${SEED_ONLY:-0}" = 1 ] && { echo "seeded: accounts in $WORK/phones.env"; exit 0; }
echo "== the browser journey"
JOURNEY="${JOURNEY:-web}"
cp "$ROOT/tests/flutter_web.mjs" "$ROOT/tests/e2e_scolaris_$JOURNEY.mjs" "$WORK/"
# the picture to upload sits beside the journey: headless Chrome may not read inside ~/Development (macOS privacy rules)
cp "$ROOT/../scolaris/app/web/icons/Icon-192.png" "$WORK/logo.png"
(cd "$WORK" && PASSWORD="Ecole-Pass-2026x" SHOTS="$WORK/shots" LOGO="$WORK/logo.png" HTTP_PORT="${HTTP_PORT:-8080}" node "e2e_scolaris_$JOURNEY.mjs")
