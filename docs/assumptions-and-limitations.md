# Assumptions and limitations

This MVP is a mock. Thresholds and eligibility in Settings are provisional. They are editable because the discovery notes do not settle them.

## Open questions

These are unresolved. The first five are called out by the source inventory.

1. Which status means a system is expected to report? Asset `In Service`, account `Open`, a placed-in-service date, and `DIM_SITE.STATUS` are different columns. `DIM_SITE.STATUS` values were not listed. The default here is asset `In Service` for residential systems, and the placeholder `Active` for commercial sites.
2. There is no live Snowflake session. Object existence, grants, row counts, share lag, and whether deployed tables match the git SHAs are unverified. The app does not pretend otherwise.
3. PosiGen is not a branch of `FACT_ASSET_SOLAR_TELEMETRY_DAILY`. The adapter uses the monthly model’s `OEM_ID` join to `DATA_SOURCE_SITE_METER.SITE_ID` and then `PRODUCTION_DAILY_SYS`. Whether a live PosiGen loader exists after the 2026-08 warehouse snapshot is unknown.
4. `FACT_ASSET_SOLAR_TELEMETRY_DAILY.ASSET_ID` is three different keys with no originator column: a SunPower site key, a GoodLeap site id, and a Sunnova financial-account name. The mock includes a shared alias and does not join on it.
5. `AS_OF_DATE` is not last production. On the PDR rolling model it can move when the system is silent. `DIM_FINANCIAL_ACCOUNT.AS_OF_DATE` is a collections date. GoodLeap file-name dates and load timestamps are also the wrong clock. The UI keeps a decoy date visible and classifies from the measurement date.

Also unresolved, and not invented here:

- What PDR 2.0 refers to. It was not found as a system. SolarEdge Monitoring API V2 is a loader in the existing PDR.
- Which production definition is official: billing charge type `R`, all charge types, or a Power BI view.
- Where residential OEM job status is stored. It is `UNKNOWN` in this app, not zero.
- PDR Postgres versus the Snowflake share. They cannot be separated with the objects that were named.
- Finance-type values beyond the documented `Lease` / `LEASE` casing. Extra types in the mock are marked unverified.
- Jira IN-119’s acceptance criteria, users, and SLA hours. No Rovo or Confluence requirements note was in the store or workspace.
- The reference image’s combined fleet total. It is not implemented.

## What the mock assumes

- The snapshot clock is 2026-11-27 16:00 America/Chicago. It does not move when you press refresh.
- Positive kWh inside the selected window is `REPORTING`. Zero is its own status. Null is its own status. A missing row is not zero. A negative read is `UNKNOWN` under the provisional positive-kWh rule, not zero.
- SunPower input telemetry stays `UNKNOWN` because Nightvision ingest is not a per-system Snowflake object in the inventory. SunPower reporting still uses `FACTPRODMETRICS_DAILY`, which is the Snowflake stage. Input and Snowflake are therefore not the same bar, and the chart says so.
- GoodLeap and PosiGen SPEAR flags are `NOT_APPLICABLE` even when the contract number equals a SunPower lease that is in SPEAR.
- PVS is registered and not collected. Solcast is weather. Both are outside the expected denominator, not zeros.
- A commercial ingest log with no row is `UNKNOWN`. `NO_DATA` is an observed absence.
- Daylight’s `c_prod` OR-rules, the `FLEET_ANALYTICS` status tables, and `IS_CURRENTLY_COMMUNICATING` are not reused as health.
- The monthly fund list, the Napoleon/Panther owner limit, and the SunPower asset-owner limit are not the fleet denominator unless you turn the matching setting on.
- Closed accounts with an `In Service` asset stay in the default denominator. Requiring `Open` is a setting because that question is open.
- One older PosiGen PID does not inherit the latest PID’s kWh.

## What this app will not do

- It will not scan full history, create Snowflake objects, or call OEM APIs.
- It will not put a production password in source.
- It will not treat a green task-monitor run as a site that reported.
- It will not show commercial SPEAR as 0%.
