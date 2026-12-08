"""Shared shapes for portfolio adapters other than Sunnova.

Sunnova stays in live_sunnova.py. These helpers do not query Snowflake.
"""

from __future__ import annotations

import os
import re
from datetime import date, datetime, timezone

from app.live_sunnova import WINDOW_END, WINDOW_START, resolve_reporting_window
from app.recovery_live import overview_recovery
from app.search_filters import unpack_terms
from app.snowflake_provider import connect_or_raise, mark_error, mark_success, session_config

_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ORIGINATORS = ("Sunnova", "SunPower", "GoodLeap", "PosiGen")
COMMERCIAL_BLOCKER = (
    "Not Available. Commercial sites were not queried. "
    "Database FLEET is not authorized for role SUNPOWER_ANALYST, so DIM_SITE and "
    "FACT_SITE_TELEMETRY_15MIN were not read. Commercial sites are not added to residential totals."
)


def pytest_skips_books() -> bool:
    return bool(os.getenv("PYTEST_CURRENT_TEST")) and os.getenv("FLEET_PORTFOLIO_EXPAND") != "1"


def sql_str(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def like_pattern(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return sql_str(f"%{escaped}%")


def sql_date(value: date) -> str:
    text = value.isoformat()
    if not _DATE.fullmatch(text):
        raise ValueError("Reporting period dates must be YYYY-MM-DD.")
    return f"DATE '{text}'"


def rate(part: int | None, whole: int | None) -> float | None:
    if part is None or not whole:
        return None
    return part / whole


def window_pair(
    window_days,
    window_start,
    window_end,
    latest_complete: date | None = None,
    today: date | None = None,
) -> tuple[date, date]:
    start, end, _supported = resolve_reporting_window(
        window_days, window_start, window_end, latest_complete, today,
    )
    return start, end


def book_bounds(window_days, window_start, window_end, latest: date | None):
    """Custom dates stay as requested. Presets end on that book's latest complete day."""
    explicit = window_start is not None and window_end is not None
    start, end, supported = resolve_reporting_window(
        window_days,
        window_start,
        window_end,
        None if explicit else latest,
    )
    return start, end, supported


def as_calendar_date(value) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value)[:10]
    return date.fromisoformat(text) if _DATE.fullmatch(text) else None


def complete_observed_day(observed: date | None, today: date) -> date | None:
    """Today is incomplete. An earlier day is used only when the source actually has it."""
    if observed is None or observed >= today:
        return None
    return observed


def read_max_date(sql: str):
    def query(cursor):
        cursor.execute(sql)
        row = cursor.fetchone()
        return None if not row else row[0]

    return run_fetch("latest telemetry date", query)


def cached_latest_day(lock, store: dict, today: date, force: bool, read) -> date | None:
    """One latest day per book until Refresh clears the store. Pytest does not connect."""
    if pytest_skips_books():
        return None
    key = today.isoformat()
    with lock:
        if not force and key in store:
            return store[key]
    found = complete_observed_day(as_calendar_date(read()), today)
    with lock:
        store[key] = found
    return found


def session(connection):
    cursor = connection.cursor()
    config = session_config()
    cursor.execute(f"USE ROLE {config['role']}")
    cursor.execute(f"USE WAREHOUSE {config['warehouse']}")
    cursor.execute("ALTER SESSION SET STATEMENT_TIMEOUT_IN_SECONDS = 180")
    cursor.execute("ALTER SESSION SET QUERY_TAG = 'fleet-intelligence-readonly'")
    return cursor


def run_fetch(label: str, fn):
    connection = connect_or_raise()
    try:
        cursor = session(connection)
        fetched = fn(cursor)
    except Exception as exc:
        mark_error(f"{type(exc).__name__}: {exc}")
        raise
    else:
        mark_success(label, {"role": session_config()["role"], "warehouse": session_config()["warehouse"]})
        return fetched
    finally:
        connection.close()


def empty_commercial() -> dict:
    return {
        "queried": False,
        "kpis": {
            "population": "commercial",
            "label": "Commercial sites",
            "unit": "sites",
            "expected": 0,
            "input_present": 0,
            "input_unknown": 0,
            "input_absent": 0,
            "input_not_applicable": 0,
            "snowflake_present": 0,
            "snowflake_unknown": 0,
            "snowflake_absent": 0,
            "snowflake_not_applicable": 0,
            "reporting": 0,
            "reporting_rate": None,
            "pipeline_gaps": None,
            "unmapped": None,
            "input_of_expected": None,
            "snowflake_of_expected": None,
            "downstream_status": "unavailable",
            "pipeline_gap_status": "unavailable",
        },
        "stages": [
            {"key": "expected", "label": "Configured sites", "value": 0, "unknown": 0, "not_applicable": 0},
            {"key": "input", "label": "Upstream", "value": 0, "unknown": 0, "not_applicable": 0},
            {"key": "snowflake", "label": "Downstream", "value": 0, "unknown": 0, "not_applicable": 0},
        ],
        "status_distribution": [],
        "status_title": "Commercial sites",
        "status_caption": COMMERCIAL_BLOCKER,
        "groups": [],
        "group_kind": "datasource",
        "group_title": "Commercial sites were not queried",
        "oems": [],
        "freshness": [],
        "spear": {
            "applicable": False,
            "applicable_systems": 0,
            "configured": 0,
            "simulating": 0,
            "configured_not_simulating": 0,
            "not_configured": 0,
            "rate": None,
            "by_originator": [],
            "note": COMMERCIAL_BLOCKER,
            "queried": False,
        },
        "exceptions": [],
        "exception_count": None,
        "exception_note": COMMERCIAL_BLOCKER,
        "exception_metric": None,
    }


def _oem_rows(facts: dict) -> list[dict]:
    rows = []
    for name, configured, upstream in facts.get("oems") or []:
        rows.append({
            "key": name,
            "expected": configured,
            "reporting": 0,
            "input_present": upstream if upstream is not None else 0,
            "input_unknown": configured if upstream is None else 0,
            "snowflake_present": 0,
            "snowflake_unknown": configured,
            "pipeline_gaps": 0,
            "unmapped": configured if facts.get("unmapped_label") and name == facts["unmapped_label"] else 0,
            "coverage": rate(upstream, configured),
        })
    return rows


def _union_facts(facts: dict, terms: list[str]) -> dict:
    """Sum OEM partitions inside one book. Downstream stays unsplit."""
    matches = []
    for term in terms:
        match = next((row for row in _oem_rows(facts) if row["key"].casefold() == term.casefold()), None)
        if match:
            matches.append(match)
    cloned = dict(facts)
    cloned["downstream"] = None
    cloned["downstream_status"] = "not_split"
    if not matches:
        cloned["configured"] = 0
        cloned["upstream"] = 0 if facts.get("upstream") is not None else None
        cloned["oems"] = []
        cloned["unmapped"] = 0
        cloned["label"] = ", ".join(terms)
        cloned["note"] = "These OEM values are not in the Snowflake cut."
        return cloned
    cloned["configured"] = sum(int(row["expected"]) for row in matches)
    if facts.get("upstream") is None:
        cloned["upstream"] = None
    else:
        cloned["upstream"] = sum(int(row["input_present"]) for row in matches)
    cloned["oems"] = [(row["key"], row["expected"], row["input_present"]) for row in matches]
    cloned["unmapped"] = sum(int(row["unmapped"] or 0) for row in matches) or None
    cloned["label"] = ", ".join(row["key"] for row in matches)
    return cloned


def block_from_facts(facts: dict, oem: str | None = None) -> dict:
    """One portfolio block. None metrics stay unavailable and are not zeros."""
    terms = unpack_terms(oem)
    if len(terms) > 1:
        return block_from_facts(_union_facts(facts, terms), None)
    selected = terms[0] if terms else None
    oems = _oem_rows(facts)
    if selected:
        match = next((row for row in oems if row["key"].casefold() == selected.casefold()), None)
        if match is None:
            configured = 0
            upstream = 0 if facts.get("upstream") is not None else None
            downstream = None
            unmapped = 0
            oems = []
            label = selected
        else:
            configured = match["expected"]
            upstream = None if facts.get("upstream") is None else match["input_present"]
            downstream = None
            unmapped = match["unmapped"] or None
            oems = [match]
            label = match["key"]
    else:
        configured = int(facts["configured"])
        upstream = facts.get("upstream")
        downstream = facts.get("downstream")
        unmapped = facts.get("unmapped")
        label = facts["label"]
    upstream_known = upstream is not None and not selected or (selected and upstream is not None and oems)
    if facts.get("upstream_status") == "unavailable":
        upstream_known = False
        upstream = None
    input_present = 0 if upstream is None else int(upstream)
    input_unknown = configured if upstream is None else 0
    input_absent = 0 if upstream is None else max(configured - int(upstream), 0)
    down_status = "unavailable" if downstream is None or selected else "available"
    if selected and facts.get("downstream_status") == "not_split":
        down_status = "not_split"
    reporting = 0 if downstream is None or selected else int(downstream)
    return {
        "queried": True,
        "kpis": {
            "population": "residential",
            "label": label,
            "unit": facts["unit"],
            "expected": configured,
            "input_present": input_present,
            "input_unknown": input_unknown,
            "input_absent": input_absent,
            "input_not_applicable": 0,
            "snowflake_present": 0 if downstream is None or selected else int(downstream),
            "snowflake_unknown": configured if downstream is None or selected else 0,
            "snowflake_absent": 0 if downstream is None or selected else max(configured - int(downstream), 0),
            "snowflake_not_applicable": 0,
            "reporting": reporting,
            "reporting_rate": None if downstream is None or selected else rate(int(downstream), configured),
            "pipeline_gaps": None,
            "unmapped": unmapped if not selected else (unmapped or None),
            "input_of_expected": rate(int(upstream), configured) if upstream is not None and upstream_known else None,
            "snowflake_of_expected": None if downstream is None or selected else rate(int(downstream), configured),
            "downstream_status": down_status if not (selected and downstream is None) else "not_split" if facts.get("downstream") is not None else "unavailable",
            "pipeline_gap_status": "unavailable",
        },
        "stages": [
            {"key": "expected", "label": f"Configured {facts['unit']}", "value": configured, "unknown": 0, "not_applicable": 0},
            {
                "key": "input",
                "label": "Upstream",
                "value": 0 if upstream is None else int(upstream),
                "unknown": configured if upstream is None else 0,
                "not_applicable": 0,
            },
            {
                "key": "snowflake",
                "label": "Downstream",
                "value": 0 if downstream is None or selected else int(downstream),
                "unknown": configured if downstream is None or selected else 0,
                "not_applicable": 0,
            },
        ],
        "status_distribution": [],
        "status_title": facts.get("status_title") or "Reporting period",
        "status_caption": facts.get("note") or "",
        "groups": oems,
        "group_kind": "oem",
        "group_title": facts.get("group_title") or "Upstream by OEM",
        "oems": oems,
        "freshness": [],
        "spear": {
            "applicable": False,
            "applicable_systems": 0,
            "configured": 0,
            "simulating": 0,
            "configured_not_simulating": 0,
            "not_configured": 0,
            "rate": None,
            "by_originator": [],
            "note": "SPEAR was not read for this portfolio.",
            "queried": False,
        },
        "exceptions": [],
        "exception_count": None,
        "exception_note": facts.get("exception_note") or facts.get("note"),
        "exception_metric": None,
        "provisional": bool(facts.get("provisional")),
    }


def overview_shell(facts: dict, oem: str | None, population: str) -> dict:
    block = block_from_facts(facts, oem)
    commercial = empty_commercial()
    active = commercial if population == "commercial" else block
    start = facts["window_start"]
    end = facts["window_end"]
    return {
        "data_mode": "live",
        "mock": False,
        "as_of": end,
        "snapshot_at": facts.get("queried_at") or datetime.now(timezone.utc).isoformat(),
        "latest_available_on": facts.get("latest_available_on"),
        "snapshot_label": f"Snowflake {facts['label']}, {start} to {end}",
        "reporting_period": {
            "start": start,
            "end": end,
            "downstream_supported": facts.get("downstream") is not None,
            "label": f"{start} to {end}",
        },
        "snowflake_executed": True,
        "populations": {
            "residential": {"label": facts["label"], "unit": facts["unit"]},
            "commercial": {"label": "Commercial sites", "unit": "sites"},
        },
        "note": facts.get("note"),
        "active_population": "commercial" if population == "commercial" else "residential",
        "banner": {
            "residential_expected": block["kpis"]["expected"],
            "commercial_expected": None,
            "residential_label": facts["label"],
            "residential_unit": facts["unit"],
            "commercial_label": "Commercial sites",
            "commercial_unit": "not queried in this pass",
            "commercial_queried": False,
        },
        "residential": block,
        "commercial": commercial,
        "active": active,
        "recovery": overview_recovery(facts, oem),
        "options": {
            "originators": list(ORIGINATORS),
            "oems": [row["key"] for row in block["oems"] if row["key"] != facts.get("unmapped_label")],
            "financial_accounts": [],
            "finance_types": [name for name, _count in facts.get("finance") or []],
            "funds": [],
            "statuses": ["REPORTING", "MISSING", "UNKNOWN", "UNMAPPED"],
            "windows": [
                {"value": "3", "label": "Last 3 days"},
                {"value": "7", "label": "Last 7 days"},
                {"value": "14", "label": "Last 14 days"},
                {"value": "21", "label": "Last 21 days"},
                {"value": "30", "label": "Last 30 days"},
                {"value": "60", "label": "Last 60 days"},
                {"value": "90", "label": "Last 90 days"},
                {"value": "custom", "label": "Custom date range"},
            ],
        },
    }


def kpi_shell(facts: dict, oem: str | None = None) -> dict:
    configured = int(facts["configured"])
    upstream = facts.get("upstream")
    downstream = facts.get("downstream")
    terms = unpack_terms(oem)
    if len(terms) > 1:
        matches = [
            row for row in (facts.get("oems") or [])
            if any(str(row[0]).casefold() == term.casefold() for term in terms)
        ]
        if not matches:
            configured, upstream = 0, 0 if upstream is not None else None
        else:
            configured = sum(int(match[1]) for match in matches)
            upstream = None if upstream is None else sum(int(match[2] or 0) for match in matches)
        downstream = None
        oem = None
    elif len(terms) == 1:
        oem = terms[0]
    else:
        oem = None
    if oem and oem.strip():
        match = next((row for row in facts.get("oems") or [] if str(row[0]).casefold() == oem.strip().casefold()), None)
        if match is None:
            configured, upstream = 0, 0 if upstream is not None else None
        else:
            configured = int(match[1])
            upstream = None if upstream is None else int(match[2] or 0)
        downstream = None
    return {
        "data_mode": "live",
        "provisional": bool(facts.get("provisional")),
        "disclaimer": facts.get("note"),
        "rule": facts.get("note"),
        "snapshot_at": facts.get("queried_at"),
        "latest_available_on": facts.get("latest_available_on"),
        "reporting_period": {
            "start": facts["window_start"],
            "end": facts["window_end"],
            "downstream_supported": downstream is not None,
            "label": f"{facts['window_start']} to {facts['window_end']}",
        },
        "residential": {
            "population": "residential",
            "queried": True,
            "label": facts["label"],
            "unit": facts["unit"],
            "configured_dataloggers": configured,
            "distinct_financial_accounts": 0,
            "definition": facts.get("note"),
            "metrics": {
                "upstream_communication_rate": {
                    "label": "Upstream Communication Rate",
                    "provisional": bool(facts.get("provisional")),
                    "mock": False,
                    "value": rate(upstream, configured),
                    "numerator": 0 if upstream is None else int(upstream),
                    "denominator": configured,
                    "detail": facts.get("upstream_detail") or "Upstream evidence was not queried for this portfolio.",
                },
                "downstream_reporting_rate": {
                    "label": "Downstream Reporting Rate",
                    "provisional": bool(facts.get("provisional")),
                    "mock": False,
                    "value": rate(downstream, configured),
                    "numerator": 0 if downstream is None else int(downstream),
                    "denominator": configured,
                    "detail": facts.get("downstream_detail") or "Downstream evidence is Not Available for this portfolio.",
                },
            },
            "trends": {
                "upstream_communication_rate": [{"month": "2026-11", "rate": rate(upstream, configured), "synthetic_history": False}],
                "downstream_reporting_rate": [{"month": "2026-11", "rate": rate(downstream, configured), "synthetic_history": False}],
            },
            "dimensions": {
                "oem": [
                    {
                        "key": name,
                        "dataloggers": count,
                        "upstream": recent or 0,
                        "downstream": 0,
                        "upstream_rate": rate(recent, count) if facts.get("upstream") is not None else None,
                        "downstream_rate": None,
                    }
                    for name, count, recent in facts.get("oems") or []
                ],
                "finance_type": [
                    {"key": name, "dataloggers": count, "upstream": 0, "downstream": 0, "upstream_rate": None, "downstream_rate": None}
                    for name, count in facts.get("finance") or []
                ],
                "financial_account": [],
            },
            "dataloggers": [],
        },
        "commercial": {
            "population": "commercial",
            "queried": False,
            "label": "Commercial sites",
            "unit": "sites",
            "configured_dataloggers": 0,
            "distinct_financial_accounts": 0,
            "definition": COMMERCIAL_BLOCKER,
            "metrics": {
                "upstream_communication_rate": {
                    "label": "Upstream Communication Rate",
                    "provisional": False,
                    "mock": False,
                    "value": None,
                    "numerator": 0,
                    "denominator": 0,
                    "detail": COMMERCIAL_BLOCKER,
                },
                "downstream_reporting_rate": {
                    "label": "Downstream Reporting Rate",
                    "provisional": False,
                    "mock": False,
                    "value": None,
                    "numerator": 0,
                    "denominator": 0,
                    "detail": COMMERCIAL_BLOCKER,
                },
            },
            "trends": {"upstream_communication_rate": [], "downstream_reporting_rate": []},
            "dimensions": {"oem": [], "finance_type": [], "financial_account": []},
            "dataloggers": [],
        },
    }


def detail_row(
    *,
    originator: str,
    population_label: str,
    record_kind: str,
    system_id: str,
    financial_account_id: str | None,
    finance_type: str | None,
    oem_display: str,
    meter_serial: str | None,
    site_id: str | None,
    site_key: str | None,
    pid: str | None,
    contract_number: str | None,
    reporting_status: str,
    status_reason: str,
    pipeline_gap: bool,
    last_measurement_on: str | None,
    window_days: int,
    measurement_state: str,
    measurement_evidence: str,
    snow_state: str,
    snow_evidence: str,
    source_state: str,
    source_evidence: str,
) -> dict:
    return {
        "data_mode": "live",
        "population": "residential",
        "population_label": population_label,
        "originator": originator,
        "system_id": system_id,
        "monitor_asset_id": system_id,
        "system_asset_id": None,
        "record_kind": record_kind,
        "financial_account_id": financial_account_id,
        "sfdc_financial_account_id": financial_account_id,
        "contract_number": contract_number,
        "account_name": None,
        "site_id": site_id,
        "site_key": site_key,
        "pid": pid,
        "oem_id": None,
        "meter_serial": meter_serial,
        "data_source_id": None,
        "oem_name": None if oem_display in {"No OEM on SP fact", "No manufacturer", "No PDR meter for OEM_ID"} else oem_display,
        "oem_display": oem_display,
        "oem_verified": oem_display not in {"No OEM on SP fact", "No manufacturer", "No PDR meter for OEM_ID"},
        "finance_type": finance_type,
        "finance_type_verified": bool(finance_type),
        "fund": None,
        "fund_verified": False,
        "asset_status": None,
        "account_status": None,
        "expected": True,
        "expected_reason": None,
        "reporting_status": reporting_status,
        "status_reason": status_reason,
        "pipeline_gap": pipeline_gap,
        "pipeline_gap_detail": None,
        "chip_status": reporting_status,
        "measurement_state": measurement_state,
        "measurement_value": None,
        "measurement_evidence": measurement_evidence,
        "last_measurement_on": last_measurement_on,
        "last_ingested_on": None,
        "decoy_as_of_date": None,
        "window_days": window_days,
        "estimate_only": False,
        "oem_mapped": {"state": "UNKNOWN", "evidence": oem_display},
        "source_reported": {"state": source_state, "evidence": source_evidence},
        "in_pdr_share": {"state": "NOT_APPLICABLE", "evidence": "This portfolio does not use the Sunnova PDR share as its identity."},
        "in_snowflake_fact": {"state": snow_state, "evidence": snow_evidence},
        "spear_configured": {"state": "UNKNOWN", "evidence": "SPEAR was not read for this row."},
        "spear_simulating": {"state": "UNKNOWN", "evidence": "SPEAR was not read for this row."},
        "billing_r": {"state": "NOT_APPLICABLE", "evidence": "Billing charge type R is not this portfolio's telemetry clock."},
        "extra_stages": [],
        "notes": [],
    }


def page_payload(rows: list[dict], total: int, unfiltered: int, page: int, page_size: int, message: str | None = None) -> dict:
    return {
        "data_mode": "live",
        "total": total,
        "unfiltered_total": unfiltered,
        "page": page,
        "page_size": page_size,
        "rows": rows,
        "detail_message": message,
        "populations": {"residential": total, "commercial": 0},
    }


def unavailable_page(page: int, page_size: int, message: str) -> dict:
    return page_payload([], 0, 0, max(1, page), page_size, message)


# Re-export the validated Sunnova window so other modules do not invent an end date.
__all__ = ["WINDOW_END", "WINDOW_START"]
