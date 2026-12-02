"""Entra session checks. These tests do not set the auth bypass and do not call Microsoft."""

import base64
import json

import pytest
from fastapi.testclient import TestClient

from app.auth import store_session
from app.main import app

pytestmark = pytest.mark.entra_auth

_NIL = "00000000-0000-0000-0000-000000000000"
_CLIENT = "11111111-1111-1111-1111-111111111111"


@pytest.fixture
def client():
    return TestClient(app)


def _segment(payload: dict) -> str:
    raw = json.dumps(payload, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _unsigned(header: dict, body: dict) -> str:
    return f"{_segment(header)}.{_segment(body)}.signature"


def _clear_entra(monkeypatch):
    for name in (
        "ENTRA_TENANT_ID",
        "ENTRA_CLIENT_ID",
        "ENTRA_REDIRECT_URI",
        "ENTRA_API_SCOPE",
        "ENTRA_POST_LOGOUT_REDIRECT_URI",
    ):
        monkeypatch.delenv(name, raising=False)


def test_missing_session_is_401(client):
    response = client.get("/api/overview")
    assert response.status_code == 401
    assert response.json() == {"detail": "Authentication required."}
    assert "residential_expected" not in response.text
    assert "Mehmet" not in response.text


def test_invalid_bearer_is_rejected(client, monkeypatch):
    _clear_entra(monkeypatch)

    def boom(*_args, **_kwargs):
        raise AssertionError("token validation must not call Microsoft")

    monkeypatch.setattr("app.auth.httpx.get", boom)
    token = _unsigned(
        {"alg": "RS256", "kid": "test", "typ": "JWT"},
        {"name": "Fake User", "email": "fake@example.com", "roles": ["Fleet.Admin"]},
    )
    response = client.get("/api/systems", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401
    assert response.json() == {"detail": "Authentication required."}
    assert "Fake User" not in response.text
    assert "Fleet.Admin" not in response.text
    assert "rows" not in response.json()

    none_token = _unsigned({"alg": "none", "typ": "JWT"}, {"name": "Fake User"})
    rejected = client.get("/api/export.csv", headers={"Authorization": f"Bearer {none_token}"})
    assert rejected.status_code == 401
    assert "Fake User" not in rejected.text
    assert "SYS-SN" not in rejected.text


def test_unsigned_token_does_not_create_a_session(client, monkeypatch):
    _clear_entra(monkeypatch)
    token = _unsigned({"alg": "none", "typ": "JWT"}, {"name": "Fake User", "preferred_username": "fake@example.com"})
    response = client.post("/api/auth/session", json={"id_token": token})
    assert response.status_code == 503
    assert response.json()["detail"] == "Corporate sign-in is not configured."
    assert "Fake User" not in response.text
    assert "fi_session" not in response.headers.get("set-cookie", "")
    assert client.get("/api/overview").status_code == 401


def test_config_lists_missing_names_without_secrets(client, monkeypatch):
    _clear_entra(monkeypatch)
    response = client.get("/api/auth/config")
    assert response.status_code == 200
    body = response.json()
    assert body["configured"] is False
    assert body["missing"] == ["ENTRA_TENANT_ID", "ENTRA_CLIENT_ID", "ENTRA_REDIRECT_URI"]
    assert body["flow"] == "authorization_code_pkce"
    assert "client_secret" not in body
    assert "secret" not in json.dumps(body).lower()


def test_bad_redirect_and_scope_are_not_treated_as_configured(client, monkeypatch):
    monkeypatch.setenv("ENTRA_TENANT_ID", _NIL)
    monkeypatch.setenv("ENTRA_CLIENT_ID", _CLIENT)
    monkeypatch.setenv("ENTRA_REDIRECT_URI", "javascript:alert(1)")
    monkeypatch.setenv("ENTRA_API_SCOPE", "https://graph.microsoft.com/.default")
    body = client.get("/api/auth/config").json()
    assert body["configured"] is False
    assert "ENTRA_REDIRECT_URI" in body["missing"]
    assert "ENTRA_API_SCOPE" in body["missing"]
    assert "alert" not in json.dumps(body)
    assert "graph.microsoft.com" not in json.dumps(body)


def test_configured_response_has_spa_fields_and_no_secret(client, monkeypatch):
    monkeypatch.delenv("ENTRA_POST_LOGOUT_REDIRECT_URI", raising=False)
    monkeypatch.setenv("ENTRA_TENANT_ID", _NIL)
    monkeypatch.setenv("ENTRA_CLIENT_ID", _CLIENT)
    monkeypatch.setenv("ENTRA_REDIRECT_URI", "http://127.0.0.1:5173")
    monkeypatch.setenv("ENTRA_API_SCOPE", f"api://{_CLIENT}/access_as_user")
    body = client.get("/api/auth/config").json()
    assert body["configured"] is True
    assert body["redirect_uri"] == "http://127.0.0.1:5173"
    assert body["post_logout_redirect_uri"] == "http://127.0.0.1:5173/login"
    assert body["authority"] == f"https://login.microsoftonline.com/{_NIL}"
    assert body["scopes"] == ["openid", "profile", "email", f"api://{_CLIENT}/access_as_user"]
    assert "client_secret" not in body


def test_kubernetes_probes_do_not_require_a_session(client):
    assert client.get("/healthz").status_code == 200
    assert client.get("/healthz").json() == {"status": "ok"}
    assert client.get("/readyz").status_code == 200
    assert client.get("/readyz").json() == {"status": "ok"}
    assert client.get("/api/health").status_code == 401


def test_bypass_is_ignored_unless_exact_and_does_not_invent_a_profile(client, monkeypatch):
    for value in ("", "true", "TRUE", "yes", "0"):
        monkeypatch.setenv("FLEET_AUTH_DISABLED", value)
        assert client.get("/api/health").status_code == 401
    monkeypatch.delenv("SNOWFLAKE_LIVE", raising=False)
    monkeypatch.setenv("FLEET_AUTH_DISABLED", "1")
    assert client.get("/api/overview").status_code == 200
    me = client.get("/api/auth/me")
    assert me.status_code == 401
    assert "Mehmet" not in me.text
    assert me.json() == {"detail": "Authentication required."}


def test_expired_session_is_rejected(client):
    session_id = store_session(
        {
            "name": "Token User",
            "email": "token.user@example.com",
            "initials": "TU",
            "oid": "oid-1",
            "tenant_id": _NIL,
            "roles": ["Fleet.Reader"],
            "roles_source": "id_token",
            "scopes": None,
            "expires_at": "2000-01-01T00:00:00+00:00",
        },
        expires_at=time_past(),
    )
    response = client.get("/api/overview", cookies={"fi_session": session_id})
    assert response.status_code == 401
    assert "Token User" not in response.text
    assert "Fleet.Reader" not in response.text


def test_logout_ends_the_server_session(client):
    session_id = store_session(_live_user(), expires_at=time_future())
    signed_out = client.post("/api/auth/logout", cookies={"fi_session": session_id})
    assert signed_out.status_code == 200
    assert signed_out.json() == {"signed_out": True}
    again = client.get("/api/sources", cookies={"fi_session": session_id})
    assert again.status_code == 401
    assert "Snowflake" not in again.text


def time_past() -> float:
    return 1_000.0


def time_future() -> float:
    return 4_102_444_800.0


def _live_user() -> dict:
    return {
        "name": "Token User",
        "email": "token.user@example.com",
        "initials": "TU",
        "oid": "oid-1",
        "tenant_id": _NIL,
        "roles": None,
        "roles_source": None,
        "scopes": None,
        "expires_at": "2099-01-01T00:00:00+00:00",
    }
