"""Named objects from the IN-119 discovery notes.

This is a catalog of names, not a live Snowflake inventory. SQL in app/sql
is unverified and is not executed.
"""

from __future__ import annotations

SOURCES = [
    {
        "originator": "Sunnova",
        "population": "Residential accounts",
        "grain": "Level-1 asset under a financial account. One account can have several systems.",
        "identity": "FINANCIAL_ACCOUNT_SFDC_ID and V_ASSET.ID. Billing uses the legacy system id, not the asset id.",
        "stages": [
            {"stage": "Population", "object": "DATAMART_COMMON.DIM_FINANCIAL_ACCOUNT and PUBLIC_SSM_SALESFORCE.V_ASSET", "applicability": "Applicable", "state_in_mock": "Built first, then left-joined."},
            {"stage": "OEM map", "object": "PRD_RPT.PDR.DATA_SOURCE_SITE_METER and DATA_SOURCE.NAME", "applicability": "Applicable", "state_in_mock": "Present or absent per system. Name, not the raw integer."},
            {"stage": "Input / PDR share", "object": "PRD_RPT.PDR.PRODUCTION_DAILY_SYS or BILLING_SUPER_TABLE charge type R", "applicability": "Applicable", "state_in_mock": "Same evidence for input and in-PDR. OEM job status before the share is UNKNOWN."},
            {"stage": "Snowflake", "object": "PUBLIC_SSM_PDR.CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING on asset id", "applicability": "Applicable", "state_in_mock": "Not joined on the financial-account name."},
            {"stage": "Daily fact", "object": "FACT_ASSET_SOLAR_TELEMETRY_DAILY", "applicability": "Not used as identity", "state_in_mock": "UNKNOWN. ASSET_ID is the account name on the PDR branch."},
            {"stage": "SPEAR", "object": "SP.PUBLIC.DIMSPEAR_PVCONFIG_RESIDENTIAL and FACTSIMULATEDENERGY", "applicability": "Applicable", "state_in_mock": "Separate from the telemetry funnel."},
        ],
    },
    {
        "originator": "SunPower",
        "population": "Residential accounts",
        "grain": "Financial account and site key. One account can have more than one root asset.",
        "identity": "CONTRACT_NUMBER to site key. SPEAR uses LEASE_NUMBER with the originator.",
        "stages": [
            {"stage": "Population", "object": "DIM_FINANCIAL_ACCOUNT and V_ASSET. EDP rolling also uses V_LOCATION.SITE_KEY_C.", "applicability": "Applicable", "state_in_mock": "Owner filter is optional and off by default."},
            {"stage": "OEM map", "object": "Site key. No OEM column on FACTPRODMETRICS_DAILY in the files reviewed.", "applicability": "Site key applicable. OEM name unknown.", "state_in_mock": "Mapped systems display Unspecified, not a fake OEM."},
            {"stage": "Input", "object": "Nightvision / EDP before Snowflake", "applicability": "Not observable here", "state_in_mock": "UNKNOWN. Not counted as zero."},
            {"stage": "PDR share", "object": "PRD_RPT.PDR", "applicability": "Not applicable", "state_in_mock": "NOT_APPLICABLE."},
            {"stage": "Snowflake", "object": "SP.PUBLIC.FACTPRODMETRICS_DAILY", "applicability": "Applicable", "state_in_mock": "Measurement clock is DATE, not a load timestamp."},
            {"stage": "SPEAR", "object": "DIMSPEAR_PVCONFIG_RESIDENTIAL and FACTSIMULATEDENERGY", "applicability": "Applicable", "state_in_mock": "Separate panel."},
        ],
    },
    {
        "originator": "GoodLeap",
        "population": "Residential accounts",
        "grain": "FINANCE_ACCOUNT_ID plus SITE_ID. One account, many sites.",
        "identity": "Contract number is not a SPEAR key for this book.",
        "stages": [
            {"stage": "Population", "object": "DIM_FINANCIAL_ACCOUNT and V_ASSET", "applicability": "Applicable", "state_in_mock": "In Service asset rule, provisional."},
            {"stage": "OEM map", "object": "PUBLIC_SYSTEM_DESIGN.MANUFACTURER or PUBLIC_PRODUCTION_DATA.MANUFACTURER_NAME", "applicability": "Applicable", "state_in_mock": "File manufacturer wins when the file exists."},
            {"stage": "Input", "object": "PUBLIC_SSM_GOODLEAP.PUBLIC_PRODUCTION_DATA", "applicability": "Applicable", "state_in_mock": "ENERGY_PRODUCED_KWH may be null. Load timestamp is not production day."},
            {"stage": "PDR share", "object": "Monthly fallback only", "applicability": "Not applicable on the daily path", "state_in_mock": "NOT_APPLICABLE. Monthly fallback is UNKNOWN because no column records the source."},
            {"stage": "Snowflake", "object": "GoodLeap branch of FACT_ASSET_SOLAR_TELEMETRY_DAILY where ASSET_ID = SITE_ID", "applicability": "Applicable", "state_in_mock": "Joined only inside this adapter. Duplicate site-days are not summed."},
            {"stage": "SPEAR", "object": "DIMSPEAR_PVCONFIG_RESIDENTIAL", "applicability": "Not applicable", "state_in_mock": "NOT_APPLICABLE even when the contract number collides."},
        ],
    },
    {
        "originator": "PosiGen",
        "population": "Residential accounts",
        "grain": "Tape PID. The OEM crosswalk keeps the latest PID per OEM_ID.",
        "identity": "PID and OEM_ID. Not FACT_ASSET_SOLAR_TELEMETRY_DAILY.ASSET_ID.",
        "stages": [
            {"stage": "Population", "object": "PUBLIC_POSIGEN_DATA_TAPE joined to the financial account", "applicability": "Applicable", "state_in_mock": "Placed-in-service date required by default, matching the monthly model. Provisional."},
            {"stage": "OEM map", "object": "PUBLIC_POSIGEN_PID_OEMID", "applicability": "Applicable", "state_in_mock": "Older PID for the same OEM_ID does not inherit kWh."},
            {"stage": "Input / PDR", "object": "PRODUCTION_DAILY_SYS via DATA_SOURCE_SITE_METER.SITE_ID = OEM_ID", "applicability": "Applicable", "state_in_mock": "This is the documented monthly join. The daily fact is not used."},
            {"stage": "Daily fact", "object": "FACT_ASSET_SOLAR_TELEMETRY_DAILY", "applicability": "Not applicable", "state_in_mock": "NOT_APPLICABLE. PosiGen is not a branch of that model."},
            {"stage": "Snowflake", "object": "FACT_ASSET_PRODUCTION_MONTHLY", "applicability": "Applicable", "state_in_mock": "Keyed by PID on this adapter."},
            {"stage": "SPEAR", "object": "DIMSPEAR_PVCONFIG_RESIDENTIAL", "applicability": "Not applicable", "state_in_mock": "NOT_APPLICABLE."},
        ],
    },
    {
        "originator": "Commercial FLEET",
        "population": "Commercial sites",
        "grain": "FLEET SITE_ID. Not a financial account.",
        "identity": "SITE_ID and SSM_ID. Neither is joined to FINANCIAL_ACCOUNT_SFDC_ID.",
        "stages": [
            {"stage": "Population", "object": "FLEET.PUBLIC_COMMERCIAL_TELEMETRY.DIM_SITE", "applicability": "Applicable", "state_in_mock": "STATUS values are unverified. Active is a provisional placeholder."},
            {"stage": "OEM map", "object": "DIM_SITE_DATASOURCE", "applicability": "Applicable", "state_in_mock": "Datasource code is the OEM label."},
            {"stage": "Input", "object": "REPORT_DATASOURCE_INGEST_RUN", "applicability": "Applicable when a log row exists", "state_in_mock": "No log row is UNKNOWN, not absent. NO_DATA is absent."},
            {"stage": "PDR share", "object": "PRD_RPT.PDR", "applicability": "Not applicable", "state_in_mock": "NOT_APPLICABLE."},
            {"stage": "Snowflake", "object": "FACT_SITE_TELEMETRY_15MIN", "applicability": "Applicable", "state_in_mock": "TIMESTAMP_NATIVE is the measurement. INSERT time is ingestion."},
            {"stage": "PVS", "object": "DIM_DATASOURCE PVS, no RAW_PVS", "applicability": "Not applicable", "state_in_mock": "Registered, not collected. Not a zero."},
            {"stage": "SPEAR", "object": "Residential SPEAR", "applicability": "Not applicable", "state_in_mock": "NOT_APPLICABLE."},
        ],
    },
]

CHECKLIST = [
    {
        "item": "Object existence",
        "status": "Partial",
        "detail": "2026-11-30 metadata pass. Sunnova Salesforce views, PDR daily and meter tables, SP fact and contract dim, GoodLeap design and production, and PosiGen tape and OEM crosswalk are visible. FACT_ASSET_PRODUCTION_MONTHLY was not found. Database FLEET is not authorized. Distinct originator and portfolio counts were not aggregated.",
    },
    {
        "item": "Columns",
        "status": "Not done",
        "detail": "Confirm column names and types before any query runs. This app does not invent columns that were not named in the discovery notes. MAIN_DATA_SOURCE_MAPPING columns and DIM_SITE.STATUS values are still unknown.",
    },
    {
        "item": "Read-only grants",
        "status": "Not done",
        "detail": "The future app role needs SELECT on a snapshot or gold views only. No INSERT or UPDATE. No ingest secret columns. No SP.TEMP. SUNPOWER_ANALYST is broader than this dashboard should use.",
    },
    {
        "item": "Identity",
        "status": "Rule implemented, not confirmed on every book",
        "detail": "Keep originator on every residential key. Do not join ASSET_ID, contract number, or SSM_ID across books. PosiGen uses OEM_ID, not the daily fact.",
    },
    {
        "item": "Population",
        "status": "Unresolved",
        "detail": "Which status means expected is still open: asset In Service, account Open, placed-in-service date, or DIM_SITE.STATUS. The default here is provisional and editable in Settings.",
    },
    {
        "item": "Performance",
        "status": "App does not scan facts",
        "detail": "Do not run interactive queries against FACT_ASSET_SOLAR_TELEMETRY_DAILY, BILLING_SUPER_TABLE, or the FLEET 15-minute fact. A future live mode needs a pre-aggregated snapshot on an ELT warehouse.",
    },
    {
        "item": "Coverage",
        "status": "Unknown stays visible",
        "detail": "Unknown and not-applicable stages stay visible. They are not stored as zero. PosiGen stays out of the daily fact until a loader is confirmed.",
    },
    {
        "item": "Window semantics",
        "status": "Unresolved",
        "detail": "Book windows differ: Sunnova 21-day kWh, SunPower and GoodLeap file 90 days, SPEAR simulation 30 days, FLEET freshness in minutes. The dashboard default filter is 21 days and is labeled provisional. Time zone of a production day is not one clock.",
    },
]

OPEN_QUESTIONS = [
    "Which status is the expected population: asset In Service, account Open, placed-in-service date, or a DIM_SITE status whose values were not listed?",
    "A 2026-11-30 Snowflake metadata pass confirmed the live objects named in the README. Distinct originator, portfolio, and OEM value counts were not aggregated. Database FLEET is not authorized.",
    "PosiGen is not a branch of FACT_ASSET_SOLAR_TELEMETRY_DAILY. The monthly path joins OEM_ID to the PDR meter. Whether a live PosiGen loader exists after the 2026-08 snapshot is unknown.",
    "FACT_ASSET_SOLAR_TELEMETRY_DAILY.ASSET_ID collides across books: SunPower site key, GoodLeap site id, and Sunnova financial-account name. The published fact has no originator column.",
    "AS_OF_DATE on the PDR rolling model is not last production. It can advance on estimates, adjustments, and silent systems. DIM_FINANCIAL_ACCOUNT.AS_OF_DATE is a collections date. GoodLeap file-name dates and load timestamps are also the wrong clock.",
    "PDR 2.0 was not found as a system. SolarEdge Monitoring API V2 is a loader inside the existing PDR.",
    "Which production definition is official: billing charge type R, all charge types, or the Power BI view?",
    "Residential OEM job status before the PDR share was not found in Snowflake.",
    "The Jira story and any Rovo or Confluence requirements note were not in the project store or this workspace.",
]
