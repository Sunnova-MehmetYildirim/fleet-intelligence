"""Paged records for the confirmed pipeline-gap count.

The dashboard count is an aggregate. This module lists the same monitors:
upstream intervals in the reporting window and no downstream intervals.
It does not create Snowflake objects and does not invent rows.
"""

from __future__ import annotations

import os
from datetime import date

from app.live_book import COMMERCIAL_BLOCKER, book_bounds
from app.live_detail import (
    _population,
    _public_row,
    _session,
    _upstream,
    coerce_page_size,
    is_synthetic_row,
    order_with_exact_rank,
    search_rank_sql,
)
from app.live_detail import _order_by
from app.live_sunnova import WINDOW_END, WINDOW_START, confirmed_pipeline_gap, latest_complete_day
from app.search_filters import equality_clause, search_clause, unpack_terms
from app.snowflake_provider import connect_or_raise

SUNPOWER_GAP = (
    "Not Available. Pipeline gaps are Not Available because upstream ingest was not read. "
    "Missing fact rows are not offline devices."
)
GOODLEAP_GAP = (
    "Not Available. Pipeline gaps are Not Available without that downstream evidence. "
    "Missing telemetry is not a pipeline gap."
)
POSIGEN_GAP = (
    "Not Available. Downstream is Not Available, so these rows are not pipeline gaps. "
    "Missing intervals are not offline devices."
)
OEM_GAP = "Not available. Pipeline gaps are not split by OEM."
RECOVERY_GAP = "Not Available. Recovery classes were not read from Snowflake."
FUND_GAP = "Not Available. No validated fund list is returned by the current sources."
ACCOUNT_GAP = (
    "Not Available. No validated account list is returned without a full-fleet scan. Search by account ID."
)
MAPPING_GAP_FILTER = "Not Available. Mapping status is not a confirmed pipeline-gap filter."
RULE = (
    "A confirmed pipeline gap is matched upstream telemetry in PRODUCTION_DAILY_SYS "
    "for the reporting window and actual_intervals_7day = 0 on the parent system. "
    "Missing upstream telemetry is not a pipeline gap. "
    "A downstream interval without that upstream interval is not a pipeline gap."
)

_BOOK_REASONS = {
    "sunpower": SUNPOWER_GAP,
    "goodleap": GOODLEAP_GAP,
    "posigen": POSIGEN_GAP,
}


def is_confirmed_gap(has_upstream: bool, downstream_intervals: int | None, downstream_supported: bool) -> bool:
    """Same boolean as confirmed_pipeline_gap. None intervals means no downstream row."""
    if not downstream_supported or not has_upstream:
        return False
    intervals = 0 if downstream_intervals is None else int(downstream_intervals)
    return intervals == 0


def _segments(supported: bool, window_reason: str | None, *, commercial_page: bool) -> list[dict]:
    if commercial_page:
        sunnova = {
            "portfolio": "Sunnova",
            "grain": "dataloggers",
            "status": "unavailable",
            "reason": "Not Available. This page is the commercial segment. Residential dataloggers are not included.",
        }
    elif supported:
        sunnova = {"portfolio": "Sunnova", "grain": "dataloggers", "status": "available", "reason": None}
    else:
        sunnova = {"portfolio": "Sunnova", "grain": "dataloggers", "status": "unavailable", "reason": window_reason}
    return [
        sunnova,
        {"portfolio": "SunPower", "grain": "sites", "status": "unavailable", "reason": SUNPOWER_GAP},
        {"portfolio": "GoodLeap", "grain": "sites", "status": "unavailable", "reason": GOODLEAP_GAP},
        {"portfolio": "PosiGen", "grain": "pids", "status": "unavailable", "reason": POSIGEN_GAP},
        {"portfolio": "Commercial", "grain": "sites", "status": "unavailable", "reason": COMMERCIAL_BLOCKER},
    ]


def _window_reason(start: date, end: date) -> str:
    return (
        "Not Available. Downstream and the pipeline gap are available for "
        f"{WINDOW_START} to {WINDOW_END}. This period is {start.isoformat()} to {end.isoformat()}."
    )


def _bounds(window_days, window_start, window_end):
    latest = latest_complete_day()
    return book_bounds(window_days, window_start, window_end, latest)


def listing_decision(
    *,
    population: str,
    originator: str | None,
    fleet_type: str | None,
    oem: str | None,
    finance_type: str | None,
    recovery_type: str | None,
    fund: str | None,
    financial_account: str | None,
    mapping_status: str | None,
    window_days: int | None,
    window_start: date | None,
    window_end: date | None,
) -> dict:
    """Whether this filter set can list confirmed gaps. A block is not a zero."""
    del finance_type  # finance type narrows a list that already classified; it does not block
    fleet = {term.casefold() for term in unpack_terms(fleet_type)}
    commercial = (population or "").casefold() == "commercial" or fleet == {"commercial"}
    mixed = "commercial" in fleet and "residential" in fleet
    start, end, supported = _bounds(window_days, window_start, window_end)
    book = (originator or "").strip()
    book_key = book.casefold()

    def blocked(reason: str) -> dict:
        return {
            "list_rows": False,
            "reason": reason,
            "segments": _segments(supported, _window_reason(start, end), commercial_page=commercial),
            "start": start,
            "end": end,
            "downstream_supported": supported,
        }

    if unpack_terms(recovery_type):
        return blocked(RECOVERY_GAP)
    if unpack_terms(fund):
        return blocked(FUND_GAP)
    if unpack_terms(financial_account):
        return blocked(ACCOUNT_GAP)
    if unpack_terms(mapping_status):
        return blocked(MAPPING_GAP_FILTER)
    if mixed:
        return blocked("Not Available. Residential and commercial are separate populations and are not added together.")
    if commercial:
        return blocked(COMMERCIAL_BLOCKER)
    if book_key and book_key != "sunnova":
        reason = _BOOK_REASONS.get(book_key, f"Not Available. {book} has no confirmed pipeline-gap classification.")
        return blocked(reason)
    if unpack_terms(oem):
        return blocked(OEM_GAP)
    if not supported:
        return blocked(_window_reason(start, end))
    return {
        "list_rows": True,
        "reason": None,
        "segments": _segments(True, None, commercial_page=False),
        "start": start,
        "end": end,
        "downstream_supported": True,
    }


def _narrow_sql(q: str | None, finance_type: str | None, reporting_status: str | None) -> str:
    parts: list[str] = []
    predicate, _rank = search_clause("sunnova", q)
    if predicate:
        parts.append(predicate)
    finance = equality_clause("finance_type", finance_type, "finance_type IS NULL")
    if finance:
        parts.append(finance)
    terms = {term.upper() for term in unpack_terms(reporting_status)}
    if terms and "PIPELINE_GAP" not in terms:
        parts.append("1 = 0")
    if not parts:
        return ""
    return "WHERE " + " AND ".join(parts)


def build_pipeline_gap_sql(
    *,
    start: date,
    end: date,
    q: str | None = None,
    finance_type: str | None = None,
    reporting_status: str | None = None,
    sort: str = "system_id",
    sort_dir: str = "asc",
    limit: int = 25,
    offset: int = 0,
    export: bool = False,
) -> dict[str, str]:
    """SQL for one page of confirmed gaps. The predicate matches the dashboard count."""
    size = coerce_page_size(int(limit))
    skip = max(0, int(offset))
    population = _population(
        finance_type=None,
        financial_account=None,
        exact_id=None,
        oem=None,
        q=None,
    )
    predicate = confirmed_pipeline_gap("up.meter_serial_number", "down.min_intervals")
    safe_sort = "system_id" if sort in {"reporting_status", "chip_status"} else sort
    order = order_with_exact_rank(_order_by(safe_sort, sort_dir), search_rank_sql("sunnova", q))
    narrow = _narrow_sql(q, finance_type, reporting_status)
    page_clause = "" if export else f"\n      LIMIT {size} OFFSET {skip}"
    body = f"""
    WITH {population},
    {_upstream(start, end, "monitors")},
    downstream AS (
      SELECT asset_sfdc_id,
             MIN(COALESCE(actual_intervals_7day, 0)) AS min_intervals
      FROM SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_PDR.CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING
      WHERE asset_sfdc_id IN (SELECT system_asset_id FROM monitors)
      GROUP BY asset_sfdc_id
    ),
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
             down.min_intervals AS actual_intervals_7day,
             IFF({predicate}, TRUE, FALSE) AS pipeline_gap
      FROM searched s
      LEFT JOIN upstream up ON up.meter_serial_number = s.serial_number
      LEFT JOIN downstream down ON down.asset_sfdc_id = s.system_asset_id
    ),
    matched AS (
      SELECT * FROM classified
      WHERE {predicate}
    ),
    gaps AS (
      SELECT * FROM matched
      QUALIFY ROW_NUMBER() OVER (PARTITION BY monitor_asset_id ORDER BY system_id, financial_account_id, serial_number) = 1
    ),
    narrowed_rows AS (
      SELECT * FROM matched
      {narrow}
    ),
    narrowed AS (
      SELECT * FROM narrowed_rows
      QUALIFY ROW_NUMBER() OVER (PARTITION BY monitor_asset_id ORDER BY system_id, financial_account_id, serial_number) = 1
    ),
    detail_page AS (
      SELECT * FROM narrowed
      ORDER BY {order}{page_clause}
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
           (SELECT COUNT(*) FROM gaps) AS unfiltered_total,
           (SELECT COUNT(*) FROM narrowed) AS filtered_total
    FROM detail_page"""
    count_sql = f"""{body}
    SELECT (SELECT COUNT(*) FROM gaps) AS unfiltered_total,
           (SELECT COUNT(*) FROM narrowed) AS filtered_total"""
    return {"page_sql": page_sql, "count_sql": count_sql, "export_sql": page_sql}


def _empty_page(page: int, page_size: int, message: str | None, total: int | None, classified: bool) -> dict:
    size = coerce_page_size(page_size)
    return {
        "data_mode": "live",
        "total": total,
        "unfiltered_total": None if total is None else total,
        "classified": classified,
        "page": max(1, page),
        "page_size": size,
        "rows": [],
        "detail_message": message,
        "populations": {"residential": 0 if total is None else total, "commercial": 0},
    }


def _run(sql: str, count_sql: str) -> tuple[list[tuple], int | None, int | None]:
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
            return raw_rows, filtered, unfiltered
        cursor.execute(count_sql)
        counted = cursor.fetchone()
        if not counted:
            return [], 0, 0
        return [], int(counted[1]), int(counted[0])
    finally:
        if cursor is not None:
            try:
                cursor.close()
            except Exception:
                pass
        connection.close()


def fetch_pipeline_gap_page(**filters) -> dict:
    page = max(1, int(filters.get("page") or 1))
    size = coerce_page_size(int(filters.get("page_size") or 25))
    decision = listing_decision(
        population=filters.get("population") or "all",
        originator=filters.get("originator"),
        fleet_type=filters.get("fleet_type"),
        oem=filters.get("oem"),
        finance_type=filters.get("finance_type"),
        recovery_type=filters.get("recovery_type"),
        fund=filters.get("fund"),
        financial_account=filters.get("financial_account"),
        mapping_status=filters.get("mapping_status"),
        window_days=filters.get("window_days"),
        window_start=filters.get("window_start"),
        window_end=filters.get("window_end"),
    )
    if not decision["list_rows"]:
        payload = _empty_page(page, size, decision["reason"], None, False)
        payload["segments"] = decision["segments"]
        payload["rule"] = RULE
        return payload
    start, end = decision["start"], decision["end"]
    built = build_pipeline_gap_sql(
        start=start,
        end=end,
        q=filters.get("q"),
        finance_type=filters.get("finance_type"),
        reporting_status=filters.get("reporting_status"),
        sort=filters.get("sort") or "system_id",
        sort_dir=filters.get("sort_dir") or "asc",
        limit=size,
        offset=(page - 1) * size,
        export=False,
    )
    raw_rows, filtered, unfiltered = _run(built["page_sql"], built["count_sql"])
    window_days = (end - start).days + 1
    rows = [
        row for row in (_public_row(record, True, window_days) for record in raw_rows)
        if not is_synthetic_row(row)
    ]
    narrowed = bool((filters.get("q") or "").strip() or unpack_terms(filters.get("finance_type")) or _status_narrows(filters.get("reporting_status")))
    message = "No records match these filters." if filtered == 0 and narrowed else None
    return {
        "data_mode": "live",
        "total": filtered,
        "unfiltered_total": unfiltered,
        "classified": True,
        "page": page,
        "page_size": size,
        "rows": rows,
        "detail_message": message,
        "populations": {"residential": filtered, "commercial": 0},
        "segments": decision["segments"],
        "rule": RULE,
        "window_start": start.isoformat(),
        "window_end": end.isoformat(),
    }


def _status_narrows(reporting_status: str | None) -> bool:
    terms = {term.upper() for term in unpack_terms(reporting_status)}
    return bool(terms) and terms != {"PIPELINE_GAP"}


def unavailable_gap_csv(reason: str) -> str:
    """A header and one note row. No invented monitor, site, or PID."""
    import csv
    import io

    from app.metrics import CSV_FIELDS

    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=CSV_FIELDS)
    writer.writeheader()
    note = {field: "" for field in CSV_FIELDS}
    note["data_mode"] = "live"
    note["status_reason"] = reason
    writer.writerow(note)
    return buffer.getvalue()


def fetch_pipeline_gap_export(**filters) -> list[dict]:
    """Filtered confirmed gaps. Sunnova export is not page-capped."""
    decision = listing_decision(
        population=filters.get("population") or "all",
        originator=filters.get("originator"),
        fleet_type=filters.get("fleet_type"),
        oem=filters.get("oem"),
        finance_type=filters.get("finance_type"),
        recovery_type=filters.get("recovery_type"),
        fund=filters.get("fund"),
        financial_account=filters.get("financial_account"),
        mapping_status=filters.get("mapping_status"),
        window_days=filters.get("window_days"),
        window_start=filters.get("window_start"),
        window_end=filters.get("window_end"),
    )
    if not decision["list_rows"]:
        raise RuntimeError(decision["reason"] or "Not Available.")
    built = build_pipeline_gap_sql(
        start=decision["start"],
        end=decision["end"],
        q=filters.get("q"),
        finance_type=filters.get("finance_type"),
        reporting_status=filters.get("reporting_status"),
        sort=filters.get("sort") or "system_id",
        sort_dir=filters.get("sort_dir") or "asc",
        limit=25,
        offset=0,
        export=True,
    )
    raw_rows, _filtered, _unfiltered = _run(built["export_sql"], built["count_sql"])
    window_days = (decision["end"] - decision["start"]).days + 1
    return [
        row for row in (_public_row(record, True, window_days) for record in raw_rows)
        if not is_synthetic_row(row)
    ]
