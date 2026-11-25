"""VENDOR E2E SUPPORT for eventAfrik on the platform: real auth + the real eventAfrik backend over HTTP (Caddy).
An organizer signs up at auth, the team relays the WhatsApp code, she activates and signs in, builds an event, a guest answers by link,
a donor pays (sandbox settlement), she withdraws (step-up), the platform team pays out. Nothing is faked except the payment aggregator."""
import os
import random
import re
import sys
import time
from urllib.parse import parse_qs, urlsplit

import httpx
import pyotp

D = os.environ["DOMAIN"]
auth = httpx.Client(base_url=f"http://auth-api.{D}", timeout=30)
eva = httpx.Client(base_url=f"http://eventafrik-api.{D}", timeout=30)
ok = fail = 0
PW = "Fete-Pass-2026x"


def check(name, cond, extra=""):
    global ok, fail
    print(("  PASS  " if cond else "  FAIL  ") + name + ("" if cond else "  -> " + str(extra)[:300]), flush=True)
    ok += bool(cond)
    fail += not cond


def H(tok):
    return {"Authorization": "Bearer " + tok}


def code_of(url):
    return re.search(r"\*(\d{6})\*", parse_qs(urlsplit(url).query)["text"][0]).group(1)


def next_totp(secret, last_step):
    while int(time.time()) // 30 <= last_step:
        time.sleep(1)
    step = int(time.time()) // 30
    return pyotp.TOTP(secret).at(step * 30), step


def login(ph, pw, product, app, **extra):
    r = auth.post("/v1/login", json={"phone": ph, "password": pw, "product": product, "app": app, **extra})
    return r.status_code, r.json()


# the platform's super admin creates eventAfrik's platform admin (authenticator code required)
b = {"phone": os.environ["E2E_ADMIN_PHONE"], "password": os.environ["E2E_ADMIN_PASSWORD"], "product": "auth", "app": "admin"}
code, step = next_totp(os.environ["E2E_ADMIN_TOTP_SECRET"], 0)
r = auth.post("/v1/login", json={**b, "totp": code})
if r.status_code == 401:
    time.sleep(31)
    code, step = next_totp(os.environ["E2E_ADMIN_TOTP_SECRET"], step)
    r = auth.post("/v1/login", json={**b, "totp": code})
boss = H(r.json()["access_token"])
admin_ph = "07%08d" % random.randint(10000000, 99999999)
made = auth.post("/v1/admin/staff", headers=boss, json={"phone": admin_ph, "display_name": "Admin eventAfrik", "product": "eventafrik", "role": "platform_admin"}).json()
secret, temp = made["totp"]["secret"], made["temporary_password"]
(lambda *a, **k: None)("a super admin creates eventAfrik's platform admin at auth", bool(secret and temp), made)
code, astep = next_totp(secret, 0)
s, t = login(admin_ph, temp, "eventafrik", "admin", totp=code)
auth.post("/v1/password/change", headers=H(t["access_token"]), json={"current_password": temp, "new_password": PW})
code, astep = next_totp(secret, astep)
s, t = login(admin_ph, PW, "eventafrik", "admin", totp=code)
adm = H(t["access_token"])
(lambda *a, **k: None)("the platform admin signs in with her authenticator code", s == 200 and t["role"] == "platform_admin", t)


def relay_code(purpose, tail):
    rows = [x for x in auth.get("/v1/admin/relay-queue", params={"status": "pending"}, headers=adm).json() if x["purpose"] == purpose and x["phone_masked"].endswith(tail)]
    return code_of(auth.post(f"/v1/admin/relay/{rows[-1]['id']}/send", headers=adm).json()["url"])


def organizer(ph, name):
    reg = auth.post("/v1/register", json={"phone": ph, "password": PW, "display_name": name, "product": "eventafrik", "consent": True})
    act = auth.post("/v1/activate", json={"phone": ph, "code": relay_code("activation", ph[-2:])})
    s, tok = login(ph, PW, "eventafrik", "organizer")
    return reg.status_code, act.status_code, s, tok



import json
mode = sys.argv[1]
if mode == "seed":
    vendor, planner = ("07%08d" % random.randint(10000000, 99999999) for _ in range(2))
    organizer(vendor, "Mariam Traoré"); organizer(planner, "Awa Koné")
    print("VENDOR " + json.dumps({"vendor_phone": vendor, "planner_phone": planner, "password": PW}))
elif mode in ("event-verify", "event-unverify"):  # <event id>
    code, astep = next_totp(secret, astep)
    s, t = login(admin_ph, PW, "eventafrik", "admin", totp=code)
    r = eva.post(f"/v1/admin/events/{sys.argv[2]}/{mode.split('-')[1]}", headers=H(t["access_token"]))
    print("VENDOR " + json.dumps({"status": r.status_code, **(r.json() if r.status_code < 500 else {})}))
else:  # verify | suspend <business name>
    name = " ".join(sys.argv[2:])
    code, astep = next_totp(secret, astep)
    s, t = login(admin_ph, PW, "eventafrik", "admin", totp=code)
    adm2 = H(t["access_token"])
    found = None
    for status in ("pending", "verified", "suspended"):
        for v in eva.get(f"/v1/admin/vendors?status={status}&limit=200", headers=adm2).json():
            if v["business_name"] == name:
                found = v
    if not found:
        print("VENDOR_ERR not found"); sys.exit(1)
    r = eva.post(f"/v1/admin/vendors/{found['id']}/{mode}", headers=adm2)
    print("VENDOR " + json.dumps({"status": r.json().get("status")}))
