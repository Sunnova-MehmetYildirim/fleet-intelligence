"""Fleet Intelligence API. Mock snapshot unless SNOWFLAKE_LIVE=true."""

from __future__ import annotations

import os
import threading
from contextlib import asynccontextmanager
from datetime import date

from fastapi import FastAPI, HTTPException, Query
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse

from app.auth import register_auth
from app.metrics import (
    LIVE_DETAIL_NOTE,
    apply_filters,
    filter_options,
    live_aggregate_csv,
    live_detail_unavailable_csv,
    overview_block,
    page_rows,
    records_for,
    sort_rows,
    subtraction_trap,
    to_csv,
)
from app.recovery import kpi_view, recovery_view
from app.models import AS_OF, DATA_MODE, SNAPSHOT_AT, FilterQuery, ProvisionalSettings
from app.live_detail import (
    clear_live_detail_cache,
    fetch_monitor_export,
    fetch_monitor_page,
    is_synthetic_row,
    live_detail_rows_csv,
)
from app.live_book import ORIGINATORS
from app.live_dispatch import find_book_row, live_kpi, live_overview, pytest_skips_books

overview_payload = live_overview
from app.live_sunnova import MAPPING_GAP, WINDOW_END, WINDOW_START, live_enabled, load_facts, snapshot
from app.snowflake_provider import probe, refresh_seconds, set_refresh_seconds, sql_catalog, status_snapshot
from app.sources import CHECKLIST, OPEN_QUESTIONS, SOURCES


class RefreshInterval(BaseModel):
    seconds: int


def _refresh_loop(stop: threading.Event) -> None:
    while not stop.wait(15):
        interval = refresh_seconds()
        if interval <= 0 or not live_enabled():
            continue
        current = status_snapshot()
        last = current.get("last_success_at")
        if not last:
            continue
        from datetime import datetime, timezone

        age = (datetime.now(timezone.utc) - datetime.fromisoformat(last)).total_seconds()
        if age >= interval:
            try:
                clear_live_detail_cache()
                snapshot(force=True)
                clear_live_detail_cache()
            except Exception:
                pass


@asynccontextmanager
async def _lifespan(_app):
    stop = threading.Event()
    worker = threading.Thread(target=_refresh_loop, args=(stop,), name="snowflake-refresh", daemon=True)
    worker.start()
    yield
    stop.set()


app = FastAPI(title="SunStrong Fleet Intelligence", version="0.1.0", lifespan=_lifespan)
register_auth(app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        origin.strip()
        for origin in os.environ.get(
            "FLEET_CORS_ORIGINS",
            "http://127.0.0.1:5173,http://localhost:5173",
        ).split(",")
        if origin.strip()
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)
app.state.settings = ProvisionalSettings()


def _filters(
    population: str = "all",
    originator: str | None = None,
    oem: str | None = None,
    financial_account: str | None = None,
    finance_type: str | None = None,
    fund: str | None = None,
    window_days: int | None = 21,
    use_book_windows: bool = False,
    window_start: str | None = None,
    window_end: str | None = None,
    reporting_status: str | None = None,
    q: str | None = None,
    include_excluded: bool = False,
    pipeline_gap_only: bool = False,
    exceptions_only: bool = False,
    page: int = 1,
    page_size: int = 10,
    sort: str = "system_id",
    sort_dir: str = "asc",
) -> FilterQuery:
    start, end = _bounds(window_start, window_end)
    return FilterQuery(
        population=population,  # type: ignore[arg-type]
        originator=originator or None,
        oem=oem or None,
        financial_account=financial_account or None,
        finance_type=finance_type or None,
        fund=fund or None,
        window_days=window_days,
        use_book_windows=use_book_windows,
        window_start=start,
        window_end=end,
        reporting_status=reporting_status or None,
        q=q or None,
        include_excluded=include_excluded,
        pipeline_gap_only=pipeline_gap_only,
        exceptions_only=exceptions_only,
        page=page,
        page_size=page_size,
        sort=sort,
        sort_dir=sort_dir if sort_dir in ("asc", "desc") else "asc",
    )


def _bounds(window_start: str | None, window_end: str | None) -> tuple[date | None, date | None]:
    try:
        start = date.fromisoformat(window_start) if window_start else None
        end = date.fromisoformat(window_end) if window_end else None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Reporting period dates must be YYYY-MM-DD.") from exc
    if (start is None) != (end is None):
        raise HTTPException(status_code=400, detail="A custom reporting period needs both a start and an end date.")
    if start and end and end < start:
        raise HTTPException(status_code=400, detail="The reporting period end is before the start.")
    if start and end and (end - start).days > 366:
        raise HTTPException(status_code=400, detail="A custom reporting period cannot exceed 366 days.")
    return start, end


def _meta() -> dict:
    live = live_enabled()
    return {
        "data_mode": "live" if live else DATA_MODE,
        "mock": not live,
        "as_of": AS_OF.isoformat(),
        "snapshot_at": SNAPSHOT_AT.isoformat(),
        "snapshot_label": "Snowflake Sunnova monitors" if live else "Synthetic mock snapshot",
        "snowflake_executed": bool(status_snapshot().get("last_success_at")) if live else False,
        "populations": {
            "residential": {"label": "Residential accounts", "unit": "systems"},
            "commercial": {"label": "Commercial sites", "unit": "sites"},
        },
        "note": "Residential accounts and commercial sites are separate populations and are not added together.",
    }


def _live_options() -> dict:
    facts = snapshot()
    return {
        "originators": list(ORIGINATORS),
        "oems": [name for name, _, _ in facts["oems"] if name != MAPPING_GAP],
        "financial_accounts": [],
        "finance_types": [name for name, _ in facts["finance"]],
        "funds": [],
        "statuses": ["REPORTING", "MISSING", "UNKNOWN"],
        "windows": [{"value": "7", "label": "2026-11-22 to 2026-11-28"}],
    }


def _finish_live_systems(payload: dict, page: int, page_size: int) -> dict:
    payload["rows"] = [row for row in payload.get("rows") or [] if not is_synthetic_row(row)]
    payload["data_mode"] = "live"
    payload["page"] = max(1, int(payload.get("page") or page))
    payload.setdefault("options", {
        "originators": list(ORIGINATORS),
        "oems": [],
        "financial_accounts": [],
        "finance_types": [],
        "funds": [],
        "statuses": ["REPORTING", "MISSING", "UNKNOWN", "PIPELINE_GAP"],
        "windows": [],
    })
    payload["meta"] = _meta()
    if "page_size" not in payload:
        payload["page_size"] = page_size if page_size in (25, 50, 100) else 25
    return payload


def _live_rows(page: int, page_size: int) -> dict:
    size = max(1, min(page_size, 100))
    return {
        "data_mode": "live",
        "total": 0,
        "page": max(1, page),
        "page_size": size,
        "rows": [],
        "detail_message": LIVE_DETAIL_NOTE,
        "populations": {"residential": 0, "commercial": 0},
        "options": _live_options(),
        "meta": _meta(),
    }


@app.get("/api/health")
def health():
    return {**_meta(), "status": "ok"}


@app.get("/healthz")
def healthz():
    """Process liveness. Public so a probe does not need a session."""
    return {"status": "ok"}


@app.get("/readyz")
def readyz():
    """Process readiness. Does not open Snowflake and does not report query results."""
    return {"status": "ok"}


@app.get("/api/settings")
def get_settings():
    return app.state.settings.model_dump()


@app.put("/api/settings")
def put_settings(settings: ProvisionalSettings):
    app.state.settings = settings
    return app.state.settings.model_dump()


@app.post("/api/settings/reset")
def reset_settings():
    app.state.settings = ProvisionalSettings()
    return app.state.settings.model_dump()


@app.get("/api/snowflake/status")
def snowflake_status():
    return {
        "data_mode": "live" if live_enabled() else DATA_MODE,
        **status_snapshot(),
    }


@app.post("/api/snowflake/probe")
def snowflake_probe():
    return probe().model_dump()


@app.post("/api/snowflake/refresh")
def snowflake_refresh():
    if not live_enabled():
        return {"data_mode": DATA_MODE, "refreshed": False, **status_snapshot()}
    try:
        clear_live_detail_cache()
        snapshot(force=True)
        clear_live_detail_cache()
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Snowflake refresh failed: {type(exc).__name__}: {exc}") from exc
    return {"data_mode": "live", "refreshed": True, **status_snapshot()}


@app.put("/api/snowflake/refresh-interval")
def snowflake_refresh_interval(body: RefreshInterval):
    seconds = set_refresh_seconds(body.seconds)
    return {"refresh_seconds": seconds, **status_snapshot()}


@app.get("/api/sources")
def sources():
    return {
        **_meta(),
        "sources": SOURCES,
        "checklist": CHECKLIST,
        "open_questions": OPEN_QUESTIONS,
        "sql": [
            {"file": item["file"], "originator": item["originator"], "executed": False, "unverified": item["unverified"]}
            for item in sql_catalog()
        ],
    }


@app.get("/api/overview")
def overview(
    population: str = Query("residential"),
    originator: str | None = None,
    oem: str | None = None,
    financial_account: str | None = None,
    finance_type: str | None = None,
    fund: str | None = None,
    window_days: int | None = 21,
    use_book_windows: bool = False,
    window_start: str | None = None,
    window_end: str | None = None,
    reporting_status: str | None = None,
    q: str | None = None,
):
    if live_enabled():
        start, end = _bounds(window_start, window_end)
        try:
            return overview_payload(
                population, originator, oem, window_days, start, end, finance_type, financial_account,
            )
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Snowflake read failed: {type(exc).__name__}: {exc}") from exc
    filters = _filters(
        population="all",
        originator=originator,
        oem=oem,
        financial_account=financial_account,
        finance_type=finance_type,
        fund=fund,
        window_days=window_days,
        use_book_windows=use_book_windows,
        window_start=window_start,
        window_end=window_end,
        reporting_status=reporting_status,
        q=q,
    )
    rows = records_for(app.state.settings, filters)
    residential_filters = filters.model_copy(update={"population": "residential"})
    commercial_filters = filters.model_copy(update={"population": "commercial"})
    residential_rows = apply_filters(rows, residential_filters)
    commercial_rows = apply_filters(rows, commercial_filters)
    active = population if population in ("residential", "commercial") else "residential"
    active_rows = residential_rows if active == "residential" else commercial_rows
    option_rows = [row for row in rows if row.expected and row.population == active]
    recovery = recovery_view(residential_rows, commercial_rows)
    return {
        **_meta(),
        "active_population": active,
        "banner": {
            "residential_expected": sum(1 for row in residential_rows if row.expected),
            "commercial_expected": sum(1 for row in commercial_rows if row.expected),
        },
        "residential": overview_block(residential_rows, "residential"),
        "commercial": overview_block(commercial_rows, "commercial"),
        "active": overview_block(active_rows, active),
        "recovery": {
            "provisional": True,
            "data_mode": "mock",
            "rule": recovery["rule"],
            "disclaimer": recovery["disclaimer"],
            "residential": _recovery_summary(recovery["residential"]),
            "commercial": _recovery_summary(recovery["commercial"]),
        },
        "options": filter_options(option_rows),
    }


def _recovery_summary(block: dict) -> dict:
    return {
        "population": block["population"],
        "label": block["label"],
        "expected": block["expected"],
        "opportunities": block["opportunities"],
        "counts": block["counts"],
        "verified_restores": block["verified"]["restored"],
        "provisional": True,
        "data_mode": "mock",
    }


def _split_populations(filters: FilterQuery):
    rows = records_for(app.state.settings, filters)
    residential_rows = apply_filters(rows, filters.model_copy(update={"population": "residential"}))
    commercial_rows = apply_filters(rows, filters.model_copy(update={"population": "commercial"}))
    return residential_rows, commercial_rows


@app.get("/api/recovery")
def recovery(
    originator: str | None = None,
    oem: str | None = None,
    financial_account: str | None = None,
    finance_type: str | None = None,
    fund: str | None = None,
    window_days: int | None = 21,
    use_book_windows: bool = False,
    window_start: str | None = None,
    window_end: str | None = None,
    reporting_status: str | None = None,
    q: str | None = None,
):
    if live_enabled():
        unread = {
            "expected": None,
            "opportunities": None,
            "counts": {"backend": None, "remote": None, "truck_roll": None, "needs_investigation": None},
            "cases": [],
            "work_list": [],
            "categories": [],
            "verified": {"restored": None, "events": []},
            "rpe": {"label": "Recovery", "note": "Not Available", "objective": "", "verified_restorations": None, "open_exposure": None, "recurring_patterns": []},
            "queried": False,
        }
        return {
            "data_mode": "live",
            "provisional": True,
            "queried": False,
            "rule": "Not queried.",
            "disclaimer": "Recovery classes were not read from Snowflake.",
            "residential": {**unread, "population": "residential", "label": "Sunnova dataloggers", "unit": "dataloggers"},
            "commercial": {**unread, "population": "commercial", "label": "Commercial sites", "unit": "sites"},
            "meta": _meta(),
            "options": _live_options(),
        }
    filters = _filters(
        population="all",
        originator=originator,
        oem=oem,
        financial_account=financial_account,
        finance_type=finance_type,
        fund=fund,
        window_days=window_days,
        use_book_windows=use_book_windows,
        window_start=window_start,
        window_end=window_end,
        reporting_status=reporting_status,
        q=q,
    )
    residential_rows, commercial_rows = _split_populations(filters)
    payload = recovery_view(residential_rows, commercial_rows)
    payload["meta"] = _meta()
    payload["options"] = filter_options(
        [row for row in residential_rows + commercial_rows if row.expected]
    )
    return payload


@app.get("/api/kpi-performance")
def kpi_performance(
    originator: str | None = None,
    oem: str | None = None,
    financial_account: str | None = None,
    finance_type: str | None = None,
    fund: str | None = None,
    window_days: int | None = 21,
    use_book_windows: bool = False,
    window_start: str | None = None,
    window_end: str | None = None,
    reporting_status: str | None = None,
    q: str | None = None,
):
    if live_enabled():
        start, end = _bounds(window_start, window_end)
        try:
            payload = live_kpi(originator, oem, window_days, start, end, finance_type, financial_account)
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Snowflake read failed: {type(exc).__name__}: {exc}") from exc
        payload["meta"] = _meta()
        payload["options"] = _live_options()
        return payload
    filters = _filters(
        population="all",
        originator=originator,
        oem=oem,
        financial_account=financial_account,
        finance_type=finance_type,
        fund=fund,
        window_days=window_days,
        use_book_windows=use_book_windows,
        window_start=window_start,
        window_end=window_end,
        reporting_status=reporting_status,
        q=q,
    )
    residential_rows, commercial_rows = _split_populations(filters)
    payload = kpi_view(residential_rows, commercial_rows)
    payload["meta"] = _meta()
    payload["options"] = filter_options(
        [row for row in residential_rows + commercial_rows if row.expected]
    )
    return payload


@app.get("/api/systems")
def systems(
    population: str = "all",
    originator: str | None = None,
    oem: str | None = None,
    financial_account: str | None = None,
    finance_type: str | None = None,
    fund: str | None = None,
    window_days: int | None = 21,
    use_book_windows: bool = False,
    window_start: str | None = None,
    window_end: str | None = None,
    reporting_status: str | None = None,
    q: str | None = None,
    include_excluded: bool = False,
    pipeline_gap_only: bool = False,
    exceptions_only: bool = False,
    page: int = 1,
    page_size: int = 10,
    sort: str = "system_id",
    sort_dir: str = "asc",
    preset: str | None = None,
):
    if live_enabled():
        start, end = _bounds(window_start, window_end)
        try:
            payload = fetch_monitor_page(
                population=population,
                originator=originator,
                oem=oem,
                financial_account=financial_account,
                finance_type=finance_type,
                fund=fund,
                window_days=window_days,
                window_start=start,
                window_end=end,
                reporting_status=reporting_status,
                q=q,
                exceptions_only=exceptions_only,
                pipeline_gap_only=pipeline_gap_only,
                page=page,
                page_size=page_size,
                sort=sort,
                sort_dir=sort_dir,
                preset=preset,
            )
        except Exception:
            payload = {
                "data_mode": "live",
                "total": 0,
                "unfiltered_total": 0,
                "page": max(1, page),
                "page_size": page_size if page_size in (25, 50, 100) else 25,
                "rows": [],
                "detail_message": LIVE_DETAIL_NOTE,
                "populations": {"residential": 0, "commercial": 0},
            }
        return _finish_live_systems(payload, page, page_size)
    filters = _filters(
        population=population,
        originator=originator,
        oem=oem,
        financial_account=financial_account,
        finance_type=finance_type,
        fund=fund,
        window_days=window_days,
        use_book_windows=use_book_windows,
        window_start=window_start,
        window_end=window_end,
        reporting_status=reporting_status,
        q=q,
        include_excluded=include_excluded,
        pipeline_gap_only=pipeline_gap_only,
        exceptions_only=exceptions_only,
        page=page,
        page_size=page_size,
        sort=sort,
        sort_dir=sort_dir,
    )
    source = records_for(app.state.settings, filters)
    rows = apply_filters(source, filters)
    if population == "commercial":
        option_rows = [row for row in source if row.population == "commercial" and (include_excluded or row.expected)]
    elif population == "residential":
        option_rows = [row for row in source if row.population == "residential" and (include_excluded or row.expected)]
    else:
        option_rows = [row for row in source if include_excluded or row.expected]
    payload = page_rows(rows, filters)
    payload["unfiltered_total"] = len(apply_filters(source, filters.model_copy(update={"q": None, "reporting_status": None})))
    payload["options"] = filter_options(option_rows)
    payload["meta"] = _meta()
    return payload


@app.get("/api/systems/{system_id}")
def system_detail(
    system_id: str,
    window_days: int | None = 21,
    use_book_windows: bool = False,
    window_start: str | None = None,
    window_end: str | None = None,
):
    if live_enabled():
        start, end = _bounds(window_start, window_end)
        try:
            payload = fetch_monitor_page(
                population="residential",
                exact_id=system_id,
                page=1,
                page_size=25,
                window_days=window_days,
                window_start=start,
                window_end=end,
            )
        except Exception:
            return {"data_mode": "live", "found": False, "detail_message": LIVE_DETAIL_NOTE}
        rows = [row for row in payload.get("rows") or [] if not is_synthetic_row(row)]
        match = next(
            (
                row for row in rows
                if row.get("system_id") == system_id or row.get("system_asset_id") == system_id
            ),
            None,
        )
        if match is None and not pytest_skips_books():
            found = find_book_row(system_id, start, end)
            if found is not None and not is_synthetic_row(found):
                return {"data_mode": "live", "found": True, "system": found}
        if match is None:
            return {"data_mode": "live", "found": False, "detail_message": payload.get("detail_message") or LIVE_DETAIL_NOTE}
        return {"data_mode": "live", "found": True, "system": match}
    filters = _filters(population="all", window_days=window_days, use_book_windows=use_book_windows, window_start=window_start, window_end=window_end, include_excluded=True)
    rows = records_for(app.state.settings, filters)
    found = next((row for row in rows if row.system_id == system_id), None)
    if found is None:
        return {"data_mode": DATA_MODE, "found": False}
    return {"data_mode": DATA_MODE, "found": True, "system": found.model_dump(mode="json")}


@app.get("/api/pipeline")
def pipeline(
    population: str = "all",
    originator: str | None = None,
    oem: str | None = None,
    financial_account: str | None = None,
    finance_type: str | None = None,
    fund: str | None = None,
    window_days: int | None = 21,
    use_book_windows: bool = False,
    window_start: str | None = None,
    window_end: str | None = None,
    q: str | None = None,
    page: int = 1,
    page_size: int = 10,
    sort: str = "system_id",
    sort_dir: str = "asc",
):
    if live_enabled():
        start, end = _bounds(window_start, window_end)
        if originator and originator.strip().casefold() not in ("", "sunnova") and not pytest_skips_books():
            payload = _live_rows(page, page_size)
            payload["trap"] = {
                "residential": {
                    "population": "residential",
                    "label": originator,
                    "queried": True,
                    "stage_walk_gaps": None,
                    "expected_minus_snowflake_present": None,
                    "used": "stage_walk_gaps",
                    "warning": "Pipeline gaps are Not Available for this portfolio. Missing telemetry is not a pipeline gap.",
                },
                "commercial": {
                    "population": "commercial",
                    "label": "Commercial sites",
                    "queried": False,
                    "stage_walk_gaps": None,
                    "expected_minus_snowflake_present": None,
                    "used": "stage_walk_gaps",
                    "warning": "Commercial sites were not queried. Database FLEET is not authorized for SUNPOWER_ANALYST.",
                },
            }
            return payload
        try:
            facts = load_facts(window_days, start, end)
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Snowflake read failed: {type(exc).__name__}: {exc}") from exc
        supported = bool(facts.get("downstream_supported"))
        downstream = facts.get("downstream")
        payload = _live_rows(page, page_size)
        payload["trap"] = {
            "residential": {
                "population": "residential",
                "label": "Sunnova dataloggers",
                "queried": True,
                "stage_walk_gaps": facts.get("upstream_only") if supported else None,
                "expected_minus_snowflake_present": (facts["configured"] - downstream) if supported and downstream is not None else None,
                "used": "stage_walk_gaps",
                "warning": (
                    "Expected minus Snowflake is not the gap count. Upstream-only monitors are the gap count from this read."
                    if supported
                    else f"Downstream and the pipeline gap are available for {WINDOW_START} to {WINDOW_END}. This period is {facts['window_start']} to {facts['window_end']}."
                ),
            },
            "commercial": {
                "population": "commercial",
                "label": "Commercial sites",
                "queried": False,
                "stage_walk_gaps": None,
                "expected_minus_snowflake_present": None,
                "used": "stage_walk_gaps",
                "warning": "Commercial sites were not queried.",
            },
        }
        return payload
    filters = _filters(
        population="all",
        originator=originator,
        oem=oem,
        financial_account=financial_account,
        finance_type=finance_type,
        fund=fund,
        window_days=window_days,
        use_book_windows=use_book_windows,
        window_start=window_start,
        window_end=window_end,
        q=q,
    )
    rows = records_for(app.state.settings, filters)
    residential_rows = apply_filters(rows, filters.model_copy(update={"population": "residential"}))
    commercial_rows = apply_filters(rows, filters.model_copy(update={"population": "commercial"}))
    gap_filters = filters.model_copy(update={"population": population, "pipeline_gap_only": True})
    gap_rows = apply_filters(rows, gap_filters)
    payload = page_rows(gap_rows, filters.model_copy(update={"page": page, "page_size": page_size, "sort": sort, "sort_dir": sort_dir}))
    payload["meta"] = _meta()
    payload["trap"] = {
        "residential": subtraction_trap(residential_rows, "residential"),
        "commercial": subtraction_trap(commercial_rows, "commercial"),
    }
    payload["options"] = filter_options([row for row in rows if row.expected and (population == "all" or row.population == population)])
    return payload


def _fmt_count(value: int | None) -> str:
    if value is None:
        return "Not Available"
    return f"{value:,}"


def _live_aggregate_metrics(facts: dict) -> list[tuple[str, str]]:
    supported = bool(facts.get("downstream_supported"))
    rows = [
        ("Configured dataloggers", _fmt_count(facts.get("configured"))),
        ("Upstream dataloggers", _fmt_count(facts.get("upstream"))),
        ("Downstream dataloggers", _fmt_count(facts.get("downstream")) if supported else "Not Available"),
        ("Pipeline gap", _fmt_count(facts.get("upstream_only")) if supported else "Not Available"),
        ("Reporting window", f"{facts.get('window_start')} to {facts.get('window_end')}"),
    ]
    for name, monitors, recent in facts.get("oems") or []:
        if name == MAPPING_GAP:
            rows.append(("Mapping gap (no DATA_SOURCE_SITE_METER row)", _fmt_count(int(monitors))))
            rows.append(("Mapping gap upstream dataloggers", _fmt_count(int(recent))))
        else:
            rows.append((f"{name} dataloggers", _fmt_count(int(monitors))))
            rows.append((f"{name} upstream dataloggers", _fmt_count(int(recent))))
    return rows


@app.get("/api/export.csv")
def export_csv(
    population: str = "all",
    originator: str | None = None,
    oem: str | None = None,
    financial_account: str | None = None,
    finance_type: str | None = None,
    fund: str | None = None,
    window_days: int | None = 21,
    use_book_windows: bool = False,
    window_start: str | None = None,
    window_end: str | None = None,
    reporting_status: str | None = None,
    q: str | None = None,
    include_excluded: bool = False,
    pipeline_gap_only: bool = False,
    exceptions_only: bool = False,
    sort: str = "system_id",
    sort_dir: str = "asc",
    preset: str | None = None,
    detail: bool = False,
):
    filename = "fleet-telemetry-details.csv" if detail else "fleet-intelligence.csv"
    if live_enabled():
        start, end = _bounds(window_start, window_end)
        try:
            rows = fetch_monitor_export(
                population=population,
                originator=originator,
                oem=oem,
                financial_account=financial_account,
                finance_type=finance_type,
                fund=fund,
                window_days=window_days,
                window_start=start,
                window_end=end,
                reporting_status=reporting_status,
                q=q,
                exceptions_only=exceptions_only,
                pipeline_gap_only=pipeline_gap_only,
                sort=sort,
                sort_dir=sort_dir,
                preset=preset,
            )
            body = live_detail_rows_csv(rows)
            if "SYS-" in body or "FA-SN-" in body or "SITE-" in body or "mock snapshot" in body.lower():
                raise RuntimeError("synthetic catalog row")
            if detail and not rows:
                raise RuntimeError(LIVE_DETAIL_NOTE)
        except Exception:
            if detail:
                body = live_detail_unavailable_csv()
            else:
                try:
                    facts = load_facts(window_days, start, end)
                except Exception as exc:
                    raise HTTPException(status_code=503, detail=f"Snowflake read failed: {type(exc).__name__}: {exc}") from exc
                body = live_aggregate_csv(_live_aggregate_metrics(facts))
    else:
        filters = _filters(
            population=population,
            originator=originator,
            oem=oem,
            financial_account=financial_account,
            finance_type=finance_type,
            fund=fund,
            window_days=window_days,
            use_book_windows=use_book_windows,
            window_start=window_start,
            window_end=window_end,
            reporting_status=reporting_status,
            q=q,
            include_excluded=include_excluded,
            pipeline_gap_only=pipeline_gap_only,
            exceptions_only=exceptions_only,
            sort=sort,
            sort_dir=sort_dir,
        )
        rows = sort_rows(apply_filters(records_for(app.state.settings, filters), filters), filters.sort, filters.sort_dir)
        body = to_csv(rows)
    return PlainTextResponse(
        body,
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )
