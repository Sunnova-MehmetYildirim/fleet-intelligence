"""Read-only Sunnova datalogger totals for the overview.

Runs only when SNOWFLAKE_LIVE=true. Selects aggregated counts. Does not
create objects or write rows. The result is cached for this process.
"""

from __future__ import annotations

import os
import threading
from datetime import date, datetime, timedelta, timezone

from app.recovery_live import overview_recovery
from app.snowflake_provider import connect_or_raise, mark_error, mark_success, session_config

_LOCK = threading.Lock()
_CACHE: dict[tuple[str, str], dict] = {}
_LATEST: dict[str, date | None] = {}

WINDOW_START = "2026-11-22"
WINDOW_END = "2026-11-28"
DAY_WINDOWS = {3, 7, 14, 21, 30, 60, 90}
MAPPING_GAP = "No live meter row"


def confirmed_pipeline_gap(upstream_serial: str, intervals: str) -> str:
    """Matched upstream interval and missing downstream intervals for that window.

    Missing upstream telemetry is not a gap. Downstream intervals without the
    upstream interval are not a gap. The dashboard count uses this predicate
    with the monitor serial and actual_intervals_7day aliases.
    """
    return f"{upstream_serial} IS NOT NULL AND COALESCE({intervals}, 0) = 0"


def resolve_reporting_window(
    window_days: int | None,
    window_start: date | None,
    window_end: date | None,
    latest_complete: date | None = None,
    today: date | None = None,
) -> tuple[date, date, bool]:
    """Inclusive production dates. Downstream is only the validated 7-day cut.

    Preset windows end on the latest complete telemetry day when one is supplied.
    A day that is still today is incomplete and is not used. No earlier day is
    invented when that is the only observation. WINDOW_END remains the fallback
    and the only period where the rolling downstream metric is valid.
    """
    if window_start and window_end:
        start, end = window_start, window_end
    else:
        days = window_days if window_days in DAY_WINDOWS else 7
        end = latest_complete
        if today is not None and end is not None and end >= today:
            end = None
        if end is None:
            end = date.fromisoformat(WINDOW_END)
        start = end - timedelta(days=days - 1)
    downstream = start.isoformat() == WINDOW_START and end.isoformat() == WINDOW_END
    return start, end, downstream


def latest_sql(today: date) -> str:
    """Latest Sunnova production day before today. Today stays out because it is incomplete."""
    bound = today.isoformat()
    if len(bound) != 10 or bound[4] != "-" or bound[7] != "-":
        raise ValueError("Reporting period dates must be YYYY-MM-DD.")
    return f"""
        WITH monitors AS (
          SELECT mon.serial_number AS meter_serial_number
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
            AND fin.originator_formula_c = 'Sunnova'
        )
        SELECT MAX(p.production_date)
        FROM PRD_RPT.PDR.PRODUCTION_DAILY_SYS p
        WHERE p._fivetran_deleted = FALSE
          AND p.interval_count > 0
          AND p.production_date < DATE '{bound}'
          AND p.meter_serial_number IN (SELECT meter_serial_number FROM monitors)
    """


def latest_complete_day(today: date | None = None, force: bool = False) -> date | None:
    from app.live_book import cached_latest_day, read_max_date

    day = today or date.today()
    return cached_latest_day(_LOCK, _LATEST, day, force, lambda: read_max_date(latest_sql(day)))


def live_enabled() -> bool:
    return os.getenv("SNOWFLAKE_LIVE", "").strip().lower() == "true"


def _connect():
    return connect_or_raise()


def _rows(cur, sql: str) -> list[tuple]:
    cur.execute(sql)
    return cur.fetchall()


def _fetch(start: str, end: str) -> dict:
    conn = _connect()
    cur = None
    try:
        cur = conn.cursor()
        config = session_config()
        cur.execute(f"USE ROLE {config['role']}")
        cur.execute(f"USE WAREHOUSE {config['warehouse']}")
        cur.execute("SELECT CURRENT_ACCOUNT(), CURRENT_USER(), CURRENT_ROLE(), CURRENT_WAREHOUSE()")
        identity_row = cur.fetchone()
        totals = _rows(cur, f"""
            WITH monitors AS (
              SELECT mon.id AS monitor_asset_id,
                     mon.serial_number AS meter_serial_number,
                     parent.id AS system_asset_id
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
                AND fin.originator_formula_c = 'Sunnova'
            ),
            upstream AS (
              SELECT meter_serial_number,
                     COUNT(DISTINCT data_source_id) AS data_source_ids
              FROM PRD_RPT.PDR.PRODUCTION_DAILY_SYS
              WHERE _fivetran_deleted = FALSE
                AND production_date >= DATE '{start}'
                AND production_date <= DATE '{end}'
                AND interval_count > 0
              GROUP BY meter_serial_number
            ),
            downstream AS (
              SELECT asset_sfdc_id, actual_intervals_7day
              FROM SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_PDR.CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING
            )
            SELECT
              COUNT(DISTINCT m.monitor_asset_id),
              COUNT(DISTINCT IFF(u.meter_serial_number IS NOT NULL, m.monitor_asset_id, NULL)),
              COUNT(DISTINCT IFF(COALESCE(d.actual_intervals_7day, 0) > 0, m.monitor_asset_id, NULL)),
              COUNT(DISTINCT IFF(u.meter_serial_number IS NOT NULL AND COALESCE(d.actual_intervals_7day, 0) = 0, m.monitor_asset_id, NULL)),
              COUNT(DISTINCT IFF(u.meter_serial_number IS NULL AND COALESCE(d.actual_intervals_7day, 0) > 0, m.monitor_asset_id, NULL)),
              COUNT(DISTINCT IFF(COALESCE(u.data_source_ids, 0) > 1, m.meter_serial_number, NULL))
            FROM monitors m
            LEFT JOIN upstream u ON u.meter_serial_number = m.meter_serial_number
            LEFT JOIN downstream d ON d.asset_sfdc_id = m.system_asset_id
        """)[0]
        finance = _rows(cur, """
            WITH monitors AS (
              SELECT mon.id AS monitor_asset_id, fin.financeable_asset_type_c AS finance_type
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
                AND fin.originator_formula_c = 'Sunnova'
            )
            SELECT COALESCE(finance_type, '(blank)'), COUNT(DISTINCT monitor_asset_id)
            FROM monitors
            GROUP BY 1
            ORDER BY 2 DESC
        """)
        oems = _rows(cur, f"""
            WITH monitors AS (
              SELECT mon.id AS monitor_asset_id, mon.serial_number AS meter_serial_number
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
                AND fin.originator_formula_c = 'Sunnova'
            ),
            upstream AS (
              SELECT meter_serial_number
              FROM PRD_RPT.PDR.PRODUCTION_DAILY_SYS
              WHERE _fivetran_deleted = FALSE
                AND production_date >= DATE '{start}'
                AND production_date <= DATE '{end}'
                AND interval_count > 0
              GROUP BY meter_serial_number
            )
            SELECT
              COALESCE(ds.name, 'No live meter row'),
              COUNT(DISTINCT mon.monitor_asset_id),
              COUNT(DISTINCT IFF(u.meter_serial_number IS NOT NULL, mon.monitor_asset_id, NULL))
            FROM monitors mon
            LEFT JOIN upstream u ON u.meter_serial_number = mon.meter_serial_number
            LEFT JOIN PRD_RPT.PDR.DATA_SOURCE_SITE_METER mtr
              ON mtr.meter_serial_number = mon.meter_serial_number
             AND mtr._fivetran_deleted = FALSE
            LEFT JOIN PRD_RPT.PDR.DATA_SOURCE ds
              ON ds.data_source_id = mtr.data_source_id
             AND ds._fivetran_deleted = FALSE
            GROUP BY 1
            ORDER BY 2 DESC
        """)
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
        conn.close()
    configured, upstream, downstream, upstream_only, downstream_only, multi_serial = (int(v) for v in totals)
    account, user, role, warehouse = identity_row
    return {
        "queried_at": datetime.now(timezone.utc).isoformat(),
        "account": account,
        "user": user,
        "role": role,
        "warehouse": warehouse,
        "configured": configured,
        "upstream": upstream,
        "downstream": downstream,
        "upstream_only": upstream_only,
        "downstream_only": downstream_only,
        "multi_serial": multi_serial,
        "finance": [(str(name), int(count)) for name, count in finance],
        "oems": [(str(name), int(monitors), int(recent)) for name, monitors, recent in oems],
    }


def snapshot(force: bool = False, start: date | None = None, end: date | None = None) -> dict:
    start_on = start or date.fromisoformat(WINDOW_START)
    end_on = end or date.fromisoformat(WINDOW_END)
    key = (start_on.isoformat(), end_on.isoformat())
    with _LOCK:
        if key in _CACHE and not force:
            return _CACHE[key]
        try:
            fetched = _fetch(key[0], key[1])
        except Exception as exc:
            mark_error(f"{type(exc).__name__}: {exc}")
            raise
        fetched["window_start"] = key[0]
        fetched["window_end"] = key[1]
        fetched["downstream_supported"] = key == (WINDOW_START, WINDOW_END)
        _CACHE[key] = fetched
        mark_success(
            "Sunnova configured-datalogger totals",
            {
                "account": fetched.get("account"),
                "user": fetched.get("user"),
                "role": fetched.get("role"),
                "warehouse": fetched.get("warehouse"),
                "authenticator": session_config()["authenticator"],
            },
        )
        return fetched


def load_facts(
    window_days: int | None = None,
    window_start: date | None = None,
    window_end: date | None = None,
    force: bool = False,
) -> dict:
    from app.live_book import book_bounds

    latest = latest_complete_day(force=force)
    start, end, supported = book_bounds(window_days, window_start, window_end, latest)
    facts = dict(snapshot(force=force, start=start, end=end))
    facts["downstream_supported"] = supported
    facts["window_start"] = start.isoformat()
    facts["window_end"] = end.isoformat()
    facts["latest_available_on"] = latest.isoformat() if latest else None
    if not supported:
        facts["downstream"] = None
        facts["upstream_only"] = None
        facts["downstream_only"] = None
    return facts


def _rate(part: int, whole: int) -> float | None:
    if not whole:
        return None
    return part / whole


def _oem_rows(facts: dict) -> list[dict]:
    rows = []
    for name, monitors, recent in facts["oems"]:
        rows.append({
            "key": name,
            "expected": monitors,
            "reporting": recent,
            "input_present": recent,
            "input_unknown": 0,
            "snowflake_present": 0,
            "snowflake_unknown": monitors,
            "pipeline_gaps": 0,
            "unmapped": 1 if name == MAPPING_GAP else 0,
            "coverage": _rate(recent, monitors),
        })
    return rows


def _match_oem(facts: dict, oem: str) -> tuple[str, int, int] | None:
    needle = oem.strip().casefold()
    for name, monitors, recent in facts["oems"]:
        if str(name).casefold() == needle:
            return str(name), int(monitors), int(recent)
    return None


def _oem_or_block(facts: dict, terms: list[str]) -> dict:
    """OR of OEM partitions in this book. Downstream is not split, so it stays unavailable."""
    found = []
    for term in terms:
        match = _match_oem(facts, term)
        if match:
            found.append(match)
    if not found:
        label, configured, upstream = ", ".join(terms), 0, 0
        rows = []
        caption = "These OEM values are not in the Snowflake cut."
    else:
        label = ", ".join(name for name, _monitors, _recent in found)
        configured = sum(monitors for _name, monitors, _recent in found)
        upstream = sum(recent for _name, _monitors, recent in found)
        names = {name for name, _monitors, _recent in found}
        rows = [row for row in _oem_rows(facts) if row["key"] in names]
        caption = "Downstream is not split by OEM. Exceptions are not combined across OEM values."
    unmapped = sum(row["expected"] for row in rows if row["key"] == MAPPING_GAP)
    block = _oem_block(facts, label if found else terms[0])
    block["kpis"]["label"] = label
    block["kpis"]["expected"] = configured
    block["kpis"]["input_present"] = upstream
    block["kpis"]["input_absent"] = configured - upstream
    block["kpis"]["input_of_expected"] = _rate(upstream, configured)
    block["kpis"]["snowflake_unknown"] = configured
    block["kpis"]["unmapped"] = unmapped
    block["kpis"]["reporting_rate"] = None
    block["kpis"]["downstream_status"] = "not_split"
    block["stages"] = [
        {"key": "expected", "label": "Configured", "value": configured, "unknown": 0, "not_applicable": 0},
        {"key": "input", "label": "Upstream", "value": upstream, "unknown": 0, "not_applicable": 0},
    ]
    block["status_distribution"] = [
        {"status": "UPSTREAM", "count": upstream},
        {"status": "NO_INTERVAL", "count": configured - upstream},
    ]
    block["status_caption"] = caption
    block["groups"] = rows
    block["oems"] = rows
    block["freshness"] = [
        {"bucket": "Interval in window", "count": upstream},
        {"bucket": "No interval in window", "count": configured - upstream},
    ]
    block["exceptions"] = []
    block["exception_count"] = None
    block["exception_note"] = caption
    return block


def _oem_block(facts: dict, oem: str) -> dict:
    found = _match_oem(facts, oem)
    label, configured, upstream = found if found else (oem, 0, 0)
    rows = [row for row in _oem_rows(facts) if row["key"] == label] if found else []
    unmapped = configured if label == MAPPING_GAP else 0
    return {
        "queried": True,
        "kpis": {
            "population": "residential",
            "label": label,
            "unit": "dataloggers",
            "expected": configured,
            "input_present": upstream,
            "input_unknown": 0,
            "input_absent": configured - upstream,
            "input_not_applicable": 0,
            "snowflake_present": 0,
            "snowflake_unknown": configured,
            "snowflake_absent": 0,
            "snowflake_not_applicable": 0,
            "reporting": 0,
            "reporting_rate": None,
            "pipeline_gaps": None,
            "unmapped": unmapped,
            "input_of_expected": _rate(upstream, configured),
            "snowflake_of_expected": None,
            "downstream_status": "not_split",
            "pipeline_gap_status": "not_split",
        },
        "stages": [
            {"key": "expected", "label": "Configured", "value": configured, "unknown": 0, "not_applicable": 0},
            {"key": "input", "label": "Upstream", "value": upstream, "unknown": 0, "not_applicable": 0},
        ],
        "status_distribution": [
            {"status": "UPSTREAM", "count": upstream},
            {"status": "NO_INTERVAL", "count": configured - upstream},
        ],
        "status_title": "Upstream in the window",
        "status_caption": "Downstream status is not split by OEM." if found else "This OEM is not in the Snowflake cut.",
        "groups": rows,
        "group_kind": "oem",
        "group_title": "Upstream communication rate by OEM",
        "oems": rows,
        "freshness": [
            {"bucket": "Interval in window", "count": upstream},
            {"bucket": "No interval in window", "count": configured - upstream},
        ],
        "spear": {
            "applicable": False,
            "applicable_systems": 0,
            "configured": 0,
            "simulating": 0,
            "configured_not_simulating": 0,
            "not_configured": 0,
            "rate": None,
            "by_originator": [],
            "note": "SPEAR was not read in this Snowflake pass. It is not shown as 0%.",
            "queried": False,
        },
        "exceptions": [],
        "exception_count": 0,
    }


def _upstream_only_block(facts: dict, configured: int, upstream: int) -> dict:
    oems = _oem_rows(facts)
    unmapped = next((row["expected"] for row in oems if row["key"] == MAPPING_GAP), 0)
    start, end = facts.get("window_start"), facts.get("window_end")
    return {
        "queried": True,
        "kpis": {
            "population": "residential",
            "label": "Sunnova dataloggers",
            "unit": "dataloggers",
            "expected": configured,
            "input_present": upstream,
            "input_unknown": 0,
            "input_absent": configured - upstream,
            "input_not_applicable": 0,
            "snowflake_present": 0,
            "snowflake_unknown": configured,
            "snowflake_absent": 0,
            "snowflake_not_applicable": 0,
            "reporting": 0,
            "reporting_rate": None,
            "pipeline_gaps": None,
            "unmapped": unmapped,
            "input_of_expected": _rate(upstream, configured),
            "snowflake_of_expected": None,
            "downstream_status": "unavailable",
            "pipeline_gap_status": "unavailable",
        },
        "stages": [
            {"key": "expected", "label": "Configured dataloggers", "value": configured, "unknown": 0, "not_applicable": 0},
            {"key": "input", "label": "Upstream dataloggers", "value": upstream, "unknown": 0, "not_applicable": 0},
            {"key": "snowflake", "label": "Downstream dataloggers", "value": 0, "unknown": configured, "not_applicable": 0},
        ],
        "status_distribution": [
            {"status": "UPSTREAM", "count": upstream},
            {"status": "NO_INTERVAL", "count": configured - upstream},
        ],
        "status_title": "Upstream in the window",
        "status_caption": f"Downstream is available for {WINDOW_START} to {WINDOW_END}. This period is {start} to {end}.",
        "groups": oems,
        "group_kind": "oem",
        "group_title": "Upstream communication rate by OEM",
        "oems": oems,
        "freshness": [
            {"bucket": "Interval in window", "count": upstream},
            {"bucket": "No interval in window", "count": configured - upstream},
        ],
        "spear": {
            "applicable": False,
            "applicable_systems": 0,
            "configured": 0,
            "simulating": 0,
            "configured_not_simulating": 0,
            "not_configured": 0,
            "rate": None,
            "by_originator": [],
            "note": "SPEAR was not read in this Snowflake pass. It is not shown as 0%.",
            "queried": False,
        },
        "exceptions": [],
        "exception_count": 0,
    }


def _block(facts: dict, population: str, oem: str | None = None) -> dict:
    if population != "residential":
        return _empty_commercial()
    if oem:
        return _oem_block(facts, oem)
    configured = facts["configured"]
    upstream = facts["upstream"]
    if not facts.get("downstream_supported", True):
        return _upstream_only_block(facts, configured, upstream)
    downstream = facts["downstream"]
    both = upstream - facts["upstream_only"]
    neither = configured - both - facts["upstream_only"] - facts["downstream_only"]
    oems = _oem_rows(facts)
    unmapped = next((row["expected"] for row in oems if row["key"] == MAPPING_GAP), 0)
    return {
        "queried": True,
        "kpis": {
            "population": "residential",
            "label": "Sunnova dataloggers",
            "unit": "dataloggers",
            "expected": configured,
            "input_present": upstream,
            "input_unknown": 0,
            "input_absent": configured - upstream,
            "input_not_applicable": 0,
            "snowflake_present": downstream,
            "snowflake_unknown": 0,
            "snowflake_absent": configured - downstream,
            "snowflake_not_applicable": 0,
            "reporting": downstream,
            "reporting_rate": _rate(downstream, configured),
            "pipeline_gaps": facts["upstream_only"],
            "unmapped": unmapped,
            "input_of_expected": _rate(upstream, configured),
            "snowflake_of_expected": _rate(downstream, configured),
            "downstream_status": "available",
            "pipeline_gap_status": "available",
        },
        "stages": [
            {"key": "expected", "label": "Configured dataloggers", "value": configured, "unknown": 0, "not_applicable": 0},
            {"key": "input", "label": "Upstream dataloggers", "value": upstream, "unknown": 0, "not_applicable": 0},
            {"key": "snowflake", "label": "Downstream dataloggers", "value": downstream, "unknown": 0, "not_applicable": 0},
        ],
        "status_distribution": [
            {"status": "REPORTING", "count": both},
            {"status": "MISSING", "count": neither},
            {"status": "UNKNOWN", "count": facts["downstream_only"]},
        ],
        "groups": oems,
        "group_kind": "oem",
        "group_title": "Upstream communication rate by OEM",
        "oems": oems,
        "freshness": [
            {"bucket": "Interval in window", "count": upstream},
            {"bucket": "No interval in window", "count": configured - upstream},
        ],
        "spear": {
            "applicable": False,
            "applicable_systems": 0,
            "configured": 0,
            "simulating": 0,
            "configured_not_simulating": 0,
            "not_configured": 0,
            "rate": None,
            "by_originator": [],
            "note": "SPEAR was not read in this Snowflake pass. It is not shown as 0%.",
            "queried": False,
        },
        "exceptions": [],
        "exception_count": facts["upstream_only"] + facts["downstream_only"],
    }


def _empty_commercial() -> dict:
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
            "unmapped": 0,
            "input_of_expected": None,
            "snowflake_of_expected": None,
            "downstream_status": "unavailable",
            "pipeline_gap_status": "unavailable",
        },
        "stages": [
            {"key": "expected", "label": "Configured", "value": 0, "unknown": 0, "not_applicable": 0},
            {"key": "input", "label": "Upstream", "value": 0, "unknown": 0, "not_applicable": 0},
            {"key": "snowflake", "label": "Downstream", "value": 0, "unknown": 0, "not_applicable": 0},
        ],
        "status_distribution": [],
        "groups": [],
        "group_kind": "datasource",
        "group_title": "Commercial was not queried",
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
            "note": "Commercial sites were not queried.",
            "queried": False,
        },
        "exceptions": [],
        "exception_count": 0,
    }


def _period_options() -> list[dict]:
    return [
        {"value": "3", "label": "Last 3 days"},
        {"value": "7", "label": "Last 7 days"},
        {"value": "14", "label": "Last 14 days"},
        {"value": "21", "label": "Last 21 days"},
        {"value": "30", "label": "Last 30 days"},
        {"value": "60", "label": "Last 60 days"},
        {"value": "90", "label": "Last 90 days"},
        {"value": "custom", "label": "Custom date range"},
    ]


def overview_payload(
    population: str,
    oem: str | None = None,
    window_days: int | None = None,
    window_start: date | None = None,
    window_end: date | None = None,
) -> dict:
    from app.search_filters import unpack_terms

    facts = load_facts(window_days, window_start, window_end)
    active = population if population in ("residential", "commercial") else "residential"
    terms = unpack_terms(oem)
    commercial = _empty_commercial()
    from app.live_exceptions import apply_exceptions

    if len(terms) > 1:
        residential = _oem_or_block(facts, terms)
        selected = ", ".join(terms)
        apply_exceptions(commercial, facts, None)
    else:
        selected = terms[0] if terms else None
        residential = _block(facts, "residential", selected)
        apply_exceptions(residential, facts, selected)
        apply_exceptions(commercial, facts, None)
    start = facts["window_start"]
    end = facts["window_end"]
    supported = bool(facts["downstream_supported"])
    if residential.get("exceptions"):
        row_sentence = "The exception panel lists a page of those monitors. The full population was not loaded."
    else:
        row_sentence = "Individual monitor rows were not loaded."
    if supported:
        note = (
            "Sunnova installed monitors with a serial. Both rates use that count. "
            f"{facts['upstream_only']} are upstream only and {facts['downstream_only']} are downstream only. "
            f"Commercial sites were not queried. {row_sentence}"
        )
    else:
        note = (
            "Sunnova installed monitors with a serial. The configured count stays the same for every period. "
            f"Upstream uses production dates {start} to {end}. "
            f"Downstream is available for {WINDOW_START} to {WINDOW_END}. "
            f"Commercial sites were not queried. {row_sentence}"
        )
    return {
        "data_mode": "live",
        "mock": False,
        "as_of": end,
        "snapshot_at": facts["queried_at"],
        "latest_available_on": facts.get("latest_available_on"),
        "snapshot_label": f"Snowflake Sunnova monitors, {start} to {end}",
        "reporting_period": {
            "start": start,
            "end": end,
            "downstream_supported": supported,
            "label": f"{start} to {end}",
        },
        "snowflake_executed": True,
        "populations": {
            "residential": {"label": "Sunnova dataloggers", "unit": "dataloggers"},
            "commercial": {"label": "Commercial sites", "unit": "sites"},
        },
        "note": note,
        "active_population": active,
        "banner": {
            "residential_expected": residential["kpis"]["expected"] if selected else facts["configured"],
            "commercial_expected": None,
            "residential_label": residential["kpis"]["label"] if selected else "Sunnova dataloggers",
            "residential_unit": "installed monitors with a serial",
            "commercial_label": "Commercial sites",
            "commercial_unit": "not queried in this pass",
            "commercial_queried": False,
        },
        "residential": residential,
        "commercial": commercial,
        "active": residential if active == "residential" else commercial,
        "recovery": overview_recovery(facts, oem, book="sunnova"),
        "options": {
            "originators": ["Sunnova"],
            "oems": [name for name, _, _ in facts["oems"] if name != MAPPING_GAP],
            "financial_accounts": [],
            "finance_types": [name for name, _ in facts["finance"]],
            "funds": [],
            "statuses": ["REPORTING", "MISSING", "UNKNOWN"],
            "windows": _period_options(),
        },
    }


def kpi_payload(
    oem: str | None = None,
    window_days: int | None = None,
    window_start: date | None = None,
    window_end: date | None = None,
) -> dict:
    facts = load_facts(window_days, window_start, window_end)
    configured = facts["configured"]
    upstream = facts["upstream"]
    supported = bool(facts.get("downstream_supported"))
    downstream = facts["downstream"] if supported else None
    up_rate = _rate(upstream, configured)
    down_rate = _rate(downstream, configured) if supported else None

    def metric(label: str, value: float | None, numerator: int, detail: str) -> dict:
        return {
            "label": label,
            "provisional": False,
            "mock": False,
            "value": value,
            "numerator": numerator,
            "denominator": configured,
            "detail": detail,
        }

    residential = {
        "population": "residential",
        "queried": True,
        "label": "Sunnova dataloggers",
        "unit": "configured dataloggers",
        "configured_dataloggers": configured,
        "distinct_financial_accounts": 0,
        "definition": "Installed Sunnova monitors with a serial. Both rates use that count.",
        "metrics": {
            "upstream_communication_rate": metric(
                "Upstream Communication Rate",
                up_rate,
                upstream,
                "Monitors with an interval in the window, divided by configured monitors.",
            ),
            "downstream_reporting_rate": metric(
                "Downstream Reporting Rate",
                down_rate,
                downstream or 0,
                "Monitors with downstream intervals in Snowflake, divided by the same configured count."
                if supported
                else f"Available for {WINDOW_START} to {WINDOW_END}. This period is {facts['window_start']} to {facts['window_end']}.",
            ),
        },
        "trends": {
            "upstream_communication_rate": [{"month": "2026-11", "rate": up_rate, "synthetic_history": False}],
            "downstream_reporting_rate": [{"month": "2026-11", "rate": down_rate, "synthetic_history": False}],
        },
        "dimensions": {
            "oem": [
                {
                    "key": name,
                    "dataloggers": monitors,
                    "upstream": recent,
                    "downstream": 0,
                    "upstream_rate": _rate(recent, monitors),
                    "downstream_rate": None,
                }
                for name, monitors, recent in facts["oems"]
            ],
            "finance_type": [
                {
                    "key": name,
                    "dataloggers": count,
                    "upstream": 0,
                    "downstream": 0,
                    "upstream_rate": None,
                    "downstream_rate": None,
                }
                for name, count in facts["finance"]
            ],
            "financial_account": [],
        },
        "dataloggers": [],
    }
    selected = oem.strip() if oem and oem.strip() else None
    if selected:
        match = next((row for row in residential["dimensions"]["oem"] if row["key"].casefold() == selected.casefold()), None)
        if match is None:
            residential["label"] = selected
            residential["configured_dataloggers"] = 0
            residential["definition"] = "This OEM is not in the Snowflake cut."
            residential["metrics"]["upstream_communication_rate"]["value"] = None
            residential["metrics"]["upstream_communication_rate"]["numerator"] = 0
            residential["metrics"]["upstream_communication_rate"]["denominator"] = 0
            residential["metrics"]["downstream_reporting_rate"]["value"] = None
            residential["metrics"]["downstream_reporting_rate"]["numerator"] = 0
            residential["metrics"]["downstream_reporting_rate"]["denominator"] = 0
            residential["trends"] = {"upstream_communication_rate": [], "downstream_reporting_rate": []}
            residential["dimensions"] = {"oem": [], "finance_type": [], "financial_account": []}
        else:
            residential["label"] = match["key"]
            residential["configured_dataloggers"] = match["dataloggers"]
            residential["definition"] = f"{match['key']} monitors. Downstream is not split by OEM."
            residential["metrics"]["upstream_communication_rate"]["value"] = match["upstream_rate"]
            residential["metrics"]["upstream_communication_rate"]["numerator"] = match["upstream"]
            residential["metrics"]["upstream_communication_rate"]["denominator"] = match["dataloggers"]
            residential["metrics"]["upstream_communication_rate"]["detail"] = "Monitors with an interval in the window, divided by this OEM's configured monitors."
            residential["metrics"]["downstream_reporting_rate"]["value"] = None
            residential["metrics"]["downstream_reporting_rate"]["numerator"] = 0
            residential["metrics"]["downstream_reporting_rate"]["denominator"] = match["dataloggers"]
            residential["metrics"]["downstream_reporting_rate"]["detail"] = "Not split by OEM."
            residential["trends"] = {
                "upstream_communication_rate": [{"month": "2026-11", "rate": match["upstream_rate"], "synthetic_history": False}],
                "downstream_reporting_rate": [{"month": "2026-11", "rate": None, "synthetic_history": False}],
            }
            residential["dimensions"]["oem"] = [match]
            residential["dimensions"]["finance_type"] = []
            residential["dimensions"]["financial_account"] = []
    commercial = {
        "population": "commercial",
        "queried": False,
        "label": "Commercial sites",
        "unit": "sites",
        "configured_dataloggers": 0,
        "distinct_financial_accounts": 0,
        "definition": "Commercial sites were not queried.",
        "metrics": {
            "upstream_communication_rate": {
                "label": "Upstream Communication Rate",
                "provisional": False,
                "mock": False,
                "value": None,
                "numerator": 0,
                "denominator": 0,
                "detail": "Not queried.",
            },
            "downstream_reporting_rate": {
                "label": "Downstream Reporting Rate",
                "provisional": False,
                "mock": False,
                "value": None,
                "numerator": 0,
                "denominator": 0,
                "detail": "Not queried.",
            },
        },
        "trends": {
            "upstream_communication_rate": [],
            "downstream_reporting_rate": [],
        },
        "dimensions": {"oem": [], "finance_type": [], "financial_account": []},
        "dataloggers": [],
    }
    return {
        "data_mode": "live",
        "provisional": False,
        "disclaimer": "Both rates use the configured Sunnova monitor count. Commercial sites were not queried.",
        "rule": residential["definition"],
        "snapshot_at": facts.get("queried_at"),
        "latest_available_on": facts.get("latest_available_on"),
        "reporting_period": {
            "start": facts["window_start"],
            "end": facts["window_end"],
            "downstream_supported": supported,
            "label": f"{facts['window_start']} to {facts['window_end']}",
        },
        "residential": residential,
        "commercial": commercial,
    }
