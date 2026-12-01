"""Pytest defaults. Application auth stays on unless a test asks for the bypass."""

import pytest


def pytest_configure(config):
    config.addinivalue_line(
        "markers",
        "entra_auth: call protected routes with FLEET_AUTH_DISABLED unset and FLEET_AUTH_MODE=entra",
    )
    config.addinivalue_line(
        "markers",
        "local_auth: call protected routes with FLEET_AUTH_DISABLED unset and FLEET_AUTH_MODE=local",
    )


@pytest.fixture(autouse=True)
def fleet_auth_bypass(monkeypatch, request, tmp_path):
    from app import auth

    auth.clear_sessions()
    monkeypatch.delenv("FLEET_LOCAL_USERS", raising=False)
    monkeypatch.setenv("FLEET_LOCAL_USERS_FILE", str(tmp_path / "no-local-users.json"))
    if request.node.get_closest_marker("local_auth"):
        monkeypatch.delenv("FLEET_AUTH_DISABLED", raising=False)
        monkeypatch.setenv("FLEET_AUTH_MODE", "local")
    elif request.node.get_closest_marker("entra_auth"):
        monkeypatch.delenv("FLEET_AUTH_DISABLED", raising=False)
        monkeypatch.setenv("FLEET_AUTH_MODE", "entra")
    else:
        monkeypatch.setenv("FLEET_AUTH_DISABLED", "1")
    yield
    auth.clear_sessions()
