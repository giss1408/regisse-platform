"""Browser consoles on another origin: only exact origins from AUTH_CORS_ORIGINS get CORS headers, never credentials."""

import pytest
from httpx import ASGITransport, AsyncClient

from app.config import Settings, get_settings
from app.main import create_app

CONSOLE = "https://console.example.test"
PREFLIGHT = {"Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization"}


@pytest.fixture
def with_origins(monkeypatch):
    def build(value: str | None) -> AsyncClient:
        if value is None:
            monkeypatch.delenv("AUTH_CORS_ORIGINS", raising=False)
        else:
            monkeypatch.setenv("AUTH_CORS_ORIGINS", value)
        get_settings.cache_clear()
        return AsyncClient(transport=ASGITransport(app=create_app()), base_url="http://t")

    yield build
    get_settings.cache_clear()


async def test_a_listed_origin_gets_cors_headers(with_origins):
    async with with_origins(CONSOLE) as c:
        r = await c.options("/v1/admin/users/search", headers={"Origin": CONSOLE, **PREFLIGHT})
    assert r.headers["access-control-allow-origin"] == CONSOLE
    assert "authorization" in r.headers["access-control-allow-headers"].lower()


async def test_an_unlisted_origin_gets_nothing(with_origins):
    async with with_origins(CONSOLE) as c:
        r = await c.options("/v1/admin/users/search", headers={"Origin": "https://evil.example.test", **PREFLIGHT})
    assert "access-control-allow-origin" not in r.headers


async def test_by_default_no_origin_is_allowed(with_origins):
    async with with_origins(None) as c:
        r = await c.options("/v1/admin/users/search", headers={"Origin": CONSOLE, **PREFLIGHT})
    assert "access-control-allow-origin" not in r.headers


async def test_credentials_are_never_allowed(with_origins):
    async with with_origins(CONSOLE) as c:
        r = await c.options("/v1/admin/users/search", headers={"Origin": CONSOLE, **PREFLIGHT})
    assert "access-control-allow-credentials" not in r.headers


def test_the_origin_list_ignores_spaces_and_empty_entries(monkeypatch):
    monkeypatch.setenv("AUTH_CORS_ORIGINS", " https://a.example.test, ,https://b.example.test ")
    get_settings.cache_clear()
    try:
        assert Settings().cors_origin_list == ["https://a.example.test", "https://b.example.test"]
    finally:
        get_settings.cache_clear()
