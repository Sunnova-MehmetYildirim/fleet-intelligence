"""Originator adapters.

Each book builds its own expected population and left-joins only that book's
telemetry. Joins always carry the originator. FACT_ASSET_SOLAR_TELEMETRY_DAILY
is not a shared identity. PosiGen uses the OEM_ID to PDR meter join.
"""

from __future__ import annotations

from datetime import date

from app import catalog
from app.models import StageObs, StageState

P = StageState.PRESENT
A = StageState.ABSENT
U = StageState.UNKNOWN
N = StageState.NOT_APPLICABLE

NA_SPEAR = "SPEAR config is limited to Sunnova and SunPower. A contract-number join collides with other books."
NA_PDR = "This book does not read PRD_RPT.PDR on the telemetry path used here."
NA_BILLING = "Billing charge type R is a Sunnova metered definition."
DAILY_FACT = "DATAMART_COMMON.FACT_ASSET_SOLAR_TELEMETRY_DAILY"


def _d(iso: str | None) -> date | None:
    return date.fromisoformat(iso) if iso else None


def _notes(row: dict) -> tuple[str, ...]:
    raw = row.get("notes") or ()
    if isinstance(raw, str):
        return (raw,)
    return tuple(raw)


def _base(**kwargs) -> dict:
    kwargs.setdefault("population", "residential")
    kwargs.setdefault("record_kind", "system")
    kwargs.setdefault("financial_account_id", None)
    kwargs.setdefault("sfdc_financial_account_id", None)
    kwargs.setdefault("contract_number", None)
    kwargs.setdefault("asset_id", None)
    kwargs.setdefault("account_name", None)
    kwargs.setdefault("site_id", None)
    kwargs.setdefault("site_key", None)
    kwargs.setdefault("pid", None)
    kwargs.setdefault("oem_id", None)
    kwargs.setdefault("is_latest_pid", True)
    kwargs.setdefault("meter_serial", None)
    kwargs.setdefault("data_source_id", None)
    kwargs.setdefault("legacy_system_id", None)
    kwargs.setdefault("ssm_id", None)
    kwargs.setdefault("vendor_site_id", None)
    kwargs.setdefault("oem_name", None)
    kwargs.setdefault("oem_verified", False)
    kwargs.setdefault("finance_type", None)
    kwargs.setdefault("finance_type_verified", False)
    kwargs.setdefault("fund", None)
    kwargs.setdefault("fund_verified", False)
    kwargs.setdefault("asset_status", None)
    kwargs.setdefault("account_status", None)
    kwargs.setdefault("commercial_status", None)
    kwargs.setdefault("commercial_status_verified", False)
    kwargs.setdefault("asset_owner", None)
    kwargs.setdefault("placed_in_service", True)
    kwargs.setdefault("product_type", "standard")
    kwargs.setdefault("current_owner", None)
    kwargs.setdefault("design_manufacturer", None)
    kwargs.setdefault("force_not_applicable", False)
    kwargs.setdefault("not_applicable_reason", None)
    kwargs.setdefault("measurement_value", None)
    kwargs.setdefault("measurement_evidence", "")
    kwargs.setdefault("last_measurement_on", None)
    kwargs.setdefault("last_ingested_on", None)
    kwargs.setdefault("decoy_as_of_date", None)
    kwargs.setdefault("estimate_only", False)
    kwargs.setdefault("extra_stages", ())
    kwargs.setdefault("notes", ())
    return kwargs


def _spear(originator: str | None, contract: str | None) -> tuple[StageObs, StageObs]:
    """Only Sunnova and SunPower may read the SPEAR lease table."""
    if originator not in ("Sunnova", "SunPower"):
        evidence = NA_SPEAR
        return StageObs(state=N, evidence=evidence), StageObs(state=N, evidence=evidence)
    if not contract or contract not in catalog.SPEAR_CONFIG_LEASES:
        missing = "No active SP.PUBLIC.DIMSPEAR_PVCONFIG_RESIDENTIAL row for this originator and lease number."
        return StageObs(state=A, evidence=missing), StageObs(state=A, evidence=missing)
    configured = StageObs(
        state=P,
        evidence="SP.PUBLIC.DIMSPEAR_PVCONFIG_RESIDENTIAL.LEASE_NUMBER matched with originator Sunnova or SunPower.",
    )
    if contract in catalog.SPEAR_CONFIGURED_NOT_SIMULATING:
        simulating = StageObs(
            state=A,
            evidence="No SP.PUBLIC.FACTSIMULATEDENERGY row for this config SITE_KEY inside the provisional 30-day window.",
        )
    else:
        simulating = StageObs(
            state=P,
            evidence="SP.PUBLIC.FACTSIMULATEDENERGY row present for the config SITE_KEY.",
        )
    return configured, simulating


def _index_daily(rows: list[dict]) -> dict[tuple, dict]:
    found: dict[tuple, dict] = {}
    for row in rows:
        key = (row["data_source_id"], row["meter_serial"], row["production_date"])
        if key in found and found[key]["value"] != row["value"]:
            raise RuntimeError(f"conflicting PRODUCTION_DAILY_SYS row {key}")
        found[key] = row
    # one latest day per meter
    latest: dict[tuple, dict] = {}
    for row in found.values():
        key = (row["data_source_id"], row["meter_serial"])
        current = latest.get(key)
        if current is None or row["production_date"] > current["production_date"]:
            latest[key] = row
    return latest


def _sunnova_share(row: dict, daily_latest: dict, billing_r: dict, billing_e: dict) -> dict:
    if row.get("share_observation") == "unknown":
        return {
            "state": U,
            "value": None,
            "measured": None,
            "ingested": None,
            "evidence": "PRD_RPT.PDR share was not observable for this synthetic system. Unknown is not treated as absent.",
            "billing_r": U,
            "estimate_only": False,
        }
    serial_key = (row.get("data_source_id"), row.get("meter_serial"))
    daily = daily_latest.get(serial_key) if row.get("meter_serial") else None
    billed = billing_r.get(row.get("legacy_system_id"))
    estimate = billing_e.get(row.get("legacy_system_id"))
    if daily is not None:
        return {
            "state": P,
            "value": daily["value"],
            "measured": _d(daily["production_date"]),
            "ingested": _d(daily["updated"]),
            "evidence": "PRD_RPT.PDR.PRODUCTION_DAILY_SYS joined on (DATA_SOURCE_ID, METER_SERIAL_NUMBER). VALUE is not nullable.",
            "billing_r": P if billed else A,
            "estimate_only": False,
        }
    if billed is not None:
        return {
            "state": P,
            "value": billed["value"],
            "measured": _d(billed["production_date"]),
            "ingested": _d(billed["updated"]),
            "evidence": "PRD_RPT.PDR.BILLING_SUPER_TABLE charge type R. VALUE is nullable, so a row can be present with a null measurement.",
            "billing_r": P,
            "estimate_only": False,
        }
    return {
        "state": A,
        "value": None,
        "measured": None,
        "ingested": None,
        "evidence": "No PRODUCTION_DAILY_SYS row and no billing charge type R for this meter.",
        "billing_r": A,
        "estimate_only": estimate is not None,
    }


def sunnova_drafts() -> list[dict]:
    daily_latest = _index_daily(catalog.SUNNOVA_DAILY_ROWS)
    billing_r = {}
    billing_e = {}
    for row in catalog.SUNNOVA_BILLING_ROWS:
        bucket = billing_r if row["charge_type"] == "R" else billing_e
        current = bucket.get(row["legacy_system_id"])
        if current is None or row["production_date"] > current["production_date"]:
            bucket[row["legacy_system_id"]] = row
    rolling = {row["asset_id"]: row for row in catalog.SUNNOVA_ROLLING_ROWS}
    drafts = []
    for row in catalog.SUNNOVA_SYSTEMS:
        mapped = row.get("oem_name") and row.get("meter_serial") and row.get("data_source_id")
        oem_state = P if mapped else A
        oem_evidence = (
            "PRD_RPT.PDR.DATA_SOURCE_SITE_METER plus DATA_SOURCE.NAME. The integer is not the label."
            if mapped
            else "No installed monitor on DATA_SOURCE_SITE_METER for this asset."
        )
        share = _sunnova_share(row, daily_latest, billing_r, billing_e)
        fact = rolling.get(row["asset_id"])
        snow_state = P if fact else A
        snow_evidence = (
            "PUBLIC_SSM_PDR.CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING joined on asset id (ASSET_SFDC_ID), not on the financial-account name."
            if fact
            else "No rolling fact row for this Salesforce asset id."
        )
        spear_c, spear_s = _spear("Sunnova", row["contract_number"])
        billing_state = StageState(share["billing_r"]) if not isinstance(share["billing_r"], StageState) else share["billing_r"]
        drafts.append(_base(
            originator="Sunnova",
            system_id=row["system_id"],
            financial_account_id=row["financial_account_id"],
            sfdc_financial_account_id=row["sfdc_financial_account_id"],
            contract_number=row["contract_number"],
            asset_id=row["asset_id"],
            account_name=row["account_name"],
            oem_name=row.get("oem_name"),
            oem_verified=row.get("oem_verified", False),
            finance_type=row["finance_type"],
            finance_type_verified=row["finance_type_verified"],
            fund=row["fund"],
            fund_verified=row["fund_verified"],
            asset_status=row["asset_status"],
            account_status=row["account_status"],
            asset_owner=row["asset_owner"],
            meter_serial=row.get("meter_serial"),
            data_source_id=row.get("data_source_id"),
            legacy_system_id=row.get("legacy_system_id"),
            oem_mapped=StageObs(state=oem_state, evidence=oem_evidence),
            source_reported=StageObs(state=share["state"], evidence=share["evidence"]),
            in_pdr_share=StageObs(state=share["state"], evidence=share["evidence"] + " The share is the input this app can see. OEM job status before the share is a separate unknown."),
            in_snowflake_fact=StageObs(state=snow_state, evidence=snow_evidence),
            spear_configured=spear_c,
            spear_simulating=spear_s,
            billing_r=StageObs(
                state=billing_state,
                evidence="PRD_RPT.PDR.BILLING_SUPER_TABLE CHARGE_TYPE = 'R'. Charge type E does not count.",
            ),
            measurement_state=share["state"],
            measurement_value=share["value"],
            measurement_evidence=share["evidence"],
            last_measurement_on=share["measured"],
            last_ingested_on=share["ingested"],
            decoy_as_of_date=_d(fact["decoy_as_of_date"]) if fact else None,
            estimate_only=share["estimate_only"],
            extra_stages=(
                ("oem_job", StageObs(state=U, evidence="Residential OEM loader status is not a Snowflake table in the files reviewed.")),
                ("daily_telemetry_fact", StageObs(
                    state=U,
                    evidence=DAILY_FACT + " PDR branch stores the financial-account name in ASSET_ID. This adapter does not join it.",
                )),
            ),
            notes=_notes(row),
        ))
    return drafts


def sunpower_drafts() -> list[dict]:
    facts = {row["system_id"]: row for row in catalog.SUNPOWER_FACT_ROWS}
    drafts = []
    for row in catalog.SUNPOWER_SYSTEMS:
        mapped = bool(row.get("site_key"))
        fact = facts.get(row["system_id"])
        if fact and not fact.get("orphan") and fact.get("site_key") != row.get("site_key"):
            raise RuntimeError("SunPower fact site key does not match the system")
        if mapped:
            oem = StageObs(state=P, evidence="Site key present (V_LOCATION.SITE_KEY_C / contract map). FACTPRODMETRICS_DAILY has no OEM name in the files reviewed.")
        else:
            oem = StageObs(state=A, evidence="No site key on this SunPower system.")
        if fact:
            snow = StageObs(state=P, evidence="SP.PUBLIC.FACTPRODMETRICS_DAILY keyed by SITE_KEY on this SunPower adapter, not by ASSET_ID.")
            measurement_state = P
            value = fact["kwh"]
            measured = _d(fact["production_date"])
            ingested = _d(fact["ingested"])
            measurement_evidence = snow.evidence
        else:
            snow = StageObs(state=A, evidence="No SP.PUBLIC.FACTPRODMETRICS_DAILY row for this site key.")
            measurement_state = A
            value = None
            measured = None
            ingested = None
            measurement_evidence = snow.evidence
        spear_c, spear_s = _spear("SunPower", row["contract_number"])
        drafts.append(_base(
            originator="SunPower",
            system_id=row["system_id"],
            financial_account_id=row["financial_account_id"],
            sfdc_financial_account_id=row["sfdc_financial_account_id"],
            contract_number=row["contract_number"],
            asset_id=row["asset_id"],
            account_name=row["account_name"],
            site_key=row.get("site_key"),
            finance_type=row["finance_type"],
            finance_type_verified=row["finance_type_verified"],
            fund=row["fund"],
            fund_verified=row["fund_verified"],
            asset_status=row["asset_status"],
            account_status=row["account_status"],
            asset_owner=row["asset_owner"],
            oem_name=row.get("oem_name"),
            oem_verified=bool(row.get("oem_verified")),
            oem_mapped=oem,
            source_reported=StageObs(
                state=U,
                evidence="Nightvision / EDP ingest before Snowflake is not a per-system object in the inventory. Unknown is not counted as zero input.",
            ),
            in_pdr_share=StageObs(state=N, evidence="SunPower does not read PRD_RPT.PDR."),
            in_snowflake_fact=snow,
            spear_configured=spear_c,
            spear_simulating=spear_s,
            billing_r=StageObs(state=N, evidence=NA_BILLING),
            measurement_state=measurement_state,
            measurement_value=value,
            measurement_evidence=measurement_evidence,
            last_measurement_on=measured,
            last_ingested_on=ingested,
            extra_stages=(
                ("daily_telemetry_fact", StageObs(
                    state=U,
                    evidence="The published daily fact unions SunPower SITE_KEY into ASSET_ID with no originator. This adapter reads SP.PUBLIC.FACTPRODMETRICS_DAILY instead.",
                )),
            ),
            notes=_notes(row),
        ))
    return drafts


def _dedupe_site_day(rows: list[dict]) -> dict[str, dict]:
    latest: dict[str, dict] = {}
    seen_exact: set[tuple] = set()
    for row in rows:
        exact = (row["site_id"], row["production_date"], row["kwh"])
        key = row["site_id"]
        if exact in seen_exact:
            continue
        current = latest.get(key)
        if current and current["production_date"] == row["production_date"] and current["kwh"] != row["kwh"]:
            raise RuntimeError(f"conflicting GoodLeap rows for {key}")
        seen_exact.add(exact)
        if current is None or row["production_date"] > current["production_date"]:
            latest[key] = row
    return latest


def goodleap_drafts() -> list[dict]:
    files = _dedupe_site_day(catalog.GOODLEAP_FILE_ROWS)
    snow = _dedupe_site_day(catalog.GOODLEAP_SNOWFLAKE_ROWS)
    # Identical duplicate copies are in the raw list. Confirm they were not summed.
    raw_001 = [r for r in catalog.GOODLEAP_SNOWFLAKE_ROWS if r["site_id"] == "GL-SITE-001"]
    if len(raw_001) != 2:
        raise RuntimeError("expected a duplicate GoodLeap fact copy to dedupe")
    drafts = []
    for row in catalog.GOODLEAP_SYSTEMS:
        file_row = files.get(row["site_id"])
        design = row.get("design_manufacturer")
        if file_row and file_row.get("manufacturer"):
            oem_name = file_row["manufacturer"]
            oem_verified = True
            oem = StageObs(state=P, evidence="PUBLIC_SSM_GOODLEAP.PUBLIC_PRODUCTION_DATA.MANUFACTURER_NAME on the file row.")
        elif design:
            oem_name = design
            oem_verified = True
            oem = StageObs(state=P, evidence="PUBLIC_SSM_GOODLEAP.PUBLIC_SYSTEM_DESIGN.MANUFACTURER. No file row.")
        else:
            oem_name = None
            oem_verified = False
            oem = StageObs(state=A, evidence="No design manufacturer and no file manufacturer.")
        if file_row:
            source = StageObs(state=P, evidence="PUBLIC_SSM_GOODLEAP.PUBLIC_PRODUCTION_DATA. ENERGY_PRODUCED_KWH may be null.")
            measurement_state = P
            value = file_row["kwh"]
            measured = _d(file_row["production_date"])
            ingested = _d(file_row["ingested"])
        else:
            source = StageObs(state=A, evidence="No PUBLIC_PRODUCTION_DATA row for this FINANCE_ACCOUNT_ID and SITE_ID.")
            measurement_state = A
            value = None
            measured = None
            ingested = None
        fact = snow.get(row["site_id"])
        if fact:
            snow_obs = StageObs(
                state=P,
                evidence="GoodLeap branch only: FACT_ASSET_SOLAR_TELEMETRY_DAILY.ASSET_ID = SITE_ID, with originator GoodLeap kept on the row. Duplicate site-day copies are not summed.",
            )
        else:
            snow_obs = StageObs(state=A, evidence="No GoodLeap daily-fact row for this SITE_ID.")
        spear_c, spear_s = _spear("GoodLeap", row["contract_number"])
        drafts.append(_base(
            originator="GoodLeap",
            system_id=row["system_id"],
            financial_account_id=row["financial_account_id"],
            sfdc_financial_account_id=row["sfdc_financial_account_id"],
            contract_number=row["contract_number"],
            asset_id=row["asset_id"],
            site_id=row["site_id"],
            oem_name=oem_name,
            oem_verified=oem_verified,
            finance_type=row["finance_type"],
            finance_type_verified=row["finance_type_verified"],
            fund=row["fund"],
            fund_verified=row["fund_verified"],
            asset_status=row["asset_status"],
            account_status=row["account_status"],
            asset_owner=row["asset_owner"],
            design_manufacturer=design,
            current_owner=row.get("current_owner"),
            oem_mapped=oem,
            source_reported=source,
            in_pdr_share=StageObs(
                state=N,
                evidence="The daily GoodLeap path does not use the PDR fallback. Monthly fallback has no source column.",
            ),
            in_snowflake_fact=snow_obs,
            spear_configured=spear_c,
            spear_simulating=spear_s,
            billing_r=StageObs(state=N, evidence=NA_BILLING),
            measurement_state=measurement_state,
            measurement_value=value,
            measurement_evidence=source.evidence,
            last_measurement_on=measured,
            last_ingested_on=ingested,
            extra_stages=(
                ("monthly_pdr_fallback", StageObs(
                    state=U,
                    evidence="Monthly GoodLeap kWh can fall back to PDR when the file has no non-negative kWh. No column says which source was used. Unknown, not zero.",
                )),
            ),
            notes=_notes(row),
        ))
    return drafts


def posigen_drafts() -> list[dict]:
    latest = {}
    manufacturers = {}
    for row in catalog.POSIGEN_OEM_CROSSWALK:
        manufacturers[(row["pid"], row["oem_id"])] = row["manufacturer"]
        if row["is_latest"]:
            if row["oem_id"] in latest:
                raise RuntimeError(f"two latest PIDs for {row['oem_id']}")
            latest[row["oem_id"]] = row["pid"]
    daily = _index_daily(catalog.POSIGEN_DAILY_ROWS)
    drafts = []
    for row in catalog.POSIGEN_SYSTEMS:
        oem_id = row.get("oem_id")
        is_latest = bool(oem_id) and latest.get(oem_id) == row["pid"]
        manufacturer = manufacturers.get((row["pid"], oem_id)) if oem_id else None
        meter = catalog.POSIGEN_METERS.get(oem_id) if is_latest else None
        daily_row = None
        if meter:
            daily_row = daily.get((meter["data_source_id"], meter["meter_serial"]))
        if not oem_id or not is_latest:
            oem = StageObs(
                state=A,
                evidence=(
                    "PUBLIC_SSM_POSIGEN.PUBLIC_POSIGEN_PID_OEMID keeps the latest PID per OEM_ID. "
                    "This PID is not the latest, or the tape has no OEM_ID. Telemetry is not copied from the other PID."
                ),
            )
            source_state = A
            source_evidence = "No current OEM_ID, so PRODUCTION_DAILY_SYS is not joined."
            value = None
            measured = None
            ingested = None
        elif daily_row is None:
            oem = StageObs(
                state=P,
                evidence="OEM_ID matched PUBLIC_POSIGEN_PID_OEMID. DATA_SOURCE_SITE_METER.SITE_ID = OEM_ID.",
            )
            source_state = A
            source_evidence = "OEM_ID matched a meter crosswalk but PRODUCTION_DAILY_SYS has no row for that meter."
            value = None
            measured = None
            ingested = None
        else:
            oem = StageObs(state=P, evidence="OEM_ID matched. Daily production joined on the meter's DATA_SOURCE_ID and serial, not on asset name.")
            source_state = P
            source_evidence = "PRD_RPT.PDR.PRODUCTION_DAILY_SYS via DATA_SOURCE_SITE_METER.SITE_ID = OEM_ID. Not FACT_ASSET_SOLAR_TELEMETRY_DAILY."
            value = daily_row["value"]
            measured = _d(daily_row["production_date"])
            ingested = _d(daily_row["updated"])
        monthly = row["pid"] in catalog.POSIGEN_MONTHLY_PIDS and is_latest
        if not is_latest:
            snow = StageObs(state=A, evidence="Older PID is not given the latest PID's monthly row.")
        elif monthly:
            snow = StageObs(state=P, evidence="DATAMART_COMMON.FACT_ASSET_PRODUCTION_MONTHLY keyed by PID on the PosiGen adapter.")
        else:
            snow = StageObs(state=A, evidence="No monthly fact row for this PID.")
        spear_c, spear_s = _spear("PosiGen", row["contract_number"])
        drafts.append(_base(
            originator="PosiGen",
            system_id=row["system_id"],
            financial_account_id=row["financial_account_id"],
            sfdc_financial_account_id=row["sfdc_financial_account_id"],
            contract_number=row["contract_number"],
            asset_id=row["asset_id"],
            pid=row["pid"],
            oem_id=oem_id,
            is_latest_pid=is_latest,
            meter_serial=(meter or {}).get("meter_serial"),
            data_source_id=(meter or {}).get("data_source_id"),
            oem_name=manufacturer if is_latest else None,
            oem_verified=bool(manufacturer and is_latest),
            finance_type=row["finance_type"],
            finance_type_verified=row["finance_type_verified"],
            fund=row["fund"],
            fund_verified=row["fund_verified"],
            asset_status=row["asset_status"],
            account_status=row["account_status"],
            asset_owner=row["asset_owner"],
            placed_in_service=row["placed_in_service"],
            product_type=row["product_type"],
            oem_mapped=oem,
            source_reported=StageObs(state=source_state, evidence=source_evidence),
            in_pdr_share=StageObs(state=source_state, evidence=source_evidence),
            in_snowflake_fact=snow,
            spear_configured=spear_c,
            spear_simulating=spear_s,
            billing_r=StageObs(state=N, evidence=NA_BILLING + " PosiGen metered kWh in the monthly model is the PDR daily join, not a billing R flag in this app."),
            measurement_state=source_state,
            measurement_value=value,
            measurement_evidence=source_evidence,
            last_measurement_on=measured,
            last_ingested_on=ingested,
            extra_stages=(
                ("daily_telemetry_fact", StageObs(
                    state=N,
                    evidence="PosiGen is not a branch of FACT_ASSET_SOLAR_TELEMETRY_DAILY. A name match against that fact is not a PosiGen loader.",
                )),
            ),
            notes=_notes(row),
        ))
    return drafts


def _commercial_na(row: dict, reason: str) -> dict:
    na = StageObs(state=N, evidence=reason)
    return _base(
        population="commercial",
        originator=None,
        system_id=row["system_id"],
        record_kind=row.get("kind", "site"),
        site_id=row.get("site_id"),
        ssm_id=row.get("ssm_id"),
        oem_name=row.get("datasource"),
        oem_verified=True,
        fund=row.get("fund"),
        fund_verified=row.get("fund_verified", False),
        commercial_status=row.get("commercial_status"),
        commercial_status_verified=False,
        asset_owner=row.get("owner"),
        force_not_applicable=True,
        not_applicable_reason=reason,
        oem_mapped=StageObs(state=P if row.get("datasource") else A, evidence="DIM_SITE_DATASOURCE / DIM_DATASOURCE registration."),
        source_reported=na,
        in_pdr_share=na,
        in_snowflake_fact=na,
        spear_configured=na,
        spear_simulating=na,
        billing_r=na,
        measurement_state=N,
        measurement_evidence=reason,
        extra_stages=(
            ("daily_telemetry_fact", StageObs(state=N, evidence="Commercial telemetry is FLEET gold, not the residential daily fact.")),
        ),
        notes=_notes(row),
    )


def commercial_drafts() -> list[dict]:
    intervals = {row["site_id"]: row for row in catalog.COMMERCIAL_INTERVALS}
    drafts = []
    for row in catalog.COMMERCIAL_SITES:
        kind = row.get("kind")
        if kind == "pvs":
            drafts.append(_commercial_na(
                row,
                "Datasource PVS is registered with ingest off and no RAW_PVS schema in the migration that was read. Not a zero-production site.",
            ))
            continue
        if kind == "weather":
            drafts.append(_commercial_na(
                row,
                "Solcast is a weather datasource. STANDARD_SIGNAL values for energy were not enumerated, so production telemetry is not applicable.",
            ))
            continue
        datasource = row.get("datasource")
        if datasource:
            oem = StageObs(state=P, evidence="FLEET DIM_SITE_DATASOURCE link with a non-null SITE_ID. OEM label is DATASOURCE code, not a residential data_source_id.")
        else:
            oem = StageObs(state=A, evidence="DIM_SITE row with no datasource link.")
        ingest = catalog.COMMERCIAL_INGEST.get(row["site_id"])
        if ingest is None:
            source = StageObs(
                state=U,
                evidence="REPORT_DATASOURCE_INGEST_RUN has no row. The report omits sites that never logged. Unknown, not absent, and not zero.",
            )
        elif ingest == "SUCCESS":
            source = StageObs(state=P, evidence="REPORT_DATASOURCE_INGEST_RUN.STATUS = SUCCESS.")
        elif ingest == "NO_DATA":
            source = StageObs(state=A, evidence="REPORT_DATASOURCE_INGEST_RUN.STATUS = NO_DATA. The log row was observed.")
        else:
            source = StageObs(state=U, evidence=f"Ingest status {ingest} is not classified.")
        interval = intervals.get(row["site_id"])
        if interval:
            snow = StageObs(
                state=P,
                evidence="FLEET.PUBLIC_COMMERCIAL_TELEMETRY.FACT_SITE_TELEMETRY_15MIN. TIMESTAMP_NATIVE is the measurement. INSERT_TIMESTAMP is ingestion.",
            )
            measurement_state = P
            value = interval["value"]
            measured = _d(interval["timestamp"])
            ingested = _d(interval["inserted"])
            measurement_evidence = "Interval VALUE. Null VALUE is a present row with no measurement."
        else:
            snow = StageObs(state=A, evidence="No FACT_SITE_TELEMETRY_15MIN row for this SITE_ID. The site stays because DIM_SITE is the denominator.")
            measurement_state = A
            value = None
            measured = None
            ingested = None
            measurement_evidence = snow.evidence
        na_spear = StageObs(state=N, evidence="Commercial FLEET sites are not in residential SPEAR.")
        drafts.append(_base(
            population="commercial",
            originator=None,
            system_id=row["system_id"],
            record_kind="site",
            site_id=row["site_id"],
            ssm_id=row.get("ssm_id"),
            oem_name=datasource,
            oem_verified=row["oem_verified"] if "oem_verified" in row else bool(datasource),
            fund=row.get("fund"),
            fund_verified=row.get("fund_verified", False),
            commercial_status=row.get("commercial_status"),
            commercial_status_verified=False,
            asset_owner=row.get("owner"),
            finance_type=row.get("finance_type"),
            finance_type_verified=bool(row.get("finance_type_verified")),
            oem_mapped=oem,
            source_reported=source,
            in_pdr_share=StageObs(state=N, evidence="Commercial FLEET does not pass through PRD_RPT.PDR."),
            in_snowflake_fact=snow,
            spear_configured=na_spear,
            spear_simulating=na_spear,
            billing_r=StageObs(state=N, evidence=NA_BILLING),
            measurement_state=measurement_state,
            measurement_value=value,
            measurement_evidence=measurement_evidence,
            last_measurement_on=measured,
            last_ingested_on=ingested,
            extra_stages=(
                ("daily_telemetry_fact", StageObs(state=N, evidence="Residential daily fact is not the commercial grain.")),
                ("freshness_report", StageObs(
                    state=U if interval is None and ingest is None else P,
                    evidence="REPORT_PIPELINE_FRESHNESS omits sites with no watermark. A missing watermark is unknown, not a zero age.",
                )),
            ),
            notes=_notes(row),
        ))
    for row in catalog.COMMERCIAL_UNMAPPED_FEEDS:
        na = StageObs(state=N, evidence="No SITE_ID. Not in the site denominator.")
        drafts.append(_base(
            population="commercial",
            originator=None,
            system_id=row["system_id"],
            record_kind="unmapped_feed",
            vendor_site_id=row["vendor_site_id"],
            oem_name=row["datasource"],
            oem_verified=True,
            commercial_status=None,
            force_not_applicable=False,
            oem_mapped=StageObs(state=A, evidence="REPORT_SITE_DATASOURCE_UNMAPPED pattern: enrolled feed with null SITE_ID."),
            source_reported=StageObs(state=U, evidence="Unmapped feed is not a site census row."),
            in_pdr_share=na,
            in_snowflake_fact=StageObs(state=A, evidence="No SITE_ID to attach a gold interval."),
            spear_configured=na,
            spear_simulating=na,
            billing_r=na,
            measurement_state=A,
            measurement_evidence="No site interval.",
            extra_stages=(),
            notes=_notes(row),
        ))
    return drafts


def all_drafts() -> list[dict]:
    drafts = sunnova_drafts() + sunpower_drafts() + goodleap_drafts() + posigen_drafts() + commercial_drafts()
    ids = [d["system_id"] for d in drafts]
    if len(ids) != len(set(ids)):
        raise RuntimeError("duplicate system_id across adapters")
    # Adapters must not consume the decoy fact.
    for draft in drafts:
        if draft["measurement_value"] == 999:
            raise RuntimeError("decoy daily-fact kWh was joined")
    return drafts
