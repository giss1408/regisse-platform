"""Load on Scolaris: steps of N simultaneous users, each doing something every 2 to 5 seconds. Accounts come from seed.py.

python load.py --auth https://auth-api.<domain> --api https://scolaris-api.<domain> --accounts accounts.json --users 10,25,50,100 --seconds 300 --out requests.csv
"""

import argparse
import asyncio
import csv
import json
import random
import time
from dataclasses import dataclass, field

import httpx

MIX = {"dashboard": 25, "pupils": 25, "account": 20, "timetable": 10, "payment": 15, "attendance": 5}
ROLES = {"dashboard": ("director", "accountant"), "pupils": ("director", "accountant"), "account": ("director", "accountant"),
         "timetable": ("director", "teacher"), "payment": ("director", "accountant"), "attendance": ("director",)}


@dataclass
class Account:
    phone: str
    password: str
    role: str
    year_id: int
    enrollments: list[int]
    classrooms: list[int]
    roster: dict[str, list[int]] = field(default_factory=dict)  # classroom id -> its enrollments
    access: str = ""
    refresh: str = ""
    expires: float = 0
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    def adopt(self, tokens: dict) -> None:
        self.access, self.refresh = tokens["access_token"], tokens["refresh_token"]
        self.expires = time.time() + int(tokens.get("expires_in", 600))


async def login(auth: httpx.AsyncClient, account: Account, product: str = "scolaris", app: str = "staff", **extra: str) -> None:
    r = await auth.post("/v1/login", json={"phone": account.phone, "password": account.password, "product": product, "app": app, **extra})
    if r.status_code != 200:
        raise RuntimeError(f"sign-in failed for a {account.role}: {r.status_code} {r.text[:200]}")
    account.adopt(r.json())


async def renew(auth: httpx.AsyncClient, account: Account, stale: str) -> None:
    """One renewal at a time per account: the refresh token rotates, so two in parallel would end the session."""
    async with account.lock:
        if account.access != stale:
            return
        r = await auth.post("/v1/refresh", json={"refresh_token": account.refresh})
        if r.status_code == 200:
            account.adopt(r.json())


async def send(api: httpx.AsyncClient, auth: httpx.AsyncClient, account: Account, method: str, path: str, **kw) -> httpx.Response:
    """A request as this account. An expired access token is renewed and the request repeated: that is not a failure."""
    if account.expires and time.time() > account.expires - 60:
        await renew(auth, account, account.access)
    used = account.access
    r = await api.request(method, path, headers={"Authorization": f"Bearer {used}"}, **kw)
    if r.status_code == 401:
        await renew(auth, account, used)
        r = await api.request(method, path, headers={"Authorization": f"Bearer {account.access}"}, **kw)
    return r


async def call(api: httpx.AsyncClient, auth: httpx.AsyncClient, account: Account, method: str, path: str, **kw) -> tuple[int, bool]:
    try:
        r = await send(api, auth, account, method, path, **kw)
    except httpx.HTTPError:
        return 0, False
    return r.status_code, r.is_success


def request_for(op: str, a: Account, day: str) -> tuple[str, str, dict]:
    if op == "dashboard":
        return "GET", "/v1/dashboard", {"params": {"year_id": a.year_id}}
    if op == "pupils":
        return "GET", "/v1/students", {"params": {"year_id": a.year_id, "offset": random.randrange(0, max(1, len(a.enrollments)), 50)}}
    if op == "account":
        return "GET", f"/v1/enrollments/{random.choice(a.enrollments)}/account", {}
    if op == "timetable":
        return "GET", f"/v1/classrooms/{random.choice(a.classrooms)}/timetable", {}
    if op == "payment":
        return "POST", f"/v1/enrollments/{random.choice(a.enrollments)}/payments", {"json": {"amount": 100, "method": "especes"}}
    room = random.choice([c for c in a.classrooms if a.roster.get(str(c))])
    entry = {"enrollment_id": random.choice(a.roster[str(room)]), "kind": "absence", "justified": False}
    return "POST", "/v1/absences", {"json": {"day": day, "classroom_id": room, "replace": True, "entries": [entry]}}


async def user(api, auth, accounts: list[Account], day: str, users: int, until: float, write) -> None:
    await asyncio.sleep(random.uniform(0, min(5, max(0, until - time.time()))))
    while time.time() < until:
        op = random.choices(list(MIX), weights=list(MIX.values()))[0]
        a = random.choice([x for x in accounts if x.role in ROLES[op] and (op != "timetable" or x.classrooms)])
        method, path, kw = request_for(op, a, day)
        started = time.time()
        status, ok = await call(api, auth, a, method, path, **kw)
        write([f"{started:.3f}", users, op, status, round((time.time() - started) * 1000), int(ok)])
        await asyncio.sleep(random.uniform(2, 5))


async def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--auth", required=True)
    p.add_argument("--api", required=True)
    p.add_argument("--accounts", required=True)
    p.add_argument("--users", default="10,25,50,100")
    p.add_argument("--seconds", type=int, default=300)
    p.add_argument("--out", default="requests.csv")
    args = p.parse_args()
    with open(args.accounts) as f:
        data = json.load(f)
    accounts = [Account(**a) for a in data["accounts"]]
    limits = httpx.Limits(max_connections=200, max_keepalive_connections=100, keepalive_expiry=4)  # under the server's 5 s idle limit
    async with httpx.AsyncClient(base_url=args.api, timeout=30, limits=limits) as api, httpx.AsyncClient(base_url=args.auth, timeout=30) as auth:
        for a in accounts:
            await login(auth, a)
        with open(args.out, "w", newline="") as out:
            w = csv.writer(out)
            w.writerow(["ts", "users", "op", "status", "ms", "ok"])
            for users in (int(n) for n in args.users.split(",")):
                rows: list[list] = []
                until = time.time() + args.seconds
                print(f"{users} users for {args.seconds} s ...", flush=True)
                await asyncio.gather(*(user(api, auth, accounts, data["school_day"], users, until, rows.append) for _ in range(users)))
                w.writerows(rows)
                out.flush()
                print(f"  {len(rows)} requests, {sum(1 for r in rows if not r[5])} failed", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
