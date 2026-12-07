#!/usr/bin/env bash
# Every product deploy.sh can put in service is also watched: a scrape block for <product>-web:8000 in config.alloy, with a bearer token
# that monitoring/.env.example lists. A product deployed without one has no metrics and none of the alerts (eventAfrik, 2026-12-07).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; M="$ROOT/infra/monitoring"
pass=0; failn=0; ok(){ echo "  PASS  $1"; pass=$((pass+1)); }; bad(){ echo "  FAIL  $1"; failn=$((failn+1)); }
products=$(sed -n 's/^ *\([a-z]*\)) repo=.*/\1/p' "$ROOT/infra/scripts/deploy.sh")
[ -n "$products" ] && ok "deploy.sh lists: $(echo $products)" || bad "no products found in deploy.sh"
for p in $products; do
  block=$(awk -v a="\"$p-web:8000\"" 'index($0,"prometheus.scrape")==1{b=""} {b=b $0 "\n"} index($0,a){f=1} f&&/^}/{print b; exit}' "$M/config.alloy")
  [ -n "$block" ] && ok "$p: scraped at $p-web:8000" || { bad "$p: no scrape block for $p-web:8000 in config.alloy"; continue; }
  var=$(sed -n 's/.*bearer_token *= *sys.env("\([A-Z_]*\)").*/\1/p' <<<"$block")
  [ -n "$var" ] && grep -q "^$var=" "$M/.env.example" && ok "$p: its token $var is in .env.example" || bad "$p: token variable '${var:-none}' missing from .env.example"
done
echo; echo "result: $pass passed, $failn failed"; [ "$failn" -eq 0 ]
