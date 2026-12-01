"""Local development sign-in. Account material is created in the test process only."""

import json
import secrets

import pytest
from fastapi.testclient import TestClient

from app.local_auth import hash_password
from app.main import app

pytestmark = pytest.mark.local_auth


@pytest.fixture
def client():
    return TestClient(app)


@pytest.fixture(autouse=True)
def _mock_snowflake(monkeypatch):
    monkeypatch.delenv("SNOWFLAKE_LIVE", raising=False)


def _configure(monkeypatch, *, name: str = "Local Developer", email: str = "dev@localhost") -> str:
    password = secrets.token_hex(16)
    monkeypatch.setenv(
        "FLEET_LOCAL_USERS",
        json.dumps([{"email": email, "name": name, "password_hash": hash_password(password)}]),
    )
    return password


def test_local_login_rejects_a_wrong_password(client, monkeypatch):
    _configure(monkeypatch)
    response = client.post(
        "/api/auth/login",
        json={"email": "dev@localhost", "password": secrets.token_hex(16)},
    )
    assert response.status_code == 401
    assert response.json() == {"detail": "Email or password is incorrect."}
    assert "fi_session" not in response.headers.get("set-cookie", "")
    assert "pbkdf2" not in response.text
    assert client.get("/api/overview").status_code == 401


def test_local_login_accepts_a_configured_account(client, monkeypatch):
    password = _configure(monkeypatch, name="Local Developer")
    response = client.post("/api/auth/login", json={"email": "Dev@Localhost", "password": password})
    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Local Developer"
    assert body["email"] == "dev@localhost"
    assert body["initials"] == "LD"
    assert password not in response.text
    assert "pbkdf2" not in response.text
    assert "httponly" in response.headers.get("set-cookie", "").lower()
    assert client.get("/api/overview").status_code == 200
    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["name"] == "Local Developer"
    assert me.json()["email"] == "dev@localhost"
    assert me.json()["initials"] == "LD"
    signed_out = client.post("/api/auth/logout")
    assert signed_out.status_code == 200
    assert client.get("/api/sources").status_code == 401


def test_missing_session_is_401(client, monkeypatch):
    _configure(monkeypatch)
    response = client.get("/api/overview")
    assert response.status_code == 401
    assert response.json() == {"detail": "Authentication required."}
    assert client.get("/api/auth/me").status_code == 401


def test_entra_mode_does_not_accept_the_local_password(client, monkeypatch):
    password = _configure(monkeypatch)
    monkeypatch.setenv("FLEET_AUTH_MODE", "entra")
    response = client.post("/api/auth/login", json={"email": "dev@localhost", "password": password})
    assert response.status_code == 401
    assert response.json() == {"detail": "Email and password sign-in is not enabled."}
    assert "fi_session" not in response.headers.get("set-cookie", "")
    assert password not in response.text
    assert client.get("/api/overview").status_code == 401


def test_unset_mode_is_the_local_development_default(client, monkeypatch):
    monkeypatch.delenv("FLEET_AUTH_MODE", raising=False)
    assert client.get("/api/overview").status_code == 401
    body = client.get("/api/auth/config").json()
    assert body["auth_mode"] == "local"
    assert body["configured"] is False
    assert "pbkdf2" not in json.dumps(body)


def test_unknown_mode_does_not_disable_auth(client, monkeypatch):
    monkeypatch.setenv("FLEET_AUTH_MODE", "off")
    assert client.get("/api/overview").status_code == 401
    assert client.post(
        "/api/auth/login",
        json={"email": "dev@localhost", "password": secrets.token_hex(8)},
    ).status_code == 401
    config = client.get("/api/auth/config").json()
    assert config["auth_mode"] == "invalid"
    assert config["configured"] is False


def test_plaintext_password_field_is_rejected(client, monkeypatch):
    plaintext = secrets.token_hex(16)
    monkeypatch.setenv(
        "FLEET_LOCAL_USERS",
        json.dumps([{"email": "dev@localhost", "name": "Local Developer", "password": plaintext}]),
    )
    response = client.post("/api/auth/login", json={"email": "dev@localhost", "password": plaintext})
    assert response.status_code == 401
    assert "fi_session" not in response.headers.get("set-cookie", "")
    assert plaintext not in response.text


def test_first_submitted_password_opens_a_session(client, monkeypatch, tmp_path):
    password = secrets.token_hex(16)
    path = tmp_path / "local-users.json"
    monkeypatch.delenv("FLEET_LOCAL_USERS", raising=False)
    monkeypatch.setenv("FLEET_LOCAL_USERS_FILE", str(path))
    response = client.post(
        "/api/auth/login",
        json={"email": "myildirim@sunstrongmanagement.com", "password": password},
    )
    assert response.status_code == 200
    assert "fi_session" in response.headers.get("set-cookie", "")
    body = response.json()
    assert body["email"] == "myildirim@sunstrongmanagement.com"
    assert body["name"] == "Mehmet Yildirim"
    assert password not in response.text
    assert "pbkdf2" not in response.text
    saved = json.loads(path.read_text(encoding="utf-8"))
    assert len(saved) == 1
    assert set(saved[0]) == {"email", "name", "password_hash"}
    assert saved[0]["email"] == "myildirim@sunstrongmanagement.com"
    assert saved[0]["name"] == "Mehmet Yildirim"
    assert password not in path.read_text(encoding="utf-8")
    assert client.get("/api/overview").status_code == 200

    other = TestClient(app)
    wrong = other.post(
        "/api/auth/login",
        json={"email": "myildirim@sunstrongmanagement.com", "password": secrets.token_hex(16)},
    )
    assert wrong.status_code == 401
    assert "fi_session" not in wrong.headers.get("set-cookie", "")
    assert password not in wrong.text
    assert other.get("/api/overview").status_code == 401
    assert path.read_text(encoding="utf-8") == json.dumps(saved, indent=2) + "\n"

    again = other.post(
        "/api/auth/login",
        json={"email": "Myildirim@Sunstrongmanagement.com", "password": password},
    )
    assert again.status_code == 200
    assert again.json()["name"] == "Mehmet Yildirim"
    assert "fi_session" in again.headers.get("set-cookie", "")


def test_other_email_does_not_create_an_account(client, monkeypatch, tmp_path):
    path = tmp_path / "local-users.json"
    monkeypatch.setenv("FLEET_LOCAL_USERS_FILE", str(path))
    response = client.post(
        "/api/auth/login",
        json={"email": "other@localhost", "password": secrets.token_hex(8)},
    )
    assert response.status_code == 401
    assert "fi_session" not in response.headers.get("set-cookie", "")
    assert not path.exists()


def test_accounts_file_can_sign_in(client, monkeypatch, tmp_path):
    password = secrets.token_hex(16)
    path = tmp_path / "local-users.json"
    path.write_text(
        json.dumps(
            [{"email": "dev@localhost", "name": "Local Developer", "password_hash": hash_password(password)}]
        ),
        encoding="utf-8",
    )
    monkeypatch.delenv("FLEET_LOCAL_USERS", raising=False)
    monkeypatch.setenv("FLEET_LOCAL_USERS_FILE", str(path))
    response = client.post("/api/auth/login", json={"email": "dev@localhost", "password": password})
    assert response.status_code == 200
    assert response.json()["email"] == "dev@localhost"
    assert password not in response.text
