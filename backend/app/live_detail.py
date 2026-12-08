"""Paged Sunnova datalogger rows for the telemetry table.

Read-only. One page is limited in SQL. Production dates stay on
PRODUCTION_DAILY_SYS. This module does not create Snowflake objects and
does not execute files in app/sql.
"""

from __future__ import annotations

import csv
import io
import os
import re
import threading
from datetime import date

from app.live_sunnova import MAPPING_GAP
from app.metrics import CSV_FIELDS, LIVE_DETAIL_NOTE
from app.search_filters import (
    MULTI_SEP,
    equality_clause,
    order_with_exact_rank,
    search_clause,
    search_rank_sql,
    unpack_terms,
)
from app.snowflake_provider import connect_or_raise, session_config

LIVE_PAGE_SIZES = (25, 50, 100)
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_DETAIL_LOCK = threading.Lock()
_DETAIL_CACHE: dict[tuple, tuple] = {}
_DETAIL_CACHE_LIMIT = 48

# Columns the table already sorts. Anything else falls back to system id.
_SORT = {
    "system_id": "system_id",
    "originator": "originator",
    "oem_display": "oem_name",
    "reporting_status": "reporting_status",
    "last_measurement_on": "last_measurement_on",
    "last_ingested_on": "system_id",
    "financial_account_id": "financial_account_id",
    "finance_type": "finance_type",
    "meter_serial": "serial_number",
    "population_label": "population_label",
    "population": "population_label",
    "site_id": "system_id",
    "chip_status": "reporting_status",
    "fund": "system_id",
}
_TELEMETRY_SORTS = {"reporting_status", "last_measurement_on", "chip_status"}
_STATUSES = {
    "REPORTING",
    "STALE",
    "MISSING",
    "ZERO_PRODUCTION",
    "NULL_PRODUCTION",
    "UNMAPPED",
    "PIPELINE_GAP",
    "UNKNOWN",
    "NOT_APPLICABLE",
}


def coerce_page_size(page_size: int) -> int:
    size = int(page_size)
    if size in LIVE_PAGE_SIZES:
        return size
    if 5 <= size <= 10:
        return size
    return 25


def is_synthetic_row(row: dict) -> bool:
    system_id = str(row.get("system_id") or "")
    account = str(row.get("financial_account_id") or "")
    site = f"{row.get('site_id') or ''}{row.get('site_key') or ''}"
    return system_id.startswith("SYS-") or account.startswith("FA-SN-") or site.startswith("SITE-")


def classify_status(has_upstream: bool, intervals: int | None, downstream_supported: bool) -> tuple[str, bool, str]:
    """Reporting status for one monitor.

    When the window is not the validated 7-day cut, a missing downstream
    figure is unavailable. It is not stored as zero.
    """
    if not downstream_supported:
        if has_upstream:
            return (
                "UNKNOWN",
                False,
                "Downstream status is unavailable for this reporting period. Upstream intervals are present.",
            )
        return (
            "MISSING",
            False,
            "No upstream interval in PRODUCTION_DAILY_SYS for this reporting period. This is missing upstream evidence, not an offline device.",
        )
    down = 0 if intervals is None else int(intervals)
    if has_upstream and down > 0:
        return "REPORTING", False, "Upstream intervals and downstream intervals are both present."
    if not has_upstream and down > 0:
        return "UNKNOWN", False, "Downstream intervals are present without an upstream interval in this period."
    if has_upstream and down == 0:
        return (
            "PIPELINE_GAP",
            True,
            "Upstream interval is present in PRODUCTION_DAILY_SYS and the parent system has actual_intervals_7day = 0. The downstream join is the parent asset, not the monitor serial.",
        )
    return (
        "MISSING",
        False,
        "No upstream interval in PRODUCTION_DAILY_SYS for this reporting period. This is missing upstream evidence, not an offline device.",
    )


def _sql_str(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _sql_date(value: date) -> str:
    text = value.isoformat()
    if not _DATE.fullmatch(text):
        raise ValueError("Reporting period dates must be YYYY-MM-DD.")
    return f"DATE '{text}'"


def _mapping_clause(mapping_status: str | None) -> str | None:
    terms = {term.casefold() for term in unpack_terms(mapping_status)}
    if not terms:
        return None
    mapped = "mapped" in terms
    unmapped = "unmapped" in terms
    if mapped and unmapped:
        return None
    if unmapped:
        return "reporting_status = 'UNMAPPED'"
    if mapped:
        return "reporting_status <> 'UNMAPPED'"
    return "1 = 0"


def _needs_telemetry(
    reporting_status: str | None,
    sort: str,
    exceptions_only: bool,
    pipeline_gap_only: bool,
    mapping_status: str | None = None,
    detail_mapping_status: str | None = None,
) -> bool:
    if reporting_status or exceptions_only or pipeline_gap_only or mapping_status or detail_mapping_status:
        return True
    return sort in _TELEMETRY_SORTS


def _order_by(sort: str, sort_dir: str) -> str:
    column = _SORT.get(sort, "system_id")
    direction = "DESC" if str(sort_dir).lower() == "desc" else "ASC"
    nulls = "NULLS LAST" if direction == "DESC" else "NULLS FIRST"
    return f"{column} {direction} {nulls}, system_id ASC, serial_number ASC"


def _status_expr(downstream: bool) -> str:
    if not downstream:
        return """CASE
          WHEN up.meter_serial_number IS NOT NULL THEN 'UNKNOWN'
          ELSE 'MISSING'
        END"""
    return """CASE
      WHEN up.meter_serial_number IS NOT NULL AND COALESCE(down.actual_intervals_7day, 0) > 0 THEN 'REPORTING'
      WHEN up.meter_serial_number IS NULL AND COALESCE(down.actual_intervals_7day, 0) > 0 THEN 'UNKNOWN'
      WHEN up.meter_serial_number IS NOT NULL AND COALESCE(down.actual_intervals_7day, 0) = 0 THEN 'PIPELINE_GAP'
      ELSE 'MISSING'
    END"""


def _gap_expr(downstream: bool) -> str:
    if not downstream:
        return "FALSE"
    return "IFF(up.meter_serial_number IS NOT NULL AND COALESCE(down.actual_intervals_7day, 0) = 0, TRUE, FALSE)"


def _status_clause(reporting_status: str | None) -> str | None:
    terms = unpack_terms(reporting_status)
    if not terms:
        return None
    if any(term not in _STATUSES for term in terms):
        return "1 = 0"
    parts: list[str] = []
    named = [term for term in terms if term != "PIPELINE_GAP"]
    if "PIPELINE_GAP" in terms:
        parts.append("pipeline_gap")
    if len(named) == 1:
        parts.append(f"reporting_status = {_sql_str(named[0])}")
    elif named:
        clause = equality_clause("reporting_status", MULTI_SEP.join(named))
        if clause:
            parts.append(clause)
    if not parts:
        return "1 = 0"
    if len(parts) == 1:
        return parts[0]
    return "(" + " OR ".join(parts) + ")"


def _status_where(
    reporting_status: str | None,
    exceptions_only: bool,
    pipeline_gap_only: bool,
    downstream: bool,
    detail_reporting_status: str | None = None,
    mapping_status: str | None = None,
    detail_mapping_status: str | None = None,
) -> str:
    parts: list[str] = []
    for value in (reporting_status, detail_reporting_status):
        clause = _status_clause(value)
        if clause:
            parts.append(clause)
    for value in (mapping_status, detail_mapping_status):
        clause = _mapping_clause(value)
        if clause:
            parts.append(clause)
    if pipeline_gap_only or (exceptions_only and downstream):
        parts.append("pipeline_gap")
    elif exceptions_only:
        parts.append("reporting_status = 'MISSING'")
    if not parts:
        return ""
    return "WHERE " + " AND ".join(parts)


def _upstream(start: date, end: date, serial_source: str) -> str:
    if serial_source not in {"detail_page", "searched", "monitors"}:
        raise ValueError("serial source")
    return f"""
    upstream AS (
      SELECT meter_serial_number,
             MAX(production_date) AS last_measurement_on
      FROM PRD_RPT.PDR.PRODUCTION_DAILY_SYS
      WHERE _fivetran_deleted = FALSE
        AND interval_count > 0
        AND production_date >= {_sql_date(start)}
        AND production_date <= {_sql_date(end)}
        AND meter_serial_number IN (SELECT serial_number FROM {serial_source})
      GROUP BY meter_serial_number
    )"""


def _downstream(id_source: str) -> str:
    if id_source not in {"detail_page", "searched"}:
        raise ValueError("id source")
    return f"""
    downstream AS (
      SELECT asset_sfdc_id,
             MAX(actual_intervals_7day) AS actual_intervals_7day
      FROM SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_PDR.CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING
      WHERE asset_sfdc_id IN (SELECT system_asset_id FROM {id_source})
      GROUP BY asset_sfdc_id
    )"""


def _and_clauses(*clauses: str | None) -> str:
    parts = [clause for clause in clauses if clause]
    if not parts:
        return ""
    return " AND ".join(parts)


def _population(
    *,
    finance_type: str | None,
    financial_account: str | None,
    exact_id: str | None,
    oem: str | None,
    q: str | None,
    detail_q: str | None = None,
    detail_q_field: str | None = None,
    detail_oem: str | None = None,
    detail_finance_type: str | None = None,
    detail_financial_account: str | None = None,
) -> str:
    extras = ""
    if finance_type == "(blank)":
        extras += "\n    AND fin.financeable_asset_type_c IS NULL"
    elif finance_type and MULTI_SEP not in finance_type:
        extras += f"\n    AND fin.financeable_asset_type_c = {_sql_str(finance_type)}"
    elif finance_type:
        clause = equality_clause("fin.financeable_asset_type_c", finance_type, "fin.financeable_asset_type_c IS NULL")
        if clause:
            extras += f"\n    AND {clause}"
    if financial_account and MULTI_SEP not in financial_account:
        extras += f"\n    AND fin.id = {_sql_str(financial_account)}"
    elif financial_account:
        clause = equality_clause("fin.id", financial_account)
        if clause:
            extras += f"\n    AND {clause}"
    if exact_id:
        ident = _sql_str(exact_id)
        extras += (
            f"\n    AND (fin.fin_serv_source_system_id_c = {ident}"
            f" OR parent.id = {ident}"
            f" OR mon.serial_number = {ident})"
        )
    oem_sql = ""
    if oem and MULTI_SEP not in oem:
        oem_sql = f"\n  WHERE oem_name = {_sql_str(oem)}"
    elif oem:
        clause = equality_clause("oem_name", oem)
        if clause:
            oem_sql = f"\n  WHERE {clause}"
    search_parts: list[str] = []
    for text in (q, detail_q):
        predicate, _rank = search_clause("sunnova", text)
        if predicate:
            search_parts.append(predicate)
    del detail_q_field
    for column, value, blank in (
        ("oem_name", detail_oem, None),
        ("finance_type", detail_finance_type, "finance_type IS NULL"),
        ("financial_account_id", detail_financial_account, None),
    ):
        clause = equality_clause(column, value, blank)
        if clause:
            search_parts.append(clause)
    search_sql = f"\n  WHERE {_and_clauses(*search_parts)}" if search_parts else ""
    return f"""
    monitors AS (
      SELECT mon.id AS monitor_asset_id,
             mon.serial_number AS serial_number,
             parent.id AS system_asset_id,
             fin.fin_serv_source_system_id_c AS system_id,
             fin.id AS financial_account_id,
             fin.originator_formula_c AS originator,
             fin.financeable_asset_type_c AS finance_type
      FROM SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_FIN_SERV_FINANCIAL_ACCOUNT_C fin
      JOIN SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_ASSET parent
        ON fin.fin_serv_source_system_id_c = parent.dm_sunnova_sf_id_c
      JOIN SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_ASSET mon
        ON parent.id = mon.parent_id
       AND mon.asset_type_c = 'Equipment - Monitor'
       AND mon.status = 'Installed'
       AND mon.serial_number IS NOT NULL
      WHERE fin.is_deleted = FALSE
        AND parent.status = 'In Service'
        AND fin.originator_formula_c = 'Sunnova'{extras}
    ),
    meter_oem AS (
      SELECT mtr.meter_serial_number,
             MIN(ds.name) AS oem_name
      FROM PRD_RPT.PDR.DATA_SOURCE_SITE_METER mtr
      LEFT JOIN PRD_RPT.PDR.DATA_SOURCE ds
        ON ds.data_source_id = mtr.data_source_id
       AND ds._fivetran_deleted = FALSE
      WHERE mtr._fivetran_deleted = FALSE
      GROUP BY mtr.meter_serial_number
    ),
    shaped AS (
      SELECT m.monitor_asset_id,
             m.serial_number,
             m.system_asset_id,
             m.system_id,
             m.financial_account_id,
             m.originator,
             m.finance_type,
             CASE
               WHEN o.meter_serial_number IS NULL THEN {_sql_str(MAPPING_GAP)}
               ELSE COALESCE(o.oem_name, {_sql_str(MAPPING_GAP)})
             END AS oem_name,
             'Sunnova dataloggers' AS population_label
      FROM monitors m
      LEFT JOIN meter_oem o ON o.meter_serial_number = m.serial_number
    ),
    dashboard AS (
      SELECT * FROM shaped{oem_sql}
    ),
    searched AS (
      SELECT * FROM dashboard{search_sql}
    )"""


def build_live_detail_sql(
    *,
    start: date,
    end: date,
    downstream: bool,
    q: str | None = None,
    reporting_status: str | None = None,
    oem: str | None = None,
    financial_account: str | None = None,
    finance_type: str | None = None,
    sort: str = "system_id",
    sort_dir: str = "asc",
    limit: int = 25,
    offset: int = 0,
    exceptions_only: bool = False,
    pipeline_gap_only: bool = False,
    exact_id: str | None = None,
    detail_q: str | None = None,
    detail_q_field: str | None = None,
    detail_oem: str | None = None,
    detail_finance_type: str | None = None,
    detail_financial_account: str | None = None,
    detail_reporting_status: str | None = None,
    mapping_status: str | None = None,
    detail_mapping_status: str | None = None,
) -> dict[str, str]:
    """SQL text only. The caller executes it.

    The default page filters monitors first and joins daily production only
    for that page's serials. A status filter or a status sort classifies the
    searched population before LIMIT.
    """
    size = coerce_page_size(int(limit))
    skip = max(0, int(offset))
    population = _population(
        finance_type=finance_type,
        financial_account=financial_account,
        exact_id=exact_id,
        oem=oem,
        q=q,
        detail_q=detail_q,
        detail_q_field=detail_q_field,
        detail_oem=detail_oem,
        detail_finance_type=detail_finance_type,
        detail_financial_account=detail_financial_account,
    )
    order = order_with_exact_rank(_order_by(sort, sort_dir), search_rank_sql("sunnova", detail_q or q))
    telemetry = _needs_telemetry(
        reporting_status,
        sort,
        exceptions_only,
        pipeline_gap_only,
        mapping_status,
        detail_mapping_status,
    ) or bool(_status_clause(detail_reporting_status) or _mapping_clause(detail_mapping_status))
    interval_expr = "down.actual_intervals_7day" if downstream else "CAST(NULL AS NUMBER)"
    if telemetry:
        downstream_cte = ("," + _downstream("searched")) if downstream else ""
        downstream_join = "\n      LEFT JOIN downstream down ON down.asset_sfdc_id = s.system_asset_id" if downstream else ""
        where = _status_where(
            reporting_status,
            exceptions_only,
            pipeline_gap_only,
            downstream,
            detail_reporting_status,
            mapping_status,
            detail_mapping_status,
        )
        body = f"""
    WITH {population},
    {_upstream(start, end, "searched")}{downstream_cte},
    classified AS (
      SELECT s.monitor_asset_id,
             s.serial_number,
             s.system_asset_id,
             s.system_id,
             s.financial_account_id,
             s.originator,
             s.finance_type,
             s.oem_name,
             s.population_label,
             up.last_measurement_on,
             {interval_expr} AS actual_intervals_7day,
             {_status_expr(downstream)} AS reporting_status,
             {_gap_expr(downstream)} AS pipeline_gap
      FROM searched s
      LEFT JOIN upstream up ON up.meter_serial_number = s.serial_number{downstream_join}
    ),
    matched AS (
      SELECT * FROM classified
      {where}
    ),
    detail_page AS (
      SELECT * FROM matched
      ORDER BY {order}
      LIMIT {size} OFFSET {skip}
    )"""
        page_sql = f"""{body}
    SELECT detail_page.monitor_asset_id,
           detail_page.serial_number,
           detail_page.system_asset_id,
           detail_page.system_id,
           detail_page.financial_account_id,
           detail_page.originator,
           detail_page.finance_type,
           detail_page.oem_name,
           detail_page.population_label,
           detail_page.last_measurement_on,
           detail_page.actual_intervals_7day,
           (SELECT COUNT(*) FROM dashboard) AS unfiltered_total,
           (SELECT COUNT(*) FROM matched) AS filtered_total
    FROM detail_page"""
    else:
        downstream_cte = ("," + _downstream("detail_page")) if downstream else ""
        downstream_join = "\n    LEFT JOIN downstream down ON down.asset_sfdc_id = detail_page.system_asset_id" if downstream else ""
        body = f"""
    WITH {population},
    matched AS (
      SELECT * FROM searched
    ),
    detail_page AS (
      SELECT * FROM matched
      ORDER BY {order}
      LIMIT {size} OFFSET {skip}
    ),
    {_upstream(start, end, "detail_page")}{downstream_cte}"""
        page_sql = f"""{body}
    SELECT detail_page.monitor_asset_id,
           detail_page.serial_number,
           detail_page.system_asset_id,
           detail_page.system_id,
           detail_page.financial_account_id,
           detail_page.originator,
           detail_page.finance_type,
           detail_page.oem_name,
           detail_page.population_label,
           up.last_measurement_on,
           {interval_expr} AS actual_intervals_7day,
           (SELECT COUNT(*) FROM dashboard) AS unfiltered_total,
           (SELECT COUNT(*) FROM matched) AS filtered_total
    FROM detail_page
    LEFT JOIN upstream up ON up.meter_serial_number = detail_page.serial_number{downstream_join}"""
    count_sql = f"""
    WITH {population},
    matched AS (
      SELECT * FROM searched
    )
    SELECT (SELECT COUNT(*) FROM dashboard) AS unfiltered_total,
           (SELECT COUNT(*) FROM matched) AS filtered_total"""
    if telemetry:
        count_sql = f"""{body}
    SELECT (SELECT COUNT(*) FROM dashboard) AS unfiltered_total,
           (SELECT COUNT(*) FROM matched) AS filtered_total"""
    export_sql = page_sql.replace(f"LIMIT {size} OFFSET {skip}", "")
    return {"page_sql": page_sql, "count_sql": count_sql, "export_sql": export_sql}


def _empty(page: int, page_size: int, message: str | None = None, total: int = 0, unfiltered: int = 0) -> dict:
    return {
        "data_mode": "live",
        "total": total,
        "unfiltered_total": unfiltered,
        "page": max(1, page),
        "page_size": coerce_page_size(page_size),
        "rows": [],
        "detail_message": message,
        "populations": {"residential": 0, "commercial": 0},
    }


def _stage(state: str, evidence: str) -> dict:
    return {"state": state, "evidence": evidence}


def _iso_day(value) -> str | None:
    if value is None:
        return None
    if hasattr(value, "isoformat"):
        return value.isoformat()[:10]
    text = str(value)
    return text[:10] if text else None


def _public_row(record: tuple, downstream_supported: bool, window_days: int) -> dict:
    (
        _monitor_id,
        serial,
        system_asset_id,
        system_id,
        financial_account_id,
        originator,
        finance_type,
        oem_name,
        population_label,
        last_measurement,
        intervals,
        _unfiltered,
        _filtered,
    ) = record
    has_upstream = last_measurement is not None
    status, pipeline_gap, reason = classify_status(has_upstream, None if intervals is None else int(intervals), downstream_supported)
    if not downstream_supported:
        snow_state = "UNKNOWN"
        snow_evidence = "Downstream status is unavailable for this reporting period."
    elif intervals is not None and int(intervals) > 0:
        snow_state = "PRESENT"
        snow_evidence = "actual_intervals_7day is above zero on the parent system asset."
    else:
        snow_state = "ABSENT"
        snow_evidence = "actual_intervals_7day is zero on the parent system asset."
    oem = oem_name or MAPPING_GAP
    if oem == MAPPING_GAP and pipeline_gap:
        status = "UNMAPPED"
        reason = (
            "No live meter row in DATA_SOURCE_SITE_METER. Upstream interval is present and the parent "
            "system has actual_intervals_7day = 0. This is a mapping gap, not an offline device."
        )
    measured = _iso_day(last_measurement)
    return {
        "data_mode": "live",
        "population": "residential",
        "population_label": population_label or "Sunnova dataloggers",
        "originator": originator,
        "system_id": system_id,
        "monitor_asset_id": None if _monitor_id is None else str(_monitor_id),
        "system_asset_id": system_asset_id,
        "record_kind": "datalogger",
        "financial_account_id": financial_account_id,
        "sfdc_financial_account_id": financial_account_id,
        "contract_number": None,
        "account_name": None,
        "site_id": None,
        "site_key": None,
        "pid": None,
        "oem_id": None,
        "meter_serial": serial,
        "data_source_id": None,
        "oem_name": None if oem == MAPPING_GAP else oem,
        "oem_display": oem,
        "oem_verified": oem != MAPPING_GAP,
        "finance_type": finance_type,
        "finance_type_verified": bool(finance_type),
        "fund": None,
        "fund_verified": False,
        "asset_status": "In Service",
        "account_status": None,
        "expected": True,
        "expected_reason": None,
        "reporting_status": status,
        "status_reason": reason,
        "pipeline_gap": pipeline_gap,
        "pipeline_gap_detail": reason if pipeline_gap else None,
        "chip_status": status,
        "measurement_state": "PRESENT" if has_upstream else "ABSENT",
        "measurement_value": None,
        "measurement_evidence": "Interval count above zero on PRODUCTION_DAILY_SYS in the reporting window." if has_upstream else "No production row with interval_count above zero in the reporting window.",
        "last_measurement_on": measured,
        "last_ingested_on": None,
        "decoy_as_of_date": None,
        "window_days": window_days,
        "estimate_only": False,
        "oem_mapped": _stage("PRESENT" if oem != MAPPING_GAP else "ABSENT", oem),
        "source_reported": _stage("PRESENT" if has_upstream else "ABSENT", "PRODUCTION_DAILY_SYS"),
        "in_pdr_share": _stage("UNKNOWN", "The PDR share hop was not read for this row."),
        "in_snowflake_fact": _stage(snow_state, snow_evidence),
        "spear_configured": _stage("UNKNOWN", "SPEAR was not read for this row."),
        "spear_simulating": _stage("UNKNOWN", "SPEAR was not read for this row."),
        "billing_r": _stage("UNKNOWN", "Billing was not read for this row."),
        "extra_stages": [],
        "notes": [],
    }


def _session(connection):
    cursor = connection.cursor()
    config = session_config()
    cursor.execute(f"USE ROLE {config['role']}")
    cursor.execute(f"USE WAREHOUSE {config['warehouse']}")
    return cursor


def _query_args(filters: dict) -> dict:
    from app.live_book import book_bounds
    from app.live_sunnova import latest_complete_day

    latest = latest_complete_day()
    start, end, downstream = book_bounds(
        filters.get("window_days"),
        filters.get("window_start"),
        filters.get("window_end"),
        latest,
    )
    page = max(1, int(filters.get("page") or 1))
    size = coerce_page_size(int(filters.get("page_size") or 25))
    return {
        "start": start,
        "end": end,
        "downstream": downstream,
        "page": page,
        "size": size,
        "offset": (page - 1) * size,
        "window_days": (end - start).days + 1,
    }


def _unavailable_preset(filters: dict) -> dict | None:
    if filters.get("population") == "commercial":
        return _empty(
            int(filters.get("page") or 1),
            int(filters.get("page_size") or 25),
            "Not Available. Commercial sites were not queried. Database FLEET is not authorized for SUNPOWER_ANALYST.",
        )
    if filters.get("preset") == "24h":
        return _empty(int(filters.get("page") or 1), int(filters.get("page_size") or 25), LIVE_DETAIL_NOTE)
    if filters.get("fund"):
        return _empty(int(filters.get("page") or 1), int(filters.get("page_size") or 25))
    return None


def clear_live_detail_cache() -> None:
    """Drop paged detail results. The next explicit refresh or new query reads again."""
    with _DETAIL_LOCK:
        _DETAIL_CACHE.clear()


def _recall_detail(key: tuple):
    with _DETAIL_LOCK:
        hit = _DETAIL_CACHE.get(key)
    if hit is None:
        return None
    rows, filtered, unfiltered, size = hit
    return [dict(row) for row in rows], filtered, unfiltered, size


def _remember_detail(key: tuple, value: tuple) -> None:
    rows, filtered, unfiltered, size = value
    stored = ([dict(row) for row in rows], filtered, unfiltered, size)
    with _DETAIL_LOCK:
        _DETAIL_CACHE.pop(key, None)
        _DETAIL_CACHE[key] = stored
        while len(_DETAIL_CACHE) > _DETAIL_CACHE_LIMIT:
            _DETAIL_CACHE.pop(next(iter(_DETAIL_CACHE)))


def _execute_page(filters: dict, export: bool) -> tuple[list[dict], int, int, int]:
    skipped = _unavailable_preset(filters)
    if skipped is not None:
        return skipped["rows"], skipped["total"], skipped["unfiltered_total"], skipped["page_size"]
    args = _query_args(filters)
    built = build_live_detail_sql(
        start=args["start"],
        end=args["end"],
        downstream=args["downstream"],
        q=filters.get("q"),
        reporting_status=filters.get("reporting_status"),
        oem=filters.get("oem"),
        financial_account=filters.get("financial_account"),
        finance_type=filters.get("finance_type"),
        sort=filters.get("sort") or "system_id",
        sort_dir=filters.get("sort_dir") or "asc",
        limit=args["size"] if not export else 25,
        offset=0 if export else args["offset"],
        exceptions_only=bool(filters.get("exceptions_only")),
        pipeline_gap_only=bool(filters.get("pipeline_gap_only")),
        exact_id=filters.get("exact_id"),
        detail_q=filters.get("detail_q"),
        detail_q_field=filters.get("detail_q_field"),
        detail_oem=filters.get("detail_oem"),
        detail_finance_type=filters.get("detail_finance_type"),
        detail_financial_account=filters.get("detail_financial_account"),
        detail_reporting_status=filters.get("detail_reporting_status"),
        mapping_status=filters.get("mapping_status"),
        detail_mapping_status=filters.get("detail_mapping_status"),
    )
    sql = built["export_sql"] if export else built["page_sql"]
    cache_key = (bool(export), sql)
    cached = _recall_detail(cache_key)
    if cached is not None:
        return cached
    if os.getenv("PYTEST_CURRENT_TEST"):
        raise RuntimeError("Snowflake detail query is not run under pytest.")
    connection = connect_or_raise()
    cursor = None
    try:
        cursor = _session(connection)
        cursor.execute(sql)
        raw_rows = cursor.fetchall()
        if raw_rows:
            unfiltered = int(raw_rows[0][11])
            filtered = int(raw_rows[0][12])
        elif export:
            unfiltered = 0
            filtered = 0
        else:
            cursor.execute(built["count_sql"])
            counted = cursor.fetchone()
            unfiltered = int(counted[0])
            filtered = int(counted[1])
    finally:
        if cursor is not None:
            try:
                cursor.close()
            except Exception:
                pass
        connection.close()
    rows = [
        row for row in (
            _public_row(record, args["downstream"], args["window_days"])
            for record in raw_rows
        )
        if not is_synthetic_row(row)
    ]
    result = (rows, filtered, unfiltered, args["size"])
    _remember_detail(cache_key, result)
    return result


def _book_name(filters: dict) -> str | None:
    originator = (filters.get("originator") or "").strip()
    if originator and originator != "Sunnova":
        return originator
    return None


def fetch_monitor_page(**filters) -> dict:
    book = _book_name(filters)
    if book:
        from app.live_dispatch import fetch_book_page
        return fetch_book_page(book, filters)
    skipped = _unavailable_preset(filters)
    if skipped is not None:
        return skipped
    page = max(1, int(filters.get("page") or 1))
    rows, filtered, unfiltered, size = _execute_page(filters, export=False)
    return {
        "data_mode": "live",
        "total": filtered,
        "unfiltered_total": unfiltered,
        "page": page,
        "page_size": size,
        "rows": rows,
        "detail_message": None,
        "populations": {"residential": filtered, "commercial": 0},
    }


def fetch_monitor_export(**filters) -> list[dict]:
    book = _book_name(filters)
    if book:
        from app.live_dispatch import fetch_book_export
        return fetch_book_export(book, filters)
    skipped = _unavailable_preset(filters)
    if skipped is not None and skipped.get("detail_message"):
        raise RuntimeError(LIVE_DETAIL_NOTE)
    if skipped is not None:
        return []
    rows, _filtered, _unfiltered, _size = _execute_page(filters, export=True)
    return rows


def live_detail_rows_csv(rows: list[dict]) -> str:
    fields = list(CSV_FIELDS) + ["meter_serial"]
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=fields, extrasaction="ignore")
    writer.writeheader()
    for row in rows:
        if is_synthetic_row(row):
            continue
        writer.writerow({
            "data_mode": "live",
            "population": row.get("population") or "",
            "population_label": row.get("population_label") or "",
            "system_id": row.get("system_id") or "",
            "originator": row.get("originator") or "",
            "oem_display": row.get("oem_display") or "",
            "oem_verified": row.get("oem_verified") or "",
            "financial_account_id": row.get("financial_account_id") or "",
            "contract_number": row.get("contract_number") or "",
            "site_id": row.get("site_id") or "",
            "finance_type": row.get("finance_type") or "",
            "finance_type_verified": row.get("finance_type_verified") or "",
            "fund": row.get("fund") or "",
            "fund_verified": row.get("fund_verified") or "",
            "reporting_status": row.get("reporting_status") or "",
            "pipeline_gap": row.get("pipeline_gap") or "",
            "pipeline_gap_detail": row.get("pipeline_gap_detail") or "",
            "measurement_value": "" if row.get("measurement_value") is None else row.get("measurement_value"),
            "measurement_state": row.get("measurement_state") or "",
            "last_measurement_on": row.get("last_measurement_on") or "",
            "last_ingested_on": row.get("last_ingested_on") or "",
            "decoy_as_of_date": row.get("decoy_as_of_date") or "",
            "source_reported": (row.get("source_reported") or {}).get("state", ""),
            "in_pdr_share": (row.get("in_pdr_share") or {}).get("state", ""),
            "in_snowflake_fact": (row.get("in_snowflake_fact") or {}).get("state", ""),
            "spear_configured": (row.get("spear_configured") or {}).get("state", ""),
            "spear_simulating": (row.get("spear_simulating") or {}).get("state", ""),
            "window_days": row.get("window_days") or "",
            "status_reason": row.get("status_reason") or "",
            "meter_serial": row.get("meter_serial") or "",
        })
    return buffer.getvalue()

