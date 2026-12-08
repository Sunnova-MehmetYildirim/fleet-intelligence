"""Provisional recovery classification and KPI history.

Open opportunities and verified restores are different lists. A classified
opportunity is not a verified restore. Missing telemetry alone is never a
truck roll. Residential and commercial rows are not added together.
"""

from __future__ import annotations

from datetime import timedelta

from app.catalog import ON_SITE_EVIDENCE, RECOVERY_DIAGNOSTICS, RECOVERY_OUTCOMES
from app.metrics import population_kpis
from app.models import AS_OF, ReportingStatus, StageState, SystemRecord

CATEGORIES = (
    {
        "key": "backend",
        "label": "Backend Recovery",
        "summary": "Data corrections, software fixes, and pipeline fixes without homeowner contact.",
    },
    {
        "key": "remote",
        "label": "Remote Recovery",
        "summary": "Potentially recoverable without a truck roll, including homeowner-assisted troubleshooting.",
    },
    {
        "key": "truck_roll",
        "label": "Truck Roll Candidates",
        "summary": "Evidence suggests on-site intervention is required.",
    },
    {
        "key": "needs_investigation",
        "label": "Needs Investigation",
        "summary": "Insufficient diagnostic evidence.",
    },
)
CATEGORY_KEYS = tuple(item["key"] for item in CATEGORIES)
CATEGORY_BY_KEY = {item["key"]: item for item in CATEGORIES}

HISTORY_MONTHS = ("2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11")
REPORTING_FACTORS = (0.78, 0.82, 0.86, 0.91, 0.95, 1.0)
SNOWFLAKE_FACTORS = (0.74, 0.80, 0.85, 0.90, 0.96, 1.0)

RULE = "Missing telemetry alone is not evidence that a truck roll is required."
DISCLAIMER = "A classified opportunity is not a verified restore."
DATALOGGER_DEFINITION = (
    "An expected system with a mapped monitor or datasource. "
    "Unmapped systems are outside this count. Financial accounts are a dimension, not the denominator."
)
UPSTREAM_DETAIL = (
    "Configured dataloggers whose source telemetry date is inside the selected window, "
    "divided by configured dataloggers. Unknown source telemetry is not counted as recent."
)
DOWNSTREAM_DETAIL = (
    "Configured dataloggers with a Snowflake telemetry stage present, "
    "divided by the same configured-datalogger total."
)
PRIORITY_NOTE = "Placeholder order groups the provisional class, then system id. Not a validated priority rule."


def _clamp(value: float | None) -> float | None:
    if value is None:
        return None
    return max(0.0, min(1.0, value))


def is_open_opportunity(row: SystemRecord) -> bool:
    return bool(row.expected) and row.reporting_status != ReportingStatus.REPORTING


def category_for(row: SystemRecord) -> str | None:
    """Recovery class already produced for this row. Reporting rows have none."""
    if not is_open_opportunity(row):
        return None
    return decide_category(row, RECOVERY_DIAGNOSTICS.get(row.system_id))["category"]


def decide_category(row: SystemRecord, diagnostic: dict | None) -> dict:
    """Return the provisional class for one non-reporting system."""
    if diagnostic:
        category = diagnostic.get("category")
        kind = diagnostic.get("evidence_kind")
        if category == "truck_roll" and kind not in ON_SITE_EVIDENCE:
            return _case(
                row,
                "needs_investigation",
                "No measurement row and no on-site diagnostic.",
                "Collect diagnostic evidence before choosing a recovery path.",
                "The diagnostic was only missing telemetry. That is not a truck roll.",
                "low",
                "provisional_rule",
            )
        if category in CATEGORY_BY_KEY and (category != "truck_roll" or kind in ON_SITE_EVIDENCE):
            return _case(
                row,
                category,
                diagnostic["suspected_root_cause"],
                diagnostic["recommended_action"],
                diagnostic["supporting_evidence"],
                diagnostic.get("confidence") or "medium",
                "synthetic_diagnostic",
            )

    if row.pipeline_gap:
        return _case(
            row,
            "backend",
            "Pipeline stages disagree.",
            "Correct the pipeline or the join. No homeowner contact.",
            row.pipeline_gap_detail or "A later telemetry stage does not match the earlier one.",
            "high",
            "provisional_rule",
        )
    status = row.reporting_status
    if status == ReportingStatus.NULL_PRODUCTION:
        return _case(
            row,
            "backend",
            "A telemetry row is present and the energy value is null.",
            "Correct the parser or the source payload. No homeowner contact.",
            row.measurement_evidence or "Null production is not zero and not a missing row.",
            "medium",
            "provisional_rule",
        )
    if row.estimate_only:
        return _case(
            row,
            "backend",
            "Only an estimate is present. Metered production is missing from the data path.",
            "Repair the metered-production path. This is a data correction.",
            row.measurement_evidence or "Estimate-only production is not a site visit.",
            "medium",
            "provisional_rule",
        )
    if status == ReportingStatus.UNKNOWN and row.measurement_value is not None and row.measurement_value < 0:
        source = row.measurement_evidence or "A measurement row is present."
        return _case(
            row,
            "backend",
            "Negative energy is outside the provisional positive-kWh rule.",
            "Correct the sign rule or the source value in software.",
            f"Measured value is {row.measurement_value} kWh. {source}",
            "medium",
            "provisional_rule",
        )
    if status == ReportingStatus.UNMAPPED:
        return _case(
            row,
            "backend",
            "OEM or datasource map is absent.",
            "Repair the map in the data layer. This is not a site visit unless a field note says the hardware is gone.",
            row.status_reason,
            "medium",
            "provisional_rule",
        )
    if status == ReportingStatus.ZERO_PRODUCTION:
        return _case(
            row,
            "remote",
            "Telemetry is live and production is zero.",
            "Remote or homeowner-assisted troubleshooting. Do not roll a truck on a zero reading alone.",
            row.measurement_evidence or "A zero-kWh row arrived inside the source data.",
            "medium",
            "provisional_rule",
        )
    if status == ReportingStatus.STALE and row.last_measurement_on is not None:
        return _case(
            row,
            "remote",
            "Production stopped after a prior measurement. No hardware fault is on file.",
            "Try remote troubleshooting before any site visit.",
            f"Last measurement {row.last_measurement_on.isoformat()} is outside the window. No on-site diagnostic is attached.",
            "medium",
            "provisional_rule",
        )
    return _case(
        row,
        "needs_investigation",
        "Not reporting, with no diagnostic beyond that.",
        "Collect diagnostic evidence before choosing backend, remote, or truck-roll work.",
        row.status_reason or "Missing telemetry alone is not a truck roll.",
        "low",
        "provisional_rule",
    )


def _case(
    row: SystemRecord,
    category: str,
    cause: str,
    action: str,
    evidence: str,
    confidence: str,
    basis: str,
) -> dict:
    meta = CATEGORY_BY_KEY[category]
    account = row.financial_account_id
    return {
        "data_mode": "mock",
        "provisional": True,
        "verified_restore": False,
        "population": row.population,
        "population_label": row.population_label,
        "system_id": row.system_id,
        "originator": row.originator,
        "financial_account_id": account,
        "finance_type": row.finance_type,
        "finance_type_verified": row.finance_type_verified,
        "oem_display": row.oem_display,
        "reporting_status": row.reporting_status.value,
        "category": category,
        "category_label": meta["label"],
        "suspected_root_cause": cause,
        "recommended_action": action,
        "supporting_evidence": evidence,
        "confidence": confidence,
        "classification_basis": basis,
        "site_id": row.site_id,
    }


def _cases_for(rows: list[SystemRecord]) -> list[dict]:
    cases = []
    for row in rows:
        if not is_open_opportunity(row):
            continue
        diagnostic = RECOVERY_DIAGNOSTICS.get(row.system_id)
        cases.append(decide_category(row, diagnostic))
    cases.sort(key=lambda item: (CATEGORY_KEYS.index(item["category"]), item["system_id"]))
    return cases


def _counts(cases: list[dict]) -> dict[str, int]:
    counts = {key: 0 for key in CATEGORY_KEYS}
    for case in cases:
        counts[case["category"]] += 1
    return counts


def _verified(rows: list[SystemRecord], population: str) -> list[dict]:
    by_id = {row.system_id: row for row in rows if row.population == population}
    events = []
    for event in RECOVERY_OUTCOMES:
        row = by_id.get(event["system_id"])
        if event["population"] != population or row is None:
            continue
        events.append({
            "data_mode": "mock",
            "provisional": True,
            "verified_restore": True,
            "telemetry_restored": True,
            "opportunity": False,
            "event_id": event["event_id"],
            "system_id": event["system_id"],
            "population": population,
            "method": event["method"],
            "without_truck": event["method"] != "truck",
            "restored_on": event["restored_on"],
            "financial_account_id": row.financial_account_id,
            "finance_type": row.finance_type,
            "oem_display": row.oem_display,
            "note": "Verified telemetry restoration on this snapshot. Not an open opportunity.",
        })
    return events


def _work_list(cases: list[dict]) -> list[dict]:
    ordered = sorted(cases, key=lambda case: (CATEGORY_KEYS.index(case["category"]), case["system_id"]))
    items = []
    for index, case in enumerate(ordered, start=1):
        items.append({
            **case,
            "queue_position": index,
            "priority_label": "Mock queue",
            "priority_note": PRIORITY_NOTE,
        })
    return items


def _recurring(cases: list[dict]) -> list[dict]:
    grouped: dict[str, list[dict]] = {}
    for case in cases:
        grouped.setdefault(case["suspected_root_cause"], []).append(case)
    patterns = []
    for cause, items in grouped.items():
        if len(items) < 2:
            continue
        patterns.append({
            "pattern": cause,
            "open_count": len(items),
            "category": items[0]["category"],
            "system_ids": [item["system_id"] for item in items],
            "provisional": True,
            "data_mode": "mock",
        })
    patterns.sort(key=lambda item: (-item["open_count"], item["pattern"]))
    return patterns


def _rpe(cases: list[dict], verified: list[dict]) -> dict:
    return {
        "label": "RPE ticket prevention",
        "provisional": True,
        "data_mode": "mock",
        "objective": "Prevent data-related RPE tickets.",
        "note": (
            "No RPE ticket feed is connected. Open opportunities are unresolved exposure. These are not ticket IDs."
        ),
        "verified_restorations": len(verified),
        "open_exposure": len(cases),
        "recurring_patterns": _recurring(cases),
    }


def population_recovery(rows: list[SystemRecord], population: str) -> dict:
    scoped = [row for row in rows if row.population == population]
    cases = _cases_for(scoped)
    verified = _verified(scoped, population)
    without = sum(1 for event in verified if event["without_truck"])
    truck = sum(1 for event in verified if not event["without_truck"])
    kpis = population_kpis(scoped, population)
    return {
        "population": population,
        "label": kpis["label"],
        "unit": kpis["unit"],
        "expected": kpis["expected"],
        "opportunities": len(cases),
        "counts": _counts(cases),
        "categories": list(CATEGORIES),
        "cases": cases,
        "work_list": _work_list(cases),
        "verified": {
            "restored": len(verified),
            "without_truck": without,
            "truck": truck,
            "events": verified,
        },
        "rpe": _rpe(cases, verified),
        "provisional": True,
        "data_mode": "mock",
    }


def recovery_view(residential_rows: list[SystemRecord], commercial_rows: list[SystemRecord]) -> dict:
    return {
        "data_mode": "mock",
        "provisional": True,
        "rule": RULE,
        "disclaimer": DISCLAIMER,
        "categories": list(CATEGORIES),
        "residential": population_recovery(residential_rows, "residential"),
        "commercial": population_recovery(commercial_rows, "commercial"),
    }


def _trend(rate: float | None, factors: tuple[float, ...], verified: list[dict], key: str) -> list[dict]:
    by_month: dict[str, int] = {month: 0 for month in HISTORY_MONTHS}
    for event in verified:
        month = event["restored_on"][:7]
        if month in by_month and (key == "restored" or (key == "without_truck" and event["without_truck"])):
            by_month[month] += 1
    points = []
    for month, factor in zip(HISTORY_MONTHS, factors):
        points.append({
            "month": month,
            "rate": None if rate is None else _clamp(rate * factor),
            "verified_count": by_month[month],
            "synthetic_history": month != HISTORY_MONTHS[-1],
        })
    if points:
        points[-1]["rate"] = rate
        points[-1]["synthetic_history"] = False
    return points


def is_configured_datalogger(row: SystemRecord) -> bool:
    """Mock gate. A mapped monitor or datasource is the logger, not the financial account."""
    return bool(row.expected) and row.oem_mapped.state == StageState.PRESENT


def recent_upstream(row: SystemRecord) -> bool:
    if row.source_reported.state != StageState.PRESENT or row.last_measurement_on is None:
        return False
    return row.last_measurement_on >= AS_OF - timedelta(days=row.window_days)


def downstream_present(row: SystemRecord) -> bool:
    return row.in_snowflake_fact.state == StageState.PRESENT


def _logger_id(row: SystemRecord) -> str:
    if row.meter_serial:
        return row.meter_serial
    if row.site_id:
        return row.site_id
    return row.system_id


def _datalogger_row(row: SystemRecord) -> dict:
    upstream = recent_upstream(row)
    downstream = downstream_present(row)
    return {
        "data_mode": "mock",
        "population": row.population,
        "system_id": row.system_id,
        "datalogger_id": _logger_id(row),
        "financial_account_id": row.financial_account_id,
        "finance_type": row.finance_type,
        "oem_display": row.oem_display,
        "originator": row.originator,
        "upstream_recent": upstream,
        "downstream_snowflake": downstream,
        "provisional": True,
    }


def _dimension(rows: list[dict], key_name: str, key_fn) -> list[dict]:
    groups: dict[str, list[dict]] = {}
    for row in rows:
        groups.setdefault(key_fn(row), []).append(row)
    payload = []
    for key in sorted(groups):
        bucket = groups[key]
        total = len(bucket)
        upstream = sum(1 for row in bucket if row["upstream_recent"])
        downstream = sum(1 for row in bucket if row["downstream_snowflake"])
        payload.append({
            "key": key,
            "dimension": key_name,
            "dataloggers": total,
            "upstream": upstream,
            "downstream": downstream,
            "upstream_rate": (upstream / total) if total else None,
            "downstream_rate": (downstream / total) if total else None,
        })
    return payload


def population_kpis_performance(rows: list[SystemRecord], population: str) -> dict:
    scoped = [row for row in rows if row.population == population and is_configured_datalogger(row)]
    loggers = [_datalogger_row(row) for row in sorted(scoped, key=lambda row: row.system_id)]
    total = len(loggers)
    upstream = sum(1 for row in loggers if row["upstream_recent"])
    downstream = sum(1 for row in loggers if row["downstream_snowflake"])
    accounts = {row["financial_account_id"] for row in loggers if row["financial_account_id"]}
    label = "Residential accounts" if population == "residential" else "Commercial sites"
    upstream_rate = (upstream / total) if total else None
    downstream_rate = (downstream / total) if total else None
    return {
        "population": population,
        "label": label,
        "unit": "configured dataloggers",
        "configured_dataloggers": total,
        "distinct_financial_accounts": len(accounts),
        "denominator": "configured_dataloggers",
        "definition": DATALOGGER_DEFINITION,
        "provisional": True,
        "data_mode": "mock",
        "metrics": {
            "upstream_communication_rate": {
                "label": "Upstream Communication Rate",
                "provisional": True,
                "mock": True,
                "value": upstream_rate,
                "numerator": upstream,
                "denominator": total,
                "detail": UPSTREAM_DETAIL,
            },
            "downstream_reporting_rate": {
                "label": "Downstream Reporting Rate",
                "provisional": True,
                "mock": True,
                "value": downstream_rate,
                "numerator": downstream,
                "denominator": total,
                "detail": DOWNSTREAM_DETAIL,
            },
        },
        "trends": {
            "upstream_communication_rate": _trend(upstream_rate, REPORTING_FACTORS, [], "restored"),
            "downstream_reporting_rate": _trend(downstream_rate, SNOWFLAKE_FACTORS, [], "restored"),
        },
        "dimensions": {
            "oem": _dimension(loggers, "oem", lambda row: row["oem_display"]),
            "finance_type": _dimension(loggers, "finance_type", lambda row: row["finance_type"] or "Not on file"),
            "financial_account": _dimension(
                loggers,
                "financial_account",
                lambda row: row["financial_account_id"] or "No financial account",
            ),
        },
        "dataloggers": loggers,
    }


def kpi_view(residential_rows: list[SystemRecord], commercial_rows: list[SystemRecord]) -> dict:
    return {
        "data_mode": "mock",
        "provisional": True,
        "disclaimer": "The denominator is configured dataloggers, not financial accounts.",
        "rule": DATALOGGER_DEFINITION,
        "residential": population_kpis_performance(residential_rows, "residential"),
        "commercial": population_kpis_performance(commercial_rows, "commercial"),
    }
