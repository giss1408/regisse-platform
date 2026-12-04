"""Seed for the supermarket browser journey (e2e_supermarket_web.sh), through the real APIs. Stage 1: a platform admin at auth. Stage 2 (after the
admin was linked): a retailer and its staff, one store, one product with a picture, a published flyer with one offer, a payment number, a customer."""
import os
import random
import re
import sys
import time
from datetime import date, timedelta
from urllib.parse import parse_qs, urlsplit

import httpx
import pyotp

D = os.environ["DOMAIN"]
auth = httpx.Client(base_url=f"http://auth-api.{D}", timeout=30)
smk = httpx.Client(base_url=f"http://supermarket-api.{D}", timeout=30, follow_redirects=False)
PW = os.environ["PASSWORD"]


def must(r, *codes):
    if r.status_code not in (codes or (200, 201, 202, 204)):
        sys.exit(f"{r.request.method} {r.request.url.path} -> {r.status_code} {r.text[:300]}")
    return r


def code_of(url):
    return re.search(r"\*(\d{6})\*", parse_qs(urlsplit(url).query)["text"][0]).group(1)


def next_totp(secret, last):
    while int(time.time()) // 30 <= last:
        time.sleep(1)
    step = int(time.time()) // 30
    return pyotp.TOTP(secret).at(step * 30), step


def login(phone, password, app, **extra):
    return must(auth.post("/v1/login", json={"phone": phone, "password": password, "product": "supermarket", "app": app, **extra})).json()


def bearer(tokens):
    return {"Authorization": "Bearer " + tokens["access_token"]}


if sys.argv[1] == "1":
    body = {"phone": os.environ["E2E_ADMIN_PHONE"], "password": os.environ["E2E_ADMIN_PASSWORD"], "product": "auth", "app": "admin"}
    code, step = next_totp(os.environ["E2E_ADMIN_TOTP_SECRET"], 0)
    r = auth.post("/v1/login", json={**body, "totp": code})
    if r.status_code == 401:  # the code of this half minute was already used
        code, step = next_totp(os.environ["E2E_ADMIN_TOTP_SECRET"], step)
        r = auth.post("/v1/login", json={**body, "totp": code})
    boss = bearer(must(r).json())
    phone = "07%08d" % random.randint(10000000, 99999999)
    made = must(auth.post("/v1/admin/staff", headers=boss, json={"phone": phone, "display_name": "Admin Web", "product": "supermarket", "role": "platform_admin"})).json()
    code, step = next_totp(made["totp"]["secret"], 0)
    t = login(phone, made["temporary_password"], "admin", totp=code)
    must(auth.post("/v1/password/change", headers=bearer(t), json={"current_password": made["temporary_password"], "new_password": PW}))
    open("/state/admin_id", "w").write(made["user_id"])
    open("/state/admin", "w").write(f"{phone} {made['totp']['secret']} {step}")
    sys.exit(0)

admin_phone, secret, step = open("/state/admin").read().split()
code, step = next_totp(secret, int(step))
admin = bearer(login(admin_phone, PW, "admin", totp=code))


def activate(phone, **extra):
    rows = must(auth.get("/v1/admin/relay-queue", params={"status": "pending"}, headers=admin)).json()
    row = [x for x in rows if x["purpose"] == "activation" and x["phone_masked"].endswith(phone[-2:])][-1]
    url = must(auth.post(f"/v1/admin/relay/{row['id']}/send", headers=admin)).json()["url"]
    must(auth.post("/v1/activate", json={"phone": phone, "code": code_of(url), **extra}))


# the retailer and its first staff member, through the platform dashboard (as the team does it)
page = must(smk.get("/platform/login/"))
csrf = lambda html: re.search(r'name="csrfmiddlewaretoken" value="([^"]+)"', html).group(1)
code, step = next_totp(secret, step)
must(smk.post("/platform/login/", data={"csrfmiddlewaretoken": csrf(page.text), "phone": admin_phone, "password": PW, "totp": code}), 302)
form = must(smk.get("/platform/retailers/new/"))
staff_phone = "07%08d" % random.randint(10000000, 99999999)
mark = str(random.randint(1000, 9999))
made = must(smk.post("/platform/retailers/new/", data={"csrfmiddlewaretoken": csrf(form.text), "name": f"Enseigne Web {mark}", "staff_name": "Awa Web", "staff_phone": staff_phone}), 302)
retailer = made.headers["location"]  # /platform/retailers/<id>/
# a subscription (needed to publish a flyer): the team records a payment, then activates
form = must(smk.get(retailer + "payments/new/"))
must(smk.post(retailer + "payments/new/", data={"csrfmiddlewaretoken": csrf(form.text), "amount": "10000", "provider": "wave", "reference": f"web-{mark}-{staff_phone}", "period_months": "1"}), 302)
form = must(smk.get(retailer))
must(smk.post(retailer + "activate/", data={"csrfmiddlewaretoken": csrf(form.text)}), 302)
activate(staff_phone, password=PW)
staff = bearer(login(staff_phone, PW, "retailer"))

must(smk.post("/api/v1/staff/stores", headers=staff, json={"name": f"Magasin Web {mark}", "address": "Rue des Jardins", "city": "Abidjan", "postcode": "00225", "latitude": "5.359952", "longitude": "-4.008256"}))
category = smk.post("/api/v1/staff/categories", headers=staff, json={"name": f"Épicerie {mark}", "slug": f"epicerie-{mark}"})
if category.status_code == 403:
    category = smk.post("/api/v1/staff/categories", headers=admin, json={"name": f"Épicerie {mark}", "slug": f"epicerie-{mark}"})
category = must(category).json()
with open("/logo.png", "rb") as f:
    image = must(smk.post("/api/v1/staff/uploads/image", headers=staff, files={"file": ("logo.png", f, "image/png")})).json()
name = f"Pâte à tartiner {mark}"
product = must(smk.post("/api/v1/staff/products", headers=staff, json={"name": name, "category": category["id"], "unit": "400 g", "size_quantity": "400", "size_unit": "g", "image_name": image["name"]})).json()
today = date.today()
flyer = must(smk.post("/api/v1/staff/flyers", headers=staff, json={"title": f"Prospectus Web {mark}", "valid_from": str(today - timedelta(days=1)), "valid_to": str(today + timedelta(days=7)),
                                                                   "offers": [{"product": product["id"], "price": "1500", "old_price": "2000"}]})).json()
must(smk.post(f"/api/v1/staff/flyers/{flyer['id']}/publish", headers=staff))
# next week's flyer, published in advance
later = must(smk.post("/api/v1/staff/flyers", headers=staff, json={"title": f"Semaine suivante {mark}", "valid_from": str(today + timedelta(days=8)), "valid_to": str(today + timedelta(days=14)),
                                                                  "offers": [{"product": product["id"], "price": "1400", "old_price": "2000"}]})).json()
must(smk.post(f"/api/v1/staff/flyers/{later['id']}/publish", headers=staff))
must(smk.post("/api/v1/staff/payment-methods", headers=staff, json={"provider": "wave", "phone_number": "07 01 02 03 04"}))

customer = "05%08d" % random.randint(10000000, 99999999)
must(auth.post("/v1/register", json={"phone": customer, "password": PW, "display_name": "Cliente Web", "product": "supermarket", "consent": True}))
activate(customer)
open("/state/seed.env", "w").write(f"export CUSTOMER_PHONE={customer}\nexport PRODUCT_MARK={mark}\n")
print(f"seeded: {name}, customer ...{customer[-2:]}")
