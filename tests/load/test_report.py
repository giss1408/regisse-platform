import asyncio
import csv

import httpx
import pytest

from load import Account, call
from report import ServerStats, StepStats, evaluate, summarise

PASSING = dict(p95_ms=800, error_rate=0.0099, mem=84.9, cpu=69.9, swapping=0.5)


def run(**change):
    v = {**PASSING, **change}
    return evaluate(StepStats(users=50, p95_ms=v["p95_ms"], error_rate=v["error_rate"]),
                    ServerStats(cpu_avg_pct=v["cpu"], mem_max_pct=v["mem"], swapping_share=v["swapping"]))


def test_the_pass_line_itself_passes():
    assert run() == []


@pytest.mark.parametrize("change, measure", [
    ({"p95_ms": 801}, "800 ms"), ({"error_rate": 0.01}, "failed requests"), ({"mem": 85}, "memory"), ({"cpu": 70}, "CPU"), ({"swapping": 0.51}, "swapping"),
])
def test_each_measure_past_its_line_is_named(change, measure):
    failures = run(**change)
    assert len(failures) == 1 and measure.lower() in failures[0].lower()


def test_a_step_without_server_samples_is_not_a_pass():
    failures = evaluate(StepStats(50, 100, 0.0), None)
    assert failures and "not measured" in failures[0]


def test_summarise_matches_requests_and_samples_by_time(tmp_path):
    req, srv = tmp_path / "requests.csv", tmp_path / "server.csv"
    with req.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["ts", "users", "op", "status", "ms", "ok"])
        for i in range(100):
            w.writerow([1000 + i, 10, "dashboard", 200, i + 1, 1])
        w.writerow([1050, 10, "payment", 500, 5000, 0])
        w.writerow([2000, 25, "dashboard", 200, 40, 1])
    with srv.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["ts", "cpu_pct", "mem_used_pct", "swap_used_mb", "swapin_pages_s"])
        w.writerows([[999, 99, 99, 0, 9], [1010, 20, 40, 0, 0], [1090, 40, 60, 10, 5]])
    steps = summarise(req, srv)
    ten, twentyfive = steps
    assert (ten[0].users, ten[0].p95_ms, round(ten[0].error_rate, 4)) == (10, 96, round(1 / 101, 4))
    assert (ten[1].cpu_avg_pct, ten[1].mem_max_pct, ten[1].swapping_share) == (30, 60, 0.5)
    assert twentyfive[0].users == 25 and twentyfive[1] is None


def account():
    a = Account(phone="+4915100000001", password="x", role="director", year_id=1, enrollments=[1], classrooms=[1])
    a.access, a.refresh = "old", "r1"
    return a


def serve(handler):
    return httpx.AsyncClient(transport=httpx.MockTransport(handler), base_url="http://t")


def test_an_expired_token_is_renewed_and_is_not_an_error():
    seen = []

    def handler(request):
        seen.append((request.url.path, request.headers.get("authorization")))
        if request.url.path == "/v1/refresh":
            return httpx.Response(200, json={"access_token": "new", "refresh_token": "r2", "expires_in": 600})
        return httpx.Response(200 if request.headers.get("authorization") == "Bearer new" else 401, json={})

    async def go():
        async with serve(handler) as c:
            return await call(c, c, account(), "GET", "/v1/me")

    status, ok = asyncio.run(go())
    assert (status, ok) == (200, True)
    assert [p for p, _ in seen] == ["/v1/me", "/v1/refresh", "/v1/me"]


def test_users_sharing_an_account_renew_it_once():
    refreshed = []

    def handler(request):
        if request.url.path == "/v1/refresh":
            refreshed.append(1)
            return httpx.Response(200, json={"access_token": "new", "refresh_token": "r2", "expires_in": 600})
        return httpx.Response(200 if request.headers.get("authorization") == "Bearer new" else 401, json={})

    async def go():
        a = account()
        async with serve(handler) as c:
            return await asyncio.gather(*(call(c, c, a, "GET", "/v1/me") for _ in range(10)))

    assert all(ok for _, ok in asyncio.run(go()))
    assert len(refreshed) == 1


def test_a_real_failure_stays_a_failure():
    async def go():
        async with serve(lambda r: httpx.Response(500)) as c:
            return await call(c, c, account(), "GET", "/v1/me")

    assert asyncio.run(go()) == (500, False)
