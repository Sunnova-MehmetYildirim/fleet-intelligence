# SunStrong Fleet Intelligence v0.1

Local IN-119 telemetry pipeline dashboard. Mock mode serves a deterministic synthetic snapshot. Live mode (`SNOWFLAKE_LIVE=true`) reads Snowflake with the portfolio adapters below. It does not call OEM APIs, write warehouse objects, or deploy anywhere.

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

`SNOWFLAKE_LIVE` defaults to unset. The UI is labeled Mock. With `SNOWFLAKE_LIVE=true` the API serves live Snowflake reads and does not mix `SYS-*` mock rows into those responses. Automatic refresh stays off unless `SNOWFLAKE_REFRESH_SECONDS` is set outside this app. Files in `backend/app/sql/` stay unverified and are not executed.

Live preset windows end on 2026-11-28 inclusive. Last 24 hours is disabled. A missing fact row is missing telemetry. It is not stored as a zero rate, not proof a device is offline, and not a pipeline gap by itself.

| Portfolio | Grain | Live status | Population | Upstream | Downstream |
| --- | --- | --- | --- | --- | --- |
| Sunnova | Installed Equipment - Monitor with a serial, parent In Service, financial account not deleted | Live | That monitor count. It does not change with the window. | `PRD_RPT.PDR.PRODUCTION_DAILY_SYS`, date-filtered, `interval_count > 0`, joined on meter serial | `CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING.actual_intervals_7day` only for 2026-11-22 through 2026-11-28, joined on the parent system asset id |
| SunPower | Site (`SITE_KEY`) | Partially integrated | `SP.PUBLIC.DIMSITE_ENERGY_CONTRACT_MDS` rows with a site key. Status values were not classified. | Not Available. Nightvision ingest is not a per-site Snowflake object. | `SP.PUBLIC.FACTPRODMETRICS_DAILY`, date-filtered, non-null kWh. Not `actual_intervals_7day`. |
| GoodLeap | Site (`SITE_ID`) | Partially integrated | `PUBLIC_SSM_GOODLEAP.PUBLIC_SYSTEM_DESIGN` | `PUBLIC_PRODUCTION_DATA`, date-filtered, non-null kWh | Not Available. The shared daily fact has no originator and is not used as identity. |
| PosiGen | Tape PID | Partially integrated | `PUBLIC_POSIGEN_DATA_TAPE` | `PRODUCTION_DAILY_SYS` via `OEM_ID` = `DATA_SOURCE_SITE_METER.SITE_ID`, date-filtered | Not Available. `DATAMART_COMMON.FACT_ASSET_PRODUCTION_MONTHLY` is not in this catalog. |
| Commercial | FLEET site | Not Available | Not queried | Not queried | Not queried. Database `FLEET` is not authorized for `SUNPOWER_ANALYST`. |

Residential datalogger totals are Sunnova only. SunPower sites, GoodLeap sites, and PosiGen PIDs are selected with the originator filter and are not added into that total. Commercial is a population, not an originator. OEM for Sunnova comes from `DATA_SOURCE` via `DATA_SOURCE_SITE_METER`. No meter row is "No live meter row", not an OEM. SunPower has no OEM column on the fact, so OEM is Not Available.

Other schemas the role can see (`PUBLIC_SSM_SUNNOVA`, `PUBLIC_SSM_AMPION`, `PUBLIC_SSM_SOLIGENT`, `POSIGEN_DATAWAREHOUSE`, `POSIGEN_SALESFORCE`, `POSIGEN_FLEET_MANAGEMENT`, and `DATAMART_COMMERCIAL_OM`) were not added. Distinct originator, portfolio, and OEM counts on those objects were not aggregated in this pass, and their telemetry joins were not validated. They are not shown as zero.

Do not create Snowflake objects from this repo.
