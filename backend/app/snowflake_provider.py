"""Read-only Snowflake access.

Local development follows Daylight: Microsoft SSO through externalbrowser.
The process keeps one connection and a heartbeat, so a later dashboard click
does not sign in again. A completed SSO is stored with the connector's
temporary-credential cache and reused. connect() runs again only when that
connection is dead. When a browser round-trip is still required, the
confirmation page closes itself and the window is not activated.
A private-key path switches to JWT, which is how Daylight runs on Fargate.
Passwords are not read from source. Unverified SQL files are never executed.
A failed live query is recorded and is not replaced with the mock snapshot.
"""

from __future__ import annotations

import ctypes
import json
import os
import re
import threading
from datetime import datetime, timezone
from pathlib import Path

from pydantic import BaseModel

SQL_DIR = Path(__file__).resolve().parent / "sql"
_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_$]*$")
_LOCK = threading.Lock()
_REFRESH_SECONDS = max(0, int(os.getenv("SNOWFLAKE_REFRESH_SECONDS") or "0"))
_STATUS: dict = {
    "connected": False,
    "account": None,
    "user": None,
    "role": None,
    "warehouse": None,
    "authenticator": None,
    "objects_visible": [],
    "last_success_at": None,
    "last_error": None,
    "last_query": None,
}


class UnverifiedSqlError(RuntimeError):
    """Raised if anything tries to run the proposed SQL."""


class ProbeResult(BaseModel):
    ok: bool
    mode: str
    snowflake_executed: bool = False
    message: str


def sql_files() -> list[Path]:
    return sorted(SQL_DIR.glob("*.sql"))


def _ident(value: str, label: str) -> str:
    if not _IDENT.match(value or ""):
        raise ConnectionError(f"{label} must be a simple Snowflake identifier.")
    return value


def session_config() -> dict:
    """Daylight local defaults. Override with environment variables. No password."""
    authenticator = (os.getenv("SNOWFLAKE_AUTHENTICATOR") or "externalbrowser").strip()
    if os.getenv("SNOWFLAKE_PRIVATE_KEY_PATH"):
        authenticator = "SNOWFLAKE_JWT"
    return {
        "account": (os.getenv("SNOWFLAKE_ACCOUNT") or "sunstrong-sunstrongwest").strip(),
        "user": (os.getenv("SNOWFLAKE_USER") or "").strip(),
        "role": _ident(os.getenv("SNOWFLAKE_ROLE") or "SUNPOWER_ANALYST", "SNOWFLAKE_ROLE"),
        "warehouse": _ident(os.getenv("SNOWFLAKE_WAREHOUSE") or "SUNPOWER_HUMAN_USAGE", "SNOWFLAKE_WAREHOUSE"),
        "database": _ident(os.getenv("SNOWFLAKE_DATABASE") or "SUNPOWER_DATAWAREHOUSE", "SNOWFLAKE_DATABASE"),
        "authenticator": authenticator,
    }


def refresh_seconds() -> int:
    with _LOCK:
        return _REFRESH_SECONDS


def set_refresh_seconds(seconds: int) -> int:
    global _REFRESH_SECONDS
    value = int(seconds)
    if value != 0:
        value = max(300, min(value, 86400))
    with _LOCK:
        _REFRESH_SECONDS = value
    return value


def status_snapshot() -> dict:
    with _LOCK:
        body = dict(_STATUS)
        body["refresh_seconds"] = _REFRESH_SECONDS
    return body


def mark_success(query: str, identity: dict | None = None, objects_visible: list[str] | None = None) -> None:
    with _LOCK:
        _STATUS["connected"] = True
        _STATUS["last_success_at"] = datetime.now(timezone.utc).isoformat()
        _STATUS["last_error"] = None
        _STATUS["last_query"] = query
        if identity:
            for key in ("account", "user", "role", "warehouse", "authenticator"):
                if identity.get(key):
                    _STATUS[key] = identity[key]
        if objects_visible is not None:
            _STATUS["objects_visible"] = list(objects_visible)


def mark_error(message: str) -> None:
    with _LOCK:
        _STATUS["connected"] = False
        _STATUS["last_error"] = message
        _STATUS["last_query"] = None


# One live session for this process. Checkout is serialized because the
# connector connection is not safe to query from two threads at once.
_CONNECTION = None
_CONNECTION_LOCK = threading.Lock()
_LOST_ERRNOS = {250001, 250003, 390111, 390114, 390144}


def reset_shared_session() -> None:
    """Drop the cached connection. Used by tests so cases do not share a fake session."""
    global _CONNECTION
    if not _CONNECTION_LOCK.acquire(timeout=2):
        raise RuntimeError("Snowflake session is still checked out.")
    try:
        _safe_close(_CONNECTION)
        _CONNECTION = None
    finally:
        _CONNECTION_LOCK.release()


def _is_closed(connection) -> bool:
    if connection is None:
        return True
    try:
        return bool(connection.is_closed())
    except Exception:
        return True


def _safe_close(connection) -> None:
    if connection is None:
        return
    try:
        connection.close()
    except Exception:
        pass


def _discard(connection) -> None:
    global _CONNECTION
    if _CONNECTION is connection:
        _CONNECTION = None
    _safe_close(connection)


def _session_lost(exc: BaseException) -> bool:
    if type(exc).__name__ == "InterfaceError":
        return True
    errno = getattr(exc, "errno", None)
    if errno in _LOST_ERRNOS:
        return True
    text = str(exc).lower()
    return (
        "connection is closed" in text
        or "session no longer exists" in text
        or "authentication token has expired" in text
        or "id token is invalid" in text
    )


class _Cursor:
    """Forwards cursor calls and notices when the Snowflake session itself is gone."""

    def __init__(self, session: "_Session", cursor):
        self._session = session
        self._cursor = cursor

    def execute(self, *args, **kwargs):
        try:
            return self._cursor.execute(*args, **kwargs)
        except Exception as exc:
            if _session_lost(exc):
                self._session._broken = True
            raise

    def fetchone(self):
        try:
            return self._cursor.fetchone()
        except Exception as exc:
            if _session_lost(exc):
                self._session._broken = True
            raise

    def fetchall(self):
        try:
            return self._cursor.fetchall()
        except Exception as exc:
            if _session_lost(exc):
                self._session._broken = True
            raise

    def close(self):
        return self._cursor.close()

    def __getattr__(self, name):
        return getattr(self._cursor, name)


class _Session:
    """Checked-out handle for the process connection. close() does not disconnect it."""

    def __init__(self, connection):
        self._connection = connection
        self._broken = False
        self._released = False

    def cursor(self, *args, **kwargs):
        return _Cursor(self, self._connection.cursor(*args, **kwargs))

    def close(self, *args, **kwargs):
        if self._released:
            return
        self._released = True
        try:
            if self._broken or _is_closed(self._connection):
                _discard(self._connection)
        finally:
            _CONNECTION_LOCK.release()

    def __getattr__(self, name):
        return getattr(self._connection, name)


def sso_finished_page() -> str:
    """Blank page the connector returns after SSO. The script closes that tab."""
    return (
        "<!DOCTYPE html><html><head><meta charset=\"UTF-8\"/>"
        "<link rel=\"icon\" href=\"data:,\">"
        "<title>Signed in</title>"
        "<script>window.open('','_self');window.close();</script>"
        "</head><body></body></html>"
    )


_ORIGINAL_OPEN_NEW = None


def _open_with_shell(url: str) -> bool:
    shell32 = ctypes.windll.shell32
    shell32.ShellExecuteW.argtypes = [
        ctypes.c_void_p,
        ctypes.c_wchar_p,
        ctypes.c_wchar_p,
        ctypes.c_wchar_p,
        ctypes.c_wchar_p,
        ctypes.c_int,
    ]
    shell32.ShellExecuteW.restype = ctypes.c_void_p
    # SW_SHOWNOACTIVATE: the redirect must load, but the window must not take focus.
    opened = shell32.ShellExecuteW(None, "open", url, None, None, 4)
    return int(opened or 0) > 32


def _open_sso_without_focus(url: str) -> bool:
    """Open the identity-provider URL without activating a browser window."""
    if os.name == "nt" and _open_with_shell(url):
        return True
    opener = _ORIGINAL_OPEN_NEW
    if opener is None:
        import webbrowser

        return webbrowser.open(url, new=1, autoraise=False)
    return opener(url)


def _quiet_saml_page(self, conn, data, socket_client) -> None:
    """Accept the SSO redirect and answer with a page that closes itself."""
    if not self._process_get(data) and not self._process_post(conn, data):
        return
    if self._origin:
        body = json.dumps({"consent": self.consent_cache_id_token})
        header = [
            "HTTP/1.1 200 OK",
            "Content-Type: text/html",
            f"Access-Control-Allow-Origin: {self._origin}",
            "Vary: Accept-Encoding, Origin",
        ]
    else:
        body = sso_finished_page()
        header = ["HTTP/1.1 200 OK", "Content-Type: text/html"]
    payload = body.encode("utf-8")
    header.append(f"Content-Length: {len(payload)}")
    socket_client.sendall("\r\n".join(header + ["", body]).encode("utf-8"))


def _install_quiet_sso() -> None:
    """Keep the connector from leaving its confirmation page in front of the user."""
    global _ORIGINAL_OPEN_NEW
    import webbrowser
    from snowflake.connector.auth.webbrowser import AuthByWebBrowser

    if getattr(_install_quiet_sso, "done", False):
        return
    _ORIGINAL_OPEN_NEW = webbrowser.open_new
    webbrowser.open_new = _open_sso_without_focus
    AuthByWebBrowser._process_receive_saml_token = _quiet_saml_page
    _install_quiet_sso.done = True


def _open_connection():
    import snowflake.connector

    config = session_config()
    if not config["account"] or not config["user"]:
        raise ConnectionError("SNOWFLAKE_ACCOUNT and SNOWFLAKE_USER are required. No password is read from source.")
    kwargs = {
        "account": config["account"],
        "user": config["user"],
        "role": config["role"],
        "warehouse": config["warehouse"],
        "database": config["database"],
        "login_timeout": 120,
        "network_timeout": 180,
        "client_session_keep_alive": True,
        "session_parameters": {
            "QUERY_TAG": "fleet-intelligence-readonly",
            "STATEMENT_TIMEOUT_IN_SECONDS": 180,
        },
    }
    authenticator = config["authenticator"].lower()
    if authenticator == "snowflake_jwt":
        kwargs["private_key"] = _private_key()
    elif authenticator == "snowflake":
        password = os.getenv("SNOWFLAKE_PASSWORD") or ""
        if not password:
            raise ConnectionError("SNOWFLAKE_PASSWORD is empty. Local development should use externalbrowser SSO.")
        kwargs["password"] = password
    else:
        kwargs["authenticator"] = "externalbrowser"
        kwargs["client_request_mfa_token"] = True
        kwargs["client_store_temporary_credential"] = True
        _install_quiet_sso()
    return snowflake.connector.connect(**kwargs)


def _live_connection():
    global _CONNECTION
    if _CONNECTION is not None and not _is_closed(_CONNECTION):
        return _CONNECTION
    stale = _CONNECTION
    _CONNECTION = None
    _safe_close(stale)
    _CONNECTION = _open_connection()
    return _CONNECTION


def connect_or_raise():
    """Return the process-wide Snowflake session. connect() runs only when none is alive."""
    _CONNECTION_LOCK.acquire()
    try:
        return _Session(_live_connection())
    except BaseException:
        _CONNECTION_LOCK.release()
        raise


def _private_key():
    from cryptography.hazmat.primitives import serialization

    path = os.environ["SNOWFLAKE_PRIVATE_KEY_PATH"]
    raw = Path(path).read_bytes()
    passphrase = os.getenv("SNOWFLAKE_PRIVATE_KEY_PASSPHRASE")
    key = serialization.load_pem_private_key(raw, password=passphrase.encode() if passphrase else None)
    return key.private_bytes(
        encoding=serialization.Encoding.DER,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )


def ping() -> dict:
    """Session identity plus a metadata check. Does not scan telemetry facts."""
    config = session_config()
    connection = connect_or_raise()
    cursor = None
    try:
        cursor = connection.cursor()
        cursor.execute(f"USE ROLE {config['role']}")
        cursor.execute(f"USE WAREHOUSE {config['warehouse']}")
        cursor.execute(
            "SELECT CURRENT_ACCOUNT(), CURRENT_USER(), CURRENT_ROLE(), CURRENT_WAREHOUSE()"
        )
        account, user, role, warehouse = cursor.fetchone()
        if not warehouse:
            raise ConnectionError("The role has no active warehouse. A query would fail after connect.")
        cursor.execute("SELECT 1")
        cursor.fetchone()
        cursor.execute(
            """
            SELECT table_catalog || '.' || table_schema || '.' || table_name
            FROM (
              SELECT table_catalog, table_schema, table_name
              FROM SUNPOWER_DATAWAREHOUSE.INFORMATION_SCHEMA.TABLES
              WHERE (table_schema = 'PUBLIC_SSM_PDR' AND table_name = 'CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING')
                 OR (table_schema = 'PUBLIC_SSM_SALESFORCE' AND table_name IN ('V_ASSET', 'V_FIN_SERV_FINANCIAL_ACCOUNT_C'))
              UNION ALL
              SELECT table_catalog, table_schema, table_name
              FROM PRD_RPT.INFORMATION_SCHEMA.TABLES
              WHERE table_schema = 'PDR' AND table_name = 'PRODUCTION_DAILY_SYS'
            )
            ORDER BY 1
            """
        )
        objects = [row[0] for row in cursor.fetchall()]
    finally:
        if cursor is not None:
            try:
                cursor.close()
            except Exception:
                pass
        connection.close()
    identity = {
        "account": account,
        "user": user,
        "role": role,
        "warehouse": warehouse,
        "authenticator": config["authenticator"],
    }
    mark_success("session and object visibility", identity, objects)
    return {**identity, "objects_visible": objects}


def execute_sql(sql: str) -> None:
    del sql
    raise UnverifiedSqlError(
        "Unverified SQL is not executed. The files in app/sql are proposed shape checks only."
    )


def _live_requested() -> bool:
    return os.getenv("SNOWFLAKE_LIVE", "").strip().lower() == "true"


def probe() -> ProbeResult:
    enabled = os.getenv("SNOWFLAKE_ENABLED", "false").strip().lower() == "true" or _live_requested()
    mode = "live" if _live_requested() else "mock"
    if not enabled:
        return ProbeResult(
            ok=False,
            mode="mock",
            snowflake_executed=False,
            message="Snowflake is disabled. Set SNOWFLAKE_LIVE=true to query. Mock stays in place until then.",
        )
    try:
        found = ping()
    except Exception as exc:
        mark_error(f"{type(exc).__name__}: {exc}")
        return ProbeResult(
            ok=False,
            mode=mode,
            snowflake_executed=False,
            message=(
                f"Snowflake connection failed ({type(exc).__name__}): {exc}. "
                "The failed read was not replaced with mock rows."
            ),
        )
    names = ", ".join(found["objects_visible"]) or "none of the expected objects"
    return ProbeResult(
        ok=True,
        mode=mode,
        snowflake_executed=True,
        message=f"Connected as {found['user']} on {found['account']} ({found['role']} / {found['warehouse']}). Visible: {names}.",
    )


def sql_catalog() -> list[dict]:
    items = []
    for path in sql_files():
        text = path.read_text(encoding="utf-8")
        items.append({
            "file": path.name,
            "originator": path.stem,
            "executed": False,
            "unverified": "UNVERIFIED" in text and "NOT EXECUTED" in text,
            "text": text,
        })
    return items
