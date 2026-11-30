"""Invented schools for the load test, entirely through the public API (plus `create-school` on the server).

python seed.py --auth URL --api URL --admin-file admin.json --create-school-cmd "docker exec scolaris-web python -m app.cli create-school" \
               --out accounts.json [--schools 3] [--pupils 500]

admin.json: {"phone": ..., "password": ..., "totp_secret": ...} of the platform super admin (auth `create-admin`).
Never run it against real data. Phone numbers are +49 test numbers; WhatsApp stays in log mode on staging.
"""

import argparse
import asyncio
import json
import os
import random
import re
import secrets
import shlex
import subprocess
import time
from datetime import date, timedelta
from urllib.parse import parse_qs, urlsplit

import httpx
import pyotp

from load import Account, login, send

PASSWORD = "Charge-" + secrets.token_urlsafe(12) + "1a"
LAST_NAMES = ["Kone", "Traore", "Kouassi", "Yao", "Ouattara", "Bamba", "Diallo", "Kouame", "Toure", "Coulibaly"]
used_phones: set[str] = set()


def phone() -> str:
    while True:
        n = f"+49151{random.randrange(10**7, 10**8)}"
        if n not in used_phones:
            used_phones.add(n)
            return n


def totp(secret: str, last_step: int) -> tuple[str, int]:
    while int(time.time()) // 30 <= last_step:  # a code is accepted once
        time.sleep(1)
    step = int(time.time()) // 30
    return pyotp.TOTP(secret).at(step * 30), step


def expect(r: httpx.Response, what: str):
    if not r.is_success:
        raise SystemExit(f"{what}: {r.status_code} {r.text[:300]}")
    return r.json() if r.content else None


async def platform_admin(auth: httpx.AsyncClient, boss_file: str) -> Account:
    """Signs in as the super admin and creates a Scolaris platform admin, who sends the activation codes."""
    with open(boss_file) as f:
        b = json.load(f)
    boss = Account(phone=b["phone"], password=b["password"], role="super_admin", year_id=0, enrollments=[], classrooms=[])
    code, _ = totp(b["totp_secret"], 0)
    try:
        await login(auth, boss, product="auth", app="admin", totp=code)
    except RuntimeError:
        code, _ = totp(b["totp_secret"], int(time.time()) // 30)
        await login(auth, boss, product="auth", app="admin", totp=code)
    number = phone()
    made = expect(await send(auth, auth, boss, "POST", "/v1/admin/staff", json={"phone": number, "display_name": "Admin Charge", "product": "scolaris", "role": "platform_admin"}), "create the platform admin")
    admin = Account(phone=number, password=made["temporary_password"], role="platform_admin", year_id=0, enrollments=[], classrooms=[])
    code, step = totp(made["totp"]["secret"], 0)
    await login(auth, admin, app="admin", totp=code)
    expect(await send(auth, auth, admin, "POST", "/v1/password/change", json={"current_password": admin.password, "new_password": PASSWORD}), "change the temporary password")
    admin.password = PASSWORD
    code, _ = totp(made["totp"]["secret"], step)
    await login(auth, admin, app="admin", totp=code)
    return admin


async def activate(auth: httpx.AsyncClient, admin: Account, number: str) -> None:
    """The newest pending activation for this number is the one just created."""
    queue = expect(await send(auth, auth, admin, "GET", "/v1/admin/relay-queue", params={"status": "pending"}), "read the relay queue")
    rows = [x for x in queue if x["purpose"] == "activation" and x["phone_masked"].endswith(number[-2:])]
    if not rows:
        raise SystemExit("no activation code is waiting")
    sent = expect(await send(auth, auth, admin, "POST", f"/v1/admin/relay/{max(x['id'] for x in rows)}/send"), "send the code")
    code = re.search(r"\*(\d{6})\*", parse_qs(urlsplit(sent["url"]).query)["text"][0]).group(1)
    expect(await auth.post("/v1/activate", json={"phone": number, "code": code, "password": PASSWORD}), "activate")


async def school(auth, api, admin: Account, n: int, pupils: int, create_cmd: str) -> list[Account]:
    number = phone()
    args = ["--name", f"Ecole Charge {n}", "--city", "Abidjan", "--director-name", f"Direction {n}", "--director-phone", number,
            "--year", "2026-2027", "--starts", "2026-09-14", "--ends", "2027-06-30"]
    command = shlex.split(create_cmd)
    if command[0] == "ssh":  # the remote shell reads the words again
        args = [shlex.quote(a) for a in args]
    subprocess.run(command + args, check=True)
    await activate(auth, admin, number)
    director = Account(phone=number, password=PASSWORD, role="director", year_id=0, enrollments=[], classrooms=[])
    await login(auth, director)

    async def do(method: str, path: str, what: str, **kw):
        return expect(await send(api, auth, director, method, path, **kw), what)

    year = (await do("GET", "/v1/me", "read the school"))["current_year"]["id"]
    director.year_id = year
    made = await send(api, auth, director, "POST", "/v1/subjects", json={"name": "Mathématiques"})
    subject = made.json()["id"] if made.is_success else next(s["id"] for s in await do("GET", "/v1/subjects", "list subjects") if s["name"] == "Mathématiques")
    rooms = [(await do("POST", "/v1/classrooms", "create a class", json={"year_id": year, "level": "CM2", "name": f"CM2 {letter}"}))["id"] for letter in "ABCDEFGHIJKL"]
    first = date.today() - timedelta(days=15)
    await do("PUT", "/v1/fees", "set the fees", json={"year_id": year, "level": "CM2", "lines": [
        {"kind": "inscription", "label": "Inscription", "amount": 25000, "due_date": first.isoformat()},
        {"kind": "scolarite", "label": "1re tranche", "amount": 60000, "due_date": (first + timedelta(days=5)).isoformat()}]})

    team: list[Account] = []
    for i, role in enumerate(["accountant", "accountant", "teacher", "teacher", "teacher"]):
        staff_number = phone()
        staff = await do("POST", "/v1/staff", "add a staff member", json={"display_name": f"Personnel {n}-{i}", "phone": staff_number, "role": role})
        await activate(auth, admin, staff_number)
        a = Account(phone=staff_number, password=PASSWORD, role=role, year_id=year, enrollments=[], classrooms=[])
        if role == "teacher":
            a.classrooms = rooms[(i - 2) * 4:(i - 1) * 4]
            for day, room in enumerate(a.classrooms, start=1):  # four classes on four different days: no clash
                await do("PUT", f"/v1/classrooms/{room}/teachers", "assign the teacher", json={"head_teacher_id": staff["id"], "assignments": [{"staff_id": staff["id"], "subject_id": subject}]})
                await do("POST", f"/v1/classrooms/{room}/timetable/slots", "plan a lesson", json={"weekday": day, "start": "08:00", "end": "09:00", "subject_id": subject, "teacher_id": staff["id"], "room": f"S{room}"})
        team.append(a)

    roster: dict[str, list[int]] = {str(r): [] for r in rooms}
    gate = asyncio.Semaphore(5)

    async def enrol(i: int) -> None:
        async with gate:
            room = rooms[i % len(rooms)]
            made = await do("POST", "/v1/students", "enrol a pupil", json={"last_name": random.choice(LAST_NAMES), "first_names": f"Eleve {i}", "sex": "F" if i % 2 else "M", "enrollment": {"classroom_id": room}})
            roster[str(room)].append(made["enrollment_id"])

    await asyncio.gather(*(enrol(i) for i in range(pupils)))
    everyone = [e for ids in roster.values() for e in ids]
    director.classrooms = rooms
    for a in [director, *team]:
        a.enrollments, a.roster = everyone, roster
    print(f"school {n}: {len(rooms)} classes, {len(everyone)} pupils, {1 + len(team)} accounts", flush=True)
    return [director, *team]


async def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--auth", required=True)
    p.add_argument("--api", required=True)
    p.add_argument("--admin-file", required=True)
    p.add_argument("--create-school-cmd", required=True)
    p.add_argument("--out", default="accounts.json")
    p.add_argument("--schools", type=int, default=3)
    p.add_argument("--pupils", type=int, default=500)
    args = p.parse_args()
    day = date.today()
    while day.weekday() > 4:  # the last weekday: roll calls are refused on days without class
        day -= timedelta(days=1)
    async with httpx.AsyncClient(base_url=args.api, timeout=60) as api, httpx.AsyncClient(base_url=args.auth, timeout=60) as auth:
        admin = await platform_admin(auth, args.admin_file)
        accounts: list[Account] = []
        for n in range(1, args.schools + 1):
            accounts += await school(auth, api, admin, n, args.pupils, args.create_school_cmd)
    keep = ("phone", "password", "role", "year_id", "enrollments", "classrooms", "roster")
    fd = os.open(args.out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump({"school_day": day.isoformat(), "accounts": [{k: getattr(a, k) for k in keep} for a in accounts]}, f)
    os.chmod(args.out, 0o600)
    print(f"{len(accounts)} accounts written to {args.out}")


if __name__ == "__main__":
    asyncio.run(main())
