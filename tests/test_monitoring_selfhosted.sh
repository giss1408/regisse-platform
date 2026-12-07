#!/usr/bin/env bash
# The self-hosted monitoring stack: only Grafana publishes a port, and only on loopback; the stores Grafana and the agent use exist;
# the Alertmanager file is generated correctly with and without Telegram, and refuses malformed values. No docker needed.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; M="$ROOT/infra/monitoring"; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pass=0; failn=0; ok(){ echo "  PASS  $1"; pass=$((pass+1)); }; bad(){ echo "  FAIL  $1"; failn=$((failn+1)); }
PY3="${PYTHON:-python3}"; "$PY3" -c "import yaml" 2>/dev/null || { echo "  FAIL  needs PyYAML (pip install pyyaml, or PYTHON=<python with it>)"; exit 1; }
read -r -d '' PY <<'P'
import sys, yaml
c = yaml.safe_load(open(sys.argv[1])); s = c["services"]
pub = {n: v.get("ports") for n, v in s.items() if v.get("ports")}
print("ports", pub == {"grafana": ["127.0.0.1:3000:3000"]}, pub)
print("services", all(k in s for k in ["victoriametrics", "loki", "vmalert", "alertmanager", "grafana", "alloy"]))
print("init", all(v.get("init") is True for v in s.values()), [n for n, v in s.items() if v.get("init") is not True])
print("pinned", all("@sha256:" in v["image"] for v in s.values()), [n for n, v in s.items() if "@sha256:" not in v["image"]])
print("limits", all(v.get("mem_limit") for v in s.values()), [n for n, v in s.items() if not v.get("mem_limit")])
g = s["grafana"]["environment"]
print("grafana", g["GF_USERS_ALLOW_SIGN_UP"] == "false" and g["GF_AUTH_ANONYMOUS_ENABLED"] == "false" and "?" in g["GF_SECURITY_ADMIN_PASSWORD"], "")
d = yaml.safe_load(open(sys.argv[2]))["datasources"]
hosts = {x["url"].split("//")[1].split(":")[0] for x in d}
a = s["alloy"]
print("alloy", a.get("user") == "473:473" and bool(a.get("group_add")), a.get("user"))
print("datasources", hosts <= set(s), hosts - set(s))
P
n=0
while read -r key res detail; do
  n=$((n+1))
  case "$key" in
    ports) msg="only Grafana publishes a port, on 127.0.0.1";; services) msg="all stores, alerting and Grafana are defined";;
    init) msg="every service runs init as PID 1";; pinned) msg="every image is pinned to a digest";; limits) msg="every service has a memory limit";;
    grafana) msg="Grafana: no sign-up, no anonymous access, password required";; datasources) msg="Grafana's data sources are services of this stack";;
    alloy) msg="the agent runs as its own user, with only the docker group added";;
  esac
  [ "$res" = True ] && ok "$msg" || bad "$msg: $detail"
done < <("$PY3" -c "$PY" "$M/compose.yaml" "$M/grafana/provisioning/datasources/datasources.yaml")
[ "$n" -eq 8 ] || bad "the compose checks did not all run ($n of 8)"
grep -q 'victoriametrics:8428/api/v1/write' "$M/config.alloy" && grep -q 'loki:3100/loki/api/v1/push' "$M/config.alloy" && ! grep -q 'GRAFANA_' "$M/config.alloy" \
  && ok "the agent writes to this server only" || bad "config.alloy still points elsewhere"
mkdir -p "$T/dash"; DASHBOARDS_OUT="$T/dash" python3 "$M/grafana/build_dashboards.py" >/dev/null \
  && diff -r "$T/dash" "$M/grafana/dashboards" >/dev/null && ok "the dashboards match build_dashboards.py (run it after editing)" || bad "grafana/dashboards is out of date: python3 infra/monitoring/grafana/build_dashboards.py"
python3 -c 'import json,sys; u=[json.load(open(f))["uid"] for f in sys.argv[1:]]; assert len(u)==len(set(u))>=6' "$M"/grafana/dashboards/*.json && ok "six or more dashboards, unique ids" || bad "dashboard ids missing or repeated"
AM="$ROOT/infra/scripts/make-alertmanager.sh"
printf 'TELEGRAM_BOT_TOKEN=\nTELEGRAM_CHAT_ID=\n' > "$T/none.env"
out=$(MONITORING_ENV="$T/none.env" bash "$AM" --print); grep -q "receiver: grafana-only" <<<"$out" && ! grep -q telegram <<<"$out" && ok "no Telegram values: alerts only in Grafana" || bad "no-telegram: $out"
printf 'TELEGRAM_BOT_TOKEN=123456:AbC-d_e\nTELEGRAM_CHAT_ID=-1001234\n' > "$T/tg.env"
out=$(MONITORING_ENV="$T/tg.env" bash "$AM" --print)
"$PY3" -c 'import sys,yaml; c=yaml.safe_load(sys.stdin); t=c["receivers"][1]["telegram_configs"][0]; assert c["route"]["receiver"]=="telegram" and t["chat_id"]==-1001234 and t["bot_token"]=="123456:AbC-d_e"' <<<"$out" \
  && ok "Telegram values: valid YAML routing to that chat" || bad "telegram: $out"
printf "TELEGRAM_BOT_TOKEN=12:ab' x\nTELEGRAM_CHAT_ID=5\n" > "$T/bad.env"
MONITORING_ENV="$T/bad.env" bash "$AM" --print >/dev/null 2>&1 && bad "a malformed bot token was accepted" || ok "a malformed bot token is refused (no YAML injection)"
printf "TELEGRAM_BOT_TOKEN=12:ab\nTELEGRAM_CHAT_ID=5; x\n" > "$T/bad2.env"
MONITORING_ENV="$T/bad2.env" bash "$AM" --print >/dev/null 2>&1 && bad "a malformed chat id was accepted" || ok "a malformed chat id is refused"
echo; echo "result: $pass passed, $failn failed"; [ "$failn" -eq 0 ]
