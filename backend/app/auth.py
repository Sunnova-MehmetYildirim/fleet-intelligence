"""Application sessions for the Fleet Intelligence API.

FLEET_AUTH_MODE=entra keeps Microsoft Entra ID. The SPA uses the authorization
code flow with PKCE. This process validates the token and stores an httpOnly
session. It does not accept a client secret.

FLEET_AUTH_MODE=local, including when that variable is unset, is the local
development default documented in the README. It checks email and password
against configured hashes. It is not the production sign-in method. Production
must set FLEET_AUTH_MODE=entra.

Neither mode treats Snowflake credentials as application login.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import threading
import time
from datetime import datetime, timezone
from urllib.parse import urlparse

import httpx
import jwt
from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from jwt import InvalidTokenError
from jwt.algorithms import RSAAlgorithm

from app.local_auth import authenticate_local, local_accounts_configured, local_session_seconds, local_subject

SESSION_COOKIE = "fi_session"
_GUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
_SCOPE_NAME = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
_GRAPH_AUDIENCES = {
    "00000003-0000-0000-c000-000000000000",
    "https://graph.microsoft.com",
}
_PUBLIC = {
    ("GET", "/api/auth/config"),
    ("POST", "/api/auth/session"),
    ("POST", "/api/auth/login"),
    ("POST", "/api/auth/logout"),
}
_MAX_TOKEN_CHARS = 100_000

_sessions: dict[str, dict] = {}
_sessions_lock = threading.Lock()
_jwks: dict[str, tuple[float, list]] = {}
_jwks_lock = threading.Lock()

router = APIRouter()


class AuthError(Exception):
    pass


class ConfigError(Exception):
    def __init__(self, missing: list[str]):
        self.missing = missing


def auth_disabled() -> bool:
    """Test-only escape hatch. Any value other than the exact string 1 is ignored."""
    return os.environ.get("FLEET_AUTH_DISABLED") == "1"


def auth_mode() -> str:
    """local, entra, or invalid. Unset is the documented local-development default."""
    raw = os.environ.get("FLEET_AUTH_MODE", "").strip().lower()
    if raw in {"", "local"}:
        return "local"
    if raw == "entra":
        return "entra"
    return "invalid"


def clear_sessions() -> None:
    with _sessions_lock:
        _sessions.clear()


def entra_config() -> dict:
    tenant = os.environ.get("ENTRA_TENANT_ID", "").strip()
    client = os.environ.get("ENTRA_CLIENT_ID", "").strip()
    redirect = os.environ.get("ENTRA_REDIRECT_URI", "").strip()
    raw_scope = os.environ.get("ENTRA_API_SCOPE", "").strip()
    missing: list[str] = []
    if not _GUID.fullmatch(tenant):
        missing.append("ENTRA_TENANT_ID")
    if not _GUID.fullmatch(client):
        missing.append("ENTRA_CLIENT_ID")
    if not _valid_http_url(redirect):
        missing.append("ENTRA_REDIRECT_URI")
    audience = _api_audience(raw_scope) if raw_scope else None
    if raw_scope and not audience:
        missing.append("ENTRA_API_SCOPE")
    configured = not missing
    origin = _origin(redirect) if "ENTRA_REDIRECT_URI" not in missing else None
    post = os.environ.get("ENTRA_POST_LOGOUT_REDIRECT_URI", "").strip()
    if post and not _valid_http_url(post):
        post = ""
    if not post and origin:
        post = f"{origin}/login"
    scopes = ["openid", "profile", "email"]
    if audience and raw_scope:
        scopes.append(raw_scope)
    return {
        "configured": configured,
        "missing": missing,
        "tenant_id": tenant if "ENTRA_TENANT_ID" not in missing else None,
        "client_id": client if "ENTRA_CLIENT_ID" not in missing else None,
        "redirect_uri": redirect if "ENTRA_REDIRECT_URI" not in missing else None,
        "post_logout_redirect_uri": post or None,
        "authority": f"https://login.microsoftonline.com/{tenant}" if "ENTRA_TENANT_ID" not in missing else None,
        "scopes": scopes,
        "api_scope": raw_scope if audience else None,
        "api_audience": audience,
    }


def public_config() -> dict:
    mode = auth_mode()
    if mode == "local":
        configured = local_accounts_configured()
        return {
            "auth_mode": "local",
            "configured": configured,
            "missing": [] if configured else ["FLEET_LOCAL_USERS", "FLEET_LOCAL_USERS_FILE"],
            "provider": "local_password",
            "flow": "email_password",
        }
    if mode != "entra":
        return {
            "auth_mode": "invalid",
            "configured": False,
            "missing": ["FLEET_AUTH_MODE"],
            "provider": "unconfigured",
            "flow": "none",
        }
    cfg = entra_config()
    body = {
        "auth_mode": "entra",
        "configured": cfg["configured"],
        "missing": cfg["missing"],
        "provider": "microsoft_entra_id",
        "flow": "authorization_code_pkce",
    }
    if not cfg["configured"]:
        return body
    body.update(
        {
            "tenant_id": cfg["tenant_id"],
            "client_id": cfg["client_id"],
            "redirect_uri": cfg["redirect_uri"],
            "post_logout_redirect_uri": cfg["post_logout_redirect_uri"],
            "authority": cfg["authority"],
            "scopes": cfg["scopes"],
            "api_scope": cfg["api_scope"],
        }
    )
    return body


def store_session(user: dict, expires_at: float) -> str:
    session_id = secrets.token_urlsafe(32)
    with _sessions_lock:
        _purge_locked()
        _sessions[session_id] = {"user": dict(user), "expires_at": expires_at}
    return session_id


def read_session(session_id: str | None) -> dict | None:
    if not session_id:
        return None
    now = time.time()
    with _sessions_lock:
        row = _sessions.get(session_id)
        if not row:
            return None
        if row["expires_at"] <= now:
            _sessions.pop(session_id, None)
            return None
        return dict(row["user"])


def drop_session(session_id: str | None) -> None:
    if not session_id:
        return
    with _sessions_lock:
        _sessions.pop(session_id, None)


def establish_session(id_token: str, access_token: str | None, graph_token: str | None) -> tuple[dict, float]:
    cfg = entra_config()
    if not cfg["configured"]:
        raise ConfigError(cfg["missing"])
    identity = _decode(id_token, {cfg["client_id"]}, require_nonce=True, require_party=False)
    expires_at = float(identity["exp"])
    api_claims = None
    if cfg["api_audience"]:
        if not access_token:
            raise AuthError("api token required")
        api_claims = _decode(access_token, {cfg["api_audience"]}, require_nonce=False, require_party=True)
        if api_claims.get("oid") != identity.get("oid"):
            raise AuthError("subject")
        expires_at = min(expires_at, float(api_claims["exp"]))
    graph_claims = None
    if graph_token and (not _claim_text(identity, "name") or not _email(identity)):
        try:
            candidate = _decode(graph_token, _GRAPH_AUDIENCES, require_nonce=False, require_party=True)
        except AuthError:
            candidate = None
        if candidate and candidate.get("oid") == identity.get("oid"):
            graph_claims = candidate
    user = _profile(identity, api_claims, graph_claims, graph_token if graph_claims else None, expires_at)
    return user, expires_at


def register_auth(app: FastAPI) -> None:
    app.include_router(router)

    @app.middleware("http")
    async def require_sign_in(request: Request, call_next):
        path = request.url.path
        if request.method == "OPTIONS" or not path.startswith("/api/"):
            return await call_next(request)
        if (request.method, path) in _PUBLIC:
            return await call_next(request)
        header = request.headers.get("authorization", "")
        if header and auth_mode() == "entra":
            try:
                request.state.user = _user_from_bearer(header)
            except AuthError:
                return _unauthorized()
            return await call_next(request)
        if auth_disabled() and path != "/api/auth/me":
            return await call_next(request)
        user = read_session(request.cookies.get(SESSION_COOKIE))
        if not user:
            return _unauthorized()
        request.state.user = user
        return await call_next(request)


@router.get("/api/auth/config")
def auth_config():
    response = JSONResponse(public_config())
    response.headers["Cache-Control"] = "no-store"
    return response


@router.post("/api/auth/session")
async def auth_session(request: Request):
    if auth_mode() != "entra":
        raise HTTPException(status_code=401, detail="Corporate sign-in is not enabled.")
    payload = await _json_object(request)
    try:
        id_token = _token_field(payload, "id_token")
        if not id_token:
            raise HTTPException(status_code=400, detail="Sign-in did not include an ID token.")
        access_token = _token_field(payload, "access_token")
        graph_token = _token_field(payload, "graph_access_token")
        user, expires_at = establish_session(id_token, access_token, graph_token)
    except ConfigError as exc:
        return JSONResponse(
            status_code=503,
            content={"detail": "Corporate sign-in is not configured.", "missing": exc.missing},
            headers={"Cache-Control": "no-store"},
        )
    except AuthError:
        raise HTTPException(status_code=401, detail="The sign-in token was rejected.") from None
    return _session_response(request, user, expires_at)


@router.post("/api/auth/login")
async def auth_login(request: Request):
    if auth_mode() != "local":
        raise HTTPException(status_code=401, detail="Email and password sign-in is not enabled.")
    payload = await _json_object(request)
    email = payload.get("email")
    password = payload.get("password")
    account = authenticate_local(email, password) if isinstance(email, str) and isinstance(password, str) else None
    if not account:
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    expires_at = time.time() + local_session_seconds()
    user = {
        "name": account["name"],
        "email": account["email"],
        "initials": _initials(account["name"], account["email"]),
        "oid": local_subject(account["email"]),
        "tenant_id": None,
        "roles": None,
        "roles_source": None,
        "scopes": None,
        "expires_at": datetime.fromtimestamp(expires_at, tz=timezone.utc).isoformat(),
    }
    return _session_response(request, user, expires_at)


def _session_response(request: Request, user: dict, expires_at: float) -> JSONResponse:
    session_id = store_session(user, expires_at)
    response = JSONResponse(user, headers={"Cache-Control": "no-store"})
    response.set_cookie(
        key=SESSION_COOKIE,
        value=session_id,
        max_age=max(1, int(expires_at - time.time())),
        httponly=True,
        secure=request.url.scheme == "https",
        samesite="lax",
        path="/",
    )
    return response


@router.post("/api/auth/logout")
def auth_logout(request: Request):
    drop_session(request.cookies.get(SESSION_COOKIE))
    response = JSONResponse({"signed_out": True}, headers={"Cache-Control": "no-store"})
    response.delete_cookie(SESSION_COOKIE, path="/", samesite="lax")
    return response


@router.get("/api/auth/me")
def auth_me(request: Request):
    user = getattr(request.state, "user", None)
    if not isinstance(user, dict) or not user.get("oid"):
        raise HTTPException(status_code=401, detail="Authentication required.")
    response = JSONResponse(user)
    response.headers["Cache-Control"] = "no-store"
    return response


def _unauthorized() -> JSONResponse:
    return JSONResponse(
        status_code=401,
        content={"detail": "Authentication required."},
        headers={"Cache-Control": "no-store", "WWW-Authenticate": "Bearer"},
    )


def _user_from_bearer(header: str) -> dict:
    parts = header.split(None, 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise AuthError("scheme")
    token = parts[1].strip()
    if not token or len(token) > _MAX_TOKEN_CHARS:
        raise AuthError("malformed")
    cfg = entra_config()
    if not cfg["configured"]:
        raise AuthError("not configured")
    if cfg["api_audience"]:
        try:
            claims = _decode(token, {cfg["api_audience"]}, require_nonce=False, require_party=True)
            return _profile(None, claims, None, None, float(claims["exp"]))
        except AuthError:
            pass
    claims = _decode(token, {cfg["client_id"]}, require_nonce=True, require_party=False)
    return _profile(claims, None, None, None, float(claims["exp"]))


def _decode(token: str, audiences: set[str], *, require_nonce: bool, require_party: bool) -> dict:
    cfg = entra_config()
    if not cfg["configured"] or not cfg["tenant_id"] or not cfg["client_id"]:
        raise AuthError("not configured")
    if token.count(".") != 2 or len(token) > _MAX_TOKEN_CHARS:
        raise AuthError("malformed")
    try:
        header = jwt.get_unverified_header(token)
    except InvalidTokenError as exc:
        raise AuthError("malformed") from exc
    if header.get("alg") != "RS256" or not isinstance(header.get("kid"), str):
        raise AuthError("algorithm")
    jwk = _jwk(cfg["tenant_id"], header["kid"])
    if not isinstance(jwk, dict) or "d" in jwk:
        raise AuthError("key")
    try:
        key = RSAAlgorithm.from_jwk(json.dumps(jwk))
        claims = jwt.decode(
            token,
            key,
            algorithms=["RS256"],
            audience=list(audiences),
            leeway=60,
            options={"require": ["exp", "aud"], "verify_iss": False},
        )
    except InvalidTokenError as exc:
        raise AuthError("rejected") from exc
    tenant = cfg["tenant_id"]
    allowed_issuers = {
        f"https://login.microsoftonline.com/{tenant}/v2.0",
        f"https://sts.windows.net/{tenant}/",
    }
    if claims.get("iss") not in allowed_issuers or claims.get("tid") != tenant:
        raise AuthError("tenant")
    version = claims.get("ver")
    if version is not None and version not in {"1.0", "2.0"}:
        raise AuthError("version")
    party = claims.get("azp") or claims.get("appid")
    if party is not None and party != cfg["client_id"]:
        raise AuthError("client")
    if require_party and party != cfg["client_id"]:
        raise AuthError("client")
    if require_nonce and not _claim_text(claims, "nonce"):
        raise AuthError("nonce")
    exp = claims.get("exp")
    if not isinstance(exp, (int, float)) or float(exp) <= time.time():
        raise AuthError("expired")
    if not _claim_text(claims, "oid"):
        raise AuthError("oid")
    return claims


def _profile(
    identity: dict | None,
    api_claims: dict | None,
    graph_claims: dict | None,
    graph_token: str | None,
    expires_at: float,
) -> dict:
    source = identity or api_claims or {}
    name = _person_name(identity) if identity else _person_name(api_claims)
    email = _email(identity) if identity else _email(api_claims)
    if graph_claims and graph_token and (not name or not email):
        info = _userinfo(graph_token)
        subject = _claim_text(info, "sub")
        if subject and subject == _claim_text(source, "sub"):
            if not name:
                name = _claim_text(info, "name")
            if not email:
                email = _claim_text(info, "email") or _claim_text(info, "preferred_username")
    if api_claims and identity:
        if not name:
            name = _person_name(api_claims)
        if not email:
            email = _email(api_claims)
    api_roles = _roles(api_claims) if api_claims else None
    id_roles = _roles(identity) if identity else None
    if api_roles is not None:
        roles = api_roles
        roles_source = "access_token"
    elif id_roles is not None:
        roles = id_roles
        roles_source = "id_token"
    else:
        roles = None
        roles_source = None
    scopes = _scopes(api_claims) if api_claims else None
    oid = _claim_text(source, "oid")
    tenant_id = _claim_text(source, "tid")
    return {
        "name": name,
        "email": email,
        "initials": _initials(name, email),
        "oid": oid,
        "tenant_id": tenant_id,
        "roles": roles,
        "roles_source": roles_source,
        "scopes": scopes,
        "expires_at": datetime.fromtimestamp(expires_at, tz=timezone.utc).isoformat(),
    }


def _userinfo(token: str) -> dict:
    try:
        response = httpx.get(
            "https://graph.microsoft.com/oidc/userinfo",
            headers={"Authorization": f"Bearer {token}"},
            timeout=5.0,
        )
    except httpx.HTTPError:
        return {}
    if response.status_code != 200:
        return {}
    try:
        payload = response.json()
    except ValueError:
        return {}
    return payload if isinstance(payload, dict) else {}


def _jwk(tenant: str, kid: str) -> dict:
    keys = _keys(tenant, force=False)
    match = _find_key(keys, kid)
    if match is None:
        keys = _keys(tenant, force=True)
        match = _find_key(keys, kid)
    if match is None:
        raise AuthError("kid")
    return match


def _keys(tenant: str, *, force: bool) -> list:
    now = time.time()
    with _jwks_lock:
        cached = _jwks.get(tenant)
        if cached and not force and now - cached[0] < 3600:
            return cached[1]
    try:
        response = httpx.get(
            f"https://login.microsoftonline.com/{tenant}/discovery/v2.0/keys",
            timeout=5.0,
        )
        response.raise_for_status()
        payload = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise AuthError("keys") from exc
    keys = payload.get("keys") if isinstance(payload, dict) else None
    if not isinstance(keys, list):
        raise AuthError("keys")
    with _jwks_lock:
        _jwks[tenant] = (now, keys)
    return keys


def _find_key(keys: list, kid: str) -> dict | None:
    for item in keys:
        if isinstance(item, dict) and item.get("kid") == kid:
            return item
    return None


def _person_name(claims: dict | None) -> str | None:
    if not claims:
        return None
    name = _claim_text(claims, "name")
    if name:
        return name
    given = _claim_text(claims, "given_name")
    family = _claim_text(claims, "family_name")
    combined = " ".join(part for part in (given, family) if part)
    return combined or None


def _email(claims: dict | None) -> str | None:
    if not claims:
        return None
    return _claim_text(claims, "email") or _claim_text(claims, "preferred_username") or _claim_text(claims, "upn")


def _claim_text(claims: dict | None, key: str) -> str | None:
    if not isinstance(claims, dict):
        return None
    value = claims.get(key)
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text:
        return None
    return text[:300]


def _roles(claims: dict | None) -> list[str] | None:
    if not isinstance(claims, dict) or "roles" not in claims:
        return None
    raw = claims.get("roles")
    if isinstance(raw, str):
        raw = [raw]
    if not isinstance(raw, list):
        return None
    roles = []
    for item in raw:
        if isinstance(item, str) and item.strip():
            roles.append(item.strip()[:200])
    return roles[:100] or None


def _scopes(claims: dict | None) -> list[str] | None:
    if not isinstance(claims, dict):
        return None
    raw = claims.get("scp")
    if not isinstance(raw, str) or not raw.strip():
        return None
    scopes = [part[:200] for part in raw.split() if part.strip()]
    return scopes[:50] or None


def _initials(name: str | None, email: str | None) -> str | None:
    if name:
        parts = [part for part in name.split() if part]
        if len(parts) >= 2 and parts[0][:1].isalnum() and parts[-1][:1].isalnum():
            return (parts[0][0] + parts[-1][0]).upper()
        letters = "".join(character for character in parts[0] if character.isalnum()) if parts else ""
        if letters:
            return letters[:2].upper()
    if email and "@" in email:
        local = email.split("@", 1)[0]
        letters = "".join(character for character in local if character.isalnum())
        if letters:
            return letters[:2].upper()
    return None


def _api_audience(scope: str) -> str | None:
    prefix = "api://"
    if not scope.startswith(prefix):
        return None
    rest = scope[len(prefix):]
    client, separator, name = rest.partition("/")
    if not separator or not _GUID.fullmatch(client) or not _SCOPE_NAME.fullmatch(name):
        return None
    return f"api://{client}"


def _valid_http_url(value: str) -> bool:
    if not value or any(character.isspace() for character in value):
        return False
    parsed = urlparse(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.username or parsed.password:
        return False
    return True


def _origin(value: str) -> str | None:
    parsed = urlparse(value)
    if not parsed.scheme or not parsed.netloc:
        return None
    return f"{parsed.scheme}://{parsed.netloc}"


async def _json_object(request: Request) -> dict:
    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Sign-in request was not valid JSON.") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Sign-in request was not valid JSON.")
    return payload


def _token_field(payload: dict, key: str) -> str | None:
    value = payload.get(key)
    if value is None:
        return None
    if not isinstance(value, str):
        raise HTTPException(status_code=400, detail="Sign-in request was not valid JSON.")
    text = value.strip()
    if not text:
        return None
    if len(text) > _MAX_TOKEN_CHARS:
        raise AuthError("malformed")
    return text


def _purge_locked() -> None:
    now = time.time()
    expired = [key for key, row in _sessions.items() if row["expires_at"] <= now]
    for key in expired:
        _sessions.pop(key, None)
