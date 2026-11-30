#!/usr/bin/env bash
# infra/scripts/deploy.sh with temporary git repositories and a stand-in docker (no real containers).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; D="${DEPLOY_SH:-$ROOT/infra/scripts/deploy.sh}"   # DEPLOY_SH: to prove the checks can fail
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pass=0; failn=0; ok(){ echo "  PASS  $1"; pass=$((pass+1)); }; bad(){ echo "  FAIL  $1"; failn=$((failn+1)); }

g(){ git -C "$1" -c user.email=t@t -c user.name=t "${@:2}"; }
for repo in platform scolaris; do
  mkdir -p "$T/srv/$repo/auth"; g "$T/srv/$repo" init -q
  for n in 1 2 3; do echo "$n" > "$T/srv/$repo/version"; echo c > "$T/srv/$repo/compose.platform.yaml"; echo c > "$T/srv/$repo/auth/compose.platform.yaml"
    g "$T/srv/$repo" add -A; g "$T/srv/$repo" commit -qm "v$n"; eval "${repo}_$n=\$(git -C $T/srv/$repo rev-parse HEAD)"; done
done
mkdir -p "$T/bin" "$T/state"
cat > "$T/bin/docker" <<'F'
#!/usr/bin/env bash
if [ "$1" = pull ]; then echo "pull $2" >> "$LOG"; [ -n "${FAIL_PULL:-}" ] && [[ "$2" == *"$FAIL_PULL"* ]] && exit 1; exit 0; fi
if [ "$1" = compose ]; then
  img="${AUTH_IMAGE:-}${SCOLARIS_IMAGE:-}"; echo "up dir=${PWD##*/srv/} head=$(git rev-parse HEAD) image=$img site=${SCOLARIS_SITE_IMAGE:-} migrate=${RUN_MIGRATIONS:-unset} args=${*:2}" >> "$LOG"
  [ -n "${FAIL_UP:-}" ] && [[ "$img" == *"$FAIL_UP"* ]] && exit 1; exit 0; fi
exit 0
F
printf '#!/usr/bin/env bash\necho backup >> "$LOG"; [ -z "${FAIL_BACKUP:-}" ]\n' > "$T/bin/backup"; chmod +x "$T/bin/"*
export ROOT_DIR="$T/srv" STATE_DIR="$T/state" BACKUP_CMD="$T/bin/backup" LOG="$T/log" PATH="$T/bin:$PATH"
run(){ : > "$LOG"; OUT=$(env "${ENVS[@]:-_=}" bash "$D" "$@" 2>&1); RC=$?; }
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
grep -q "^pull $R/auth-backend:$platform_2$" "$LOG" && grep -q "^up dir=platform/auth head=$platform_2 image=$R/auth-backend:$platform_2 " "$LOG" && ok "auth deploys from the platform repository" || bad "auth: $(cat "$LOG")"
ENVS=(); run flariane "$platform_2"; [ $RC != 0 ] && [ ! -s "$LOG" ] && ok "an unknown product is refused" || bad "unknown product accepted"
ENVS=(); run scolaris; [ $RC != 0 ] && [ ! -s "$LOG" ] && ok "without a commit it refuses" || bad "no commit accepted"
echo; echo "result: $pass passed, $failn failed"; [ "$failn" -eq 0 ]
