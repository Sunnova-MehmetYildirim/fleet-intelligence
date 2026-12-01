# SunStrong Fleet Intelligence v0.1

Local IN-119 telemetry pipeline dashboard. It runs on a deterministic synthetic snapshot. It does not query Snowflake, call OEM APIs, or deploy anywhere.

The Overview layout follows the reference image at `/cursor/stores/bc-d9bce080-2152-4ba3-add9-38ca508e023c/media/in-119-dashboard-reference.png` (navy sidebar, KPI row, pipeline bars, status donut, SPEAR gauge, originator bars, OEM table, exception chips). Numbers in that image, including the single 125,000 fleet total, are illustration only and are not used. Residential accounts and commercial sites stay separate populations.

No Rovo, Jira, or Confluence requirements note was in the project store or this workspace. Jira IN-119 itself was not readable during discovery. Open questions are in `docs/assumptions-and-limitations.md`.

## Run locally

Backend (from `backend/`):

```bash
python3 -m pip install --target .pydeps -r requirements.txt
PYTHONPATH=".pydeps:." python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8787
```

If `python3 -m venv` works on your machine, a virtualenv is fine instead of `--target .pydeps`. This environment did not have `python3-venv`.

Frontend (from `frontend/`):

```bash
npm install
npm run dev
```

Open http://127.0.0.1:5173. The Vite dev server proxies `/api` to port 8787.

Light mode is the default. The sidebar footer switches to dark mode. The account menu can also follow the system theme.

## Sign-in mode

`FLEET_AUTH_MODE` selects application sign-in. Snowflake keeps its own authenticator and is not changed by this setting.

- `local`, and an unset value, is the local-development default. The login page asks for email and password. Those passwords are for this machine only. They are not Microsoft work passwords. Access is limited to accounts you configure. The API stores PBKDF2-HMAC-SHA256 hashes and an httpOnly `fi_session` cookie. The session expires (8 hours unless `FLEET_LOCAL_SESSION_SECONDS` is set within 60–86400).
- `entra` keeps the Microsoft Entra ID flow below. Use this for any shared or production deployment. Local passwords are rejected in this mode.

Unset does not disable sign-in. `FLEET_AUTH_DISABLED=1` remains the pytest-only bypass and is ignored for every other value.

Create a local account without committing the password. From `backend/`:

```bash
python -c "from app.local_auth import hash_password; import getpass; print(hash_password(getpass.getpass('Local password: ')))"
```

Put the printed hash in a JSON array and pass it only through the environment or a gitignored file. `.env.example` shows the names and a placeholder address, `dev@localhost`. It does not contain a password or a hash.

```bash
# either
FLEET_LOCAL_USERS=[{"email":"dev@localhost","name":"Local Developer","password_hash":"<pbkdf2 hash>"}]
# or, for example, backend/local-users.json (gitignored)
FLEET_LOCAL_USERS_FILE=local-users.json
```

Restart the API after setting either variable. A record that contains a plaintext `password` field is ignored.

## Microsoft Entra ID sign-in

This section applies when `FLEET_AUTH_MODE=entra`. Fleet Intelligence sign-in is separate from Snowflake. Snowflake keeps its own externalbrowser SSO or JWT path. Signing in with Entra does not grant Snowflake access, and `SNOWFLAKE_LIVE` is not tied to the Entra session.

This repo does not contain an Entra app registration. Register one (SPA platform, authorization code with PKCE) and set the API process environment:

- `ENTRA_TENANT_ID`: directory (tenant) GUID.
- `ENTRA_CLIENT_ID`: application (client) ID.
- `ENTRA_REDIRECT_URI`: SPA redirect URI. Register `http://127.0.0.1:5173` and the origin the app is served from. Local API value: `http://127.0.0.1:5173`.
- `ENTRA_POST_LOGOUT_REDIRECT_URI`: optional. Logout returns to this URI. When unset, the API uses the redirect origin plus `/login`. Register that logout URI on the Entra app.
- `ENTRA_API_SCOPE`: optional. When set, use a scope such as `api://<client-id>/access_as_user`. The API then requires that access token. When unset, the API validates the ID token only.

Do not put a client secret in the browser. The SPA does not read one. Names only are listed in `.env.example`. If tenant, client ID, or redirect URI is missing, the login page says corporate sign-in is not configured and does not sign anyone in.

The browser obtains tokens with PKCE and posts them to the API. The API validates the signature against Entra's signing keys, then stores an httpOnly session cookie. The session ends at the token `exp` time and when the user signs out. Sign-out deletes that server session and clears the MSAL cache.

`FLEET_AUTH_DISABLED=1` skips API session checks for pytest only. The API ignores it when the variable is unset or set to any other value. Do not set it in production.

## Tests

```bash
cd backend && PYTHONPATH=".pydeps:." python3 -m pytest -q
cd frontend && npm test
```

Backend tests cover KPI reconciliation, duplicate prevention, one account with many systems, originator id collisions, zero versus missing, null measurements, unknown and not-applicable stages, filters, CSV, Snowflake connection failure, and mock mode. Frontend tests cover the population split, percent formatting, and the desktop/stacked breakpoint. Playwright is not installed; the breakpoint check is the responsive test.

## Mock versus live

`SNOWFLAKE_ENABLED` defaults to false. The UI is labeled mock. Settings can probe a connection. A failed probe leaves the API on the mock snapshot. Files in `backend/app/sql/` are marked unverified and are not executed, even if a connection succeeds.

Do not point this app at production Snowflake. Do not create Snowflake objects from this repo.
