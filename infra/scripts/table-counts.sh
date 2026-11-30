#!/usr/bin/env bash
# Rows per table of one database, sorted: "schema.table<TAB>rows". Used to compare a restored backup with the original.
# usage: table-counts.sh <database>
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; source "${INFRA_ENV:-.env}"; set +a
db="${1:?usage: table-counts.sh <database>}"
docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" postgres psql -U postgres -d "$db" -v ON_ERROR_STOP=1 -Atc "
select format('%I.%I', schemaname, tablename) || E'\t' ||
       (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', schemaname, tablename), false, true, '')))[1]::text
from pg_tables where schemaname not in ('pg_catalog', 'information_schema') order by schemaname collate \"C\", tablename collate \"C\""
