"""SEED (prints invitation links) for the eventAfrik web app, built on the chain run for eventAfrik on the platform: real auth + the real eventAfrik backend over HTTP (Caddy).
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
ow = "07%08d" % random.randint(10000000, 99999999)
r, a, s, tok = organizer(ow, "Awa Koné")
me = H(tok["access_token"])
out = {}
w = eva.post("/v1/events", headers=me, json={"kind": "wedding", "title": "Mariage de Awa et Yao", "host_names": "Awa & Yao", "city": "Abidjan, Cocody", "description": "Nous avons la joie de vous convier à notre mariage.", "cagnotte_goal_xof": 2000000}).json()
for label, at, venue, addr, lat, lng in (("Dot (mariage coutumier)", "2027-07-10T10:00:00+00:00", "Domicile de la famille Koné", "Cocody Angré, Abidjan", 5.4, -4.0), ("Mariage civil à la mairie", "2027-07-11T09:30:00+00:00", "Mairie de Cocody", "Boulevard Latrille", 5.36, -3.99), ("Réception", "2027-07-11T18:00:00+00:00", "Salle Bleue", "Riviera Palmeraie", 5.38, -3.95)):
    eva.post(f"/v1/events/{w['id']}/sessions", headers=me, json={"label": label, "starts_at": at, "venue_name": venue, "address": addr, "lat": lat, "lng": lng})
eva.post(f"/v1/events/{w['id']}/publish", headers=me)
g = eva.post(f"/v1/events/{w['id']}/guests", headers=me, json={"guests": [{"display_name": "Tante Mariam Traoré", "phone": "0701010101", "party_size": 3}]}).json()["created"][0]
out["wedding_invite"] = eva.get(f"/v1/events/{w['id']}/guests/{g['id']}/invite", headers=me).json()["link"].rsplit("/", 1)[1]
out["wedding_slug"] = w["slug"]
done = eva.post(f"/v1/public/contributions/{eva.post(f'/v1/public/events/{w['slug']}/contributions', json={'amount_xof': 50000, 'donor_name': 'Tonton Jean', 'show_amount': True, 'message': 'Tous nos voeux de bonheur !'}).json()['ref']}/sandbox-settle")
f = eva.post("/v1/events", headers=me, json={"kind": "funeral", "title": "Hommage à Papa Koné", "host_names": "Papa Koné Ibrahim", "city": "Abidjan", "death_date": "2026-11-20", "description": "Il a rejoint les ancêtres entouré des siens."}).json()
for label, at, venue, addr in (("Veillée", "2026-12-04T18:00:00+00:00", "Domicile familial", "Yopougon, Abidjan"), ("Levée du corps et cérémonie", "2026-12-05T09:00:00+00:00", "Église Saint-Paul", "Plateau, Abidjan")):
    eva.post(f"/v1/events/{f['id']}/sessions", headers=me, json={"label": label, "starts_at": at, "venue_name": venue, "address": addr})
eva.post(f"/v1/events/{f['id']}/publish", headers=me)
g = eva.post(f"/v1/events/{f['id']}/guests", headers=me, json={"guests": [{"display_name": "Oncle Paul", "phone": "0702020202", "party_size": 2}]}).json()["created"][0]
out["funeral_invite"] = eva.get(f"/v1/events/{f['id']}/guests/{g['id']}/invite", headers=me).json()["link"].rsplit("/", 1)[1]
out["funeral_slug"] = f["slug"]
out["org_phone"] = ow
out["org_password"] = PW
print("SEED " + json.dumps(out))
