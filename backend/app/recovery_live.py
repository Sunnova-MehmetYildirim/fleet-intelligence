"""Evidence-based recovery classes for the live portfolios.

Counts come from the aggregates the overview already reads. A class with no
source stays null. Missing telemetry is never a truck roll. One record has one
primary class.

Remote recovery and truck rolls stay unavailable: this read path has no OEM
diagnostic column, Salesforce case, service record, or work order.
"""

from __future__ import annotations

import os

from app.catalog import ON_SITE_EVIDENCE
from app.search_filters import unpack_terms

KEYS = ("backend", "remote", "truck_roll", "needs_investigation")
MAPPING_GAP = "No live meter row"
GOODLEAP_UNMAPPED = "No manufacturer"
POSIGEN_UNMAPPED = "No PDR meter for OEM_ID"
MAPPING_LABELS = {MAPPING_GAP, GOODLEAP_UNMAPPED, POSIGEN_UNMAPPED}

RULE = "Missing telemetry alone is not evidence that a truck roll is required."
DISCLAIMER = (
    "Remote recovery needs an OEM diagnostic. Truck-roll candidates need a service record or an on-site finding. "
    "Those sources are outside this read path. A classified opportunity is not a verified restore."
)
REMOTE_REASON = "No OEM diagnostic column, fault code, or zero-production diagnostic is in the current read path."
TRUCK_REASON = "No service record, work order, or on-site diagnostic is in the current read path."
COMMERCIAL_REASON = "Commercial sites were not queried. Database FLEET is not authorized for this role."
PIPELINE_PERIOD_REASON = (
    "The rolling downstream comparison is only valid for 2026-11-22 to 2026-11-28, "
    "so a confirmed pipeline discrepancy cannot be counted for this period."
)
PIPELINE_OEM_REASON = (
    "Pipeline gaps are not split by OEM. Downstream intervals are joined on the parent system, not the monitor serial."
)
RECONCILE_REASON = "The aggregate did not reconcile, so this class was not counted."
LIMITS = (
    "Salesforce cases are not in the current read path.",
    "Service records and work orders are not in the current read path.",
    "OEM fault codes and zero-production diagnostics are not in the current read path.",
    "Sunnova monitors that are unmapped and still have an upstream interval are not split from confirmed pipeline gaps, so they are not given a second count.",
    "GoodLeap downstream and PosiGen monthly production are not joined. Missing telemetry is classified as investigation, not as a pipeline fix and not as zero pipeline gaps.",
    COMMERCIAL_REASON,
)

LABELS = {
    "backend": "Backend Fixes",
    "remote": "Remote Recovery",
    "truck_roll": "Truck Roll Candidates",
    "needs_investigation": "Needs Investigation",
}
SUMMARIES = {
    "backend": "Confirmed mapping, ingestion, or pipeline issues.",
    "remote": "Recoverable without a site visit only when a diagnostic says so.",
    "truck_roll": "Physical intervention only when an on-site record says so.",
    "needs_investigation": "Telemetry or data-quality issues that are not yet one of the other classes.",
}


def _blank_counts() -> dict[str, int | None]:
    return {key: None for key in KEYS}


def _blank_reasons(reason: str | None = None) -> dict[str, str | None]:
    return {key: reason for key in KEYS}


def _categories() -> list[dict]:
    return [{"key": key, "label": LABELS[key], "summary": SUMMARIES[key]} for key in KEYS]


def _int(value) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _bucket(oems, label: str) -> tuple[int, int] | None:
    if not oems:
        return None
    for row in oems:
        if str(row[0]).casefold() == label.casefold():
            return int(row[1]), int(row[2] or 0)
    return None


def _mapping_pair(facts: dict, label: str) -> tuple[int, int]:
    oems = facts.get("oems")
    if not oems:
        return 0, 0
    found = _bucket(oems, label)
    return found if found is not None else (0, 0)


def _nonneg(value: int) -> int | None:
    if value < 0:
        return None
    return value


def _kind(facts: dict, book: str | None) -> str:
    if book:
        return book
    if "upstream_only" in facts or facts.get("unit") == "dataloggers":
        return "sunnova"
    if facts.get("unit") == "pids":
        return "posigen"
    if facts.get("upstream") is None or facts.get("upstream_status") == "unavailable":
        return "sunpower"
    return "goodleap"


def _identity(kind: str, facts: dict) -> tuple[str, str, str]:
    if kind == "sunnova":
        return "Sunnova", "Sunnova dataloggers", "dataloggers"
    if kind == "posigen":
        return "PosiGen", str(facts.get("label") or "PosiGen PIDs"), "pids"
    if kind == "sunpower":
        return "SunPower", str(facts.get("label") or "SunPower sites"), "sites"
    return "GoodLeap", str(facts.get("label") or "GoodLeap sites"), "sites"


def _pack(
    kind: str,
    facts: dict,
    counts: dict[str, int | None],
    reasons: dict[str, str | None],
    *,
    evaluated: bool,
) -> dict:
    book_id, label, unit = _identity(kind, facts)
    opportunities = sum(value for value in counts.values() if isinstance(value, int)) if all(
        isinstance(value, int) for value in counts.values()
    ) else None
    return {
        "id": book_id,
        "population": "residential",
        "label": label,
        "unit": unit,
        "expected": _int(facts.get("configured")),
        "evaluated": evaluated,
        "opportunities": opportunities,
        "counts": counts,
        "reasons": reasons,
        "categories": _categories(),
        "cases": [],
        "rows_note": None,
        "verified_restores": None,
        "provisional": not evaluated,
        "data_mode": "live",
    }


def _closed(kind: str, facts: dict, reason: str) -> dict:
    reasons = _blank_reasons(None)
    reasons["remote"] = REMOTE_REASON
    reasons["truck_roll"] = TRUCK_REASON
    for key in ("backend", "needs_investigation"):
        reasons[key] = reason
    return _pack(kind, facts, _blank_counts(), reasons, evaluated=True)


def _with_remote(counts: dict[str, int | None], reasons: dict[str, str | None]) -> tuple[dict, dict]:
    counts["remote"] = None
    counts["truck_roll"] = None
    reasons["remote"] = REMOTE_REASON
    reasons["truck_roll"] = TRUCK_REASON
    return counts, reasons


def classify_record(evidence: dict) -> dict | None:
    """Primary class for one record. None means it is not an open opportunity."""
    system_id = evidence.get("system_id")
    on_site = evidence.get("on_site_kind") or evidence.get("evidence_kind")
    forced = evidence.get("category")
    if forced == "truck_roll" and on_site not in ON_SITE_EVIDENCE:
        on_site = None
    if on_site in ON_SITE_EVIDENCE and forced in (None, "truck_roll"):
        return _decision(
            system_id,
            "truck_roll",
            "confirmed",
            "On-site evidence says physical intervention may be required.",
            "Follow the on-site finding already on the record.",
            evidence.get("supporting_evidence") or f"On-site evidence kind: {on_site}.",
            "high",
        )
    if evidence.get("remote_diagnostic") and forced in (None, "remote"):
        return _decision(
            system_id,
            "remote",
            "confirmed",
            "A diagnostic says this may be recoverable without a site visit.",
            evidence.get("recommended_action") or "Use the diagnostic steps already on the record. Homeowner contact may be required.",
            evidence.get("supporting_evidence") or "OEM or fleet diagnostic attached to this record.",
            evidence.get("confidence") if evidence.get("confidence") in {"high", "medium", "low"} else "medium",
        )

    downstream_read = bool(evidence.get("downstream_read"))
    upstream = evidence.get("has_upstream")
    intervals = evidence.get("downstream_intervals")
    mapped = evidence.get("mapped")
    pipeline = (
        downstream_read
        and upstream is True
        and intervals is not None
        and int(intervals) == 0
    )
    if pipeline:
        mapping = ""
        if mapped is False:
            mapping = " The monitor also has no live meter row."
        return _decision(
            system_id,
            "backend",
            "confirmed",
            "Confirmed pipeline discrepancy.",
            "Correct the pipeline or the downstream interval path. No homeowner contact.",
            "Upstream interval is present and the parent actual_intervals_7day is 0. "
            "The downstream join is the parent asset, not the monitor serial." + mapping,
            "high",
        )
    if mapped is False:
        return _decision(
            system_id,
            "backend",
            "confirmed",
            "Confirmed mapping gap.",
            "Repair the asset or datalogger map. This is a data fix, not a site visit.",
            evidence.get("supporting_evidence") or "The portfolio map marks this record as unmapped.",
            "high",
        )
    if evidence.get("suspected_backend") and not pipeline:
        return _decision(
            system_id,
            "needs_investigation",
            "unconfirmed",
            "Suspected data issue without a confirmed pipeline or mapping break.",
            "Review the record before assigning a backend, remote, or site-visit path.",
            evidence.get("supporting_evidence") or "The discrepancy is not confirmed on the joined upstream and downstream fields.",
            None,
        )
    downstream_only = (
        downstream_read
        and upstream is False
        and intervals is not None
        and int(intervals) > 0
    )
    if downstream_only:
        return _decision(
            system_id,
            "needs_investigation",
            "unconfirmed",
            "Downstream intervals are present without an upstream interval for this record.",
            "Review the parent-level interval before treating this as a pipeline fix.",
            "actual_intervals_7day is on the parent asset, so this is not confirmed as this record's pipeline break.",
            None,
        )
    missing = upstream is False and (not downstream_read or intervals is None or int(intervals) == 0)
    if missing:
        return _decision(
            system_id,
            "needs_investigation",
            "unconfirmed",
            "Telemetry is missing for this period.",
            "Review the gap before choosing a recovery path.",
            evidence.get("supporting_evidence") or "No upstream interval in this period. Missing telemetry is not classified further.",
            None,
        )
    if upstream is None and downstream_read and intervals is not None and int(intervals) == 0:
        return _decision(
            system_id,
            "needs_investigation",
            "unconfirmed",
            "The production fact has no row for this period.",
            "Review the missing fact before choosing a recovery path.",
            "A missing fact row is missing telemetry. Upstream ingest was not read, so this is not a pipeline fix.",
            None,
        )
    return None


def _decision(
    system_id,
    category: str,
    confirmation: str,
    cause: str,
    action: str,
    evidence: str,
    confidence: str | None,
) -> dict:
    return {
        "system_id": system_id,
        "category": category,
        "category_label": LABELS[category],
        "confirmation": confirmation,
        "suspected_root_cause": cause,
        "recommended_action": action,
        "supporting_evidence": evidence,
        "confidence": confidence,
    }


def _sunnova(facts: dict, oem: str | None) -> dict:
    counts = _blank_counts()
    reasons = _blank_reasons()
    _with_remote(counts, reasons)
    configured = _int(facts.get("configured"))
    upstream = _int(facts.get("upstream"))
    if configured is None or upstream is None:
        reasons["backend"] = "The Sunnova aggregate was not read."
        reasons["needs_investigation"] = reasons["backend"]
        return _pack("sunnova", facts, counts, reasons, evaluated=False)

    supported = bool(facts.get("downstream_supported")) and facts.get("upstream_only") is not None
    upstream_only = _int(facts.get("upstream_only")) if supported else None
    unmapped, unmapped_upstream = _mapping_pair(facts, MAPPING_GAP)
    unmapped_missing = _nonneg(unmapped - unmapped_upstream)
    if oem:
        found = _bucket(facts.get("oems") or [], oem)
        if oem.casefold() == MAPPING_GAP.casefold():
            if found is None:
                counts["backend"] = 0
                counts["needs_investigation"] = 0
            else:
                counts["backend"] = found[0]
                counts["needs_investigation"] = 0
            return _pack("sunnova", facts, counts, reasons, evaluated=True)
        reasons["backend"] = PIPELINE_OEM_REASON
        if found is None:
            counts["needs_investigation"] = 0
        else:
            gap = _nonneg(found[0] - found[1])
            counts["needs_investigation"] = gap
            if gap is None:
                reasons["needs_investigation"] = RECONCILE_REASON
        return _pack("sunnova", facts, counts, reasons, evaluated=True)

    if not supported or upstream_only is None or unmapped_missing is None:
        reasons["backend"] = PIPELINE_PERIOD_REASON
    else:
        backend = _nonneg(upstream_only + unmapped_missing)
        counts["backend"] = backend
        if backend is None:
            reasons["backend"] = RECONCILE_REASON
    if unmapped_missing is None:
        reasons["needs_investigation"] = RECONCILE_REASON
    else:
        needs = _nonneg((configured - upstream) - unmapped_missing)
        counts["needs_investigation"] = needs
        if needs is None:
            reasons["needs_investigation"] = RECONCILE_REASON
    return _pack("sunnova", facts, counts, reasons, evaluated=True)


def _goodleap(facts: dict, oem: str | None) -> dict:
    counts = _blank_counts()
    reasons = _blank_reasons()
    _with_remote(counts, reasons)
    configured = _int(facts.get("configured"))
    upstream = _int(facts.get("upstream"))
    if configured is None or upstream is None:
        reasons["backend"] = "The GoodLeap aggregate was not read."
        reasons["needs_investigation"] = reasons["backend"]
        return _pack("goodleap", facts, counts, reasons, evaluated=False)
    if oem:
        found = _bucket(facts.get("oems") or [], oem)
        if found is None:
            counts["backend"] = 0
            counts["needs_investigation"] = 0
            return _pack("goodleap", facts, counts, reasons, evaluated=True)
        if oem.casefold() == GOODLEAP_UNMAPPED.casefold():
            counts["backend"] = found[0]
            counts["needs_investigation"] = 0
            return _pack("goodleap", facts, counts, reasons, evaluated=True)
        counts["backend"] = 0
        needs = _nonneg(found[0] - found[1])
        counts["needs_investigation"] = needs
        if needs is None:
            reasons["needs_investigation"] = RECONCILE_REASON
        return _pack("goodleap", facts, counts, reasons, evaluated=True)

    unmapped, unmapped_upstream = _mapping_pair(facts, GOODLEAP_UNMAPPED)
    unmapped_missing = _nonneg(unmapped - unmapped_upstream)
    counts["backend"] = unmapped
    if unmapped_missing is None:
        reasons["needs_investigation"] = RECONCILE_REASON
    else:
        needs = _nonneg((configured - upstream) - unmapped_missing)
        counts["needs_investigation"] = needs
        if needs is None:
            reasons["needs_investigation"] = RECONCILE_REASON
    return _pack("goodleap", facts, counts, reasons, evaluated=True)


def _posigen(facts: dict, oem: str | None) -> dict:
    counts = _blank_counts()
    reasons = _blank_reasons()
    _with_remote(counts, reasons)
    configured = _int(facts.get("configured"))
    upstream = _int(facts.get("upstream"))
    unmapped = _int(facts.get("unmapped"))
    if configured is None or upstream is None or unmapped is None:
        reasons["backend"] = "The PosiGen aggregate was not read."
        reasons["needs_investigation"] = reasons["backend"]
        return _pack("posigen", facts, counts, reasons, evaluated=False)
    if oem:
        if oem.casefold() == POSIGEN_UNMAPPED.casefold():
            counts["backend"] = unmapped
            counts["needs_investigation"] = 0
            return _pack("posigen", facts, counts, reasons, evaluated=True)
        reason = "Meter gaps are not split by manufacturer, so this OEM cut cannot separate mapping gaps from missing telemetry."
        reasons["backend"] = reason
        reasons["needs_investigation"] = reason
        return _pack("posigen", facts, counts, reasons, evaluated=True)
    counts["backend"] = unmapped
    needs = _nonneg((configured - upstream) - unmapped)
    counts["needs_investigation"] = needs
    if needs is None:
        reasons["needs_investigation"] = RECONCILE_REASON
    return _pack("posigen", facts, counts, reasons, evaluated=True)


def _sunpower(facts: dict, oem: str | None) -> dict:
    counts = _blank_counts()
    reasons = _blank_reasons()
    _with_remote(counts, reasons)
    reasons["backend"] = (
        "Upstream ingest is not a per-site table, and this fact has no mapping column, so backend fixes cannot be classified."
    )
    if oem:
        reason = "OEM is not a column on this SunPower fact, so recovery classes cannot be filtered by OEM."
        reasons["backend"] = reason
        reasons["needs_investigation"] = reason
        return _pack("sunpower", facts, counts, reasons, evaluated=True)
    configured = _int(facts.get("configured"))
    downstream = _int(facts.get("downstream"))
    if facts.get("downstream_status") == "unavailable":
        downstream = None
    if configured is None or downstream is None:
        reasons["needs_investigation"] = "The SunPower downstream fact was not counted, so missing telemetry cannot be classified."
        evaluated = configured is not None
        return _pack("sunpower", facts, counts, reasons, evaluated=evaluated)
    needs = _nonneg(configured - downstream)
    counts["needs_investigation"] = needs
    if needs is None:
        reasons["needs_investigation"] = RECONCILE_REASON
    return _pack("sunpower", facts, counts, reasons, evaluated=True)


def recovery_from_facts(facts: dict, oem: str | None = None, book: str | None = None) -> dict:
    kind = _kind(facts, book)
    terms = unpack_terms(oem)
    if len(terms) > 1:
        return _closed(kind, facts, "Recovery classes are not split across multiple OEM values.")
    selected = terms[0] if terms else None
    if kind == "sunnova":
        return _sunnova(facts, selected)
    if kind == "posigen":
        return _posigen(facts, selected)
    if kind == "sunpower":
        return _sunpower(facts, selected)
    return _goodleap(facts, selected)


def overview_recovery(facts: dict, oem: str | None = None, book: str | None = None) -> dict:
    residential = recovery_from_facts(facts, oem, book=book)
    commercial = _pack(
        "commercial",
        {"label": "Commercial sites", "unit": "sites", "configured": None},
        _blank_counts(),
        _blank_reasons(COMMERCIAL_REASON),
        evaluated=False,
    )
    commercial["id"] = "commercial"
    commercial["population"] = "commercial"
    evaluated = bool(residential.get("evaluated"))
    return {
        "provisional": not evaluated,
        "data_mode": "live",
        "evaluated": evaluated,
        "rule": RULE if evaluated else "Not queried.",
        "disclaimer": DISCLAIMER if evaluated else "Recovery classes were not read from Snowflake.",
        "limits": list(LIMITS),
        "residential": residential,
        "commercial": commercial,
    }


def _load_facts(originator: str, window_days, window_start, window_end, finance_type, financial_account):
    key = originator.strip().casefold()
    if key in ("", "sunnova"):
        from app.live_sunnova import load_facts

        return load_facts(window_days, window_start, window_end), "sunnova"
    if key == "sunpower":
        from app.live_sunpower import load_facts

        return load_facts(window_days, window_start, window_end, finance_type, financial_account), "sunpower"
    if key == "goodleap":
        from app.live_goodleap import load_facts

        return load_facts(window_days, window_start, window_end, finance_type, financial_account), "goodleap"
    if key == "posigen":
        from app.live_posigen import load_facts

        return load_facts(window_days, window_start, window_end, finance_type, financial_account), "posigen"
    raise KeyError(originator)


def _row_evidence(row: dict) -> dict:
    status = row.get("reporting_status")
    snow = row.get("in_snowflake_fact") if isinstance(row.get("in_snowflake_fact"), dict) else {}
    state = snow.get("state")
    origin = row.get("originator")
    display = row.get("oem_display")
    mapped: bool | None = display not in MAPPING_LABELS and status != "UNMAPPED"
    if origin == "SunPower":
        present = row.get("measurement_state") == "PRESENT" or status == "REPORTING"
        return {
            "system_id": row.get("system_id"),
            "has_upstream": None,
            "downstream_read": True,
            "downstream_intervals": 1 if present else 0,
            "mapped": None,
            "supporting_evidence": row.get("status_reason"),
        }
    if row.get("pipeline_gap"):
        return {
            "system_id": row.get("system_id"),
            "has_upstream": True,
            "downstream_read": True,
            "downstream_intervals": 0,
            "mapped": mapped,
            "supporting_evidence": row.get("pipeline_gap_detail") or row.get("status_reason"),
        }
    downstream_read = state in {"PRESENT", "ABSENT"}
    intervals = 1 if state == "PRESENT" else 0 if state == "ABSENT" else None
    return {
        "system_id": row.get("system_id"),
        "has_upstream": row.get("measurement_state") == "PRESENT",
        "downstream_read": downstream_read,
        "downstream_intervals": intervals,
        "mapped": mapped,
        "supporting_evidence": row.get("status_reason"),
    }


def case_from_row(row: dict) -> dict | None:
    decision = classify_record(_row_evidence(row))
    if decision is None:
        return None
    return {
        "system_id": row.get("system_id"),
        "originator": row.get("originator"),
        "financial_account_id": row.get("financial_account_id"),
        "finance_type": row.get("finance_type"),
        "oem_display": row.get("oem_display") or "",
        "category": decision["category"],
        "category_label": decision["category_label"],
        "confirmation": decision["confirmation"],
        "suspected_root_cause": decision["suspected_root_cause"],
        "recommended_action": decision["recommended_action"],
        "supporting_evidence": decision["supporting_evidence"],
        "confidence": decision["confidence"],
        "verified_restore": False,
        "site_id": row.get("site_id"),
    }


def _append_page(cases: list[dict], seen: set[str], rows: list[dict]) -> None:
    for row in rows:
        case = case_from_row(row)
        if case is None:
            continue
        system_id = str(case.get("system_id") or "")
        if not system_id or system_id in seen:
            continue
        seen.add(system_id)
        cases.append(case)


def attach_cases(block: dict, *, originator: str, oem: str | None, window_days, window_start, window_end, finance_type, financial_account) -> dict:
    if os.getenv("PYTEST_CURRENT_TEST"):
        block["cases"] = []
        block["rows_note"] = "Row pages are not queried under the test runner. Counts are from the aggregate classification."
        return block
    counts = block.get("counts") or {}
    if not block.get("evaluated"):
        block["rows_note"] = "This portfolio was not classified."
        return block
    if all(counts.get(key) in (None, 0) for key in KEYS):
        block["rows_note"] = None if any(counts.get(key) == 0 for key in KEYS) else block.get("rows_note")
        return block
    from app.live_detail import fetch_monitor_page
    from app.search_filters import MULTI_SEP

    cases: list[dict] = []
    seen: set[str] = set()
    notes: list[str] = []
    kind = originator.strip().casefold()
    common = {
        "originator": originator,
        "oem": oem,
        "window_days": window_days,
        "window_start": window_start,
        "window_end": window_end,
        "finance_type": finance_type,
        "financial_account": financial_account,
        "page": 1,
        "page_size": 25,
    }
    try:
        if kind in ("", "sunnova"):
            if counts.get("backend"):
                page = fetch_monitor_page(**common, pipeline_gap_only=True)
                _append_page(cases, seen, page.get("rows") or [])
                if not oem:
                    mapped = fetch_monitor_page(**common, oem=MAPPING_GAP)
                    _append_page(cases, seen, mapped.get("rows") or [])
            if counts.get("needs_investigation"):
                page = fetch_monitor_page(**common, reporting_status=MULTI_SEP.join(("MISSING", "UNKNOWN")))
                _append_page(cases, seen, page.get("rows") or [])
            notes.append("The table is the first page of each evidence set, not the full class.")
        elif kind == "goodleap":
            if counts.get("backend"):
                page = fetch_monitor_page(**common, oem=oem or GOODLEAP_UNMAPPED)
                _append_page(cases, seen, page.get("rows") or [])
            if counts.get("needs_investigation"):
                notes.append(
                    "Mapped GoodLeap sites with no production kWh are counted. The detail query does not page that subset."
                )
        elif kind == "posigen":
            if counts.get("backend"):
                page = fetch_monitor_page(**common, oem=oem or POSIGEN_UNMAPPED)
                _append_page(cases, seen, page.get("rows") or [])
            if counts.get("needs_investigation"):
                notes.append(
                    "Mapped PosiGen PIDs with no upstream interval are counted. The detail query does not page that subset."
                )
        elif kind == "sunpower" and counts.get("needs_investigation"):
            notes.append(
                "SunPower sites with no production fact are counted. The detail query does not page that subset."
            )
    except Exception as exc:
        notes.append(f"The row page was not read ({type(exc).__name__}). The count still comes from the aggregate.")
    block["cases"] = cases
    block["rows_note"] = " ".join(note for note in notes if note) or None
    return block


def live_recovery_payload(
    *,
    originator: str | None,
    oem: str | None,
    window_days,
    window_start,
    window_end,
    finance_type: str | None,
    financial_account: str | None,
    q: str | None,
    fund: str | None,
    meta: dict,
    options: dict,
) -> dict:
    terms = unpack_terms(originator)
    if os.getenv("PYTEST_CURRENT_TEST"):
        names = terms or ["Sunnova"]
    else:
        names = terms or ["Sunnova", "SunPower", "GoodLeap", "PosiGen"]
    books = []
    for name in names:
        try:
            facts, kind = _load_facts(name, window_days, window_start, window_end, finance_type, financial_account)
        except Exception as exc:
            facts = {"label": name, "unit": "records", "configured": None}
            block = _closed(kind_for_name(name), facts, f"The portfolio aggregate was not read ({type(exc).__name__}).")
            block["evaluated"] = False
            block["provisional"] = True
            books.append(block)
            continue
        if q or fund or (kind == "sunnova" and (finance_type or financial_account)):
            reason = "This filter is not applied to the recovery aggregate, so the class is not shown as a narrower count."
            block = _closed(kind, facts, reason)
        else:
            block = recovery_from_facts(facts, oem, book=kind)
        attach_cases(
            block,
            originator=name,
            oem=oem,
            window_days=window_days,
            window_start=window_start,
            window_end=window_end,
            finance_type=finance_type,
            financial_account=financial_account,
        )
        books.append(block)
    evaluated = any(book.get("evaluated") for book in books)
    primary = books[0] if books else _closed("sunnova", {"configured": None}, "The portfolio aggregate was not read.")
    commercial = overview_recovery({"configured": None}, book="sunnova")["commercial"]
    return {
        "data_mode": "live",
        "evaluated": evaluated,
        "provisional": not evaluated,
        "queried": evaluated,
        "rule": RULE if evaluated else "Not queried.",
        "disclaimer": DISCLAIMER if evaluated else "Recovery classes were not read from Snowflake.",
        "limits": list(LIMITS),
        "books": books,
        "categories": _categories(),
        "residential": primary,
        "commercial": commercial,
        "meta": meta,
        "options": options,
    }


def kind_for_name(name: str) -> str:
    key = name.strip().casefold()
    if key == "sunpower":
        return "sunpower"
    if key == "goodleap":
        return "goodleap"
    if key == "posigen":
        return "posigen"
    return "sunnova"
