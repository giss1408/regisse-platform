#!/usr/bin/env bash
# infra/scripts/deploy.sh with temporary git repositories and a stand-in docker (no real containers).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; D="${DEPLOY_SH:-$ROOT/infra/scripts/deploy.sh}"   # DEPLOY_SH: to prove the checks can fail
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pass=0; failn=0; ok(){ echo "  PASS  $1"; pass=$((pass+1)); }; bad(){ echo "  FAIL  $1"; failn=$((failn+1)); }

g(){ git -C "$1" -c user.email=t@t -c user.name=t "${@:2}"; }
for repo in platform scolaris; do
  mkdir -p "$T/srv/$repo/auth"; g "$T/srv/$repo" init -q
  for n in 1 2 3; do echo "$n" > "$T/srv/$repo/version"; echo c > "$T/srv/$repo/compose.platform.yaml"; echo "auth-compose-v$n" > "$T/srv/$repo/auth/compose.platform.yaml"; printf '.env\ncompose.deployed.yaml\n' > "$T/srv/$repo/.gitignore"
    g "$T/srv/$repo" add -A; g "$T/srv/$repo" commit -qm "v$n"; eval "${repo}_$n=\$(git -C $T/srv/$repo rev-parse HEAD)"; done
done
mkdir -p "$T/bin" "$T/state"
cat > "$T/bin/docker" <<'F'
#!/usr/bin/env bash
if [ "$1" = pull ]; then echo "pull $2" >> "$LOG"; [ -n "${FAIL_PULL:-}" ] && [[ "$2" == *"$FAIL_PULL"* ]] && exit 1; exit 0; fi
if [ "$1" = compose ]; then
  file=""; prev=""; for a in "$@"; do [ "$prev" = -f ] && file="$a"; prev="$a"; done
  img="${AUTH_IMAGE:-}${SCOLARIS_IMAGE:-}${EVENTAFRIK_IMAGE:-}${SUPERMARKET_IMAGE:-}${FIDELIA_IMAGE:-}${FLARIANE_IMAGE:-}${GOMBOS_IMAGE:-}"; echo "file=$file content=$(cat "$file" 2>/dev/null)" >> "$LOG.files"; echo "up dir=${PWD##*/srv/} head=$(git rev-parse HEAD) image=$img site=${SCOLARIS_SITE_IMAGE:-}${SUPERMARKET_SITE_IMAGE:-} migrate=${RUN_MIGRATIONS:-unset} site_url=${SITE_URL:-unset} args=${*:2}" >> "$LOG"
  [ -n "${FAIL_UP:-}" ] && [[ "$img" == *"$FAIL_UP"* ]] && exit 1; exit 0; fi
exit 0
F
printf '#!/usr/bin/env bash\necho backup >> "$LOG"; [ -z "${FAIL_BACKUP:-}" ]\n' > "$T/bin/backup"; chmod +x "$T/bin/"*
export ROOT_DIR="$T/srv" STATE_DIR="$T/state" BACKUP_CMD="$T/bin/backup" LOG="$T/log" PATH="$T/bin:$PATH"
run(){ : > "$LOG"; : > "$LOG.files"; OUT=$(env "${ENVS[@]:-_=}" bash "$D" "$@" 2>&1); RC=$?; }
state(){ cat "$T/state/$1" 2>/dev/null; }; head_of(){ git -C "$T/srv/$1" rev-parse HEAD; }
R=ghcr.io/giss1408

ENVS=(); run scolaris "$scolaris_1"
[ $RC = 0 ] && ok "a first deploy succeeds" || bad "first: $OUT"
[ "$(cut -d' ' -f1 "$LOG" | tr '\n' ' ')" = "pull pull backup up " ] && ok "order: pull both images, back up, then start" || bad "order: $(tr '\n' ';' < "$LOG")"
grep -q "^pull $R/scolaris-backend:$scolaris_1$" "$LOG" && grep -q "^pull $R/scolaris-site:$scolaris_1$" "$LOG" && ok "the images are those of the commit" || bad "images: $(grep pull "$LOG")"
grep -q "^up dir=scolaris head=$scolaris_1 image=$R/scolaris-backend:$scolaris_1 site=$R/scolaris-site:$scolaris_1 migrate=1 .*up -d --no-build --wait" "$LOG" && ok "starts the checked-out commit, no build, migrating" || bad "up: $(grep ^up "$LOG")"
[ "$(state scolaris.current)" = "$scolaris_1" ] && grep -qx "SCOLARIS_IMAGE=$R/scolaris-backend:$scolaris_1" "$T/state/scolaris.env" && ok "records what runs" || bad "state: $(state scolaris.current)"

ENVS=(); run scolaris "${scolaris_2:0:10}"
[ $RC = 0 ] && [ "$(state scolaris.current)" = "$scolaris_2" ] && [ "$(state scolaris.previous)" = "$scolaris_1" ] && ok "a short commit id works and the earlier one is remembered" || bad "second: $OUT"
ENVS=(); run scolaris "$scolaris_2"
[ "$(state scolaris.previous)" = "$scolaris_1" ] && ok "deploying the same commit again keeps the earlier one" || bad "previous became $(state scolaris.previous)"

ENVS=(FAIL_UP="$scolaris_3"); run scolaris "$scolaris_3"
[ $RC != 0 ] && ok "an unhealthy version makes the deploy fail" || bad "unhealthy passed"
last=$(grep ^up "$LOG" | tail -1)
[[ "$last" == "up dir=scolaris head=$scolaris_2 image=$R/scolaris-backend:$scolaris_2 "*"migrate=0 "* ]] && ok "...and the previous version is started again without migrating" || bad "restore: $last"
[ "$(state scolaris.current)" = "$scolaris_2" ] && [ "$(head_of scolaris)" = "$scolaris_2" ] && ok "...the record and the checkout stay on it" || bad "after failure: $(state scolaris.current)"

ENVS=(); run scolaris 0000000000000000000000000000000000000000
[ $RC != 0 ] && [ ! -s "$LOG" ] && [ "$(head_of scolaris)" = "$scolaris_2" ] && ok "an unknown commit changes nothing" || bad "unknown commit: $(cat "$LOG")"
ENVS=(FAIL_PULL=scolaris-site); run scolaris "$scolaris_3"
[ $RC != 0 ] && ! grep -qE "^(backup|up)" "$LOG" && [ "$(head_of scolaris)" = "$scolaris_2" ] && ok "a missing image stops before backup and checkout" || bad "pull failure: $(tr '\n' ';' < "$LOG")"
ENVS=(FAIL_BACKUP=1); run scolaris "$scolaris_3"
[ $RC != 0 ] && ! grep -q "^up" "$LOG" && [ "$(head_of scolaris)" = "$scolaris_2" ] && ok "a failed backup stops before anything starts" || bad "backup failure: $(tr '\n' ';' < "$LOG")"

ENVS=(); run scolaris --previous
[ $RC = 0 ] && grep -q "head=$scolaris_1 .*migrate=0" "$LOG" && [ "$(state scolaris.current)" = "$scolaris_1" ] && [ "$(state scolaris.previous)" = "$scolaris_2" ] && ok "--previous goes back one version without migrating" || bad "previous: $OUT / $(grep ^up "$LOG")"
ENVS=(); run scolaris "$scolaris_2" --rollback
grep -q "migrate=0" "$LOG" && grep -qx "RUN_MIGRATIONS=0" "$T/state/scolaris.env" && ok "--rollback skips migrations" || bad "rollback: $(grep ^up "$LOG")"

ENVS=(FAIL_UP="$platform_1"); run auth "$platform_1"
[ $RC != 0 ] && [ "$(grep -c ^up "$LOG")" = 1 ] && grep -qi "nothing to return to" <<<"$OUT" && [ -z "$(state auth.current)" ] && ok "a failed first deploy says there is nothing to return to" || bad "first failure: $OUT"
ENVS=(); run auth "$platform_2"
grep -q "^pull $R/auth-backend:$platform_2$" "$LOG" && grep -q "^up dir=platform/auth head=$platform_3 image=$R/auth-backend:$platform_2 " "$LOG" && ok "auth deploys without moving the platform checkout (scripts and proxy files stay)" || bad "auth: $(cat "$LOG")"
grep -qx "file=compose.deployed.yaml content=auth-compose-v2" "$LOG.files" && [ "$(head_of platform)" = "$platform_3" ] && [ -z "$(git -C "$T/srv/platform" status --porcelain)" ] && ok "...using that commit's compose file, leaving the checkout clean" || bad "compose file: $(cat "$LOG.files"); $(git -C "$T/srv/platform" status --porcelain)"
grep -qx "AUTH_IMAGE=$R/auth-backend:$platform_2" "$T/srv/platform/auth/.env" && ok "a manual compose run in auth uses the deployed image" || bad "auth/.env: $(cat "$T/srv/platform/auth/.env" 2>/dev/null)"
ENVS=(); run auth "$platform_1" --rollback
grep -qx "file=compose.deployed.yaml content=auth-compose-v1" "$LOG.files" && grep -qx "RUN_MIGRATIONS=0" "$T/srv/platform/auth/.env" && [ "$(head_of platform)" = "$platform_3" ] && ok "rolling auth back leaves the platform scripts current" || bad "auth rollback: $(cat "$LOG.files")"
ENVS=(); run scolaris "$scolaris_2"
grep -q -- "--wait-timeout 180" "$LOG" && ok "waiting for health is limited to 180 s" || bad "no limit: $(grep ^up "$LOG")"
grep -qx "SCOLARIS_IMAGE=$R/scolaris-backend:$scolaris_2" "$T/srv/scolaris/.env" && grep -qx "SCOLARIS_SITE_IMAGE=$R/scolaris-site:$scolaris_2" "$T/srv/scolaris/.env" && ok "a manual compose run in scolaris uses the deployed images" || bad "scolaris/.env: $(cat "$T/srv/scolaris/.env" 2>/dev/null)"
ENVS=(DEPLOY_WAIT=45); run scolaris "$scolaris_2"; grep -q -- "--wait-timeout 45" "$LOG" && ok "...and the limit can be changed" || bad "limit: $(grep ^up "$LOG")"
echo "MINE=1" > "$T/srv/scolaris/.env"; ENVS=(); run scolaris "$scolaris_3"
[ $RC != 0 ] && ! grep -qE "^(backup|up)" "$LOG" && [ "$(cat "$T/srv/scolaris/.env")" = "MINE=1" ] && ok "a .env someone else wrote is never overwritten" || bad "foreign .env: rc=$RC $(cat "$T/srv/scolaris/.env")"
rm "$T/srv/scolaris/.env"
ENVS=(); run flariane "$platform_2"; [ $RC != 0 ] && [ ! -s "$LOG" ] && ok "an unknown product is refused" || bad "unknown product accepted"
ENVS=(); run scolaris; [ $RC != 0 ] && [ ! -s "$LOG" ] && ok "without a commit it refuses" || bad "no commit accepted"

# supermarket: the repository folder is supermarket-app; two images, migrations unless rolled back
mkdir -p "$T/srv/supermarket-app"; g "$T/srv/supermarket-app" init -q
for n in 1 2; do echo "$n" > "$T/srv/supermarket-app/version"; echo c > "$T/srv/supermarket-app/compose.platform.yaml"; echo .env > "$T/srv/supermarket-app/.gitignore"
  g "$T/srv/supermarket-app" add -A; g "$T/srv/supermarket-app" commit -qm "v$n"; eval "sm_$n=\$(git -C $T/srv/supermarket-app rev-parse HEAD)"; done
ENVS=(); run supermarket "$sm_1"
[ $RC = 0 ] && grep -q "^pull $R/supermarket-backend:$sm_1$" "$LOG" && grep -q "^pull $R/supermarket-site:$sm_1$" "$LOG" && ok "supermarket deploys its two images" || bad "supermarket: $OUT"
grep -q "^up dir=supermarket-app head=$sm_1 image=$R/supermarket-backend:$sm_1 site=$R/supermarket-site:$sm_1 migrate=1 .*up -d --no-build --wait" "$LOG" && ok "...from its own folder, at that commit, migrating" || bad "supermarket up: $(grep ^up "$LOG")"
grep -qx "SUPERMARKET_IMAGE=$R/supermarket-backend:$sm_1" "$T/srv/supermarket-app/.env" && grep -qx "SUPERMARKET_SITE_IMAGE=$R/supermarket-site:$sm_1" "$T/srv/supermarket-app/.env" && ok "a manual compose run in supermarket-app uses the deployed images" || bad "supermarket-app/.env: $(cat "$T/srv/supermarket-app/.env" 2>/dev/null)"
ENVS=(); run supermarket "$sm_2"; ENVS=(); run supermarket --previous
[ $RC = 0 ] && grep -q "head=$sm_1 .*migrate=0" "$LOG" && [ "$(state supermarket.current)" = "$sm_1" ] && ok "supermarket --previous goes back without migrating" || bad "supermarket previous: $OUT / $(grep ^up "$LOG")"

# fidelia: the repository is fidelia/fidelia-BE, the compose file is in its backend-api folder; one image (web and worker)
mkdir -p "$T/srv/fidelia/fidelia-BE/backend-api"; g "$T/srv/fidelia/fidelia-BE" init -q
echo c > "$T/srv/fidelia/fidelia-BE/backend-api/compose.platform.yaml"; echo .env > "$T/srv/fidelia/fidelia-BE/.gitignore"
g "$T/srv/fidelia/fidelia-BE" add -A; g "$T/srv/fidelia/fidelia-BE" commit -qm v1; fid=$(git -C "$T/srv/fidelia/fidelia-BE" rev-parse HEAD)
ENVS=(); run fidelia "$fid"
[ $RC = 0 ] && grep -q "^pull $R/fidelia-backend:$fid$" "$LOG" && [ "$(grep -c ^pull "$LOG")" = 1 ] && ok "fidelia deploys its one image" || bad "fidelia: $OUT"
grep -q "^up dir=fidelia/fidelia-BE/backend-api head=$fid image=$R/fidelia-backend:$fid .*migrate=1 .*up -d --no-build --wait" "$LOG" && ok "...from backend-api, at that commit, migrating" || bad "fidelia up: $(grep ^up "$LOG")"
grep -qx "FIDELIA_IMAGE=$R/fidelia-backend:$fid" "$T/srv/fidelia/fidelia-BE/backend-api/.env" && ok "a manual compose run in backend-api uses the deployed image" || bad "fidelia .env: $(cat "$T/srv/fidelia/fidelia-BE/backend-api/.env" 2>/dev/null)"

# eventafrik: its own repository folder, and the site's public address comes from the platform's domain (never a localhost default)
mkdir -p "$T/srv/eventAfrik" "$T/srv/platform/infra"; g "$T/srv/eventAfrik" init -q
echo c > "$T/srv/eventAfrik/compose.platform.yaml"; echo .env > "$T/srv/eventAfrik/.gitignore"; g "$T/srv/eventAfrik" add -A; g "$T/srv/eventAfrik" commit -qm v1
eva=$(git -C "$T/srv/eventAfrik" rev-parse HEAD)
printf 'DOMAIN=staging.example.com\nSITE_SCHEME=\n' > "$T/srv/platform/infra/.env"
ENVS=(); run eventafrik "$eva"
[ $RC = 0 ] && grep -q "^pull $R/eventafrik-backend:$eva$" "$LOG" && grep -q "^pull $R/eventafrik-site:$eva$" "$LOG" && ok "eventafrik deploys its two images" || bad "eventafrik: $OUT"
f="$T/srv/eventAfrik/.env"
for line in "EVENTAFRIK_IMAGE=$R/eventafrik-backend:$eva" "EVENTAFRIK_SITE_IMAGE=$R/eventafrik-site:$eva" "SITE_URL=https://eventafrik.staging.example.com" "SITE_ORIGINS=eventafrik.staging.example.com" "WEB_HTTPS=1" "SANDBOX_UI=0"; do
  grep -qx "$line" "$f" 2>/dev/null && ok "eventafrik settings: ${line%%=*}" || bad "eventafrik settings lack $line"; done
grep -q "site_url=https://eventafrik.staging.example.com" "$LOG" && ok "...and they are in force when it starts" || bad "start: $(grep ^up "$LOG")"
rm "$f" "$T/srv/platform/infra/.env"; ENVS=(); run eventafrik "$eva"
[ $RC != 0 ] && ! grep -qE "^(backup|up)" "$LOG" && ok "eventafrik without a platform domain changes nothing" || bad "no domain: rc=$RC $(cat "$LOG")"

# flariane and gombos: each in its own repository folder with the compose file at the root; one image shared by all their services
for pair in "flariane flariane FLARIANE_IMAGE" "gombos gombos GOMBOS_IMAGE"; do
  set -- $pair; prod=$1; folder=$2; var=$3
  mkdir -p "$T/srv/$folder"; g "$T/srv/$folder" init -q
  echo c > "$T/srv/$folder/compose.platform.yaml"; echo .env > "$T/srv/$folder/.gitignore"; g "$T/srv/$folder" add -A; g "$T/srv/$folder" commit -qm v1
  c1=$(git -C "$T/srv/$folder" rev-parse HEAD); echo 2 > "$T/srv/$folder/v"; g "$T/srv/$folder" add -A; g "$T/srv/$folder" commit -qm v2; c2=$(git -C "$T/srv/$folder" rev-parse HEAD)
  ENVS=(); run "$prod" "$c1"
  [ $RC = 0 ] && grep -q "^pull $R/$prod-backend:$c1$" "$LOG" && [ "$(grep -c ^pull "$LOG")" = 1 ] && ok "$prod deploys its one image" || bad "$prod: $OUT"
  grep -q "^up dir=$folder head=$c1 image=$R/$prod-backend:$c1 .*migrate=1 .*up -d --no-build --wait" "$LOG" && ok "...from its own folder, at that commit, migrating" || bad "$prod up: $(grep ^up "$LOG")"
  grep -qx "$var=$R/$prod-backend:$c1" "$T/srv/$folder/.env" && ok "a manual compose run in $folder uses the deployed image" || bad "$prod .env: $(cat "$T/srv/$folder/.env" 2>/dev/null)"
  ENVS=(); run "$prod" "$c2"; ENVS=(); run "$prod" --previous
  [ $RC = 0 ] && grep -q "head=$c1 .*migrate=0" "$LOG" && [ "$(state $prod.current)" = "$c1" ] && ok "$prod --previous goes back without migrating" || bad "$prod previous: $OUT / $(grep ^up "$LOG")"
  FAIL_UP="$prod-backend:$c2"; ENVS=(FAIL_UP="$FAIL_UP"); run "$prod" "$c2"
  [ $RC != 0 ] && [ "$(state $prod.current)" = "$c1" ] && ok "$prod: a version that does not become healthy leaves the old one running" || bad "$prod unhealthy: rc=$RC cur=$(state $prod.current)"
done

echo; echo "result: $pass passed, $failn failed"; [ "$failn" -eq 0 ]
