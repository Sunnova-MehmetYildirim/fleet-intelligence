"""PosiGen tape PIDs. Grain is PID, not a Sunnova monitor serial.

Population: PUBLIC_POSIGEN_DATA_TAPE.
OEM: PUBLIC_POSIGEN_PID_OEMID, else the tape manufacturer.
Upstream: OEM_ID = DATA_SOURCE_SITE_METER.SITE_ID, then date-filtered
PRODUCTION_DAILY_SYS on that meter's serial.
Downstream monthly fact DATAMART_COMMON.FACT_ASSET_PRODUCTION_MONTHLY is not
in the catalog. actual_intervals_7day is not used.
"""

from __future__ import annotations

import threading
from datetime import date, datetime, timezone

from app.live_book import (
    book_bounds,
    cached_latest_day,
    detail_row,
    page_payload,
    pytest_skips_books,
    read_max_date,
    run_fetch,
    sql_date,
    sql_str,
)
from app.live_detail import coerce_page_size
from app.search_filters import (
    MULTI_SEP,
    equality_clause,
    identity_order,
    order_with_exact_rank,
    prefixed_order,
    search_clause,
    search_rank_sql,
)

_LOCK = threading.Lock()
_CACHE: dict[tuple, dict] = {}
_LATEST: dict[str, date | None] = {}
NO_METER = "No PDR meter for OEM_ID"
TAPE = "SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_POSIGEN.PUBLIC_POSIGEN_DATA_TAPE"
CROSSWALK = "SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_POSIGEN.PUBLIC_POSIGEN_PID_OEMID"


def latest_sql(today: date) -> str:
    return f"""
        WITH pop AS (
          SELECT oem_id
          FROM {TAPE}
          WHERE oem_id IS NOT NULL
        ),
        meters AS (
          SELECT meter_serial_number
          FROM PRD_RPT.PDR.DATA_SOURCE_SITE_METER
          WHERE _fivetran_deleted = FALSE
            AND site_id IN (SELECT oem_id FROM pop)
        )
        SELECT MAX(p.production_date)
        FROM PRD_RPT.PDR.PRODUCTION_DAILY_SYS p
        WHERE p._fivetran_deleted = FALSE
          AND p.interval_count > 0
          AND p.production_date < {sql_date(today)}
          AND p.meter_serial_number IN (SELECT meter_serial_number FROM meters)
    """


def latest_complete_day(today: date | None = None, force: bool = False) -> date | None:
    day = today or date.today()
    return cached_latest_day(_LOCK, _LATEST, day, force, lambda: read_max_date(latest_sql(day)))


def _where(
    finance_type: str | None,
    financial_account: str | None,
    exact_id: str | None,
    q: str | None,
    detail_q: str | None = None,
    detail_q_field: str | None = None,
    detail_finance_type: str | None = None,
    detail_financial_account: str | None = None,
) -> str:
    parts = ["pid IS NOT NULL"]
    if finance_type == "(blank)":
        parts.append("contract_type IS NULL")
    elif finance_type and MULTI_SEP not in finance_type:
        parts.append(f"contract_type = {sql_str(finance_type)}")
    elif finance_type:
        clause = equality_clause("contract_type", finance_type, "contract_type IS NULL")
        if clause:
            parts.append(clause)
    if financial_account and MULTI_SEP not in financial_account:
        ident = sql_str(financial_account)
        parts.append(f"(account_opp_id = {ident} OR contract_number = {ident})")
    elif financial_account:
        left = equality_clause("account_opp_id", financial_account)
        right = equality_clause("contract_number", financial_account)
        if left and right:
            parts.append(f"({left} OR {right})")
    if exact_id:
        ident = sql_str(exact_id)
        parts.append(f"(pid = {ident} OR oem_id = {ident} OR contract_number = {ident} OR account_opp_id = {ident})")
    del q, detail_q, detail_q_field
    finance_clause = equality_clause("contract_type", detail_finance_type, "contract_type IS NULL")
    if finance_clause:
        parts.append(finance_clause)
    if detail_financial_account:
        left = equality_clause("account_opp_id", detail_financial_account)
        right = equality_clause("contract_number", detail_financial_account)
        if left and right:
            parts.append(f"({left} OR {right})")
    return " AND ".join(parts)


def _pop(where: str) -> str:
    return f"""
        tape AS (
          SELECT pid,
                 MIN(oem_id) AS oem_id,
                 MIN(contract_type) AS contract_type,
                 MIN(contract_number) AS contract_number,
                 MIN(account_opp_id) AS account_opp_id,
                 MIN(manufacturer) AS manufacturer
          FROM {TAPE}
          WHERE {where}
          GROUP BY pid
        ),
        pop AS (
          SELECT tape.pid,
                 tape.oem_id,
                 tape.contract_type,
                 tape.contract_number,
                 tape.account_opp_id,
                 COALESCE(walk.manufacturer, tape.manufacturer) AS manufacturer
          FROM tape
          LEFT JOIN {CROSSWALK} walk ON walk.pid = tape.pid
        )"""


def build_aggregate_sql(start: date, end: date, finance_type: str | None = None, financial_account: str | None = None) -> dict[str, str]:
    where = _where(finance_type, financial_account, None, None)
    body = f"""
        WITH {_pop(where)},
        meters AS (
          SELECT site_id, meter_serial_number
          FROM PRD_RPT.PDR.DATA_SOURCE_SITE_METER
          WHERE _fivetran_deleted = FALSE
            AND site_id IN (SELECT oem_id FROM pop WHERE oem_id IS NOT NULL)
        ),
        upstream AS (
          SELECT meter_serial_number
          FROM PRD_RPT.PDR.PRODUCTION_DAILY_SYS
          WHERE _fivetran_deleted = FALSE
            AND interval_count > 0
            AND production_date >= {sql_date(start)}
            AND production_date <= {sql_date(end)}
            AND meter_serial_number IN (SELECT meter_serial_number FROM meters)
          GROUP BY meter_serial_number
        ),
        marked AS (
          SELECT pop.pid,
                 COALESCE(pop.manufacturer, '{NO_METER}') AS manufacturer,
                 MAX(IFF(meters.site_id IS NOT NULL, 1, 0)) AS has_meter,
                 MAX(IFF(upstream.meter_serial_number IS NOT NULL, 1, 0)) AS has_interval
          FROM pop
          LEFT JOIN meters ON meters.site_id = pop.oem_id
          LEFT JOIN upstream ON upstream.meter_serial_number = meters.meter_serial_number
          GROUP BY pop.pid, COALESCE(pop.manufacturer, '{NO_METER}')
        )"""
    totals = body + """
        SELECT COUNT(*),
               COUNT_IF(has_meter = 0),
               COUNT_IF(has_interval = 1)
        FROM marked"""
    oems = body + """
        SELECT manufacturer, COUNT(*), COUNT_IF(has_interval = 1)
        FROM marked
        GROUP BY 1
        ORDER BY 2 DESC"""
    finance = f"""
        WITH {_pop(where)}
        SELECT COALESCE(contract_type, '(blank)'), COUNT(*)
        FROM pop
        GROUP BY 1
        ORDER BY 2 DESC"""
    return {"totals": totals, "oems": oems, "finance": finance}


def build_detail_sql(
    start: date,
    end: date,
    *,
    limit: int = 25,
    offset: int = 0,
    q: str | None = None,
    finance_type: str | None = None,
    financial_account: str | None = None,
    oem: str | None = None,
    exact_id: str | None = None,
    detail_q: str | None = None,
    detail_q_field: str | None = None,
    detail_oem: str | None = None,
    detail_finance_type: str | None = None,
    detail_financial_account: str | None = None,
    sort: str | None = None,
    sort_dir: str | None = None,
) -> str:
    size = int(limit) if int(limit) == 5000 else coerce_page_size(int(limit))
    skip = max(0, int(offset))
    where = _where(
        finance_type,
        financial_account,
        exact_id,
        q,
        detail_q,
        detail_q_field,
        detail_finance_type,
        detail_financial_account,
    )
    oem_parts: list[str] = []
    for value in (oem, detail_oem):
        if value == NO_METER:
            oem_parts.append("has_meter = 0")
        elif value and MULTI_SEP not in value:
            oem_parts.append(f"manufacturer = {sql_str(value)}")
        elif value:
            clause = equality_clause("manufacturer", value)
            if clause:
                oem_parts.append(clause)
    for text in (q, detail_q):
        predicate, _rank = search_clause("posigen", text)
        if predicate:
            oem_parts.append(predicate)
    oem_sql = f"WHERE {' AND '.join(oem_parts)}" if oem_parts else ""
    base_order = identity_order("pid", sort, sort_dir, {"system_id", "pid"})
    order = order_with_exact_rank(base_order, search_rank_sql("posigen", detail_q or q))
    final_order = order_with_exact_rank(
        prefixed_order(base_order, "detail_page."),
        search_rank_sql("posigen", detail_q or q, "detail_page."),
    )
    return f"""
        WITH {_pop(where)},
        meters AS (
          SELECT site_id, MIN(meter_serial_number) AS meter_serial_number
          FROM PRD_RPT.PDR.DATA_SOURCE_SITE_METER
          WHERE _fivetran_deleted = FALSE
            AND site_id IN (SELECT oem_id FROM pop WHERE oem_id IS NOT NULL)
          GROUP BY site_id
        ),
        shaped AS (
          SELECT pop.pid,
                 pop.oem_id,
                 pop.contract_number,
                 pop.account_opp_id,
                 pop.contract_type,
                 COALESCE(pop.manufacturer, '{NO_METER}') AS manufacturer,
                 meters.meter_serial_number,
                 IFF(meters.site_id IS NULL, 0, 1) AS has_meter
          FROM pop
          LEFT JOIN meters ON meters.site_id = pop.oem_id
        ),
        filtered AS (
          SELECT * FROM shaped
          {oem_sql}
        ),
        counted AS (
          SELECT COUNT(*) AS filtered_total FROM filtered
        ),
        detail_page AS (
          SELECT * FROM filtered
          ORDER BY {order}
          LIMIT {size} OFFSET {skip}
        ),
        upstream AS (
          SELECT meter_serial_number, MAX(production_date) AS last_measurement_on
          FROM PRD_RPT.PDR.PRODUCTION_DAILY_SYS
          WHERE _fivetran_deleted = FALSE
            AND interval_count > 0
            AND production_date >= {sql_date(start)}
            AND production_date <= {sql_date(end)}
            AND meter_serial_number IN (SELECT meter_serial_number FROM detail_page WHERE meter_serial_number IS NOT NULL)
          GROUP BY meter_serial_number
        )
        SELECT detail_page.pid,
               detail_page.oem_id,
               detail_page.account_opp_id,
               detail_page.contract_type,
               detail_page.manufacturer,
               detail_page.meter_serial_number,
               detail_page.contract_number,
               detail_page.has_meter,
               upstream.last_measurement_on,
               counted.filtered_total
        FROM detail_page
        CROSS JOIN counted
        LEFT JOIN upstream ON upstream.meter_serial_number = detail_page.meter_serial_number
        ORDER BY {final_order}"""


def _fetch(start: str, end: str, finance_type: str | None, financial_account: str | None) -> dict:
    sql = build_aggregate_sql(date.fromisoformat(start), date.fromisoformat(end), finance_type, financial_account)

    def query(cursor):
        cursor.execute(sql["totals"])
        configured, unmapped, upstream = (int(value) for value in cursor.fetchone())
        cursor.execute(sql["oems"])
        oems = [(str(name), int(count), int(recent)) for name, count, recent in cursor.fetchall()]
        cursor.execute(sql["finance"])
        finance = [(str(name), int(count)) for name, count in cursor.fetchall()]
        return configured, unmapped, upstream, oems, finance

    configured, unmapped, upstream, oems, finance = run_fetch("PosiGen PID totals", query)
    note = (
        "PosiGen grain is a tape PID, not a datalogger and not a Sunnova monitor. "
        f"Upstream is an interval on PRODUCTION_DAILY_SYS from {start} to {end} for a meter whose "
        "DATA_SOURCE_SITE_METER.SITE_ID equals the tape OEM_ID. "
        "No meter row is unmapped, not offline. No interval is missing telemetry, not a pipeline gap and not proof the device is offline. "
        "Downstream is Not Available: DATAMART_COMMON.FACT_ASSET_PRODUCTION_MONTHLY is not in this catalog, "
        "and actual_intervals_7day is only valid for Sunnova parent assets. "
        "PIDs are not added to the Sunnova datalogger total."
    )
    return {
        "queried_at": datetime.now(timezone.utc).isoformat(),
        "label": "PosiGen PIDs",
        "unit": "pids",
        "configured": configured,
        "upstream": upstream,
        "upstream_status": "available",
        "downstream": None,
        "downstream_status": "unavailable",
        "unmapped": unmapped,
        "unmapped_label": NO_METER,
        "oems": oems,
        "finance": finance,
        "window_start": start,
        "window_end": end,
        "provisional": True,
        "note": note,
        "upstream_detail": "PIDs with an upstream interval in the SQL window, divided by tape PIDs. The OEM_ID to SITE_ID join is the documented meter map.",
        "downstream_detail": "Not Available. The monthly production fact is not in the catalog.",
        "exception_note": "Downstream is Not Available, so these rows are not pipeline gaps. Missing intervals are not offline devices.",
        "group_title": "PosiGen upstream rate by manufacturer",
        "status_title": "PosiGen PIDs",
    }


def load_facts(window_days=None, window_start=None, window_end=None, finance_type=None, financial_account=None, force=False) -> dict:
    latest = latest_complete_day(force=force)
    start, end, _supported = book_bounds(window_days, window_start, window_end, latest)
    key = (start.isoformat(), end.isoformat(), finance_type or "", financial_account or "")
    with _LOCK:
        if key in _CACHE and not force:
            return dict(_CACHE[key])
        fetched = _fetch(*key)
        fetched["latest_available_on"] = latest.isoformat() if latest else None
        _CACHE[key] = fetched
        return dict(fetched)


def _iso(value) -> str | None:
    if value is None:
        return None
    if hasattr(value, "isoformat"):
        return value.isoformat()[:10]
    text = str(value)
    return text[:10] if text else None


def fetch_page(**filters) -> dict:
    if pytest_skips_books():
        raise RuntimeError("Snowflake detail query is not run under pytest.")
    latest = latest_complete_day()
    start, end, _supported = book_bounds(filters.get("window_days"), filters.get("window_start"), filters.get("window_end"), latest)
    page = max(1, int(filters.get("page") or 1))
    size = coerce_page_size(int(filters.get("page_size") or 25))
    limit = 5000 if filters.get("_export") else size
    offset = 0 if filters.get("_export") else (page - 1) * size
    sql = build_detail_sql(
        start,
        end,
        limit=limit,
        offset=offset,
        q=filters.get("q"),
        finance_type=filters.get("finance_type"),
        financial_account=filters.get("financial_account"),
        oem=filters.get("oem"),
        exact_id=filters.get("exact_id"),
        detail_q=filters.get("detail_q"),
        detail_q_field=filters.get("detail_q_field"),
        detail_oem=filters.get("detail_oem"),
        detail_finance_type=filters.get("detail_finance_type"),
        detail_financial_account=filters.get("detail_financial_account"),
        sort=filters.get("sort"),
        sort_dir=filters.get("sort_dir"),
    )

    def query(cursor):
        cursor.execute(sql)
        return cursor.fetchall()

    raw = run_fetch("PosiGen PID page", query)
    window_days = (end - start).days + 1
    rows = []
    filtered = 0
    for pid, oem_id, account, finance, manufacturer, serial, contract, has_meter, last_day, total in raw:
        filtered = int(total)
        present = last_day is not None
        oem = NO_METER if not has_meter else (manufacturer or "Unspecified")
        if oem == NO_METER:
            status = "UNMAPPED"
            reason = "OEM_ID has no DATA_SOURCE_SITE_METER.SITE_ID row. This is a mapping gap, not an offline device."
        elif present:
            status = "UNKNOWN"
            reason = "Upstream interval is present. Downstream monthly production is Not Available, so this is not a pipeline gap."
        else:
            status = "MISSING"
            reason = "No upstream interval in this SQL window. This is missing telemetry, not an offline device and not a pipeline gap."
        record = detail_row(
            originator="PosiGen",
            population_label="PosiGen PIDs",
            record_kind="pid",
            system_id=str(pid),
            financial_account_id=None if account is None else str(account),
            finance_type=None if finance is None else str(finance),
            oem_display=str(oem),
            meter_serial=None if serial is None else str(serial),
            site_id=None,
            site_key=None,
            pid=str(pid),
            contract_number=None if contract is None else str(contract),
            reporting_status=status,
            status_reason=reason,
            pipeline_gap=False,
            last_measurement_on=_iso(last_day),
            window_days=window_days,
            measurement_state="PRESENT" if present else "ABSENT",
            measurement_evidence=reason,
            snow_state="UNKNOWN",
            snow_evidence="Monthly production fact is not in the catalog.",
            source_state="PRESENT" if present else "ABSENT",
            source_evidence="PRODUCTION_DAILY_SYS via OEM_ID = DATA_SOURCE_SITE_METER.SITE_ID",
        )
        record["oem_id"] = None if oem_id is None else str(oem_id)
        rows.append(record)
    return page_payload(rows, filtered, filtered, page, size)
