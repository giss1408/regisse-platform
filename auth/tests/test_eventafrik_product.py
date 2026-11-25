"""The eventafrik product definition: organizers sign up themselves, the team needs an authenticator code, nobody else may be created through the service endpoints."""

from app.config import DEFAULT_PRODUCTS


def test_eventafrik_product_shape():
    p = DEFAULT_PRODUCTS["eventafrik"]
    assert p["apps"] == {"organizer": ["organizer"], "admin": ["platform_admin"]}
    assert p["self_register"] == {"app": "organizer", "role": "organizer"}
    assert p["totp_roles"] == ["platform_admin"]
    assert p["admin_roles"] == p["top_admin_roles"] == ["platform_admin"]
    assert "service_staff_roles" not in p  # the product's backend may not create anyone at auth
