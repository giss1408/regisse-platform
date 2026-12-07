#!/usr/bin/env python3
"""Writes the provisioned Grafana dashboards (grafana/dashboards/*.json). Edit here, then run:  python3 build_dashboards.py

Grafana loads the JSON files read-only (provisioning/dashboards/dashboards.yaml): the files in the repository are the source.
Label conventions on this platform:
  service/job    auth, scolaris, eventafrik, supermarket, fidelia (http_requests_total, http_request_duration_seconds)
  route | path   the kit adapters label the route template `route`; Fidelia's own module calls it `path`. Queries group by both.
  container      Docker container name: <service>-web, <service>-worker, <service>-site, infra-postgres-1, monitoring-...
"""
import json
from pathlib import Path

import os

OUT = Path(os.environ.get("DASHBOARDS_OUT") or Path(__file__).resolve().parent / "dashboards")   # tests write elsewhere
VM = {"type": "prometheus", "uid": "victoriametrics"}
LOKI = {"type": "loki", "uid": "loki"}
ERRORS = r'|~ "(?i)\"level\": ?\"(error|critical)\"|Traceback|level=error"'


class Board:
    def __init__(self, uid, title, description, variables=(), refresh="1m", time_from="now-6h"):
        self.d = {"uid": uid, "title": title, "description": description, "tags": ["platform"], "timezone": "browser",
                  "schemaVersion": 39, "editable": False, "graphTooltip": 1, "refresh": refresh,
                  "time": {"from": time_from, "to": "now"}, "templating": {"list": list(variables)},
                  "annotations": {"list": []}, "panels": []}
        self.y = 0
        self.x = 0
        self.row_h = 0

    def _place(self, w, h):
        if self.x + w > 24:
            self.x, self.y, self.row_h = 0, self.y + self.row_h, 0
        pos = {"x": self.x, "y": self.y, "w": w, "h": h}
        self.x += w
        self.row_h = max(self.row_h, h)
        return pos

    def row(self, title):
        if self.x:
            self.x, self.y, self.row_h = 0, self.y + self.row_h, 0
        self.d["panels"].append({"type": "row", "title": title, "collapsed": False, "panels": [],
                                 "gridPos": {"x": 0, "y": self.y, "w": 24, "h": 1}, "id": len(self.d["panels"]) + 1})
        self.y += 1
        return self

    def add(self, panel, w, h):
        panel["id"] = len(self.d["panels"]) + 1
        panel["gridPos"] = self._place(w, h)
        self.d["panels"].append(panel)
        return self

    def write(self, name):
        (OUT / name).write_text(json.dumps(self.d, indent=1) + "\n")
        return len([p for p in self.d["panels"] if p["type"] != "row"])


def targets(exprs, instant=False, table=False):
    out = []
    for i, (expr, legend) in enumerate(exprs):
        t = {"refId": chr(65 + i), "expr": expr, "legendFormat": legend, "datasource": VM}
        if instant:
            t["instant"], t["range"] = True, False
        if table:
            t["format"] = "table"
        out.append(t)
    return out


def ts(title, exprs, unit="short", stack=False, description="", min0=True):
    custom = {"lineWidth": 1, "fillOpacity": 10, "showPoints": "never"}
    if stack:
        custom.update({"stacking": {"mode": "normal"}, "fillOpacity": 40})
    defaults = {"unit": unit, "custom": custom}
    if min0:
        defaults["min"] = 0
    return {"type": "timeseries", "title": title, "description": description, "datasource": VM, "targets": targets(exprs),
            "fieldConfig": {"defaults": defaults, "overrides": []},
            "options": {"legend": {"displayMode": "table", "placement": "right", "calcs": ["lastNotNull", "max"]},
                        "tooltip": {"mode": "multi", "sort": "desc"}}}


def stat(title, expr, unit="short", steps=None, legend="", description="", decimals=None):
    steps = steps or [{"color": "green", "value": None}]
    defaults = {"unit": unit, "thresholds": {"mode": "absolute", "steps": steps}, "mappings": []}
    if decimals is not None:
        defaults["decimals"] = decimals
    return {"type": "stat", "title": title, "description": description, "datasource": VM,
            "targets": targets([(expr, legend)], instant=True),
            "fieldConfig": {"defaults": defaults, "overrides": []},
            "options": {"colorMode": "background", "graphMode": "none", "textMode": "value_and_name" if legend else "value",
                        "reduceOptions": {"calcs": ["lastNotNull"]}, "justifyMode": "center"}}


def gauge(title, expr, unit="percentunit", warn=0.7, crit=0.85, legend=""):
    return {"type": "gauge", "title": title, "datasource": VM, "targets": targets([(expr, legend)], instant=True),
            "fieldConfig": {"defaults": {"unit": unit, "min": 0, "max": 1, "thresholds": {"mode": "absolute", "steps": [
                {"color": "green", "value": None}, {"color": "orange", "value": warn}, {"color": "red", "value": crit}]}},
                "overrides": []},
            "options": {"reduceOptions": {"calcs": ["lastNotNull"]}, "showThresholdMarkers": True}}


def table(title, expr, value_name, unit="short", description=""):
    return {"type": "table", "title": title, "description": description, "datasource": VM,
            "targets": targets([(expr, "")], instant=True, table=True),
            "transformations": [{"id": "organize", "options": {"excludeByName": {"Time": True},
                                                               "renameByName": {"Value": value_name}}}],
            "fieldConfig": {"defaults": {"unit": unit}, "overrides": []},
            "options": {"showHeader": True, "sortBy": [{"displayName": value_name, "desc": True}]}}


def logs(title, expr, description=""):
    return {"type": "logs", "title": title, "description": description, "datasource": LOKI,
            "targets": [{"refId": "A", "expr": expr, "datasource": LOKI}],
            "options": {"showTime": True, "wrapLogMessage": True, "sortOrder": "Descending", "enableLogDetails": True,
                        "prettifyLogMessage": False, "dedupStrategy": "none"}}


def log_volume(title, expr, legend):
    p = ts(title, [], unit="short", stack=True)
    p["datasource"] = LOKI
    p["targets"] = [{"refId": "A", "expr": expr, "legendFormat": legend, "datasource": LOKI}]
    p["fieldConfig"]["defaults"]["custom"]["drawStyle"] = "bars"
    return p


def var_query(name, label, query, ds=VM, include_all=False):
    v = {"type": "query", "name": name, "label": label, "datasource": ds, "query": query, "refresh": 2, "sort": 1,
         "includeAll": include_all, "multi": include_all, "current": {}, "options": [], "hide": 0}
    if include_all:
        v["allValue"] = ".+"
    return v


RED_GREEN = [{"color": "red", "value": None}, {"color": "green", "value": 1}]


# ---------------------------------------------------------------------------------------------------------- service detail
def service_detail():
    S = 'service="$service"'
    b = Board("service-detail", "Service detail", "One API in depth: traffic, errors, latency per route, its containers and logs.",
              [var_query("service", "Service", "label_values(http_requests_total, service)")])
    b.row("Now")
    b.add(stat("Answering", 'up{job="$service"}', steps=RED_GREEN, description="1 = its /metrics answered the last scrape"), 4, 4)
    b.add(stat("Requests / s", f"sum(rate(http_requests_total{{{S}}}[5m]))", unit="reqps", decimals=2), 5, 4)
    b.add(stat("Server errors (5xx)", f'sum(rate(http_requests_total{{{S},status=~"5.."}}[5m])) / sum(rate(http_requests_total{{{S}}}[5m]))',
               unit="percentunit", steps=[{"color": "green", "value": None}, {"color": "orange", "value": 0.01}, {"color": "red", "value": 0.05}]), 5, 4)
    b.add(stat("p95 latency", f"histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{{{S}}}[5m])))", unit="s",
               steps=[{"color": "green", "value": None}, {"color": "orange", "value": 0.5}, {"color": "red", "value": 1.5}]), 5, 4)
    b.add(stat("Memory (its containers)", 'sum(container_memory_working_set_bytes{name=~"$service-.*"})', unit="bytes"), 5, 4)
    b.row("Traffic")
    b.add(ts("Requests / s by status", [(f"sum by (status) (rate(http_requests_total{{{S}}}[5m]))", "{{status}}")], unit="reqps", stack=True), 12, 8)
    b.add(ts("Latency p50 / p95 / p99", [
        (f"histogram_quantile({q}, sum by (le) (rate(http_request_duration_seconds_bucket{{{S}}}[5m])))", f"p{int(q * 100)}")
        for q in (0.5, 0.95, 0.99)], unit="s"), 12, 8)
    b.add(ts("Client errors (4xx) / s by status", [(f'sum by (status) (rate(http_requests_total{{{S},status=~"4.."}}[5m]))', "{{status}}")],
             unit="reqps", stack=True, description="401 wrong login, 403 forbidden, 404 unknown address, 429 rate-limited"), 12, 8)
    b.add(ts("Server errors (5xx) / s by route", [(f'sum by (route, path) (rate(http_requests_total{{{S},status=~"5.."}}[5m]))', "{{route}}{{path}}")],
             unit="reqps"), 12, 8)
    b.row("Routes (over the selected time range)")
    b.add(table("Busiest routes", f"topk(20, sum by (method, route, path) (increase(http_requests_total{{{S}}}[$__range])))", "Requests"), 12, 10)
    b.add(table("Slowest routes (p95)", f"topk(20, histogram_quantile(0.95, sum by (le, route, path) (rate(http_request_duration_seconds_bucket{{{S}}}[$__range]))))",
                "p95", unit="s"), 12, 10)
    b.row("Database queries (services that record them)")
    b.add(ts("Query duration p95", [('histogram_quantile(0.95, sum by (le) (rate(db_query_duration_seconds_bucket{job="$service"}[5m])))', "p95")], unit="s",
             description="Empty for services that do not record db_query_duration_seconds (Fidelia does)"), 12, 7)
    b.add(ts("Queries / s", [('sum(rate(db_query_duration_seconds_count{job="$service"}[5m]))', "queries")], unit="ops"), 12, 7)
    b.row("Containers")
    b.add(ts("Memory", [('sum by (name) (container_memory_working_set_bytes{name=~"$service-.*"})', "{{name}}")], unit="bytes"), 8, 7)
    b.add(ts("CPU (1 = one core)", [('sum by (name) (rate(container_cpu_usage_seconds_total{name=~"$service-.*"}[5m]))', "{{name}}")]), 8, 7)
    b.add(ts("OOM kills (10 min)", [('sum by (name) (increase(container_oom_events_total{name=~"$service-.*"}[10m]))', "{{name}}")]), 8, 7)
    b.row("Logs")
    b.add(log_volume("Log lines per minute", 'sum by (container) (count_over_time({container=~"$service-.*"}[1m]))', "{{container}}"), 24, 6)
    b.add(logs("Errors", '{container=~"$service-.*"} ' + ERRORS), 24, 10)
    b.add(logs("All lines", '{container=~"$service-.*"}'), 24, 12)
    return b.write("service-detail.json")


# ----------------------------------------------------------------------------------------------------- server & containers
def server():
    b = Board("server", "Server and containers", "The host (CPU, memory, disk, network) and every container on it.")
    b.row("Host now")
    b.add(gauge("CPU busy", '1 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m]))'), 6, 6)
    b.add(gauge("Memory used", "1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes"), 6, 6)
    b.add(gauge("Disk used", '1 - node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"}'), 6, 6)
    b.add(gauge("Swap used", "1 - node_memory_SwapFree_bytes / clamp_min(node_memory_SwapTotal_bytes, 1)", warn=0.25, crit=0.5), 6, 6)
    b.row("Host over time")
    b.add(ts("CPU by mode", [('sum by (mode) (rate(node_cpu_seconds_total{mode!="idle"}[5m]))', "{{mode}}")], stack=True,
             description="1 = one core busy; this server has 2"), 12, 8)
    b.add(ts("Load average", [("node_load1", "1 min"), ("node_load5", "5 min"), ("node_load15", "15 min")]), 12, 8)
    b.add(ts("Memory", [("node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes", "used"), ("node_memory_MemAvailable_bytes", "available"),
                        ("node_memory_SwapTotal_bytes - node_memory_SwapFree_bytes", "swap used")], unit="bytes"), 12, 8)
    b.add(ts("Disk free", [('node_filesystem_avail_bytes{mountpoint="/"}', "free")], unit="bytes"), 12, 8)
    b.add(ts("Disk read / write", [("sum(rate(node_disk_read_bytes_total[5m]))", "read"), ("sum(rate(node_disk_written_bytes_total[5m]))", "write")], unit="Bps"), 12, 8)
    b.add(ts("Network", [('sum(rate(node_network_receive_bytes_total{device!~"lo|veth.*|br-.*|docker.*"}[5m]))', "in"),
                         ('sum(rate(node_network_transmit_bytes_total{device!~"lo|veth.*|br-.*|docker.*"}[5m]))', "out")], unit="Bps"), 12, 8)
    b.row("Containers")
    b.add(table("Memory now", 'sort_desc(sum by (name) (container_memory_working_set_bytes{name!=""}))', "Memory", unit="bytes"), 8, 12)
    b.add(ts("Memory", [('sum by (name) (container_memory_working_set_bytes{name!=""})', "{{name}}")], unit="bytes"), 16, 12)
    b.add(ts("CPU (1 = one core)", [('sum by (name) (rate(container_cpu_usage_seconds_total{name!=""}[5m]))', "{{name}}")]), 12, 10)
    b.add(ts("Network in", [('sum by (name) (rate(container_network_receive_bytes_total{name!=""}[5m]))', "{{name}}")], unit="Bps"), 12, 10)
    b.add(ts("OOM kills (10 min)", [('sum by (name) (increase(container_oom_events_total{name!=""}[10m])) > 0', "{{name}}")],
             description="A container killed for going over its memory limit"), 24, 6)
    return b.write("server.json")


# --------------------------------------------------------------------------------------------------------- postgres & redis
def datastores():
    b = Board("datastores", "Postgres and Redis", "The shared database and cache: connections, activity, size, memory.")
    b.row("Postgres")
    b.add(stat("Reachable", "pg_up", steps=RED_GREEN, description="0 = the exporter cannot log in (DataStoreUnreachable alert)"), 4, 4)
    b.add(stat("Connections", "sum(pg_stat_activity_count)"), 4, 4)
    b.add(gauge("Of max connections", "sum(pg_stat_activity_count) / max(pg_settings_max_connections)"), 4, 4)
    b.add(stat("Total size", 'sum(pg_database_size_bytes{datname!~"template.*"})', unit="bytes"), 4, 4)
    b.add(stat("Cache hit ratio", "sum(rate(pg_stat_database_blks_hit[5m])) / clamp_min(sum(rate(pg_stat_database_blks_hit[5m])) + sum(rate(pg_stat_database_blks_read[5m])), 1)",
               unit="percentunit", steps=[{"color": "red", "value": None}, {"color": "orange", "value": 0.9}, {"color": "green", "value": 0.99}]), 4, 4)
    b.add(stat("Deadlocks (range)", "sum(increase(pg_stat_database_deadlocks[$__range]))",
               steps=[{"color": "green", "value": None}, {"color": "red", "value": 1}]), 4, 4)
    b.add(ts("Connections by database", [('sum by (datname) (pg_stat_activity_count{datname!~"template.*|"})', "{{datname}}")], stack=True), 12, 8)
    b.add(ts("Connections by state", [("sum by (state) (pg_stat_activity_count)", "{{state}}")], stack=True), 12, 8)
    b.add(ts("Transactions / s by database", [('sum by (datname) (rate(pg_stat_database_xact_commit{datname!~"template.*"}[5m]))', "{{datname}}")], unit="ops"), 12, 8)
    b.add(ts("Rollbacks / s by database", [('sum by (datname) (rate(pg_stat_database_xact_rollback{datname!~"template.*"}[5m]))', "{{datname}}")], unit="ops"), 12, 8)
    b.add(table("Size by database", 'sort_desc(pg_database_size_bytes{datname!~"template.*"})', "Size", unit="bytes"), 8, 9)
    b.add(ts("Size by database", [('pg_database_size_bytes{datname!~"template.*"}', "{{datname}}")], unit="bytes"), 16, 9)
    b.add(ts("Longest open transaction", [('max by (datname) (pg_stat_activity_max_tx_duration{datname!~"template.*|"})', "{{datname}}")], unit="s",
             description="A transaction left open for minutes blocks cleanup (vacuum) and can hold locks"), 24, 7)
    b.row("Redis")
    b.add(stat("Reachable", "redis_up", steps=RED_GREEN), 4, 4)
    b.add(gauge("Memory used of max", "redis_memory_used_bytes / redis_memory_max_bytes"), 4, 4)
    b.add(stat("Clients", "redis_connected_clients"), 4, 4)
    b.add(stat("Hit ratio", "sum(rate(redis_keyspace_hits_total[5m])) / clamp_min(sum(rate(redis_keyspace_hits_total[5m])) + sum(rate(redis_keyspace_misses_total[5m])), 0.0001)",
               unit="percentunit"), 4, 4)
    b.add(stat("Evicted keys (range)", "sum(increase(redis_evicted_keys_total[$__range]))",
               steps=[{"color": "green", "value": None}, {"color": "orange", "value": 1}],
               description="Keys dropped because memory was full: a cache miss, or lost data for a queue"), 4, 4)
    b.add(stat("Refused connections (range)", "sum(increase(redis_rejected_connections_total[$__range])) + sum(increase(redis_acl_access_denied_auth_total[$__range]))",
               steps=[{"color": "green", "value": None}, {"color": "red", "value": 1}], description="Over maxclients, or a wrong password / ACL"), 4, 4)
    b.add(ts("Memory", [("redis_memory_used_bytes", "used"), ("redis_memory_max_bytes", "max")], unit="bytes"), 12, 8)
    b.add(ts("Commands / s", [("sum(rate(redis_commands_processed_total[5m]))", "commands")], unit="ops"), 12, 8)
    b.add(ts("Keys by database", [("sum by (db) (redis_db_keys)", "{{db}}")],
             description="Each product has its own Redis database number (new-product.sh)"), 12, 8)
    b.add(ts("Clients", [("redis_connected_clients", "connected"), ("redis_blocked_clients", "blocked")]), 12, 8)
    return b.write("datastores.json")


# -------------------------------------------------------------------------------------------------------------- security
def security():
    b = Board("security", "Security", "Sign-in failures, refused access, rate limiting and the events the alert rules watch.")
    b.row("Refused requests (from the HTTP metrics: every service)")
    for status, what in (("401", "Not signed in / wrong credentials"), ("403", "Forbidden"), ("429", "Rate-limited")):
        b.add(stat(f"{status} {what} (range)", f'sum(increase(http_requests_total{{status="{status}"}}[$__range]))',
                   steps=[{"color": "green", "value": None}, {"color": "orange", "value": 50}, {"color": "red", "value": 500}]), 8, 4)
    b.add(ts("401 / 403 / 429 per minute by service", [('sum by (service, status) (rate(http_requests_total{status=~"401|403|429"}[5m])) * 60',
                                                       "{{service}} {{status}}")], stack=True), 24, 8)
    b.row("Platform security events (regisse_kit)")
    b.add(ts("Events per minute", [("sum by (service, event) (rate(security_events_total[5m])) * 60", "{{service}} {{event}}")], stack=True,
             description="Counted when they happen: empty until the first event since the service started"), 12, 9)
    b.add(table("Events over the range", "sort_desc(sum by (service, event) (increase(security_events_total[$__range])) > 0)", "Count"), 12, 9)
    b.row("Fidelia sign-in (SMS codes)")
    b.add(ts("Code requests and checks per minute", [("sum by (event, result) (rate(fidelia_auth_events_total[5m])) * 60", "{{event}} {{result}}")], stack=True), 24, 8)
    b.row("Logs")
    b.add(logs("Warnings and errors from auth", '{container=~"auth-.*"} |~ "(?i)\\"level\\": ?\\"(warning|error|critical)\\""'), 24, 10)
    return b.write("security.json")


# ------------------------------------------------------------------------------------------------------------------ logs
def logs_board():
    b = Board("logs", "Logs", "Search the container logs (14 days). Phone numbers, JWTs and bearer tokens are masked before storage.",
              [var_query("container", "Container", "label_values(container)", ds=LOKI, include_all=True),
               {"type": "textbox", "name": "search", "label": "Contains", "query": "", "current": {"value": ""}, "hide": 0},
               {"type": "custom", "name": "level", "label": "Only",
                "query": "all lines : ,errors : (?i)error|critical|traceback,warnings and errors : (?i)warn|error|critical|traceback",
                "current": {"text": "all lines", "value": ""}, "options": [], "hide": 0}],
              time_from="now-1h", refresh="30s")
    sel = '{container=~"$container"} |= "$search" |~ "$level"'
    b.add(log_volume("Lines per minute", f"sum by (container) (count_over_time({sel} [1m]))", "{{container}}"), 24, 7)
    b.add(logs("Lines", sel), 24, 22)
    return b.write("logs.json")


# -------------------------------------------------------------------------------------------------------------- overview
def overview():
    b = Board("platform-overview", "Platform overview", "Every service at a glance; the links at the top lead to the detail dashboards.")
    b.add(stat("Up (1 = answering its metrics scrape)", "up", steps=RED_GREEN, legend="{{job}}"), 24, 4)
    b.add(ts("Requests / s", [("sum by (service) (rate(http_requests_total[5m]))", "{{service}}")], unit="reqps"), 12, 8)
    b.add(ts("Server errors (5xx) / s", [('sum by (service) (rate(http_requests_total{status=~"5.."}[5m]))', "{{service}}")], unit="reqps"), 12, 8)
    b.add(ts("Slowest 5% of requests (p95)", [("histogram_quantile(0.95, sum by (service, le) (rate(http_request_duration_seconds_bucket[5m])))", "{{service}}")], unit="s"), 12, 8)
    b.add(ts("Server memory and disk free", [("node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes", "memory available"),
                                            ('node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"}', "disk free")],
             unit="percentunit"), 12, 8)
    b.add(ts("Memory per container", [('sum by (name) (container_memory_working_set_bytes{name!=""})', "{{name}}")], unit="bytes"), 12, 8)
    b.add(ts("CPU per container (1 = one core)", [('sum by (name) (rate(container_cpu_usage_seconds_total{name!=""}[5m]))', "{{name}}")]), 12, 8)
    b.add({"type": "alertlist", "title": "Firing alerts", "options": {"stateFilter": {"firing": True, "pending": True}, "maxItems": 20,
                                                                     "sortOrder": 1, "datasource": "Alertmanager", "alertListOptions": {}}}, 8, 10)
    b.add(logs("Recent errors in the platform logs", '{host=~".+"} ' + ERRORS), 16, 10)
    b.d["links"] = [{"title": t, "type": "link", "url": f"/d/{u}", "targetBlank": False}
                    for t, u in (("Service detail", "service-detail"), ("Server", "server"), ("Postgres and Redis", "datastores"),
                                 ("Security", "security"), ("Logs", "logs"))]
    return b.write("platform-overview.json")


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    for f in (overview, service_detail, server, datastores, security, logs_board):
        print(f"{f.__name__}: {f()} panels")
