"""GoodLeap sites. Grain is SITE_ID on the system design, not a datalogger.

Population: PUBLIC_SSM_GOODLEAP.PUBLIC_SYSTEM_DESIGN.
Upstream: PUBLIC_PRODUCTION_DATA, date-filtered, non-null kWh.
Downstream daily fact was not used. FACT_ASSET_SOLAR_TELEMETRY_DAILY has no
originator column and was not confirmed as a safe GoodLeap-only join.
actual_intervals_7day is not used.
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
NO_OEM = "No manufacturer"
DESIGN = "SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_GOODLEAP.PUBLIC_SYSTEM_DESIGN"
PRODUCTION = "SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_GOODLEAP.PUBLIC_PRODUCTION_DATA"


def latest_sql(today: date) -> str:
    return f"""
        SELECT MAX(production_date)
        FROM {PRODUCTION}
        WHERE energy_produced_kwh IS NOT NULL
          AND production_date < {sql_date(today)}
          AND site_id IN (SELECT site_id FROM {DESIGN})
    """


def latest_complete_day(today: date | None = None, force: bool = False) -> date | None:
    day = today or date.today()
    return cached_latest_day(_LOCK, _LATEST, day, force, lambda: read_max_date(latest_sql(day)))


def _where(
    finance_type: str | None,
    financial_account: str | None,
    oem: str | None,
    exact_id: str | None,
    q: str | None,
    detail_q: str | None = None,
    detail_q_field: str | None = None,
    detail_oem: str | None = None,
    detail_finance_type: str | None = None,
    detail_financial_account: str | None = None,
) -> str:
    parts = ["site_id IS NOT NULL"]
    if finance_type == "(blank)":
        parts.append("contract_type IS NULL")
    elif finance_type and MULTI_SEP not in finance_type:
        parts.append(f"contract_type = {sql_str(finance_type)}")
    elif finance_type:
        clause = equality_clause("contract_type", finance_type, "contract_type IS NULL")
        if clause:
            parts.append(clause)
    if financial_account and MULTI_SEP not in financial_account:
        parts.append(f"finance_account_id = {sql_str(financial_account)}")
    elif financial_account:
        clause = equality_clause("finance_account_id", financial_account)
        if clause:
            parts.append(clause)
    if oem == NO_OEM:
        parts.append("manufacturer IS NULL")
    elif oem and MULTI_SEP not in oem:
        parts.append(f"manufacturer = {sql_str(oem)}")
    elif oem:
        clause = equality_clause("manufacturer", oem, "manufacturer IS NULL")
        if clause:
            parts.append(clause)
    if exact_id:
        ident = sql_str(exact_id)
        parts.append(f"(site_id = {ident} OR finance_account_id = {ident})")
    for text in (q, detail_q):
        predicate, _rank = search_clause("goodleap", text)
        if predicate:
            parts.append(predicate)
    del detail_q_field
    oem_clause = equality_clause("manufacturer", detail_oem, "manufacturer IS NULL")
    if oem_clause:
        parts.append(oem_clause)
    finance_clause = equality_clause("contract_type", detail_finance_type, "contract_type IS NULL")
    if finance_clause:
        parts.append(finance_clause)
    account_clause = equality_clause("finance_account_id", detail_financial_account)
    if account_clause:
        parts.append(account_clause)
    return " AND ".join(parts)


def build_aggregate_sql(start: date, end: date, finance_type: str | None = None, financial_account: str | None = None) -> dict[str, str]:
    where = _where(finance_type, financial_account, None, None, None)
    population = f"""
        pop AS (
          SELECT site_id,
                 MIN(finance_account_id) AS finance_account_id,
                 MIN(contract_type) AS contract_type,
                 MIN(manufacturer) AS manufacturer
          FROM {DESIGN}
          WHERE {where}
          GROUP BY site_id
        )"""
    totals = f"""
        WITH {population},
        upstream AS (
          SELECT site_id
          FROM {PRODUCTION}
          WHERE production_date >= {sql_date(start)}
            AND production_date <= {sql_date(end)}
            AND energy_produced_kwh IS NOT NULL
            AND site_id IN (SELECT site_id FROM pop)
          GROUP BY site_id
        )
        SELECT
          (SELECT COUNT(*) FROM pop),
          (SELECT COUNT(*) FROM upstream),
          (SELECT COUNT(*) FROM pop WHERE manufacturer IS NULL)"""
    oems = f"""
        WITH {population},
        upstream AS (
          SELECT site_id
          FROM {PRODUCTION}
          WHERE production_date >= {sql_date(start)}
            AND production_date <= {sql_date(end)}
            AND energy_produced_kwh IS NOT NULL
            AND site_id IN (SELECT site_id FROM pop)
          GROUP BY site_id
        )
        SELECT COALESCE(pop.manufacturer, '{NO_OEM}'),
               COUNT(*),
               COUNT(upstream.site_id)
        FROM pop
        LEFT JOIN upstream ON upstream.site_id = pop.site_id
        GROUP BY 1
        ORDER BY 2 DESC"""
    finance = f"""
        WITH {population}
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
        oem,
        exact_id,
        q,
        detail_q,
        detail_q_field,
        detail_oem,
        detail_finance_type,
        detail_financial_account,
    )
    base_order = identity_order("site_id", sort, sort_dir, {"system_id", "site_id"})
    order = order_with_exact_rank(base_order, search_rank_sql("goodleap", detail_q or q))
    final_order = order_with_exact_rank(
        prefixed_order(base_order, "detail_page."),
        search_rank_sql("goodleap", detail_q or q, "detail_page."),
    )
    return f"""
        WITH pop AS (
          SELECT site_id,
                 MIN(finance_account_id) AS finance_account_id,
                 MIN(contract_type) AS contract_type,
                 MIN(manufacturer) AS manufacturer
          FROM {DESIGN}
          WHERE {where}
          GROUP BY site_id
        ),
        counted AS (
          SELECT COUNT(*) AS filtered_total FROM pop
        ),
        detail_page AS (
          SELECT * FROM pop
          ORDER BY {order}
          LIMIT {size} OFFSET {skip}
        ),
        upstream AS (
          SELECT site_id, MAX(production_date) AS last_measurement_on
          FROM {PRODUCTION}
          WHERE production_date >= {sql_date(start)}
            AND production_date <= {sql_date(end)}
            AND energy_produced_kwh IS NOT NULL
            AND site_id IN (SELECT site_id FROM detail_page)
          GROUP BY site_id
        )
        SELECT detail_page.site_id,
               detail_page.finance_account_id,
               detail_page.contract_type,
               detail_page.manufacturer,
               upstream.last_measurement_on,
               counted.filtered_total
        FROM detail_page
        CROSS JOIN counted
        LEFT JOIN upstream ON upstream.site_id = detail_page.site_id
        ORDER BY {final_order}"""


def _fetch(start: str, end: str, finance_type: str | None, financial_account: str | None) -> dict:
    sql = build_aggregate_sql(date.fromisoformat(start), date.fromisoformat(end), finance_type, financial_account)

    def query(cursor):
        cursor.execute(sql["totals"])
        configured, upstream, unmapped = (int(value) for value in cursor.fetchone())
        cursor.execute(sql["oems"])
        oems = [(str(name), int(count), int(recent)) for name, count, recent in cursor.fetchall()]
        cursor.execute(sql["finance"])
        finance = [(str(name), int(count)) for name, count in cursor.fetchall()]
        return configured, upstream, unmapped, oems, finance

    configured, upstream, unmapped, oems, finance = run_fetch("GoodLeap site totals", query)
    note = (
        "GoodLeap grain is a site (SITE_ID on PUBLIC_SYSTEM_DESIGN), not a datalogger. "
        f"Upstream is a non-null ENERGY_PRODUCED_KWH on PUBLIC_PRODUCTION_DATA from {start} to {end}. "
        "Null kWh is missing evidence, not zero production and not an offline device. "
        "Downstream is Not Available: FACT_ASSET_SOLAR_TELEMETRY_DAILY was not joined because ASSET_ID collides across portfolios. "
        "Pipeline gaps are Not Available without that downstream evidence. "
        "A blank manufacturer is unmapped, not offline. "
        "These sites are not added to the Sunnova datalogger total. "
        "actual_intervals_7day is not used."
    )
    return {
        "queried_at": datetime.now(timezone.utc).isoformat(),
        "label": "GoodLeap sites",
        "unit": "sites",
        "configured": configured,
        "upstream": upstream,
        "upstream_status": "available",
        "downstream": None,
        "downstream_status": "unavailable",
        "unmapped": unmapped,
        "unmapped_label": NO_OEM,
        "oems": oems,
        "finance": finance,
        "window_start": start,
        "window_end": end,
        "provisional": True,
        "note": note,
        "upstream_detail": "Sites with non-null energy_produced_kwh in the SQL window, divided by configured sites.",
        "downstream_detail": "Not Available. The shared daily fact is not a GoodLeap identity.",
        "exception_note": (
            "Showing sites with no non-null production kWh in this period would be missing telemetry, not a pipeline gap. "
            "Downstream was not queried."
        ),
        "group_title": "GoodLeap upstream rate by manufacturer",
        "status_title": "GoodLeap sites",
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

    raw = run_fetch("GoodLeap site page", query)
    window_days = (end - start).days + 1
    rows = []
    filtered = 0
    for site_id, account, finance, manufacturer, last_day, total in raw:
        filtered = int(total)
        present = last_day is not None
        oem = manufacturer or NO_OEM
        status = "UNKNOWN" if present else "MISSING"
        reason = (
            "Non-null energy_produced_kwh in PUBLIC_PRODUCTION_DATA. Downstream status is Not Available."
            if present
            else "No non-null energy_produced_kwh in this SQL window. This is missing telemetry, not an offline device and not a pipeline gap."
        )
        if oem == NO_OEM:
            status = "UNMAPPED"
            reason = "No manufacturer on PUBLIC_SYSTEM_DESIGN. This is a mapping gap, not an offline device."
        rows.append(detail_row(
            originator="GoodLeap",
            population_label="GoodLeap sites",
            record_kind="site",
            system_id=str(site_id),
            financial_account_id=None if account is None else str(account),
            finance_type=None if finance is None else str(finance),
            oem_display=str(oem),
            meter_serial=None,
            site_id=str(site_id),
            site_key=None,
            pid=None,
            contract_number=None,
            reporting_status=status,
            status_reason=reason,
            pipeline_gap=False,
            last_measurement_on=_iso(last_day),
            window_days=window_days,
            measurement_state="PRESENT" if present else "ABSENT",
            measurement_evidence=reason,
            snow_state="UNKNOWN",
            snow_evidence="Downstream daily fact was not joined for GoodLeap.",
            source_state="PRESENT" if present else "ABSENT",
            source_evidence="PUBLIC_PRODUCTION_DATA",
        ))
    return page_payload(rows, filtered, filtered, page, size)
