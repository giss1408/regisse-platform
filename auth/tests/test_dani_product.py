"""The dani product definition: taxpayers sign up themselves; no staff, no authenticator, no service-created accounts."""

from app.config import DEFAULT_PRODUCTS


def test_dani_product_shape():
    p = DEFAULT_PRODUCTS["dani"]
    assert p["apps"] == {"taxpayer": ["taxpayer"]}
    assert p["self_register"] == {"app": "taxpayer", "role": "taxpayer"}
    assert p["totp_roles"] == []
    assert p["admin_roles"] == p["top_admin_roles"] == []
    assert "service_staff_roles" not in p
