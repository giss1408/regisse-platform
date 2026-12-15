"""Fidelia enrols its own merchants, cashiers and agents through the service key, like the other products. Its admins are never enrolled
by the product: a super admin creates them in auth."""

import pytest

from app.config import get_settings
from tests.conftest import PASSWORD, make_user

FID = {"X-Service-Key": "svc-fidelia-key"}
KEYS = '{"supermarket": "svc-supermarket-key", "fidelia": "svc-fidelia-key"}'
MERCHANT_APP = {"product": "fidelia", "app": "merchant"}


@pytest.fixture(autouse=True)
def keys(monkeypatch):
    monkeypatch.setattr(get_settings(), "service_keys_json", KEYS)


async def enrol(client, phone, role, headers=FID, name="Awa Boutique"):
    return await client.post("/v1/service/staff", json={"phone": phone, "display_name": name, "role": role}, headers=headers)


@pytest.mark.parametrize("role", ["merchant", "cashier", "agent"])
async def test_fidelia_enrols_its_shop_staff_as_pending_accounts_the_team_activates(client, role):
    r = await enrol(client, "0701010101", role)
    assert r.status_code == 201
    assert r.json()["existing"] is False and r.json()["activation"] == "relay"


@pytest.mark.parametrize("role", ["admin", "super_admin", "customer"])
async def test_fidelia_never_enrols_its_admins_or_customers_this_way(client, role):
    r = await enrol(client, "0701010101", role)
    assert r.status_code == 403 and r.json()["detail"] == "role_not_allowed"


async def test_a_fidelia_customer_gains_the_role_and_keeps_her_password(client):
    await make_user("0702020202", role="customer", product="fidelia")
    r = await enrol(client, "0702020202", "merchant")
    assert r.status_code == 201 and r.json()["existing"] is True and r.json()["activation"] is None
    login = await client.post("/v1/login", json={"phone": "0702020202", "password": PASSWORD, **MERCHANT_APP})
    assert login.status_code == 200 and login.json()["role"] == "merchant"


async def test_another_products_key_cannot_remove_a_fidelia_staff_member(client):
    uid = (await enrol(client, "0703030303", "cashier")).json()["user_id"]
    assert (await client.delete(f"/v1/service/staff/{uid}", headers={"X-Service-Key": "svc-supermarket-key"})).status_code == 404


async def test_a_removed_cashier_can_be_hired_again_and_keeps_her_password(client):
    await make_user("0704040404", role="cashier", product="fidelia")
    uid = (await enrol(client, "0704040404", "cashier")).json()["user_id"]
    assert (await client.delete(f"/v1/service/staff/{uid}", headers=FID)).json() == {"result": "disabled"}
    again = await enrol(client, "0704040404", "cashier")
    assert again.status_code == 201 and again.json()["existing"] is True
    login = await client.post("/v1/login", json={"phone": "0704040404", "password": PASSWORD, "product": "fidelia", "app": "merchant"})
    assert login.status_code == 200 and login.json()["role"] == "cashier"


async def test_a_person_enrolled_twice_before_she_activates_is_not_refused(client):
    first = await enrol(client, "0705050505", "merchant")
    second = await enrol(client, "0705050505", "cashier")
    assert first.status_code == 201 and second.status_code == 201
    assert second.json()["user_id"] == first.json()["user_id"] and second.json()["existing"] is True


async def test_removing_one_role_leaves_the_others(client):
    await make_user("0706060606", role="merchant", product="fidelia")
    uid = (await enrol(client, "0706060606", "cashier")).json()["user_id"]
    r = await client.delete(f"/v1/service/staff/{uid}", params={"role": "cashier"}, headers=FID)
    assert r.json() == {"result": "role_removed"}
    login = await client.post("/v1/login", json={"phone": "0706060606", "password": PASSWORD, "product": "fidelia", "app": "merchant"})
    assert login.status_code == 200 and login.json()["role"] == "merchant"


async def test_an_account_blocked_by_the_team_is_not_brought_back_by_an_enrolment(client):
    await make_user("0707070707", role="merchant", product="fidelia", status="disabled")
    assert (await enrol(client, "0707070707", "cashier")).status_code == 409
