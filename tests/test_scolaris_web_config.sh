#!/usr/bin/env bash
# scolaris/deploy/install-web.sh: the web address follows the platform's domain. Needs docker (Caddy validates the result).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; SCO="$ROOT/../scolaris"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pass=0; failn=0; ok(){ echo "  PASS  $1"; pass=$((pass+1)); }; bad(){ echo "  FAIL  $1"; failn=$((failn+1)); }
render(){ printf 'DOMAIN=%s\nSITE_SCHEME=%s\n' "$1" "$2" > "$T/infra.env"; INFRA_ENV="$T/infra.env" bash "$SCO/deploy/install-web.sh" --print; }

render localhost http:// > "$T/local" 2>"$T/err" && cmp -s "$T/local" "$SCO/deploy/web.caddy" && ok "on this machine the result is deploy/web.caddy, byte for byte" || bad "local: $(head -2 "$T/err"; diff "$T/local" "$SCO/deploy/web.caddy" | head -4)"
render staging.regisse.com "" > "$T/staging" 2>"$T/err"
grep -qx 'scolaris.staging.regisse.com {' "$T/staging" && ok "staging: its own name, with a certificate (no http://)" || bad "site line: $(grep -m1 '{' "$T/staging")"
[ "$(grep -o 'header_up Host [a-z.-]*' "$T/staging" | awk '{print $3}' | sort | tr '\n' ' ')" = "auth-api.staging.regisse.com scolaris-api.staging.regisse.com " ] && ok "staging: sign-in and the API are told their public names" || bad "hosts: $(grep -o 'header_up Host .*' "$T/staging" | tr '\n' ' ')"
[ -s "$T/staging" ] && ! grep -q localhost "$T/staging" && ok "staging: nothing local remains" || bad "localhost left: $(grep -n localhost "$T/staging" | head -3)"
mkdir -p "$T/cfg/conf.d" "$T/cfg/global.d" "$T/cfg/servers.d"; cp "$T/staging" "$T/cfg/conf.d/web.caddy"; sed 's#/etc/caddy#/cfg#g' "$ROOT/infra/Caddyfile" > "$T/cfg/Caddyfile"
OUT=$(docker run --rm -e ACME_EMAIL=a@b.c -v "$T/cfg:/cfg:ro" caddy:2.8-alpine caddy validate --config /cfg/Caddyfile --adapter caddyfile 2>&1); grep -q "Valid configuration" <<<"$OUT" && ok "Caddy accepts the staging file" || bad "caddy: $(tail -3 <<<"$OUT")"
printf 'SITE_SCHEME=\n' > "$T/infra.env"; ! INFRA_ENV="$T/infra.env" bash "$SCO/deploy/install-web.sh" --print >/dev/null 2>&1 && ok "without a domain it refuses" || bad "accepted an empty domain"
echo; echo "result: $pass passed, $failn failed"; [ "$failn" -eq 0 ]
