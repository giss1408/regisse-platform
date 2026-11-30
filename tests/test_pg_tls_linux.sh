#!/usr/bin/env bash
# The shared database on a Linux server: the certificate files belong to the person who ran `make init` (not to the postgres user), in a
# folder only they may enter. Docker Desktop hides that ownership, so the files are put in a Docker volume where it is real. Needs docker.
set -uo pipefail
INFRA="$(cd "$(dirname "$0")/../infra" && pwd)"
NAME="pgtls-test-$$"; VOL="$NAME-tls"
T=$(mktemp -d); trap 'docker rm -f "$NAME" >/dev/null 2>&1; docker volume rm "$VOL" >/dev/null 2>&1; rm -rf "$T"' EXIT
pass=0; failn=0; ok(){ echo "  PASS  $1"; pass=$((pass+1)); }; bad(){ echo "  FAIL  $1"; failn=$((failn+1)); }

# the postgres service exactly as compose would run it: image, then entrypoint and command, one NUL-terminated word each
printf 'POSTGRES_PASSWORD=test-only\nREDIS_ADMIN_PASSWORD=test-only\n' > "$T/env"
docker compose --env-file "$T/env" -f "$INFRA/compose.yaml" config --format json > "$T/config.json" || { echo "compose config failed"; exit 1; }
python3 - "$T" <<'EOF'
import json, sys
s = json.load(open(sys.argv[1] + "/config.json"))["services"]["postgres"]
open(sys.argv[1] + "/image", "w").write(s["image"])
open(sys.argv[1] + "/entry", "w").write(s["entrypoint"][0])
# `config` prints a literal $ as $$
open(sys.argv[1] + "/args", "w").write("".join(a.replace("$$", "$") + "\0" for a in s["entrypoint"][1:] + s["command"]))
EOF
IMAGE=$(cat "$T/image"); ARGS=(); while IFS= read -r -d '' a; do ARGS+=("$a"); done < "$T/args"

# the certificates, made by the real script, as user 1000 (the server's admin user)
docker volume create "$VOL" >/dev/null
docker run --rm -v "$VOL:/w/secrets/pg-tls" --entrypoint chown "$IMAGE" 1000:1000 /w/secrets/pg-tls
docker run --rm --user 1000:1000 -v "$VOL:/w/secrets/pg-tls" -v "$INFRA/scripts/make-pg-tls.sh:/w/scripts/make-pg-tls.sh:ro" --entrypoint bash "$IMAGE" /w/scripts/make-pg-tls.sh >/dev/null || { echo "could not make the certificates"; exit 1; }
modes=$(docker run --rm -v "$VOL:/tls:ro" --entrypoint stat "$IMAGE" -c '%a %u %n' /tls /tls/server.key /tls/server.crt | tr '\n' ';')
[ "$modes" = "700 1000 /tls;600 1000 /tls/server.key;644 1000 /tls/server.crt;" ] && ok "the files are owned and protected as on the server" || bad "setup: $modes"

docker run -d --name "$NAME" -e POSTGRES_PASSWORD=test-only -v "$VOL:/tls:ro" -v "$INFRA/conf/pg_hba.conf:/etc/postgresql/pg_hba.conf:ro" \
  --entrypoint "$(cat "$T/entry")" "$IMAGE" "${ARGS[@]}" >/dev/null || { echo "could not start the container"; exit 1; }
connect(){ docker exec -e PGPASSWORD=test-only "$NAME" psql -tA "host=localhost user=postgres sslmode=$1 sslrootcert=/tls/ca.crt" -c 'select ssl from pg_stat_ssl where pid = pg_backend_pid()' 2>&1; }
up=0
for _ in $(seq 1 60); do
  [ "$(connect verify-full)" = t ] && { up=1; break; }
  [ "$(docker inspect -f '{{.State.Running}}' "$NAME")" = true ] || break
  python3 -c 'import time; time.sleep(1)'
done
[ $up = 1 ] && ok "the database starts and answers over verified TLS" || bad "database: $(docker logs "$NAME" 2>&1 | grep -E 'FATAL|denied|could not' | head -3 | tr '\n' ' ')"
[ $up = 1 ] && grep -qi 'no pg_hba.conf entry\|no encryption' <<<"$(connect disable)" && ok "...and still refuses a connection without TLS" || bad "plain connection: $(connect disable | head -2)"
echo; echo "result: $pass passed, $failn failed"; [ "$failn" -eq 0 ]
