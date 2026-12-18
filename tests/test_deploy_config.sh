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
  env -u AUTH_IMAGE -u SCOLARIS_IMAGE -u SCOLARIS_SITE_IMAGE -u EVENTAFRIK_IMAGE -u EVENTAFRIK_SITE_IMAGE -u SUPERMARKET_IMAGE -u SUPERMARKET_SITE_IMAGE -u FIDELIA_IMAGE -u FLARIANE_IMAGE -u GOMBOS_IMAGE -u RUN_MIGRATIONS "$@" docker compose -f "$T/c/compose.yaml" config --format json 2>/dev/null \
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

M="$REPOS/supermarket-app/compose.platform.yaml"
[ "$(conf "$M")" = "$(printf 'maintenance supermarket-backend:local -\nsite supermarket-site:local -\nweb supermarket-backend:local 1')" ] && ok "supermarket: the local images and migrations by default" || bad "supermarket defaults: $(conf "$M" | tr '\n' ';')"
[ "$(conf "$M" SUPERMARKET_IMAGE=r/b:1 SUPERMARKET_SITE_IMAGE=r/s:1 RUN_MIGRATIONS=0)" = "$(printf 'maintenance r/b:1 -\nsite r/s:1 -\nweb r/b:1 0')" ] && ok "supermarket: all three services follow their variables" || bad "supermarket set: $(conf "$M" SUPERMARKET_IMAGE=r/b:1 SUPERMARKET_SITE_IMAGE=r/s:1 RUN_MIGRATIONS=0 | tr '\n' ';')"
# its start command is in the compose file (not the image): python manage.py migrate, then gunicorn, both replaced by stand-ins
mkdir -p "$T/smstub"
printf '#!/bin/sh\necho "python $*" >> "$LOG"\nexit ${MIGRATE_EXIT:-0}\n' > "$T/smstub/python"; printf '#!/bin/sh\necho gunicorn >> "$LOG"\n' > "$T/smstub/gunicorn"; chmod +x "$T/smstub/"*
smcmd=$(mkdir -p "$T/c"; cp "$M" "$T/c/compose.yaml"; : > "$T/c/.env.platform"; docker compose -f "$T/c/compose.yaml" config --format json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["web"]["command"][2].replace("$$","$"))')
smrun(){ : > "$T/log"; env -u RUN_MIGRATIONS "$@" LOG="$T/log" PATH="$T/smstub:$PATH" sh -c "$smcmd" >/dev/null 2>&1; cut -d' ' -f1-3 "$T/log" | tr '\n' ';'; }
[ "$(smrun RUN_MIGRATIONS=0)" = "gunicorn;" ] && ok "supermarket: RUN_MIGRATIONS=0 starts the server without migrating" || bad "supermarket 0: $(smrun RUN_MIGRATIONS=0)"
[ "$(smrun)" = "python manage.py migrate;gunicorn;" ] && ok "supermarket: by default it migrates, then starts" || bad "supermarket default: $(smrun)"
[ "$(smrun MIGRATE_EXIT=1)" = "python manage.py migrate;" ] && ok "supermarket: a failed migration does not start the server" || bad "supermarket failed migration: $(smrun MIGRATE_EXIT=1)"

F="$REPOS/fidelia/backend-api/compose.platform.yaml"; [ -f "$F" ] || F="$REPOS/fidelia/fidelia-BE/backend-api/compose.platform.yaml"   # the monorepo, or the old layout
[ "$(conf "$F")" = "$(printf 'web fidelia-backend:local 1\nworker fidelia-backend:local -')" ] && ok "fidelia: the local image and migrations by default" || bad "fidelia defaults: $(conf "$F" | tr '\n' ';')"
[ "$(conf "$F" FIDELIA_IMAGE=r/b:1 RUN_MIGRATIONS=0)" = "$(printf 'web r/b:1 0\nworker r/b:1 -')" ] && ok "fidelia: web and worker follow FIDELIA_IMAGE, migrations can be skipped" || bad "fidelia set: $(conf "$F" FIDELIA_IMAGE=r/b:1 RUN_MIGRATIONS=0 | tr '\n' ';')"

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
fcmd=$(mkdir -p "$T/c"; cp "$F" "$T/c/compose.yaml"; : > "$T/c/.env.platform"; docker compose -f "$T/c/compose.yaml" config --format json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["web"]["command"][2].replace("$$","$"))')
[ "$(run "$fcmd" RUN_MIGRATIONS=0)" = "uvicorn " ] && ok "fidelia: RUN_MIGRATIONS=0 starts the server without migrating" || bad "fidelia 0: $(run "$fcmd" RUN_MIGRATIONS=0)"
[ "$(run "$fcmd")" = "alembic uvicorn " ] && ok "fidelia: by default it migrates, then starts" || bad "fidelia default: $(run "$fcmd")"
[ "$(run "$fcmd" ALEMBIC_EXIT=1)" = "alembic " ] && ok "fidelia: a failed migration does not start the server" || bad "fidelia failed migration: $(run "$fcmd" ALEMBIC_EXIT=1)"
FL="$REPOS/flariane/compose.platform.yaml"
[ "$(conf "$FL")" = "$(printf 'web flariane-backend:local 1\nworker flariane-backend:local -')" ] && ok "flariane: the local image and migrations by default" || bad "flariane defaults: $(conf "$FL" | tr '\n' ';')"
[ "$(conf "$FL" FLARIANE_IMAGE=r/b:1 RUN_MIGRATIONS=0)" = "$(printf 'web r/b:1 0\nworker r/b:1 -')" ] && ok "flariane: web and worker follow FLARIANE_IMAGE, migrations can be skipped" || bad "flariane set: $(conf "$FL" FLARIANE_IMAGE=r/b:1 RUN_MIGRATIONS=0 | tr '\n' ';')"
GB="$REPOS/mainsUtiles/compose.platform.yaml"
[ "$(conf "$GB")" = "$(printf 'beat gombos-backend:local -\nweb gombos-backend:local 1\nworker gombos-backend:local -')" ] && ok "gombos: the local image and migrations by default" || bad "gombos defaults: $(conf "$GB" | tr '\n' ';')"
[ "$(conf "$GB" GOMBOS_IMAGE=r/b:1 RUN_MIGRATIONS=0)" = "$(printf 'beat r/b:1 -\nweb r/b:1 0\nworker r/b:1 -')" ] && ok "gombos: all three services follow GOMBOS_IMAGE, migrations can be skipped" || bad "gombos set: $(conf "$GB" GOMBOS_IMAGE=r/b:1 RUN_MIGRATIONS=0 | tr '\n' ';')"

echo; echo "result: $pass passed, $failn failed"; [ "$failn" -eq 0 ]
