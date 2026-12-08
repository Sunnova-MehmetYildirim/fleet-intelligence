"""KPI and table queries.

Residential accounts and commercial sites are never added into one denominator.
"""

from __future__ import annotations

import csv
import io
from collections import Counter

from app.classify import classify_all
from app.models import DATA_MODE, FilterQuery, ProvisionalSettings, ReportingStatus, StageState, SystemRecord
from app.search_filters import unpack_terms

P = StageState.PRESENT
A = StageState.ABSENT
U = StageState.UNKNOWN
N = StageState.NOT_APPLICABLE

SORTABLE = {
    "system_id",
    "originator",
    "oem_display",
    "reporting_status",
    "last_measurement_on",
    "last_ingested_on",
    "financial_account_id",
    "fund",
    "finance_type",
    "population",
    "population_label",
    "site_id",
    "chip_status",
    "meter_serial",
}


def records_for(settings: ProvisionalSettings, filters: FilterQuery) -> list[SystemRecord]:
    return classify_all(settings, filters.window_days, filters.use_book_windows)


def matches(row: SystemRecord, filters: FilterQuery) -> bool:
    if filters.population != "all" and row.population != filters.population:
        return False
    if not filters.include_excluded and not row.expected:
        return False
    fleet = unpack_terms(filters.fleet_type)
    if fleet and row.population not in fleet:
        return False
    # Commercial sites have no residential originator, finance type, or financial account.
    # Those filters apply only inside the residential population. Several values in one
    # category are OR. A value must still match exactly.
    if filters.population != "commercial":
        origins = unpack_terms(filters.originator)
        if origins and row.population == "residential" and row.originator not in origins:
            return False
        if origins and row.population == "commercial":
            return False
        accounts = unpack_terms(filters.financial_account)
        if accounts and row.population == "residential" and row.financial_account_id not in accounts:
            return False
        if accounts and row.population == "commercial":
            return False
        finance = unpack_terms(filters.finance_type)
        if finance and row.population == "residential" and row.finance_type not in finance:
            return False
        if finance and row.population == "commercial":
            return False
    oems = unpack_terms(filters.oem)
    if oems and row.oem_display not in oems and (row.oem_name or "") not in oems:
        return False
    funds = unpack_terms(filters.fund)
    if funds and row.fund not in funds:
        return False
    statuses = unpack_terms(filters.reporting_status)
    if statuses:
        matched_status = False
        for term in statuses:
            if term == ReportingStatus.PIPELINE_GAP.value and row.pipeline_gap:
                matched_status = True
            elif row.reporting_status.value == term:
                matched_status = True
        if not matched_status:
            return False
    mapping = {term.casefold() for term in unpack_terms(filters.mapping_status)}
    if mapping:
        unmapped = row.reporting_status == ReportingStatus.UNMAPPED
        if not (("unmapped" in mapping and unmapped) or ("mapped" in mapping and not unmapped)):
            return False
    recovery = unpack_terms(filters.recovery_type)
    if recovery:
        from app.recovery import category_for

        if category_for(row) not in recovery:
            return False
    if filters.pipeline_gap_only and not row.pipeline_gap:
        return False
    if filters.exceptions_only:
        if row.reporting_status == ReportingStatus.NOT_APPLICABLE:
            return False
        if row.reporting_status == ReportingStatus.REPORTING and not row.pipeline_gap:
            return False
    if filters.q:
        hay = " ".join(
            str(part or "")
            for part in (
                row.system_id,
                row.originator,
                row.financial_account_id,
                row.sfdc_financial_account_id,
                row.contract_number,
                row.site_id,
                row.site_key,
                row.pid,
                row.oem_id,
                row.oem_name,
                row.oem_display,
                row.meter_serial,
                row.asset_id,
                row.ssm_id,
                row.vendor_site_id,
                row.account_name,
            )
        ).lower()
        if filters.q.strip().lower() not in hay:
            return False
    return True


def apply_filters(rows: list[SystemRecord], filters: FilterQuery) -> list[SystemRecord]:
    return [row for row in rows if matches(row, filters)]


def _stage_count(rows: list[SystemRecord], attr: str, state: StageState) -> int:
    return sum(1 for row in rows if getattr(row, attr).state == state)


def population_kpis(rows: list[SystemRecord], population: str) -> dict:
    expected = [row for row in rows if row.expected and row.population == population]
    count = len(expected)
    reporting = sum(1 for row in expected if row.reporting_status == ReportingStatus.REPORTING)
    input_present = _stage_count(expected, "source_reported", P)
    snow_present = _stage_count(expected, "in_snowflake_fact", P)
    return {
        "population": population,
        "label": "Residential accounts" if population == "residential" else "Commercial sites",
        "unit": "systems" if population == "residential" else "sites",
        "expected": count,
        "input_present": input_present,
        "input_unknown": _stage_count(expected, "source_reported", U),
        "input_absent": _stage_count(expected, "source_reported", A),
        "input_not_applicable": _stage_count(expected, "source_reported", N),
        "snowflake_present": snow_present,
        "snowflake_unknown": _stage_count(expected, "in_snowflake_fact", U),
        "snowflake_absent": _stage_count(expected, "in_snowflake_fact", A),
        "snowflake_not_applicable": _stage_count(expected, "in_snowflake_fact", N),
        "reporting": reporting,
        "reporting_rate": (reporting / count) if count else None,
        "pipeline_gaps": sum(1 for row in expected if row.pipeline_gap),
        "unmapped": sum(1 for row in expected if row.reporting_status == ReportingStatus.UNMAPPED),
        "input_of_expected": (input_present / count) if count else None,
        "snowflake_of_expected": (snow_present / count) if count else None,
    }


def status_distribution(rows: list[SystemRecord]) -> list[dict]:
    counts = Counter(row.reporting_status.value for row in rows)
    order = [status.value for status in ReportingStatus if status != ReportingStatus.PIPELINE_GAP]
    return [{"status": status, "count": counts.get(status, 0)} for status in order if counts.get(status, 0)]


def _coverage(rows: list[SystemRecord], key_fn) -> list[dict]:
    groups: dict[str, list[SystemRecord]] = {}
    for row in rows:
        groups.setdefault(key_fn(row), []).append(row)
    payload = []
    for key in sorted(groups):
        bucket = groups[key]
        expected = len(bucket)
        snow_present = _stage_count(bucket, "in_snowflake_fact", P)
        snow_absent = _stage_count(bucket, "in_snowflake_fact", A)
        known = snow_present + snow_absent
        payload.append({
            "key": key,
            "expected": expected,
            "reporting": sum(1 for row in bucket if row.reporting_status == ReportingStatus.REPORTING),
            "input_present": _stage_count(bucket, "source_reported", P),
            "input_unknown": _stage_count(bucket, "source_reported", U),
            "snowflake_present": snow_present,
            "snowflake_unknown": _stage_count(bucket, "in_snowflake_fact", U),
            "pipeline_gaps": sum(1 for row in bucket if row.pipeline_gap),
            "unmapped": sum(1 for row in bucket if row.reporting_status == ReportingStatus.UNMAPPED),
            "coverage": (snow_present / known) if known else None,
        })
    return payload


def freshness(rows: list[SystemRecord]) -> list[dict]:
    from app.models import AS_OF

    buckets = {
        "0–7 days": 0,
        "8–21 days": 0,
        "22–90 days": 0,
        "91+ days": 0,
        "No measurement": 0,
        "Unknown": 0,
    }
    for row in rows:
        if row.measurement_state == U:
            buckets["Unknown"] += 1
            continue
        if row.last_measurement_on is None:
            buckets["No measurement"] += 1
            continue
        age = (AS_OF - row.last_measurement_on).days
        if age <= 7:
            buckets["0–7 days"] += 1
        elif age <= 21:
            buckets["8–21 days"] += 1
        elif age <= 90:
            buckets["22–90 days"] += 1
        else:
            buckets["91+ days"] += 1
    return [{"bucket": name, "count": count} for name, count in buckets.items()]


def spear_summary(rows: list[SystemRecord]) -> dict:
    applicable = [row for row in rows if row.spear_configured.state != N]
    if not applicable:
        return {
            "applicable": False,
            "applicable_systems": 0,
            "configured": 0,
            "simulating": 0,
            "configured_not_simulating": 0,
            "not_configured": 0,
            "rate": None,
            "by_originator": [],
            "note": "SPEAR is expected-energy simulation for Sunnova and SunPower only. It is not part of the telemetry funnel. Other populations are not applicable, not 0%.",
        }
    configured = [row for row in applicable if row.spear_configured.state == P]
    simulating = [row for row in applicable if row.spear_simulating.state == P]
    not_sim = [row for row in configured if row.spear_simulating.state == A]
    by_originator = []
    for originator in ("Sunnova", "SunPower"):
        subset = [row for row in applicable if row.originator == originator]
        if not subset:
            continue
        sim = sum(1 for row in subset if row.spear_simulating.state == P)
        by_originator.append({
            "originator": originator,
            "applicable": len(subset),
            "simulating": sim,
            "rate": sim / len(subset),
        })
    return {
        "applicable": True,
        "applicable_systems": len(applicable),
        "configured": len(configured),
        "simulating": len(simulating),
        "configured_not_simulating": len(not_sim),
        "not_configured": len(applicable) - len(configured),
        "rate": len(simulating) / len(applicable),
        "by_originator": by_originator,
        "note": "SPEAR is for expected energy / simulation and is not part of the telemetry funnel.",
    }


def stage_bars(kpis: dict) -> list[dict]:
    return [
        {"key": "expected", "label": "Expected", "value": kpis["expected"], "unknown": 0, "not_applicable": 0},
        {
            "key": "input",
            "label": "Input Telemetry",
            "value": kpis["input_present"],
            "unknown": kpis["input_unknown"],
            "not_applicable": kpis["input_not_applicable"],
        },
        {
            "key": "snowflake",
            "label": "Snowflake Telemetry",
            "value": kpis["snowflake_present"],
            "unknown": kpis["snowflake_unknown"],
            "not_applicable": kpis["snowflake_not_applicable"],
        },
    ]


def overview_block(rows: list[SystemRecord], population: str) -> dict:
    scoped = [row for row in rows if row.expected and row.population == population]
    kpis = population_kpis(scoped, population)
    if population == "residential":
        groups = _coverage(scoped, lambda row: row.originator or "Unknown")
        group_kind = "originator"
        group_title = "Reporting coverage by originator"
    else:
        groups = _coverage(scoped, lambda row: row.oem_display)
        group_kind = "datasource"
        group_title = "Reporting coverage by datasource"
    exceptions = [
        row for row in scoped
        if row.reporting_status != ReportingStatus.REPORTING or row.pipeline_gap
    ]
    exceptions.sort(key=lambda row: row.system_id)
    return {
        "kpis": kpis,
        "stages": stage_bars(kpis),
        "status_distribution": status_distribution(scoped),
        "groups": groups,
        "group_kind": group_kind,
        "group_title": group_title,
        "oems": _coverage(scoped, lambda row: row.oem_display),
        "freshness": freshness(scoped),
        "spear": spear_summary(scoped),
        "exceptions": [row.model_dump(mode="json") for row in exceptions[:5]],
        "exception_count": len(exceptions),
    }


def subtraction_trap(rows: list[SystemRecord], population: str) -> dict:
    """Shown only as a warning. The app does not use this number."""
    kpis = population_kpis(rows, population)
    naive = kpis["expected"] - kpis["snowflake_present"]
    return {
        "population": population,
        "label": kpis["label"],
        "stage_walk_gaps": kpis["pipeline_gaps"],
        "expected_minus_snowflake_present": naive,
        "used": "stage_walk_gaps",
        "warning": (
            "Expected minus Snowflake is not a pipeline-gap count. "
            "Unknown stages would be treated as missing, and a system can be in Snowflake "
            "without the upstream hop. This app uses the per-system stage walk."
        ),
    }


def sort_rows(rows: list[SystemRecord], sort: str, direction: str) -> list[SystemRecord]:
    key_name = sort if sort in SORTABLE else "system_id"

    def value(row: SystemRecord):
        raw = getattr(row, key_name)
        if hasattr(raw, "value"):
            raw = raw.value
        return (raw is None, "" if raw is None else str(raw))

    return sorted(rows, key=value, reverse=direction == "desc")


def page_rows(rows: list[SystemRecord], filters: FilterQuery, rank_q: str | None = None) -> dict:
    ordered = sort_rows(rows, filters.sort, filters.sort_dir)
    token = (rank_q or "").strip()
    if token:
        from app.search_filters import annotate_match, is_full_token

        if is_full_token(token):
            ordered = sorted(ordered, key=lambda row: annotate_match(row, token).get("match_rank", 1))
    size = max(1, min(filters.page_size, 100))
    page = max(1, filters.page)
    start = (page - 1) * size
    sliced = ordered[start:start + size]
    return {
        "data_mode": DATA_MODE,
        "total": len(ordered),
        "page": page,
        "page_size": size,
        "rows": [row.model_dump(mode="json") for row in sliced],
        "populations": {
            "residential": sum(1 for row in ordered if row.population == "residential"),
            "commercial": sum(1 for row in ordered if row.population == "commercial"),
        },
    }


def filter_options(rows: list[SystemRecord]) -> dict:
    return {
        "originators": sorted({row.originator for row in rows if row.originator}),
        "oems": sorted({row.oem_display for row in rows}),
        "financial_accounts": sorted({row.financial_account_id for row in rows if row.financial_account_id}),
        "finance_types": sorted({row.finance_type for row in rows if row.finance_type}),
        "funds": sorted({row.fund for row in rows if row.fund}),
        "statuses": [status.value for status in ReportingStatus],
        "windows": [
            {"value": "book", "label": "Book defaults"},
            {"value": "7", "label": "Last 7 days"},
            {"value": "21", "label": "Last 21 days"},
            {"value": "30", "label": "Last 30 days"},
            {"value": "90", "label": "Last 90 days"},
        ],
    }


CSV_FIELDS = [
    "data_mode",
    "population",
    "population_label",
    "system_id",
    "originator",
    "oem_display",
    "oem_verified",
    "financial_account_id",
    "contract_number",
    "site_id",
    "finance_type",
    "finance_type_verified",
    "fund",
    "fund_verified",
    "reporting_status",
    "pipeline_gap",
    "pipeline_gap_detail",
    "measurement_value",
    "measurement_state",
    "last_measurement_on",
    "last_ingested_on",
    "decoy_as_of_date",
    "source_reported",
    "in_pdr_share",
    "in_snowflake_fact",
    "spear_configured",
    "spear_simulating",
    "window_days",
    "status_reason",
]


LIVE_DETAIL_NOTE = "Live detail data not yet available."


def live_detail_unavailable_csv() -> str:
    """System listing while live monitor rows are not loaded.

    Headers stay the system-export columns. The only data row records live
    mode and the unavailable note. It does not invent monitor ids.
    """
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=CSV_FIELDS)
    writer.writeheader()
    note = {field: "" for field in CSV_FIELDS}
    note["data_mode"] = "live"
    note["status_reason"] = LIVE_DETAIL_NOTE
    writer.writerow(note)
    return buffer.getvalue()


def live_aggregate_csv(metrics: list[tuple[str, str]]) -> str:
    """Detail note, then aggregate counts. Counts are already formatted."""
    base = live_detail_unavailable_csv()
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=CSV_FIELDS)
    for label, value in metrics:
        row = {field: "" for field in CSV_FIELDS}
        row["data_mode"] = "live"
        row["population"] = "residential"
        row["population_label"] = "aggregate"
        row["originator"] = label
        row["status_reason"] = value
        writer.writerow(row)
    return base + buffer.getvalue()


def to_csv(rows: list[SystemRecord]) -> str:
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=CSV_FIELDS)
    writer.writeheader()
    for row in rows:
        writer.writerow({
            "data_mode": row.data_mode,
            "population": row.population,
            "population_label": row.population_label,
            "system_id": row.system_id,
            "originator": row.originator or "",
            "oem_display": row.oem_display,
            "oem_verified": row.oem_verified,
            "financial_account_id": row.financial_account_id or "",
            "contract_number": row.contract_number or "",
            "site_id": row.site_id or "",
            "finance_type": row.finance_type or "",
            "finance_type_verified": row.finance_type_verified,
            "fund": row.fund or "",
            "fund_verified": row.fund_verified,
            "reporting_status": row.reporting_status.value,
            "pipeline_gap": row.pipeline_gap,
            "pipeline_gap_detail": row.pipeline_gap_detail or "",
            "measurement_value": "" if row.measurement_value is None else row.measurement_value,
            "measurement_state": row.measurement_state.value,
            "last_measurement_on": row.last_measurement_on.isoformat() if row.last_measurement_on else "",
            "last_ingested_on": row.last_ingested_on.isoformat() if row.last_ingested_on else "",
            "decoy_as_of_date": row.decoy_as_of_date.isoformat() if row.decoy_as_of_date else "",
            "source_reported": row.source_reported.state.value,
            "in_pdr_share": row.in_pdr_share.state.value,
            "in_snowflake_fact": row.in_snowflake_fact.state.value,
            "spear_configured": row.spear_configured.state.value,
            "spear_simulating": row.spear_simulating.state.value,
            "window_days": row.window_days,
            "status_reason": row.status_reason,
        })
    return buffer.getvalue()
