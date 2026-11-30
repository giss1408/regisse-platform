"""Did each load step stay inside the pass line of the staging design?  python report.py requests.csv server.csv"""

import csv
import math
import sys
from dataclasses import dataclass
from pathlib import Path


@dataclass
class StepStats:
    users: int
    p95_ms: float
    error_rate: float


@dataclass
class ServerStats:
    cpu_avg_pct: float
    mem_max_pct: float
    swapping_share: float  # share of samples in which pages were read back from swap


def evaluate(step: StepStats, server: ServerStats | None) -> list[str]:
    """The reasons this step fails; empty means it passes."""
    if server is None:
        return ["server not measured during this step"]
    failures = []
    if step.p95_ms > 800:
        failures.append(f"95 % of requests need up to {step.p95_ms:.0f} ms: over 800 ms")
    if step.error_rate >= 0.01:
        failures.append(f"failed requests {step.error_rate:.2%}: 1 % or more")
    if server.mem_max_pct >= 85:
        failures.append(f"memory peaked at {server.mem_max_pct:.1f} %: 85 % or more")
    if server.cpu_avg_pct >= 70:
        failures.append(f"CPU averaged {server.cpu_avg_pct:.1f} %: 70 % or more")
    if server.swapping_share > 0.5:
        failures.append(f"steady swapping: pages read from swap in {server.swapping_share:.0%} of samples")
    return failures


def summarise(requests_csv: Path, server_csv: Path) -> list[tuple[StepStats, ServerStats | None]]:
    steps: dict[int, list[dict]] = {}
    with open(requests_csv, newline="") as f:
        for row in csv.DictReader(f):
            steps.setdefault(int(row["users"]), []).append(row)
    with open(server_csv, newline="") as f:
        samples = list(csv.DictReader(f))
    out = []
    for users, rows in steps.items():
        times = sorted(float(r["ms"]) for r in rows)
        step = StepStats(users, times[math.ceil(0.95 * len(times)) - 1], sum(r["ok"] != "1" for r in rows) / len(rows))
        first, last = min(float(r["ts"]) for r in rows), max(float(r["ts"]) for r in rows)
        during = [s for s in samples if first <= float(s["ts"]) <= last]
        server = None
        if during:
            server = ServerStats(sum(float(s["cpu_pct"]) for s in during) / len(during), max(float(s["mem_used_pct"]) for s in during),
                                 sum(float(s["swapin_pages_s"]) > 0 for s in during) / len(during))
        out.append((step, server))
    return out


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: report.py requests.csv server.csv")
    print("| Users | p95 (ms) | Failed | CPU avg | Memory peak | Swapping | Verdict |\n|---|---|---|---|---|---|---|")
    for step, server in summarise(Path(sys.argv[1]), Path(sys.argv[2])):
        failures = evaluate(step, server)
        cells = ["-", "-", "-"] if server is None else [f"{server.cpu_avg_pct:.0f} %", f"{server.mem_max_pct:.0f} %", f"{server.swapping_share:.0%}"]
        print(f"| {step.users} | {step.p95_ms:.0f} | {step.error_rate:.2%} | " + " | ".join(cells) + f" | {'pass' if not failures else '; '.join(failures)} |")


if __name__ == "__main__":
    main()
