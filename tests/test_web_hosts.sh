#!/usr/bin/env bash
# What a product's web address lets through: its deploy/web.caddy behind the shared Caddyfile, with one stand-in for the three upstreams
# (auth-web, <product>-web, <product>-site) that says who answered, with which Host and path. Touches nothing of the running stack.
# usage: test_web_hosts.sh <scolaris|supermarket>
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
p="${1:-}"
case "$p" in scolaris) repo=scolaris ;; supermarket) repo=supermarket-app ;; *) echo "usage: $0 <scolaris|supermarket>"; exit 2 ;; esac
SNIPPET="$ROOT/../$repo/deploy/web.caddy"
[ -f "$SNIPPET" ] || { echo "  FAIL  no snippet at $SNIPPET"; exit 1; }
IMAGE=$(sed -n 's/^ *image: \(caddy:.*\)$/\1/p' "$ROOT/infra/compose.yaml" | head -1)
T=$(mktemp -d); net="webhosts-$$"; stub="webhosts-stub-$$"; edge="webhosts-edge-$$"
trap 'docker rm -f "$edge" "$stub" >/dev/null 2>&1; docker network rm "$net" >/dev/null 2>&1; rm -rf "$T"' EXIT
pass=0; failn=0; ok(){ pass=$((pass+1)); }; bad(){ echo "  FAIL  $1"; failn=$((failn+1)); }

printf '{\n\tauto_https off\n\tadmin off\n}\n:8000 {\n\trespond "api {host} {uri}"\n}\n:8080 {\n\trespond "site {host} {uri}"\n}\n' > "$T/stub.caddy"
mkdir -p "$T/conf.d" "$T/global.d" "$T/servers.d"; cp "$SNIPPET" "$T/conf.d/web.caddy"
sed 's#/etc/caddy#/cfg#g' "$ROOT/infra/Caddyfile" > "$T/Caddyfile"
head -c 7000000 /dev/zero > "$T/big"
docker network create "$net" >/dev/null || exit 1
docker run -d --name "$stub" --network "$net" --network-alias auth-web --network-alias "$p-web" --network-alias "$p-site" \
  -v "$T/stub.caddy:/etc/caddy/Caddyfile:ro" "$IMAGE" >/dev/null || exit 1
docker run -d --name "$edge" --network "$net" -p 127.0.0.1::80 -e ACME_EMAIL=a@b.c -v "$T/Caddyfile:/cfg/Caddyfile:ro" -v "$T/conf.d:/cfg/conf.d:ro" \
  -v "$T/global.d:/cfg/global.d:ro" -v "$T/servers.d:/cfg/servers.d:ro" "$IMAGE" caddy run --config /cfg/Caddyfile --adapter caddyfile >/dev/null || exit 1
PORT=$(docker port "$edge" 80/tcp | head -1 | sed 's/.*://')
B="http://127.0.0.1:$PORT"
for _ in $(seq 1 40); do curl -s -o /dev/null -H "Host: $p.localhost" "$B/" && break; sleep 0.5; done

get(){ curl -s --path-as-is --max-time 10 -H "Host: $p.localhost" "$B$1"; }
code(){ curl -s -o /dev/null --path-as-is --max-time 10 -w '%{http_code}' -H "Host: $p.localhost" "$B$1"; }
is(){ local got; got=$(get "$1"); [ "$got" = "$2" ] && ok || bad "$1 -> '$got' (wanted '$2')"; }
blocked(){ local c; c=$(code "$1"); [ "$c" = 404 ] && ok || bad "$1 -> $c '$(get "$1")' (wanted 404)"; }
site(){ case "$(get "$1")" in "site "*) ok ;; *) bad "$1 -> '$(get "$1")' (wanted the static site, never an API)" ;; esac; }

# --- both products: pages, the sign-in allow list, everything else of auth hidden
site /; site /main.dart.js
for r in login refresh logout register activate step-up password/change password/reset-request; do is "/auth/v1/$r" "api auth-api.localhost /v1/$r"; done
for r in /auth /auth/ /auth/v1/me /auth/v1/me/delete /auth/v1/admin/users/search /auth/v1/admin/staff /auth/v1/admin/memberships \
         /auth/v1/service/staff /auth/v1/service/erase /auth/v1/introspect /auth/.well-known/jwks.json; do blocked "$r"; done
if [ "$p" != scolaris ]; then
  for r in /auth/v1/admin/relay-queue /auth/v1/login/../admin/relay-queue /auth//v1/admin/relay-queue /auth/v1/%61dmin/relay-queue; do blocked "$r"; done
fi

if [ "$p" = scolaris ]; then
  is /api/v1/me "api scolaris-api.localhost /v1/me"
  is "/api/v1/students?query=Aya" "api scolaris-api.localhost /v1/students?query=Aya"
  is /api/v1/platform/schools "api scolaris-api.localhost /v1/platform/schools"
  for r in /api /api/ /api/webhooks/whatsapp /api/docs /api/openapi.json /api/metrics /api/healthz /api/internal/x /api//internal/x /api/v1/../metrics /api/v1/../webhooks/whatsapp; do blocked "$r"; done
  site /internal/x; site /metrics
  # the team's "Codes à envoyer" screen: the activation queue, send and reject. These three only, each with its own method.
  post(){ curl -s --path-as-is --max-time 10 -X POST -H "Host: $p.localhost" "$B$1"; }
  postcode(){ curl -s -o /dev/null --path-as-is --max-time 10 -X POST -w '%{http_code}' -H "Host: $p.localhost" "$B$1"; }
  noroute(){ local c; c=$(postcode "$1"); [ "$c" = 404 ] && ok || bad "POST $1 -> $c '$(post "$1")' (wanted 404)"; }
  is "/auth/v1/admin/relay-queue?status=pending" "api auth-api.localhost /v1/admin/relay-queue?status=pending"
  for r in send reject; do
    got=$(post "/auth/v1/admin/relay/42/$r"); [ "$got" = "api auth-api.localhost /v1/admin/relay/42/$r" ] && ok || bad "POST relay $r -> '$got'"
    blocked "/auth/v1/admin/relay/42/$r"
  done
  noroute /auth/v1/admin/relay-queue
  for r in /auth/v1/admin/relay/42/approve /auth/v1/admin/relay/x/send /auth/v1/admin/relay/42/send/more /auth/v1/admin/relay/42/../../users/1/disable \
           /auth/v1/admin/users/1/disable /auth/v1/admin/staff; do noroute "$r"; done
  blocked /auth/v1/admin/relay-queue/more
  big_route=/api/v1/school/logo
else
  is /api/v1/offers "api supermarket.localhost /api/v1/offers"
  is /api/v1/me "api supermarket.localhost /api/v1/me"
  for r in /api/v1/staff /api/v1/staff/ /api/v1/staff/products /api/v1//staff/products /api//v1/staff/products /api/v1/%73taff/products /api/v1/offers/../staff/products; do blocked "$r"; done
  for r in /api/schema/ /api/internal/x /internal/x /admin/ /platform/ /metrics /readyz /media/uploads/a.jpg; do site "$r"; done
  big_route=/api/v1/lists
fi
c=$(curl -s -o /dev/null --max-time 20 -w '%{http_code}' -H "Host: $p.localhost" -X POST --data-binary "@$T/big" "$B$big_route")
[ "$c" = 413 ] && ok || bad "a 7 MB body -> $c (wanted 413)"
# uvicorn and gunicorn close a connection idle for 5 s or less; the proxy must drop it first, or a request sent at that moment is lost (502).
late=$(docker exec "$edge" caddy adapt --config /cfg/Caddyfile --adapter caddyfile 2>/dev/null | python3 -c '
import json, sys
bad = []
def walk(x):
    if isinstance(x, dict):
        if x.get("handler") == "reverse_proxy":
            dials = [u.get("dial", "") for u in x.get("upstreams", [])]
            idle = x.get("transport", {}).get("keep_alive", {}).get("idle_timeout")
            if any(d.endswith(":8000") for d in dials) and not (idle and idle <= 4_000_000_000):
                bad.extend(dials)
        for v in x.values(): walk(v)
    elif isinstance(x, list):
        for v in x: walk(v)
walk(json.load(sys.stdin)); print(" ".join(bad))' || echo "adapt failed")
[ -z "$late" ] && ok || bad "connections to $late are kept longer than the server keeps them (need keepalive 4s or less)"
echo "web hosts ($p): $pass passed, $failn failed"; [ "$failn" -eq 0 ]
