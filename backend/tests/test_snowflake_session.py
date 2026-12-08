"""The process reuses one Snowflake session and does not call connect() per checkout."""

import threading

import pytest
import snowflake.connector

from app import snowflake_provider


class _FakeConnection:
    def __init__(self):
        self.shut = False

    def is_closed(self):
        return self.shut

    def close(self):
        self.shut = True


@pytest.fixture(autouse=True)
def _reset_session():
    snowflake_provider.reset_shared_session()
    yield
    snowflake_provider.reset_shared_session()


def _patch(monkeypatch):
    calls = []
    opened = []

    def connect(**kwargs):
        connection = _FakeConnection()
        calls.append(kwargs)
        opened.append(connection)
        return connection

    monkeypatch.setattr(snowflake.connector, "connect", connect)
    monkeypatch.delenv("SNOWFLAKE_PRIVATE_KEY_PATH", raising=False)
    monkeypatch.setenv("SNOWFLAKE_AUTHENTICATOR", "externalbrowser")
    monkeypatch.setenv("SNOWFLAKE_ACCOUNT", "example-account")
    monkeypatch.setenv("SNOWFLAKE_USER", "reader@example.com")
    monkeypatch.setenv("SNOWFLAKE_ROLE", "SUNPOWER_ANALYST")
    monkeypatch.setenv("SNOWFLAKE_WAREHOUSE", "SUNPOWER_HUMAN_USAGE")
    monkeypatch.setenv("SNOWFLAKE_DATABASE", "SUNPOWER_DATAWAREHOUSE")
    monkeypatch.setenv("SNOWFLAKE_PASSWORD", "not-used")
    return calls, opened


def test_second_checkout_reuses_one_externalbrowser_session(monkeypatch):
    calls, opened = _patch(monkeypatch)

    first = snowflake_provider.connect_or_raise()
    first.close()
    second = snowflake_provider.connect_or_raise()
    second.close()

    assert len(calls) == 1
    assert opened[0].shut is False
    kwargs = calls[0]
    assert kwargs["authenticator"] == "externalbrowser"
    assert kwargs["client_store_temporary_credential"] is True
    assert kwargs["client_request_mfa_token"] is True
    assert kwargs["client_session_keep_alive"] is True
    assert "password" not in kwargs
    assert "private_key" not in kwargs

    opened[0].shut = True
    third = snowflake_provider.connect_or_raise()
    third.close()
    assert len(calls) == 2
    assert calls[1]["client_store_temporary_credential"] is True


def test_sso_finished_page_closes_without_the_confirmation_prompt():
    page = snowflake_provider.sso_finished_page()
    assert "Your identity was confirmed" not in page
    assert "close this window" not in page
    assert "window.close()" in page

    class _Auth:
        _origin = None

        def _process_get(self, _data):
            return True

        def _process_post(self, _conn, _data):
            return False

    class _Socket:
        def __init__(self):
            self.sent = b""

        def sendall(self, data):
            self.sent += data

    socket = _Socket()
    snowflake_provider._quiet_saml_page(_Auth(), None, ["GET /?token=example HTTP/1.1"], socket)
    body = socket.sent.decode("utf-8")
    assert "Your identity was confirmed" not in body
    assert "window.close()" in body


def test_parallel_checkouts_open_one_browser_session(monkeypatch):
    calls, _opened = _patch(monkeypatch)
    gate = threading.Barrier(2)
    errors = []

    def worker():
        try:
            gate.wait(timeout=2)
            session = snowflake_provider.connect_or_raise()
            session.close()
        except Exception as exc:
            errors.append(exc)

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=3)

    assert errors == []
    assert all(not thread.is_alive() for thread in threads)
    assert len(calls) == 1
