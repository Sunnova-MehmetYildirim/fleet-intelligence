"""SunPower residential sites. Grain is SITE_KEY, not a datalogger serial.

Population: SP.PUBLIC.DIMSITE_ENERGY_CONTRACT_MDS.
Downstream: SP.PUBLIC.FACTPRODMETRICS_DAILY, date-filtered, non-null kWh.
Upstream Nightvision ingest is not a per-site Snowflake object, so the
upstream rate is unavailable. actual_intervals_7day is not used.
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
    unavailable_page,
)
from app.search_filters import (
    MULTI_SEP,
    equality_clause,
    identity_order,
    order_with_exact_rank,
    prefixed_order,
    search_clause,
    search_rank_sql,
)
from app.live_detail import coerce_page_size

_LOCK = threading.Lock()
_CACHE: dict[tuple, dict] = {}
_LATEST: dict[str, date | None] = {}
NO_OEM = "No OEM on SP fact"


def _calendar_days(column: str, start: date, end: date) -> str:
    """date is TIMESTAMP_NTZ. Compare the calendar day so the named end day is included."""
    return f"CAST({column} AS DATE) >= {sql_date(start)} AND CAST({column} AS DATE) <= {sql_date(end)}"


def latest_sql(today: date) -> str:
    return f"""
        SELECT MAX(CAST(date AS DATE))
        FROM SP.PUBLIC.FACTPRODMETRICS_DAILY
        WHERE solar_energy_production_kwh IS NOT NULL
          AND CAST(date AS DATE) < {sql_date(today)}
          AND site_key IN (
            SELECT site_key
            FROM SP.PUBLIC.DIMSITE_ENERGY_CONTRACT_MDS
            WHERE site_key IS NOT NULL
          )
    """


def latest_complete_day(today: date | None = None, force: bool = False) -> date | None:
    day = today or date.today()
    return cached_latest_day(_LOCK, _LATEST, day, force, lambda: read_max_date(latest_sql(day)))


def _population_where(
    finance_type: str | None,
    financial_account: str | None,
    exact_id: str | None,
    q: str | None,
    detail_q: str | None = None,
    detail_q_field: str | None = None,
    detail_finance_type: str | None = None,
    detail_financial_account: str | None = None,
) -> str:
    parts = ["site_key IS NOT NULL"]
    if finance_type == "(blank)":
        parts.append("finance_type IS NULL")
    elif finance_type and MULTI_SEP not in finance_type:
        parts.append(f"finance_type = {sql_str(finance_type)}")
    elif finance_type:
        clause = equality_clause("finance_type", finance_type, "finance_type IS NULL")
        if clause:
            parts.append(clause)
    if financial_account and MULTI_SEP not in financial_account:
        ident = sql_str(financial_account)
        parts.append(f"(energy_contract_id = {ident} OR contract_number = {ident})")
    elif financial_account:
        left = equality_clause("energy_contract_id", financial_account)
        right = equality_clause("contract_number", financial_account)
        if left and right:
            parts.append(f"({left} OR {right})")
    if exact_id:
        ident = sql_str(exact_id)
        parts.append(f"(site_key = {ident} OR contract_number = {ident} OR energy_contract_id = {ident})")
    for text in (q, detail_q):
        predicate, _rank = search_clause("sunpower", text)
        if predicate:
            parts.append(predicate)
    del detail_q_field
    finance_clause = equality_clause("finance_type", detail_finance_type, "finance_type IS NULL")
    if finance_clause:
        parts.append(finance_clause)
    if detail_financial_account:
        left = equality_clause("energy_contract_id", detail_financial_account)
        right = equality_clause("contract_number", detail_financial_account)
        if left and right:
            parts.append(f"({left} OR {right})")
    return " AND ".join(parts)


def build_aggregate_sql(start: date, end: date, finance_type: str | None = None, financial_account: str | None = None) -> dict[str, str]:
    where = _population_where(finance_type, financial_account, None, None)
    population = f"""
        pop AS (
          SELECT site_key,
                 MIN(finance_type) AS finance_type
          FROM SP.PUBLIC.DIMSITE_ENERGY_CONTRACT_MDS
          WHERE {where}
          GROUP BY site_key
        )"""
    totals = f"""
        WITH {population}
        SELECT COUNT(*) FROM pop"""
    finance = f"""
        WITH {population}
        SELECT COALESCE(finance_type, '(blank)'), COUNT(*)
        FROM pop
        GROUP BY 1
        ORDER BY 2 DESC"""
    downstream = f"""
        WITH {population},
        fact AS (
          SELECT DISTINCT site_key
          FROM SP.PUBLIC.FACTPRODMETRICS_DAILY
          WHERE {_calendar_days("date", start, end)}
            AND solar_energy_production_kwh IS NOT NULL
            AND site_key IN (SELECT site_key FROM pop)
        )
        SELECT COUNT(*) FROM fact"""
    return {"totals": totals, "finance": finance, "downstream": downstream}


def build_detail_sql(
    start: date,
    end: date,
    *,
    limit: int = 25,
    offset: int = 0,
    q: str | None = None,
    finance_type: str | None = None,
    financial_account: str | None = None,
    exact_id: str | None = None,
    detail_q: str | None = None,
    detail_q_field: str | None = None,
    detail_finance_type: str | None = None,
    detail_financial_account: str | None = None,
    sort: str | None = None,
    sort_dir: str | None = None,
) -> str:
    size = int(limit) if int(limit) == 5000 else coerce_page_size(int(limit))
    skip = max(0, int(offset))
    where = _population_where(
        finance_type,
        financial_account,
        exact_id,
        q,
        detail_q,
        detail_q_field,
        detail_finance_type,
        detail_financial_account,
    )
    base_order = identity_order("site_key", sort, sort_dir, {"system_id", "site_id"})
    order = order_with_exact_rank(base_order, search_rank_sql("sunpower", detail_q or q))
    final_order = order_with_exact_rank(
        prefixed_order(base_order, "detail_page."),
        search_rank_sql("sunpower", detail_q or q, "detail_page."),
    )
    return f"""
        WITH pop AS (
          SELECT site_key,
                 MIN(contract_number) AS contract_number,
                 MIN(energy_contract_id) AS energy_contract_id,
                 MIN(finance_type) AS finance_type
          FROM SP.PUBLIC.DIMSITE_ENERGY_CONTRACT_MDS
          WHERE {where}
          GROUP BY site_key
        ),
        counted AS (
          SELECT COUNT(*) AS filtered_total FROM pop
        ),
        detail_page AS (
          SELECT * FROM pop
          ORDER BY {order}
          LIMIT {size} OFFSET {skip}
        ),
        fact AS (
          SELECT site_key, MAX(date) AS last_measurement_on
          FROM SP.PUBLIC.FACTPRODMETRICS_DAILY
          WHERE {_calendar_days("date", start, end)}
            AND solar_energy_production_kwh IS NOT NULL
            AND site_key IN (SELECT site_key FROM detail_page)
          GROUP BY site_key
        )
        SELECT detail_page.site_key,
               detail_page.contract_number,
               detail_page.energy_contract_id,
               detail_page.finance_type,
               fact.last_measurement_on,
               counted.filtered_total
        FROM detail_page
        CROSS JOIN counted
        LEFT JOIN fact ON fact.site_key = detail_page.site_key
        ORDER BY {final_order}"""


def _fetch(start: str, end: str, finance_type: str | None, financial_account: str | None) -> dict:
    start_on = date.fromisoformat(start)
    end_on = date.fromisoformat(end)
    sql = build_aggregate_sql(start_on, end_on, finance_type, financial_account)

    def query(cursor):
        cursor.execute(sql["totals"])
        configured = int(cursor.fetchone()[0])
        cursor.execute(sql["finance"])
        finance = [(str(name), int(count)) for name, count in cursor.fetchall()]
        downstream = None
        blocker = None
        try:
            cursor.execute(sql["downstream"])
            downstream = int(cursor.fetchone()[0])
        except Exception as exc:
            blocker = f"SunPower downstream fact was not counted: {type(exc).__name__}."
        return configured, finance, downstream, blocker

    configured, finance, downstream, blocker = run_fetch("SunPower site totals", query)
    note = (
        "SunPower grain is a site (SITE_KEY on DIMSITE_ENERGY_CONTRACT_MDS), not a datalogger. "
        "STATUS_INDICATOR was not classified, so every contract row with a site key is in the population. "
        "Upstream Nightvision ingest is not a per-site Snowflake table, so the upstream rate is Not Available. "
        f"Downstream is sites with non-null SOLAR_ENERGY_PRODUCTION_KWH on FACTPRODMETRICS_DAILY from {start} to {end}. "
        "A missing fact row is missing telemetry, not an offline device and not a pipeline gap. "
        "OEM is Not Available: FACTPRODMETRICS_DAILY has no OEM column. "
        "These sites are not added to the Sunnova datalogger total. "
        "actual_intervals_7day is not used."
    )
    if blocker:
        note = f"{note} {blocker}"
    return {
        "queried_at": datetime.now(timezone.utc).isoformat(),
        "label": "SunPower sites",
        "unit": "sites",
        "configured": configured,
        "upstream": None,
        "upstream_status": "unavailable",
        "downstream": downstream,
        "downstream_status": "available" if downstream is not None else "unavailable",
        "unmapped": None,
        "unmapped_label": NO_OEM,
        "oems": [],
        "finance": finance,
        "window_start": start,
        "window_end": end,
        "provisional": True,
        "note": note,
        "upstream_detail": "Not Available. Nightvision ingest is not a per-site Snowflake object.",
        "downstream_detail": (
            "Sites with non-null solar_energy_production_kwh in the SQL window, divided by configured site keys."
            if downstream is not None
            else "Not Available. The date-filtered fact query did not finish."
        ),
        "exception_note": "Pipeline gaps are Not Available because upstream ingest was not read. Missing fact rows are not offline devices.",
        "group_title": "OEM is not on the SunPower fact",
        "status_title": "SunPower sites",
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
    if filters.get("oem") or filters.get("detail_oem"):
        return unavailable_page(
            int(filters.get("page") or 1),
            int(filters.get("page_size") or 25),
            "Not Available. SunPower FACTPRODMETRICS_DAILY has no OEM column.",
        )
    latest = latest_complete_day()
    start, end, _supported = book_bounds(filters.get("window_days"), filters.get("window_start"), filters.get("window_end"), latest)
    page = max(1, int(filters.get("page") or 1))
    size = coerce_page_size(int(filters.get("page_size") or 25))
    offset = 0 if filters.get("_export") else (page - 1) * size
    limit = 25 if filters.get("_export") else size
    if filters.get("_export"):
        limit = 5000
        offset = 0
    sql = build_detail_sql(
        start,
        end,
        limit=limit,
        offset=offset,
        q=filters.get("q"),
        finance_type=filters.get("finance_type"),
        financial_account=filters.get("financial_account"),
        exact_id=filters.get("exact_id"),
        detail_q=filters.get("detail_q"),
        detail_q_field=filters.get("detail_q_field"),
        detail_finance_type=filters.get("detail_finance_type"),
        detail_financial_account=filters.get("detail_financial_account"),
        sort=filters.get("sort"),
        sort_dir=filters.get("sort_dir"),
    )
    def query(cursor):
        cursor.execute(sql)
        return cursor.fetchall()

    raw = run_fetch("SunPower site page", query)
    window_days = (end - start).days + 1
    rows = []
    filtered = 0
    for site_key, contract, account, finance, last_day, total in raw:
        filtered = int(total)
        present = last_day is not None
        status = "REPORTING" if present else "MISSING"
        reason = (
            "Non-null solar_energy_production_kwh in FACTPRODMETRICS_DAILY for this SQL window."
            if present
            else "No non-null solar_energy_production_kwh in this SQL window. This is missing telemetry, not an offline device and not a pipeline gap."
        )
        rows.append(detail_row(
            originator="SunPower",
            population_label="SunPower sites",
            record_kind="site",
            system_id=str(site_key),
            financial_account_id=None if account is None else str(account),
            finance_type=None if finance is None else str(finance),
            oem_display=NO_OEM,
            meter_serial=None,
            site_id=None,
            site_key=str(site_key),
            pid=None,
            contract_number=None if contract is None else str(contract),
            reporting_status=status,
            status_reason=reason,
            pipeline_gap=False,
            last_measurement_on=_iso(last_day),
            window_days=window_days,
            measurement_state="PRESENT" if present else "UNKNOWN",
            measurement_evidence=reason,
            snow_state="PRESENT" if present else "UNKNOWN",
            snow_evidence=reason,
            source_state="UNKNOWN",
            source_evidence="Nightvision ingest is not a per-site Snowflake object.",
        ))
    return page_payload(rows, filtered, filtered, page, size)
