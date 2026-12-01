# Architecture

Fleet Intelligence v0.1 is a local React app and a FastAPI process. The API classifies an in-memory snapshot. Nothing is written to Snowflake, Salesforce, or an OEM.

## Populations

Residential and commercial never share a denominator.

- Residential rows are financial-account systems for Sunnova, SunPower, GoodLeap, and PosiGen. One financial account can own more than one system.
- Commercial rows are FLEET `SITE_ID` sites, plus unmapped feeds that are kept in the catalog and left out of the site denominator.

The Overview shows both expected counts and fills the KPI row from the population you select. The two counts are not added.

## Adapters

Each book has its own adapter in `backend/app/adapters.py`. The adapter builds the expected population from `backend/app/catalog.py`, then left-joins only that book’s telemetry.

| Book | Population grain | Input evidence | Snowflake evidence | PDR | SPEAR |
| --- | --- | --- | --- | --- | --- |
| Sunnova | Asset under the financial account | `PRODUCTION_DAILY_SYS` or billing charge type `R` | Rolling fact on asset id | Same share objects as input | Applicable |
| SunPower | Account and site key | Nightvision ingest is UNKNOWN | `SP.PUBLIC.FACTPRODMETRICS_DAILY` | Not applicable | Applicable |
| GoodLeap | Finance account plus site | `PUBLIC_PRODUCTION_DATA` | GoodLeap branch only, `ASSET_ID` = `SITE_ID` | Not applicable on the daily path. Monthly fallback is UNKNOWN | Not applicable |
| PosiGen | Tape PID | PDR daily via `OEM_ID` = meter `SITE_ID` | Monthly fact keyed by PID | That same OEM join | Not applicable |
| Commercial | `SITE_ID` | Ingest log when a row exists, otherwise UNKNOWN | 15-minute fact. `TIMESTAMP_NATIVE` vs insert time | Not applicable | Not applicable |

`FACT_ASSET_SOLAR_TELEMETRY_DAILY` is not a join key. A decoy row whose `ASSET_ID` is shared by a Sunnova account name and a GoodLeap site id is present in the catalog and is not read. PosiGen’s daily-fact stage is `NOT_APPLICABLE`.

Joins that could collide (contract `4452190`, asset alias `A-10001`, an `SSM_ID` equal to a synthetic financial-account id) keep the originator or the population on the row. SPEAR is read only by the Sunnova and SunPower adapters.

## Classification

`backend/app/classify.py` assigns one measurement status and, separately, a pipeline-gap flag.

Measurement status uses the book’s measurement clock: `REPORTING`, `STALE`, `MISSING`, `ZERO_PRODUCTION`, `NULL_PRODUCTION`, `UNMAPPED`, `UNKNOWN`, or `NOT_APPLICABLE`. Ingestion time and the rolling `AS_OF_DATE` stand-in do not decide it.

A pipeline gap is a walk of `source_reported`, `in_pdr_share`, and `in_snowflake_fact` on that system. `NOT_APPLICABLE` is skipped. `UNKNOWN` breaks the chain so the app does not invent a drop across a stage it cannot see. An OEM map that is absent while a later stage is present is also a gap. A mapped system that never reported is `MISSING`, not a gap. SPEAR configured-but-not-simulating is not a telemetry gap.

KPIs count rows. They are not hardcoded, and pipeline gaps are not `expected - snowflake`. The Pipeline Gaps page shows that subtraction beside the stage-walk count and labels the subtraction as unused.

## API

- `GET /api/health` mock mode
- `GET /api/overview` both populations plus the active block
- `GET /api/systems` filter, search, sort, pagination
- `GET /api/systems/{id}` stage detail
- `GET /api/pipeline` stage-walk gaps and the unused subtraction
- `GET /api/export.csv`
- `GET/PUT /api/settings`, `POST /api/settings/reset`
- `POST /api/snowflake/probe`
- `GET /api/sources` catalog, checklist, open questions, SQL file banners
- `GET /api/auth/config` public sign-in settings, with no client secret and no local password hash
- `POST /api/auth/login` checks a local development email and password when `FLEET_AUTH_MODE` is `local`
- `POST /api/auth/session` validates the Entra SPA token when `FLEET_AUTH_MODE` is `entra` and sets an httpOnly session
- `GET /api/auth/me` profile from that session
- `POST /api/auth/logout` deletes the session

`FLEET_AUTH_MODE=local`, including when the variable is unset, is the local-development default. `FLEET_AUTH_MODE=entra` keeps Microsoft Entra ID and is the setting for a shared or production deployment. Neither mode uses Snowflake credentials as application login. Other `/api` routes return 401 without a valid session. `FLEET_AUTH_DISABLED` must be exactly `1` to skip those checks, and that switch is for pytest only. Setup is in the README.

## UI

Vite, React, TypeScript, Tailwind, shadcn-style `Button` (`class-variance-authority`, `clsx`, `tailwind-merge`, Radix slot), Lucide, Recharts, and TanStack Table. Desktop layout is a fixed sidebar at 1024px and wider. Below that the shell stacks and the nav scrolls horizontally (`layoutForWidth` in `frontend/src/lib/layout.ts`).

## Pre-live checklist

Do these before any live warehouse mode. None of them are done.

1. Object existence. Confirm every object in the data dictionary is actually deployed. Git names were not re-queried.
2. Columns. Confirm names and types. Do not run the SQL files until that review. `MAIN_DATA_SOURCE_MAPPING` columns and `DIM_SITE.STATUS` values are still unknown.
3. Read-only grants. `SELECT` on a snapshot or gold views only. No writes, no secret columns, no `SP.TEMP`. Do not reuse a broad analyst role.
4. Identity. Keep originator on residential keys. Reject joins on `ASSET_ID`, contract number, or `SSM_ID` without that discriminator. PosiGen stays on the OEM_ID join.
5. Population. A business owner still has to pick the expected status. The Settings page is provisional.
6. Performance. Interactive requests must not scan `FACT_ASSET_SOLAR_TELEMETRY_DAILY`, `BILLING_SUPER_TABLE`, or the FLEET 15-minute fact. Build a snapshot on an ELT warehouse first.
7. Coverage. Unknown and not-applicable stages stay visible. PosiGen stays out of the daily fact until a loader is confirmed.
8. Window semantics. Agree the per-book windows and the timezone of a production day. The on-screen default is 21 days and is labeled provisional. Commercial freshness in the warehouse is in minutes, not days.
