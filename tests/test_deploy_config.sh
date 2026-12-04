#!/usr/bin/env bash
# The settings deploy.sh relies on: which image each service runs, and whether it migrates the database when it starts.
# Needs docker; the start-command checks read the built images auth-backend:local and scolaris-backend:local.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; REPOS="$(dirname "$ROOT")"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pass=0; failn=0; ok(){ echo "  PASS  $1"; pass=$((pass+1)); }; bad(){ echo "  FAIL  $1"; failn=$((failn+1)); }

# resolved compose config with an empty settings file: prints "service image RUN_MIGRATIONS"
conf(){ # compose-file [VAR=value ...]
  local f="$1"; shift; mkdir -p "$T/c"; cp "$f" "$T/c/compose.yaml"; : > "$T/c/.env.platform"
  env -u AUTH_IMAGE -u SCOLARIS_IMAGE -u SCOLARIS_SITE_IMAGE -u EVENTAFRIK_IMAGE -u EVENTAFRIK_SITE_IMAGE -u RUN_MIGRATIONS "$@" docker compose -f "$T/c/compose.yaml" config --format json 2>/dev/null \
    | python3 -c 'import json,sys; [print(n, s.get("image"), (s.get("environment") or {}).get("RUN_MIGRATIONS","-")) for n,s in sorted(json.load(sys.stdin)["services"].items())]'
}
A="$ROOT/auth/compose.platform.yaml"; S="$REPOS/scolaris/compose.platform.yaml"
[ "$(conf "$A")" = "$(printf 'scheduler auth-backend:local -\nweb auth-backend:local 1')" ] && ok "auth: the local image and migrations by default" || bad "auth defaults: $(conf "$A" | tr '\n' ';')"
[ "$(conf "$A" AUTH_IMAGE=ghcr.io/x/auth-backend:abc RUN_MIGRATIONS=0)" = "$(printf 'scheduler ghcr.io/x/auth-backend:abc -\nweb ghcr.io/x/auth-backend:abc 0')" ] && ok "auth: both services follow AUTH_IMAGE, migrations can be skipped" || bad "auth set: $(conf "$A" AUTH_IMAGE=ghcr.io/x/auth-backend:abc RUN_MIGRATIONS=0 | tr '\n' ';')"
[ "$(conf "$S")" = "$(printf 'site scolaris-site:local -\nweb scolaris-backend:local 1')" ] && ok "scolaris: the local images and migrations by default" || bad "scolaris defaults: $(conf "$S" | tr '\n' ';')"
[ "$(conf "$S" SCOLARIS_IMAGE=r/b:1 SCOLARIS_SITE_IMAGE=r/s:1 RUN_MIGRATIONS=0)" = "$(printf 'site r/s:1 -\nweb r/b:1 0')" ] && ok "scolaris: both images follow their variables" || bad "scolaris set: $(conf "$S" SCOLARIS_IMAGE=r/b:1 SCOLARIS_SITE_IMAGE=r/s:1 RUN_MIGRATIONS=0 | tr '\n' ';')"
E="$REPOS/eventAfrik/compose.platform.yaml"
[ "$(conf "$E")" = "$(printf 'site eventafrik-site:local -\nweb eventafrik-backend:local 1')" ] && ok "eventafrik: the local images and migrations by default" || bad "eventafrik defaults: $(conf "$E" | tr '\n' ';')"
[ "$(conf "$E" EVENTAFRIK_IMAGE=r/b:1 EVENTAFRIK_SITE_IMAGE=r/s:1 RUN_MIGRATIONS=0)" = "$(printf 'site r/s:1 -\nweb r/b:1 0')" ] && ok "eventafrik: both images follow their variables" || bad "eventafrik set: $(conf "$E" EVENTAFRIK_IMAGE=r/b:1 EVENTAFRIK_SITE_IMAGE=r/s:1 RUN_MIGRATIONS=0 | tr '\n' ';')"

# what the public address renders to on the server (nothing local may remain)
web=$(printf 'DOMAIN=staging.example.com\nSITE_SCHEME=\n' > "$T/infra.env"; INFRA_ENV="$T/infra.env" bash "$REPOS/eventAfrik/deploy/install-web.sh" --print 2>&1)
grep -q "^https\?://eventafrik.staging.example.com {\|^eventafrik.staging.example.com {" <<<"$web" && grep -q "Host eventafrik.staging.example.com" <<<"$web" && ! grep -v "^#" <<<"$web" | grep -q localhost && ok "eventafrik: the web address takes the platform's domain" || bad "eventafrik web address: $web"

# the start command of each built image, with alembic and uvicorn replaced by stand-ins that only record that they ran
mkdir -p "$T/stub"
printf '#!/bin/sh\necho alembic >> "$LOG"\nexit ${ALEMBIC_EXIT:-0}\n' > "$T/stub/alembic"; printf '#!/bin/sh\necho "uvicorn $*" >> "$LOG"\n' > "$T/stub/uvicorn"; chmod +x "$T/stub/"*
run(){ # command [VAR=value ...] -> names of what ran
  local cmd="$1"; shift; : > "$T/log"
  env -u RUN_MIGRATIONS "$@" LOG="$T/log" PATH="$T/stub:$PATH" sh -c "$cmd" >/dev/null 2>&1; cut -d' ' -f1 "$T/log" | tr '\n' ' '
}
for image in auth-backend:local scolaris-backend:local eventafrik-backend:local; do
  cmd=$(docker image inspect "$image" --format '{{index .Config.Cmd 2}}' 2>/dev/null) || { bad "$image is not built"; continue; }
  [ "$(run "$cmd" RUN_MIGRATIONS=0)" = "uvicorn " ] && ok "$image: RUN_MIGRATIONS=0 starts the server without migrating" || bad "$image 0: $(run "$cmd" RUN_MIGRATIONS=0)"
  [ "$(run "$cmd")" = "alembic uvicorn " ] && ok "$image: by default it migrates, then starts" || bad "$image default: $(run "$cmd")"
  [ "$(run "$cmd" ALEMBIC_EXIT=1)" = "alembic " ] && ok "$image: a failed migration does not start the server" || bad "$image failed migration: $(run "$cmd" ALEMBIC_EXIT=1)"
  grep -q -- "--proxy-headers" <<<"$cmd" && grep -q -- "--workers 2" <<<"$cmd" && ok "$image: the server's options are unchanged" || bad "$image options: $cmd"
done
echo; echo "result: $pass passed, $failn failed"; [ "$failn" -eq 0 ]
