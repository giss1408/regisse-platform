"""The `support` role: what the phone inbox may do, and everything it must be refused."""

import pyotp
import pytest
from sqlalchemy import select

from app.db import SessionLocal
from app.models import AuditLog, RelayRequest, User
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


async def test_disable_by_support_needs_a_fresh_code_and_a_note(client):
    person = await make_user("0701020304", role="customer")
    url = f"/v1/admin/users/{person.id}/disable"
    stale = await client.post(url, json={"note": "stolen phone, called"}, headers=await support_headers(age_s=600))
    assert stale.status_code == 403 and stale.json()["detail"] == "step_up_required"
    support = await admin_headers("support", "0700000008")
    for body in (None, {"note": "short"}, {"note": "          "}):
        r = await client.post(url, json=body, headers=support)
        assert r.status_code == 400 and r.json()["detail"] == "note_required", body
    assert (await client.post(url, json={"note": "stolen phone"}, headers=support)).status_code == 204
    async with SessionLocal() as db:
        assert (await db.get(User, person.id)).status == "disabled"
        row = await db.scalar(select(AuditLog).where(AuditLog.action == "user.disabled"))
        assert "stolen phone" in str(row.detail)


@pytest.mark.parametrize("product,role", [("scolaris", "platform_admin"), ("fidelia", "admin")])
async def test_support_cannot_disable_any_privileged_account(client, product, role):
    staff = await make_user("0701020304", role=role, product=product)
    r = await client.post(f"/v1/admin/users/{staff.id}/disable", json={"note": "called and checked"}, headers=await support_headers())
    assert r.status_code == 403 and r.json()["detail"] == "super_admin_only"


async def pending(phone: str, *, password: bool) -> int:
    """A waiting activation: enrolled by a product (no password) or self-registered (has one)."""
    user = await make_user(phone, role="director", product="scolaris", status="pending_activation")
    async with SessionLocal() as db:
        if not password:
            (await db.get(User, user.id)).password_hash = None
        req = RelayRequest(user_id=user.id, product="scolaris", purpose="activation")
        db.add(req)
        await db.commit()
        return req.id


async def test_activating_an_account_without_password_needs_a_fresh_code(client):
    enrolled = await pending("0701020304", password=False)
    r = await client.post(f"/v1/admin/relay/{enrolled}/send", headers=await support_headers(age_s=600))
    assert r.status_code == 403 and r.json()["detail"] == "step_up_required"
    fresh = await admin_headers("support", "0700000008")
    assert (await client.post(f"/v1/admin/relay/{enrolled}/send", headers=fresh)).status_code == 200
    registered = await pending("0705060708", password=True)
    stale = await admin_headers("support", "0700000007", age_s=600)
    assert (await client.post(f"/v1/admin/relay/{registered}/send", headers=stale)).status_code == 200


async def test_support_with_a_temporary_password_cannot_use_admin_routes(client):
    r = await client.get("/v1/admin/relay-queue", headers=await support_headers(must_change=True))
    assert r.status_code == 403 and r.json()["detail"] == "password_change_required"


async def test_admin_behaviour_is_unchanged(client):
    person = await make_user("0701020304", role="customer")
    admin = await admin_headers("admin", "0700000001", age_s=600, must_change=True)
    assert (await client.post(f"/v1/admin/users/{person.id}/disable", headers=admin)).status_code == 204


async def test_rejecting_needs_a_fresh_code_from_support(client):
    req = await pending("0701020304", password=True)
    stale = await client.post(f"/v1/admin/relay/{req}/reject", headers=await support_headers(age_s=600))
    assert stale.status_code == 403 and stale.json()["detail"] == "step_up_required"
    fresh = await admin_headers("support", "0700000008")
    assert (await client.post(f"/v1/admin/relay/{req}/reject", headers=fresh)).status_code == 204


async def test_sending_a_code_again_needs_a_fresh_code_from_support(client):
    req = await pending("0701020304", password=True)
    stale = await support_headers(age_s=600)
    assert (await client.post(f"/v1/admin/relay/{req}/send", headers=stale)).status_code == 200
    again = await client.post(f"/v1/admin/relay/{req}/send", headers=stale)
    assert again.status_code == 403 and again.json()["detail"] == "step_up_required"
    fresh = await admin_headers("support", "0700000008")
    assert (await client.post(f"/v1/admin/relay/{req}/send", headers=fresh)).status_code == 200


async def test_admin_rejects_and_sends_again_without_a_fresh_code(client):
    req = await pending("0701020304", password=True)
    admin = await admin_headers("admin", "0700000001", age_s=600)
    for _ in range(2):
        assert (await client.post(f"/v1/admin/relay/{req}/send", headers=admin)).status_code == 200
    assert (await client.post(f"/v1/admin/relay/{req}/reject", headers=admin)).status_code == 204
