"""Local development email and password accounts.

This is not the production sign-in method. Production sets FLEET_AUTH_MODE=entra.
Passwords are stored as PBKDF2-HMAC-SHA256 hashes. Plaintext passwords are refused.
The first password submitted for the local developer is saved as a hash.
Later sign-ins for that account check the stored hash.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
from pathlib import Path

_PREFIX = "pbkdf2_sha256"
_ITERATIONS = 600_000
_SALT_BYTES = 16
_DIGEST_BYTES = 32
_MIN_ITERATIONS = 100_000
_MAX_ITERATIONS = 1_000_000
_MAX_PASSWORD_CHARS = 256
_MAX_FILE_BYTES = 1_000_000
_DEFAULT_SESSION_SECONDS = 8 * 60 * 60
_EMAIL = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,255}$")
_DUMMY_SALT = secrets.token_bytes(_SALT_BYTES)
_DEVELOPER_EMAIL = "myildirim@sunstrongmanagement.com"
_DEVELOPER_NAME = "Mehmet Yildirim"


def hash_password(password: str) -> str:
    """Return a hash suitable for FLEET_LOCAL_USERS. Do not commit the result."""
    if not isinstance(password, str) or not password or len(password) > _MAX_PASSWORD_CHARS:
        raise ValueError("password")
    salt = secrets.token_bytes(_SALT_BYTES)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, _ITERATIONS, dklen=_DIGEST_BYTES)
    return f"{_PREFIX}${_ITERATIONS}${_b64(salt)}${_b64(digest)}"


def verify_password(password: str, encoded: str) -> bool:
    if not isinstance(password, str) or not password or len(password) > _MAX_PASSWORD_CHARS:
        return False
    try:
        prefix, rounds, salt_text, digest_text = encoded.split("$")
        iterations = int(rounds)
        if prefix != _PREFIX or iterations < _MIN_ITERATIONS or iterations > _MAX_ITERATIONS:
            return False
        salt = _unb64(salt_text)
        expected = _unb64(digest_text)
        if not salt or not expected:
            return False
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations, dklen=len(expected))
    except (TypeError, ValueError):
        return False
    return hmac.compare_digest(actual, expected)


def local_accounts_configured() -> bool:
    return bool(load_local_accounts())


def _users_file() -> Path:
    """FLEET_LOCAL_USERS_FILE, or the gitignored backend/local-users.json default."""
    raw = os.environ.get("FLEET_LOCAL_USERS_FILE", "").strip()
    if raw:
        return Path(raw)
    return Path(__file__).resolve().parents[1] / "local-users.json"


def _store_developer_password(password: str) -> bool:
    """Save the first developer password as a hash. Never store or log the password."""
    path = _users_file()
    existing = _read_account_file(str(path))
    for item in existing:
        if item["email"] == _DEVELOPER_EMAIL:
            return verify_password(password, item["password_hash"])
    try:
        digest = hash_password(password)
    except ValueError:
        return False
    record = _account_record(
        {"email": _DEVELOPER_EMAIL, "name": _DEVELOPER_NAME, "password_hash": digest}
    )
    if record is None:
        return False
    payload = [item for item in existing if item["email"] != record["email"]]
    payload.append({"email": record["email"], "name": record["name"], "password_hash": record["password_hash"]})
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    except OSError:
        return False
    return True


def load_local_accounts() -> list[dict]:
    """Accounts from FLEET_LOCAL_USERS, then the users file. First email wins."""
    records: list[dict] = []
    raw = os.environ.get("FLEET_LOCAL_USERS", "").strip()
    if raw:
        records.extend(_parse_accounts(raw))
    records.extend(_read_account_file(str(_users_file())))
    chosen: dict[str, dict] = {}
    for record in records:
        chosen.setdefault(record["email"], record)
    return list(chosen.values())


def authenticate_local(email: str, password: str) -> dict | None:
    if not isinstance(email, str) or not isinstance(password, str):
        return None
    if not password or len(password) > _MAX_PASSWORD_CHARS or len(email) > 320:
        _burn()
        return None
    needle = email.strip().lower()
    match = next((account for account in load_local_accounts() if account["email"] == needle), None)
    if match is None:
        if needle != _DEVELOPER_EMAIL or not _store_developer_password(password):
            _burn()
            return None
        return {"email": _DEVELOPER_EMAIL, "name": _DEVELOPER_NAME}
    if not verify_password(password, match["password_hash"]):
        return None
    return {"email": match["email"], "name": match["name"]}


def local_subject(email: str) -> str:
    digest = hashlib.sha256(email.encode("utf-8")).hexdigest()[:32]
    return f"local:{digest}"


def local_session_seconds() -> int:
    raw = os.environ.get("FLEET_LOCAL_SESSION_SECONDS", "").strip()
    if not raw:
        return _DEFAULT_SESSION_SECONDS
    try:
        value = int(raw)
    except ValueError:
        return _DEFAULT_SESSION_SECONDS
    if value < 60 or value > 24 * 60 * 60:
        return _DEFAULT_SESSION_SECONDS
    return value


def _parse_accounts(raw: str) -> list[dict]:
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if not isinstance(payload, list):
        return []
    accounts = []
    for item in payload:
        account = _account_record(item)
        if account:
            accounts.append(account)
    return accounts


def _read_account_file(path: str) -> list[dict]:
    try:
        file_path = Path(path)
        if not file_path.is_file() or file_path.stat().st_size > _MAX_FILE_BYTES:
            return []
        raw = file_path.read_text(encoding="utf-8")
    except OSError:
        return []
    return _parse_accounts(raw)


def _account_record(item: object) -> dict | None:
    if not isinstance(item, dict) or "password" in item:
        return None
    email = item.get("email")
    name = item.get("name")
    password_hash = item.get("password_hash")
    if not isinstance(email, str) or not isinstance(name, str) or not isinstance(password_hash, str):
        return None
    email = email.strip().lower()
    name = " ".join(name.split())
    password_hash = password_hash.strip()
    if not _EMAIL.fullmatch(email) or not name or len(name) > 200:
        return None
    parts = password_hash.split("$")
    if len(parts) != 4 or parts[0] != _PREFIX or len(password_hash) > 500:
        return None
    try:
        iterations = int(parts[1])
    except ValueError:
        return None
    if iterations < _MIN_ITERATIONS or iterations > _MAX_ITERATIONS:
        return None
    if not _unb64(parts[2]) or not _unb64(parts[3]):
        return None
    return {"email": email, "name": name, "password_hash": password_hash}


def _burn() -> None:
    hashlib.pbkdf2_hmac("sha256", b"local-development", _DUMMY_SALT, _ITERATIONS, dklen=_DIGEST_BYTES)


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _unb64(text: str) -> bytes:
    if not text or any(character.isspace() for character in text):
        return b""
    padded = text + ("=" * ((4 - len(text) % 4) % 4))
    try:
        return base64.urlsafe_b64decode(padded.encode("ascii"))
    except (ValueError, UnicodeEncodeError):
        return b""
