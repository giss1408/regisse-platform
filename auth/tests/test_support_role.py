"""The `support` role: what the phone inbox may do, and everything it must be refused."""

import pyotp
import pytest
from sqlalchemy import select

from app.db import SessionLocal
from app.models import RelayRequest
from tests.conftest import PASSWORD, admin_headers, make_user


async def support_headers(**kw) -> dict:
    return await admin_headers("support", "0700000009", **kw)


async def register(client, phone: str, product: str) -> None:
    r = await client.post("/v1/register", json={"phone": phone, "password": PASSWORD, "display_name": "Fatou Test", "product": product, "consent": True})
    assert r.status_code == 201, r.text


async def test_super_admin_creates_a_support_account_that_signs_in_to_the_admin_app(client):
    boss = await admin_headers("super_admin", "0700000002")
    r = await client.post("/v1/admin/staff", headers=boss, json={"email": "inbox@example.com", "display_name": "Phone Inbox", "product": "auth", "role": "support"})
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["temporary_password"] and out["totp"]["secret"]
    login = await client.post("/v1/login", json={"email": "inbox@example.com", "password": out["temporary_password"], "product": "auth", "app": "admin",
                                                 "totp": pyotp.TOTP(out["totp"]["secret"]).now()})
    assert login.status_code == 200, login.text
    assert login.json()["role"] == "support" and login.json()["must_change_password"] is True


async def test_an_admin_cannot_create_or_grant_support(client):
    admin = await admin_headers("admin", "0700000001")
    r = await client.post("/v1/admin/staff", headers=admin, json={"email": "inbox@example.com", "display_name": "Phone Inbox", "product": "auth", "role": "support"})
    assert r.status_code == 403
    person = await make_user("0701020304", role="customer")
    r = await client.post("/v1/admin/memberships", headers=admin, json={"user_id": str(person.id), "product": "auth", "role": "support"})
    assert r.status_code == 403 and r.json()["detail"] == "super_admin_only"


async def test_support_runs_the_relay_for_every_product(client):
    await register(client, "0701020304", "flariane")
    await register(client, "0705060708", "eventafrik")
    support = await support_headers()
    queue = (await client.get("/v1/admin/relay-queue", params={"status": "pending"}, headers=support)).json()
    assert {i["product"] for i in queue} == {"flariane", "eventafrik"}
    first, second = sorted(queue, key=lambda i: i["product"], reverse=True)
    sent = await client.post(f"/v1/admin/relay/{first['id']}/send", headers=support)
    assert sent.status_code == 200 and sent.json()["url"].startswith("https://wa.me/"), sent.text
    assert (await client.post(f"/v1/admin/relay/{second['id']}/reject", headers=support)).status_code == 204
    found = await client.get("/v1/admin/users/search", params={"phone": "0701020304"}, headers=support)
    assert found.status_code == 200


@pytest.mark.parametrize("method,path,body", [
    ("POST", "/v1/admin/users/{id}/enable", {"note": "called and checked"}),
    ("POST", "/v1/admin/users/{id}/revoke-sessions", None),
    ("POST", "/v1/admin/memberships", {"user_id": "{id}", "product": "scolaris", "role": "director"}),
    ("DELETE", "/v1/admin/memberships", {"user_id": "{id}", "product": "flariane", "role": "customer"}),
    ("POST", "/v1/admin/staff", {"email": "x@example.com", "display_name": "X Y", "product": "auth", "role": "admin"}),
    ("POST", "/v1/admin/staff/{id}/reset", {}),
    ("GET", "/v1/admin/frozen-users", None),
    ("GET", "/v1/admin/phone-changes", None),
    ("POST", "/v1/admin/phone-changes/1/activate-now", {"note": "called and checked"}),
    ("POST", "/v1/admin/phone-changes/1/not-me", None),
])
async def test_support_is_refused(client, method, path, body):
    person = await make_user("0701020304", role="customer")
    if body:
        body = {k: (str(person.id) if v == "{id}" else v) for k, v in body.items()}
    r = await client.request(method, path.replace("{id}", str(person.id)), json=body, headers=await support_headers())
    assert r.status_code == 403, f"{r.status_code} {r.text}"


async def test_admin_cannot_act_on_a_support_account(client):
    support = await make_user("0700000009", role="support", product="auth")
    admin = await admin_headers("admin", "0700000001")
    for action in ("disable", "revoke-sessions"):
        r = await client.post(f"/v1/admin/users/{support.id}/{action}", headers=admin)
        assert r.status_code == 403 and r.json()["detail"] == "super_admin_only", action
    boss = await admin_headers("super_admin", "0700000002")
    assert (await client.post(f"/v1/admin/users/{support.id}/disable", headers=boss)).status_code == 204


async def test_support_password_is_never_reset_through_the_relay(client):
    await make_user("0700000009", role="support", product="auth")
    r = await client.post("/v1/password/reset-request", json={"phone": "0700000009", "product": "auth"})
    assert r.status_code == 202
    async with SessionLocal() as db:
        assert (await db.scalars(select(RelayRequest))).all() == []
