"""Choose which live exception list the overview panel may show.

Rows come from the paged telemetry query. This module does not scan the
configured population on its own.
"""

from __future__ import annotations

from datetime import date

from app.live_sunnova import MAPPING_GAP, _match_oem

PANEL_LIMIT = 8


def exception_mode(facts: dict, oem: str | None, population: str) -> tuple[str, int | None]:
    """Return the list kind and the dashboard metric that list must match."""
    if population != "residential":
        return "commercial", None
    selected = oem.strip() if oem and oem.strip() else None
    if selected and selected.casefold() == MAPPING_GAP.casefold():
        found = _match_oem(facts, selected)
        return "unmapped", int(found[1]) if found else 0
    supported = bool(facts.get("downstream_supported")) and facts.get("upstream_only") is not None
    if selected and supported:
        return "oem_gap", None
    if supported:
        return "pipeline_gap", int(facts["upstream_only"])
    if selected:
        found = _match_oem(facts, selected)
        if found is None:
            return "missing_oem", None
        _label, configured, upstream = found
        return "input_absent", int(configured) - int(upstream)
    return "input_absent", int(facts["configured"]) - int(facts["upstream"])


def _note(kind: str, total: int | None, unmapped: int = 0, loaded: bool = False) -> str:
    if kind == "commercial":
        return "Not Available. Commercial sites were not queried."
    if kind == "oem_gap":
        extra = f" {unmapped:,} dataloggers have no live meter row (unmapped, not offline)." if unmapped else ""
        return (
            "Pipeline gaps are not split by OEM. Downstream intervals are joined on the parent system, "
            "not by monitor serial." + extra
        )
    if kind == "missing_oem":
        return "This OEM is not in the Snowflake cut."
    count = "an unknown number of" if total is None else f"{total:,}"
    if kind == "pipeline_gap":
        mapped = f" {unmapped:,} dataloggers have no live meter row (unmapped, not offline)." if unmapped else ""
        if loaded:
            return mapped.strip() or "Upstream interval present and parent actual_intervals_7day = 0."
        return (
            "Live detail data not yet available. "
            f"The pipeline gap count is {count}: an upstream interval in PRODUCTION_DAILY_SYS and "
            f"actual_intervals_7day = 0 on the parent system.{mapped} Individual monitors were not loaded."
        )
    if kind == "input_absent":
        if loaded:
            return (
                "No upstream interval in PRODUCTION_DAILY_SYS for this period. "
                "This is missing upstream evidence, not an offline device."
            )
        return (
            "Live detail data not yet available. "
            f"{count} dataloggers have no upstream interval in PRODUCTION_DAILY_SYS for this period. "
            "That is missing upstream evidence, not an offline device. Individual monitors were not loaded."
        )
    if kind == "unmapped":
        if loaded:
            return "No live meter row in DATA_SOURCE_SITE_METER. This is a mapping gap, not an offline device."
        return (
            "Live detail data not yet available. "
            f"{count} dataloggers have no live meter row in DATA_SOURCE_SITE_METER. "
            "That is a mapping gap, not an offline device. Individual monitors were not loaded."
        )
    return "Live detail data not yet available. Individual monitors were not loaded."


def _metric(kind: str) -> str | None:
    return {"pipeline_gap": "pipeline_gaps", "input_absent": "input_absent", "unmapped": "unmapped"}.get(kind)


def apply_exceptions(block: dict, facts: dict, oem: str | None) -> None:
    population = block.get("kpis", {}).get("population", "residential")
    kind, total = exception_mode(facts, oem, population)
    unmapped = int(block.get("kpis", {}).get("unmapped") or 0)
    block["exception_metric"] = _metric(kind)
    if kind in ("commercial", "oem_gap", "missing_oem"):
        block["exceptions"] = []
        block["exception_count"] = None
        block["exception_note"] = _note(kind, total, unmapped)
        return
    from app import live_detail

    selected = oem.strip() if oem and oem.strip() else None
    try:
        page = live_detail.fetch_monitor_page(
            population="residential",
            oem=MAPPING_GAP if kind == "unmapped" else selected,
            window_start=date.fromisoformat(facts["window_start"]),
            window_end=date.fromisoformat(facts["window_end"]),
            exceptions_only=kind != "unmapped",
            page=1,
            page_size=PANEL_LIMIT,
        )
    except Exception:
        page = None
    rows = []
    if page is not None:
        rows = [
            row for row in page.get("rows") or []
            if not str(row.get("system_id") or "").startswith("SYS-") and row.get("data_mode") != "mock"
        ]
    if kind == "unmapped":
        for row in rows:
            row["reporting_status"] = "UNMAPPED"
            row["chip_status"] = "UNMAPPED"
            row["pipeline_gap"] = False
            row["status_reason"] = (
                "No live meter row in DATA_SOURCE_SITE_METER. This is a mapping gap, not an offline device."
            )
    if page is None or (not rows and total):
        block["exceptions"] = []
        block["exception_count"] = None
        block["exception_note"] = _note(kind, total, unmapped, loaded=False)
        return
    block["exceptions"] = rows[:PANEL_LIMIT]
    block["exception_count"] = 0 if total is None else int(total)
    block["exception_note"] = _note(kind, total, unmapped, loaded=True)
