#!/usr/bin/env bash
# Backups leave encrypted, restore with the same rows, and fail loudly. Runs on the LOCAL platform (infra up) with a throwaway database and
# throwaway age keys; `age` and `rclone` are stand-ins that run in a container / always fail, so nothing is installed or sent anywhere.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT/infra" || exit 1
T=$(mktemp -d) || exit 1; [ -n "$T" ] && [ -d "$T" ] || exit 1; T=$(cd "${T:?}" && pwd -P) || exit 1
case "$T" in */tmp*|*/T/*) ;; *) echo "  FAIL  unexpected temporary folder: $T"; exit 1 ;; esac
DB=db_zzbackuptest; mkdir -p "$T/tmp"
pass=0; failn=0; ok(){ echo "  PASS  $1"; pass=$((pass+1)); }; bad(){ echo "  FAIL  $1"; failn=$((failn+1)); }
set -a; source .env; set +a
PSQL(){ docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" postgres psql -U postgres -v ON_ERROR_STOP=1 "$@"; }
trap 'PSQL -qc "DROP DATABASE IF EXISTS $DB" >/dev/null 2>&1; rm -rf "$T"' EXIT

mkdir -p "$T/bin"
printf 'FROM alpine:3.20\nRUN apk add --no-cache age\n' | docker build -q -t backuptest-age - >/dev/null || exit 1
for tool in age age-keygen; do printf '#!/bin/sh\necho "$@" >> "%s/age.log"\nexec docker run --rm -i -v "%s:%s" -w "$PWD" backuptest-age %s "$@"\n' "$T" "$T" "$T" "$tool" > "$T/bin/$tool"; done
printf '#!/bin/sh\necho "$@" >> "%s/rclone.log"; [ "${RCLONE_OK:-}" = 1 ] && exit 0\necho "rclone: cannot reach the remote" >&2; exit 1\n' "$T" > "$T/bin/rclone"; chmod +x "$T/bin/"*; export PATH="$T/bin:$PATH"
age-keygen > "$T/key.txt" 2>/dev/null; PUB=$(sed -n 's/^# public key: //p' "$T/key.txt")
[ -n "$PUB" ] || { echo "  FAIL  no throwaway key"; exit 1; }
settings(){ # extra lines -> a copy of infra/.env with backups pointed at the temporary folder
  { grep -vE '^(BACKUP_DIR|AGE_RECIPIENT|RCLONE_REMOTE|BACKUP_HEARTBEAT_URL|SITE_SCHEME|BACKUP_ALLOW_LOCAL_ONLY)=' .env; echo "BACKUP_DIR=$T/backups"; printf '%s\n' "$@"; } > "$T/env"; chmod 600 "$T/env"; }

PSQL -qc "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB" >/dev/null
PSQL -d "$DB" -qc "create table pupil(id int); insert into pupil select generate_series(1,37); create schema book; create table book.\"Odd Name\"(x int); insert into book.\"Odd Name\" values (1),(2); create table empty_one(x int)" >/dev/null

C=$(INFRA_ENV="$ROOT/infra/.env" bash scripts/table-counts.sh "$DB" 2>&1)
[ "$C" = "$(printf 'book."Odd Name"\t2\npublic.empty_one\t0\npublic.pupil\t37')" ] && ok "table-counts lists every table with its rows, sorted" || bad "counts: $(tr '\n' ';' <<<"$C")"

settings "SITE_SCHEME=http://" "AGE_RECIPIENT=$PUB" "RCLONE_REMOTE="
OUT=$(INFRA_ENV="$T/env" bash scripts/backup.sh 2>&1); rc=$?
files=$(ls "$T/backups/$DB" 2>/dev/null)
[ $rc = 0 ] && [ -n "$files" ] && ! grep -qv '\.age$' <<<"$files" && ok "with a key, only encrypted files are written" || bad "backup rc=$rc files=$files $(tail -2 <<<"$OUT")"
find "$T/backups" -mindepth 1 -maxdepth 1 -type d ! -name "$DB" -exec rm -rf {} +

mkdir -p "$T/counts"
: > "$T/age.log"; OUT=$(TMPDIR="$T/tmp" INFRA_ENV="$T/env" AGE_IDENTITY="$T/key.txt" bash scripts/restore-test.sh --counts "$T/counts" 2>&1); rc=$?
[ $rc = 0 ] && cmp -s "$T/counts/$DB.counts" <(printf '%s\n' "$C") && ok "the restore has exactly the same rows" || bad "restore rc=$rc: $(tail -3 <<<"$OUT"); $(cat "$T/counts/$DB.counts" 2>/dev/null | tr '\n' ';')"
[ -z "$(find "$T/backups" "$T/tmp" -type f ! -name '*.age')" ] && ok "no decrypted copy is left behind" || bad "plain files: $(find "$T/backups" "$T/tmp" -type f ! -name '*.age')"
plain=$(grep -- '^-d ' "$T/age.log" | sed -n 's/.* -o \([^ ]*\) .*/\1/p')
[ -n "$plain" ] && ! grep -q "^$T/backups/" <<<"$plain" && ok "the decrypted copy is never written into the folder that is uploaded" || bad "decrypted into: ${plain:-nothing seen}"
[ -z "$(PSQL -Atc "select datname from pg_database where datname like 'restore_test_%'")" ] && ok "the scratch database is removed" || bad "scratch database left"
OUT=$(INFRA_ENV="$T/env" bash scripts/restore-test.sh 2>&1); [ $? != 0 ] && ok "without the private key the restore check fails" || bad "restore without key passed"

settings "SITE_SCHEME=" "AGE_RECIPIENT=" "RCLONE_REMOTE=r2:x"
OUT=$(INFRA_ENV="$T/env" bash scripts/backup.sh 2>&1); [ $? != 0 ] && grep -q AGE_RECIPIENT <<<"$OUT" && ok "on a server, no encryption key: refused" || bad "no key accepted: $(tail -2 <<<"$OUT")"
settings "SITE_SCHEME=" "AGE_RECIPIENT=$PUB" "RCLONE_REMOTE="
OUT=$(INFRA_ENV="$T/env" bash scripts/backup.sh 2>&1); [ $? != 0 ] && grep -q RCLONE_REMOTE <<<"$OUT" && ok "on a server, no off-site copy: refused" || bad "no remote accepted: $(tail -2 <<<"$OUT")"
settings "SITE_SCHEME=" "AGE_RECIPIENT=$PUB" "RCLONE_REMOTE=r2:unreachable"
OUT=$(INFRA_ENV="$T/env" bash scripts/backup.sh 2>&1); rc=$?; [ $rc != 0 ] && ! grep -q "^pushed to" <<<"$OUT" && ok "an unreachable off-site store fails the job" || bad "unreachable remote rc=$rc: $(tail -2 <<<"$OUT")"

rm -f "$T/backups/$DB"/*; : > "$T/rclone.log"
settings "SITE_SCHEME=" "AGE_RECIPIENT=age1notakey" "RCLONE_REMOTE=r2:x"
OUT=$(RCLONE_OK=1 INFRA_ENV="$T/env" bash scripts/backup.sh 2>&1); rc=$?
[ $rc != 0 ] && [ ! -s "$T/rclone.log" ] && ! grep -q "^pushed to" <<<"$OUT" && ok "a failed encryption fails the job and uploads nothing" || bad "bad key: rc=$rc rclone=$(cat "$T/rclone.log") $(tail -2 <<<"$OUT")"
[ -z "$(find "$T/backups" -type f ! -name '*.age')" ] && ok "...and leaves no plain dump behind" || bad "plain dump left: $(find "$T/backups" -type f ! -name '*.age')"
mkdir -p "$T/backups/db_old"; echo plain > "$T/backups/db_old/db_old-old.dump"; : > "$T/rclone.log"
settings "SITE_SCHEME=" "AGE_RECIPIENT=$PUB" "RCLONE_REMOTE=r2:x"
OUT=$(RCLONE_OK=1 INFRA_ENV="$T/env" bash scripts/backup.sh 2>&1); rc=$?
[ $rc != 0 ] && [ ! -s "$T/rclone.log" ] && grep -q "db_old-old.dump" <<<"$OUT" && ok "an unencrypted file in the folder stops the upload and is named" || bad "stray plain file: rc=$rc rclone=$(cat "$T/rclone.log") $(tail -2 <<<"$OUT")"
rm -f "$T/backups/db_old/db_old-old.dump"
OUT=$(RCLONE_OK=1 INFRA_ENV="$T/env" bash scripts/backup.sh 2>&1) && grep -q "^pushed to r2:x" <<<"$OUT" && ok "with only encrypted files the upload happens" || bad "clean upload: $(tail -3 <<<"$OUT")"

CRON_FILE="$T/cron" BACKUP_USER=regis bash scripts/install-backup-cron.sh >/dev/null 2>&1
grep -qE "^30 2 \* \* \* regis cd $ROOT/infra && \./scripts/backup\.sh >> /var/log/regisse-backup\.log 2>&1$" "$T/cron" && [ "$(tail -c1 "$T/cron" | od -An -c | tr -d ' ')" = '\n' ] && ok "the nightly job: 02:30, as the admin, logging" || bad "cron: $(cat "$T/cron" 2>/dev/null)"
! CRON_FILE="$T/cron2" BACKUP_USER=root bash scripts/install-backup-cron.sh >/dev/null 2>&1 && ok "it refuses to run the job as root" || bad "root accepted"
echo; echo "result: $pass passed, $failn failed"; [ "$failn" -eq 0 ]
