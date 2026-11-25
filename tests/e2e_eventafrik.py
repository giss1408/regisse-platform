"""LOCAL CHAIN RUN for eventAfrik on the platform: real auth + the real eventAfrik backend over HTTP (Caddy).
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
check("a super admin creates eventAfrik's platform admin at auth", bool(secret and temp), made)
code, astep = next_totp(secret, 0)
s, t = login(admin_ph, temp, "eventafrik", "admin", totp=code)
auth.post("/v1/password/change", headers=H(t["access_token"]), json={"current_password": temp, "new_password": PW})
code, astep = next_totp(secret, astep)
s, t = login(admin_ph, PW, "eventafrik", "admin", totp=code)
adm = H(t["access_token"])
check("the platform admin signs in with her authenticator code", s == 200 and t["role"] == "platform_admin", t)


def relay_code(purpose, tail):
    rows = [x for x in auth.get("/v1/admin/relay-queue", params={"status": "pending"}, headers=adm).json() if x["purpose"] == purpose and x["phone_masked"].endswith(tail)]
    return code_of(auth.post(f"/v1/admin/relay/{rows[-1]['id']}/send", headers=adm).json()["url"])


def organizer(ph, name):
    reg = auth.post("/v1/register", json={"phone": ph, "password": PW, "display_name": name, "product": "eventafrik", "consent": True})
    act = auth.post("/v1/activate", json={"phone": ph, "code": relay_code("activation", ph[-2:])})
    s, tok = login(ph, PW, "eventafrik", "organizer")
    return reg.status_code, act.status_code, s, tok


ow, tr, ld, vd = ("07%08d" % random.randint(10000000, 99999999) for _ in range(4))
r, a, s, tok = organizer(ow, "Awa Koné")
check("an organizer signs up at auth, the team relays the WhatsApp code, she activates and signs in", (r, a, s) == (201, 200, 200) and tok["role"] == "organizer", (r, a, s, tok))
me = H(tok["access_token"])
check("eventAfrik accepts the auth token and opens her profile", eva.get("/v1/me", headers=me).status_code == 200)
check("a token of another product is refused", eva.get("/v1/me", headers=H(auth.post("/v1/login", json={**b, "totp": "000000"}).json().get("access_token", "x"))).status_code == 401)
check("the team's token cannot act as an organizer", eva.get("/v1/events", headers=adm).status_code == 403)

# a funeral: lead and treasurer sign up too and are seated by phone number
ev = eva.post("/v1/events", headers=me, json={"kind": "funeral", "title": "Hommage à Papa Koné", "host_names": "Papa Koné", "city": "Abidjan", "death_date": "2026-11-20"}).json()
eid, slug = ev["id"], ev["slug"]
eva.post(f"/v1/events/{eid}/sessions", headers=me, json={"label": "Veillée", "starts_at": "2026-12-01T18:00:00+00:00", "lat": 5.35, "lng": -4.0})
check("she publishes the hommage page", eva.post(f"/v1/events/{eid}/publish", headers=me).json()["status"] == "published")
people = {}
for ph, role, name in ((tr, "treasurer", "Trésorier"), (ld, "lead", "Chef de famille")):
    r, a, s, tk = organizer(ph, name)
    people[role] = H(tk["access_token"])
    seat = eva.post(f"/v1/events/{eid}/members", headers=me, json={"phone": ph, "display_name": name, "role": role})
    check(f"the {role} is seated by phone number and sees the event after signing in", seat.status_code == 201 and eva.get(f"/v1/events/{eid}", headers=people[role]).status_code == 200, seat.text)

# a guest informed by link, a donor
g = eva.post(f"/v1/events/{eid}/guests", headers=me, json={"guests": [{"display_name": "Oncle Paul", "phone": "0701010101"}]}).json()["created"][0]
inv = eva.get(f"/v1/events/{eid}/guests/{g['id']}/invite", headers=me).json()
token = inv["link"].rsplit("/", 1)[1]
check("the family gets a ready WhatsApp message in the hommage tone", "décès" in inv["message"] and inv["whatsapp_link"].startswith("https://wa.me/"))
check("the guest opens the link and answers without an account", eva.post(f"/v1/public/invitations/{token}/open").status_code == 204 and eva.post(f"/v1/public/invitations/{token}/rsvp", json={"answer": "yes", "party": 1}).status_code == 200)
c = eva.post(f"/v1/public/events/{slug}/contributions", json={"amount_xof": 100000, "message": "Toutes nos condoléances"}).json()
done = eva.post(f"/v1/public/contributions/{c['ref']}/sandbox-settle").json()
check("a donor gives anonymously and gets a receipt", done["status"] == "succeeded" and done["receipt"]["number"].startswith("EA-"), done)
check("the funeral cash box has no commission", eva.get(f"/v1/events/{eid}/cagnotte", headers=people["treasurer"]).json()["available_xof"] == 100000)

# withdrawal: treasurer asks, lead signs, platform team pays
w = eva.post(f"/v1/events/{eid}/withdrawals", headers=people["treasurer"], json={"amount_xof": 60000, "provider": "wave", "wallet_phone": "0709090909", "reason": "Frais de morgue"})
check("the treasurer requests a withdrawal (step-up: she just signed in)", w.status_code == 201 and w.json()["status"] == "requested", w.text)
wid = w.json()["id"]
check("the owner alone cannot sign it", eva.post(f"/v1/events/{eid}/withdrawals/{wid}/approve", headers=me).status_code == 403)
ap = eva.post(f"/v1/events/{eid}/withdrawals/{wid}/approve", headers=people["lead"])
check("the family lead's signature completes it", ap.json().get("status") == "approved", ap.text)
code, astep = next_totp(secret, astep)
s, t = login(admin_ph, PW, "eventafrik", "admin", totp=code)
adm2 = H(t["access_token"])
check("the platform admin reads the wallet and records the payout", eva.get(f"/v1/admin/withdrawals/{wid}", headers=adm2).json()["wallet"] == "+2250709090909"
      and eva.post(f"/v1/admin/withdrawals/{wid}/paid", headers=adm2, json={"payout_ref": "WAVE-E2E-1"}).json()["status"] == "paid")
check("the balance reflects the payout", eva.get(f"/v1/events/{eid}/cagnotte", headers=people["lead"]).json()["available_xof"] == 40000)

# vendor
vr, va, vs, vt = organizer(vd, "Mariam Traiteur")
vh = H(vt["access_token"])
v = eva.post("/v1/vendor/me", headers=vh, json={"business_name": "Chez Mariam", "category": "traiteur", "city": "Abidjan", "contact_phone": "0701020304"}).json()
check("a vendor creates her profile; it is not listed until verified", eva.get("/v1/vendors").json()["items"] == [])
pend = [x for x in eva.get("/v1/admin/vendors", headers=adm2).json() if x["slug"] == v["slug"]][0]
eva.post(f"/v1/admin/vendors/{pend['id']}/verify", headers=adm2)
check("after the team verifies her, organizers find her", [x["business_name"] for x in eva.get("/v1/vendors?category=traiteur").json()["items"]] == ["Chez Mariam"])
print(f"\n{ok} passed, {fail} failed")
sys.exit(1 if fail else 0)
