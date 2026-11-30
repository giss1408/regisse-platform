#!/usr/bin/env bash
# infra/scripts/check-image.sh: no settings file or private key may be published inside an image. Needs docker.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; C="$ROOT/infra/scripts/check-image.sh"
pass=0; failn=0; ok(){ echo "  PASS  $1"; pass=$((pass+1)); }; bad(){ echo "  FAIL  $1"; failn=$((failn+1)); }
trap 'docker rmi -f checkimg-clean checkimg-dirty >/dev/null 2>&1' EXIT
printf 'FROM alpine:3.20\nRUN mkdir -p /app /srv && echo x > /app/main.py && echo x > /srv/index.html\n' | docker build -q -t checkimg-clean - >/dev/null
printf 'FROM alpine:3.20\nRUN mkdir -p /app/a /kit /srv && echo S=1 > /app/.env && echo S=1 > /app/a/.env.platform && echo k > /kit/server.key && echo k > /srv/upload.p12\n' | docker build -q -t checkimg-dirty - >/dev/null

OUT=$(bash "$C" checkimg-clean 2>&1); [ $? = 0 ] && ok "a clean image passes" || bad "clean refused: $OUT"
OUT=$(bash "$C" checkimg-dirty 2>&1); rc=$?
[ $rc != 0 ] && ok "an image with secrets is refused" || bad "dirty accepted: $OUT"
for f in /app/.env /app/a/.env.platform /kit/server.key /srv/upload.p12; do grep -qx "  $f" <<<"$OUT" && ok "...and names $f" || bad "not named: $f"; done
grep -q 'S=1' <<<"$OUT" && bad "a secret's content was printed" || ok "contents are never printed"
bash "$C" checkimg-does-not-exist >/dev/null 2>&1 && bad "a missing image passes" || ok "an image that cannot be looked at is not passed"
bash "$C" >/dev/null 2>&1 && bad "no argument passes" || ok "without an image name it refuses"
echo; echo "result: $pass passed, $failn failed"; [ "$failn" -eq 0 ]
