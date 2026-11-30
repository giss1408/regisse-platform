#!/usr/bin/env bash
# Records CPU, memory and swap of this (Linux) server into a CSV until stopped; read by tests/load/report.py.
# usage: perf-sample.sh OUT.csv [seconds=5]
set -euo pipefail
out="${1:?usage: perf-sample.sh OUT.csv [seconds]}"; every="${2:-5}"; P="${PROC_DIR:-/proc}"
cpu(){ awk '/^cpu /{t=0; for(i=2;i<=9;i++) t+=$i; print t, $5+$6}' "$P/stat"; }   # total and idle (with waiting) ticks
swapin(){ awk '/^pswpin /{print $2}' "$P/vmstat"; }
echo "ts,cpu_pct,mem_used_pct,swap_used_mb,swapin_pages_s" > "$out"
read -r total idle <<<"$(cpu)"; pages=$(swapin)
while sleep "$every"; do
  read -r total2 idle2 <<<"$(cpu)"; pages2=$(swapin)
  awk -v ts="$(date +%s)" -v dt=$((total2 - total)) -v di=$((idle2 - idle)) -v dp=$((pages2 - pages)) -v every="$every" '
    /^MemTotal:/{mt=$2} /^MemAvailable:/{ma=$2} /^SwapTotal:/{st=$2} /^SwapFree:/{sf=$2}
    END{printf "%d,%.1f,%.1f,%d,%.1f\n", ts, (dt>0 ? (dt-di)*100/dt : 0), (mt-ma)*100/mt, (st-sf)/1024, dp/every}' "$P/meminfo" >> "$out"
  total=$total2; idle=$idle2; pages=$pages2
done
