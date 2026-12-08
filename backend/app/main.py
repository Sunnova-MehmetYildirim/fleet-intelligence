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
    matches,
    overview_block,
    page_rows,
    records_for,
    sort_rows,
    subtraction_trap,
    to_csv,
)
from app.search_filters import (
    collect_matches,
    detail_categories,
    detail_grain,
    live_categories,
    mock_categories,
    request_conflict,
    search_field_options,
    search_grains,
    sortable_columns,
    table_filter_block,
    table_row_match,
    unpack_terms,
)
from app.recovery import kpi_view, recovery_view
from app.recovery_live import live_recovery_payload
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
from app.record_detail import attach_sections, match_record

overview_payload = live_overview
from app.live_sunnova import MAPPING_GAP, WINDOW_END, WINDOW_START, live_enabled, load_facts, snapshot
from app.pipeline_gaps import (
    RULE as PIPELINE_RULE,
    fetch_pipeline_gap_export,
    fetch_pipeline_gap_page,
    listing_decision,
    unavailable_gap_csv,
)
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
    mapping_status: str | None = None,
    fleet_type: str | None = None,
    recovery_type: str | None = None,
    state: str | None = None,
    postal_code: str | None = None,
    data_availability: str | None = None,
    last_reported: str | None = None,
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
        mapping_status=mapping_status or None,
        fleet_type=fleet_type or None,
        recovery_type=recovery_type or None,
        state=state or None,
        postal_code=postal_code or None,
        data_availability=data_availability or None,
        last_reported=last_reported or None,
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


def _guard(filters: FilterQuery, surface: str) -> None:
    message = request_conflict(filters, live=live_enabled(), surface=surface)
    if message:
        raise HTTPException(status_code=400, detail=message)


def _table_narrow(
    detail_q: str | None = None,
    detail_q_field: str | None = None,
    detail_originator: str | None = None,
    detail_oem: str | None = None,
    detail_fleet_type: str | None = None,
    detail_finance_type: str | None = None,
    detail_financial_account: str | None = None,
    detail_fund: str | None = None,
    detail_reporting_status: str | None = None,
    detail_recovery_type: str | None = None,
    detail_last_measurement: str | None = None,
    detail_last_ingestion: str | None = None,
    detail_mapping_status: str | None = None,
) -> dict:
    return {
        "q": detail_q or None,
        "q_field": detail_q_field or None,
        "originator": detail_originator or None,
        "oem": detail_oem or None,
        "fleet_type": detail_fleet_type or None,
        "finance_type": detail_finance_type or None,
        "financial_account": detail_financial_account or None,
        "fund": detail_fund or None,
        "reporting_status": detail_reporting_status or None,
        "recovery_type": detail_recovery_type or None,
        "mapping_status": detail_mapping_status or None,
        "last_measurement": detail_last_measurement or None,
        "last_ingestion": detail_last_ingestion or None,
    }


def _peek_facts(originator: str | None) -> dict | None:
    book = (originator or "Sunnova").strip().casefold()
    module_name = {
        "sunpower": "app.live_sunpower",
        "goodleap": "app.live_goodleap",
        "posigen": "app.live_posigen",
    }.get(book, "app.live_sunnova")
    import importlib

    cache = getattr(importlib.import_module(module_name), "_CACHE", None)
    if not cache:
        return None
    return next(reversed(list(cache.values())))


def _decorate_table(payload: dict, originator: str | None, population: str, rows: list | None = None) -> dict:
    live = bool(payload.get("data_mode") == "live" or live_enabled())
    grain = detail_grain(originator, population, live_enabled())
    payload["table_filters"] = detail_categories(
        originator,
        population,
        live=live_enabled(),
        facts=_peek_facts(originator) if live_enabled() else None,
        rows=rows,
    )
    payload["search_fields"] = search_field_options(grain)
    payload["sortable"] = sortable_columns(grain)
    return payload


def _detail_fetch_kwargs(narrow: dict) -> dict:
    return {
        "detail_q": narrow.get("q"),
        "detail_q_field": narrow.get("q_field"),
        "detail_oem": narrow.get("oem"),
        "detail_finance_type": narrow.get("finance_type"),
        "detail_financial_account": narrow.get("financial_account"),
        "detail_reporting_status": narrow.get("reporting_status"),
        "detail_mapping_status": narrow.get("mapping_status"),
    }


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
        "windows": [{"value": "7", "label": "Last 7 days"}],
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


def _facts_for(originator: str, window_days: int | None, window_start: str | None, window_end: str | None):
    """Read one book's cached aggregate. A failure stays empty instead of inventing options."""
    start, end = _bounds(window_start, window_end)
    try:
        if originator.casefold() == "sunnova":
            from app.live_sunnova import load_facts as sunnova_facts

            return sunnova_facts(window_days, start, end)
        from app.live_dispatch import _module

        module = _module(originator)
        if module is None:
            return None
        return module.load_facts(window_days, start, end)
    except Exception:
        return None


@app.get("/api/filter-options")
def filter_option_catalog(
    originator: str | None = None,
    population: str = "all",
    window_days: int | None = 21,
    window_start: str | None = None,
    window_end: str | None = None,
):
    if live_enabled():
        facts = None
        terms = unpack_terms(originator)
        if len(terms) == 1 and not pytest_skips_books():
            facts = _facts_for(terms[0], window_days, window_start, window_end)
        return {"data_mode": "live", "categories": live_categories(originator, population, facts)}
    filters = _filters(population="all", window_days=window_days, window_start=window_start, window_end=window_end)
    rows = records_for(app.state.settings, filters)
    return {"data_mode": "mock", "categories": mock_categories(rows, originator, population)}


@app.get("/api/search")
def search_records(
    q: str = "",
    limit: int = 8,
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
    mapping_status: str | None = None,
    fleet_type: str | None = None,
    recovery_type: str | None = None,
    state: str | None = None,
    postal_code: str | None = None,
    data_availability: str | None = None,
    last_reported: str | None = None,
):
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
        mapping_status=mapping_status,
        fleet_type=fleet_type,
        recovery_type=recovery_type,
        state=state,
        postal_code=postal_code,
        data_availability=data_availability,
        last_reported=last_reported,
        q=q,
    )
    _guard(filters, "search")
    text = (q or "").strip()
    capped = max(1, min(int(limit or 8), 25))
    empty = {
        "q": text,
        "results": [],
        "returned": 0,
        "limit": capped,
        "truncated": False,
        "loaded_fleet": False,
        "grains": [],
    }
    if len(text) < 2:
        return empty
    filters = filters.model_copy(update={"q": text})
    fleet = {term.casefold() for term in unpack_terms(fleet_type)}
    if population == "commercial" or fleet == {"commercial"}:
        from app.live_book import COMMERCIAL_BLOCKER

        empty["grains"] = [{"grain": "Commercial", "status": "unavailable", "reason": COMMERCIAL_BLOCKER}]
        return empty
    if live_enabled():
        books = unpack_terms(originator) or list(ORIGINATORS)

        def fetch(book: str, query: str, size: int) -> dict:
            if pytest_skips_books():
                raise RuntimeError("Snowflake detail query is not run under pytest.")
            start, end = _bounds(window_start, window_end)
            book_key = book.casefold()
            if unpack_terms(reporting_status) and book_key != "sunnova":
                return {
                    "rows": [],
                    "detail_message": "Not Available. Reporting status is not filtered for this portfolio.",
                }
            if unpack_terms(mapping_status) and book_key != "sunnova":
                return {
                    "rows": [],
                    "detail_message": "Not Available. Mapping status is not filtered for this portfolio.",
                }
            common = {
                "q": query,
                "page": 1,
                "page_size": size,
                "window_days": window_days,
                "window_start": start,
                "window_end": end,
                "originator": book,
                "finance_type": finance_type,
                "financial_account": financial_account,
            }
            if book_key != "sunpower":
                common["oem"] = oem
            if book_key == "sunnova":
                common["reporting_status"] = reporting_status
                common["mapping_status"] = mapping_status
                return fetch_monitor_page(population="residential", **common)
            from app.live_dispatch import fetch_book_page

            return fetch_book_page(book, common)

        payload = search_grains(text, capped, books, fetch)
        payload["loaded_fleet"] = False
        return payload
    found, truncated = collect_matches(
        records_for(app.state.settings, filters),
        lambda row: matches(row, filters),
        capped,
    )
    from app.search_filters import annotate_match, is_full_token

    if is_full_token(text):
        found.sort(key=lambda row: annotate_match(row, text).get("match_rank", 1))
    results = []
    for row in found:
        hit = annotate_match(row, text)
        hit.pop("match_rank", None)
        results.append(hit)
    return {
        "q": text,
        "results": results,
        "returned": len(results),
        "limit": capped,
        "truncated": truncated,
        "loaded_fleet": False,
        "grains": [],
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


def _clear_live_caches() -> None:
    """Drop every portfolio aggregate and detail page. The next read queries again."""
    clear_live_detail_cache()
    import importlib

    for module_name in (
        "app.live_sunnova",
        "app.live_sunpower",
        "app.live_goodleap",
        "app.live_posigen",
    ):
        module = importlib.import_module(module_name)
        cache = getattr(module, "_CACHE", None)
        lock = getattr(module, "_LOCK", None)
        if not isinstance(cache, dict):
            continue
        latest = getattr(module, "_LATEST", None)
        if lock is None:
            cache.clear()
            if isinstance(latest, dict):
                latest.clear()
            continue
        with lock:
            cache.clear()
            if isinstance(latest, dict):
                latest.clear()


@app.post("/api/snowflake/refresh")
def snowflake_refresh():
    if not live_enabled():
        return {"data_mode": DATA_MODE, "refreshed": False, **status_snapshot()}
    _clear_live_caches()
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
    mapping_status: str | None = None,
    fleet_type: str | None = None,
    recovery_type: str | None = None,
    state: str | None = None,
    postal_code: str | None = None,
    data_availability: str | None = None,
    last_reported: str | None = None,
    q: str | None = None,
):
    filters = _filters(
        population=population if population in ("residential", "commercial") else "all",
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
        mapping_status=mapping_status,
        fleet_type=fleet_type,
        recovery_type=recovery_type,
        state=state,
        postal_code=postal_code,
        data_availability=data_availability,
        last_reported=last_reported,
        q=q,
    )
    _guard(filters, "overview")
    if live_enabled():
        start, end = _bounds(window_start, window_end)
        try:
            return overview_payload(
                population, originator, oem, window_days, start, end, finance_type, financial_account,
            )
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Snowflake read failed: {type(exc).__name__}: {exc}") from exc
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
    mapping_status: str | None = None,
    fleet_type: str | None = None,
    recovery_type: str | None = None,
    state: str | None = None,
    postal_code: str | None = None,
    data_availability: str | None = None,
    last_reported: str | None = None,
    q: str | None = None,
):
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
        mapping_status=mapping_status,
        fleet_type=fleet_type,
        recovery_type=recovery_type,
        state=state,
        postal_code=postal_code,
        data_availability=data_availability,
        last_reported=last_reported,
        q=q,
    )
    _guard(filters, "recovery")
    if live_enabled():
        start, end = _bounds(window_start, window_end)
        return live_recovery_payload(
            originator=originator,
            oem=oem,
            window_days=window_days,
            window_start=start,
            window_end=end,
            finance_type=finance_type,
            financial_account=financial_account,
            q=q,
            fund=fund,
            meta=_meta(),
            options=_live_options(),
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
    mapping_status: str | None = None,
    fleet_type: str | None = None,
    recovery_type: str | None = None,
    state: str | None = None,
    postal_code: str | None = None,
    data_availability: str | None = None,
    last_reported: str | None = None,
    q: str | None = None,
):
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
        mapping_status=mapping_status,
        fleet_type=fleet_type,
        recovery_type=recovery_type,
        state=state,
        postal_code=postal_code,
        data_availability=data_availability,
        last_reported=last_reported,
        q=q,
    )
    _guard(filters, "kpi")
    if live_enabled():
        start, end = _bounds(window_start, window_end)
        try:
            payload = live_kpi(originator, oem, window_days, start, end, finance_type, financial_account)
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Snowflake read failed: {type(exc).__name__}: {exc}") from exc
        payload["meta"] = _meta()
        payload["options"] = _live_options()
        return payload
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
    mapping_status: str | None = None,
    fleet_type: str | None = None,
    recovery_type: str | None = None,
    state: str | None = None,
    postal_code: str | None = None,
    data_availability: str | None = None,
    last_reported: str | None = None,
    q: str | None = None,
    include_excluded: bool = False,
    pipeline_gap_only: bool = False,
    exceptions_only: bool = False,
    page: int = 1,
    page_size: int = 10,
    sort: str = "system_id",
    sort_dir: str = "asc",
    preset: str | None = None,
    detail_q: str | None = None,
    detail_q_field: str | None = None,
    detail_originator: str | None = None,
    detail_oem: str | None = None,
    detail_fleet_type: str | None = None,
    detail_finance_type: str | None = None,
    detail_financial_account: str | None = None,
    detail_fund: str | None = None,
    detail_reporting_status: str | None = None,
    detail_recovery_type: str | None = None,
    detail_last_measurement: str | None = None,
    detail_last_ingestion: str | None = None,
    detail_mapping_status: str | None = None,
):
    narrow = _table_narrow(
        detail_q,
        detail_q_field,
        detail_originator,
        detail_oem,
        detail_fleet_type,
        detail_finance_type,
        detail_financial_account,
        detail_fund,
        detail_reporting_status,
        detail_recovery_type,
        detail_last_measurement,
        detail_last_ingestion,
        detail_mapping_status,
    )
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
        mapping_status=mapping_status,
        fleet_type=fleet_type,
        recovery_type=recovery_type,
        state=state,
        postal_code=postal_code,
        data_availability=data_availability,
        last_reported=last_reported,
        q=q,
        include_excluded=include_excluded,
        pipeline_gap_only=pipeline_gap_only,
        exceptions_only=exceptions_only,
        page=page,
        page_size=page_size,
        sort=sort,
        sort_dir=sort_dir,
    )
    _guard(filters, "systems")
    blocked = table_filter_block(narrow, live=live_enabled(), grain=detail_grain(originator, population, live_enabled()), global_originator=originator)
    if live_enabled():
        start, end = _bounds(window_start, window_end)
        if blocked:
            payload = {
                "data_mode": "live",
                "total": 0,
                "unfiltered_total": 0,
                "page": max(1, page),
                "page_size": page_size if page_size in (25, 50, 100) else 25,
                "rows": [],
                "detail_message": blocked,
                "populations": {"residential": 0, "commercial": 0},
            }
        else:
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
                    mapping_status=mapping_status,
                    q=q,
                    exceptions_only=exceptions_only,
                    pipeline_gap_only=pipeline_gap_only,
                    page=page,
                    page_size=page_size,
                    sort=sort,
                    sort_dir=sort_dir,
                    preset=preset,
                    **_detail_fetch_kwargs(narrow),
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
        return _decorate_table(_finish_live_systems(payload, page, page_size), originator, population)
    source = records_for(app.state.settings, filters)
    if population == "commercial":
        option_rows = [row for row in source if row.population == "commercial" and (include_excluded or row.expected)]
    elif population == "residential":
        option_rows = [row for row in source if row.population == "residential" and (include_excluded or row.expected)]
    else:
        option_rows = [row for row in source if include_excluded or row.expected]
    unfiltered_rows = apply_filters(source, filters.model_copy(update={"q": None, "reporting_status": None}))
    if blocked:
        rows = []
    else:
        rows = [row for row in apply_filters(source, filters) if table_row_match(row, narrow)]
    payload = page_rows(rows, filters, rank_q=narrow.get("q") or filters.q)
    payload["unfiltered_total"] = len(unfiltered_rows)
    payload["options"] = filter_options(option_rows)
    payload["meta"] = _meta()
    local_narrowed = any(unpack_terms(value) if key != "q_field" else bool(narrow.get("q")) for key, value in narrow.items())
    narrowed = local_narrowed or any(unpack_terms(getattr(filters, key)) for key in (
        "originator", "oem", "fleet_type", "finance_type", "reporting_status", "mapping_status", "recovery_type",
        "financial_account", "fund", "q",
    ))
    if blocked:
        payload["detail_message"] = blocked
        payload["total"] = 0
        payload["rows"] = []
    elif payload["total"] == 0 and narrowed and not payload.get("detail_message"):
        payload["detail_message"] = "No records match these filters."
    return _decorate_table(payload, originator, population, option_rows)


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
            return attach_sections({"data_mode": "live", "found": False, "detail_message": LIVE_DETAIL_NOTE})
        match = match_record(payload.get("rows"), system_id)
        if match is None and not pytest_skips_books():
            match = match_record([row for row in [find_book_row(system_id, start, end)] if row], system_id)
        if match is None:
            return attach_sections({
                "data_mode": "live",
                "found": False,
                "detail_message": payload.get("detail_message") or LIVE_DETAIL_NOTE,
            })
        return attach_sections({"data_mode": "live", "found": True, "system": match})
    filters = _filters(population="all", window_days=window_days, use_book_windows=use_book_windows, window_start=window_start, window_end=window_end, include_excluded=True)
    rows = records_for(app.state.settings, filters)
    found = next((row for row in rows if row.system_id == system_id), None)
    if found is None:
        return attach_sections({"data_mode": DATA_MODE, "found": False, "detail_message": "Not Available. No validated Snowflake row was returned for this identifier."})
    return attach_sections({"data_mode": DATA_MODE, "found": True, "system": found.model_dump(mode="json")})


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
    reporting_status: str | None = None,
    mapping_status: str | None = None,
    fleet_type: str | None = None,
    recovery_type: str | None = None,
    state: str | None = None,
    postal_code: str | None = None,
    data_availability: str | None = None,
    last_reported: str | None = None,
    q: str | None = None,
    page: int = 1,
    page_size: int = 10,
    sort: str = "system_id",
    sort_dir: str = "asc",
):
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
        mapping_status=mapping_status,
        fleet_type=fleet_type,
        recovery_type=recovery_type,
        state=state,
        postal_code=postal_code,
        data_availability=data_availability,
        last_reported=last_reported,
        q=q,
        page=page,
        page_size=page_size,
        sort=sort,
        sort_dir=sort_dir,
    )
    if live_enabled():
        return _live_pipeline(
            population=population,
            originator=originator,
            oem=oem,
            financial_account=financial_account,
            finance_type=finance_type,
            fund=fund,
            window_days=window_days,
            window_start=window_start,
            window_end=window_end,
            reporting_status=reporting_status,
            mapping_status=mapping_status,
            fleet_type=fleet_type,
            recovery_type=recovery_type,
            q=q,
            page=page,
            page_size=page_size,
            sort=sort,
            sort_dir=sort_dir,
            filters=filters,
        )
    _guard(filters, "pipeline")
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


def _pipeline_sorts() -> list[str]:
    return [name for name in sortable_columns("sunnova") if name != "reporting_status"]


def _pipeline_options(facts: dict | None = None) -> dict:
    oems = []
    finance = []
    if facts:
        oems = [name for name, _, _ in facts.get("oems") or [] if name != MAPPING_GAP]
        finance = [name for name, _ in facts.get("finance") or []]
    return {
        "originators": list(ORIGINATORS),
        "oems": oems,
        "financial_accounts": [],
        "finance_types": finance,
        "funds": [],
        "statuses": ["REPORTING", "MISSING", "UNKNOWN", "PIPELINE_GAP"],
        "windows": [],
    }


def _pipeline_trap(summary: int | None, warning: str, commercial_warning: str) -> dict:
    return {
        "residential": {
            "population": "residential",
            "label": "Sunnova dataloggers",
            "queried": summary is not None,
            "stage_walk_gaps": summary,
            "expected_minus_snowflake_present": None,
            "used": "stage_walk_gaps",
            "warning": warning,
        },
        "commercial": {
            "population": "commercial",
            "label": "Commercial sites",
            "queried": False,
            "stage_walk_gaps": None,
            "expected_minus_snowflake_present": None,
            "used": "stage_walk_gaps",
            "warning": commercial_warning,
        },
    }


def _live_pipeline(
    *,
    population: str,
    originator: str | None,
    oem: str | None,
    financial_account: str | None,
    finance_type: str | None,
    fund: str | None,
    window_days: int | None,
    window_start: str | None,
    window_end: str | None,
    reporting_status: str | None,
    mapping_status: str | None,
    fleet_type: str | None,
    recovery_type: str | None,
    q: str | None,
    page: int,
    page_size: int,
    sort: str,
    sort_dir: str,
    filters,
) -> dict:
    start, end = _bounds(window_start, window_end)
    decision = listing_decision(
        population=population,
        originator=originator,
        fleet_type=fleet_type,
        oem=oem,
        finance_type=finance_type,
        recovery_type=recovery_type,
        fund=fund,
        financial_account=financial_account,
        mapping_status=mapping_status,
        window_days=window_days,
        window_start=start,
        window_end=end,
    )
    commercial_warning = "Commercial sites were not queried. Database FLEET is not authorized for SUNPOWER_ANALYST."
    if not decision["list_rows"]:
        return {
            "data_mode": "live",
            "total": None,
            "summary_count": None,
            "unfiltered_total": None,
            "classified": False,
            "page": max(1, page),
            "page_size": page_size,
            "rows": [],
            "detail_message": decision["reason"],
            "segments": decision["segments"],
            "rule": PIPELINE_RULE,
            "populations": {"residential": 0, "commercial": 0},
            "options": _pipeline_options(),
            "meta": _meta(),
            "sortable": _pipeline_sorts(),
            "trap": _pipeline_trap(None, decision["reason"] or "", commercial_warning),
        }
    _guard(filters, "pipeline")
    try:
        facts = load_facts(window_days, start, end)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Snowflake read failed: {type(exc).__name__}") from exc
    supported = bool(facts.get("downstream_supported"))
    summary = facts.get("upstream_only") if supported else None
    try:
        payload = fetch_pipeline_gap_page(
            population=population,
            originator=originator,
            oem=oem,
            financial_account=financial_account,
            finance_type=finance_type,
            fund=fund,
            fleet_type=fleet_type,
            recovery_type=recovery_type,
            mapping_status=mapping_status,
            window_days=window_days,
            window_start=start,
            window_end=end,
            reporting_status=reporting_status,
            q=q,
            page=page,
            page_size=page_size,
            sort=sort,
            sort_dir=sort_dir,
        )
    except Exception as exc:
        payload = {
            "data_mode": "live",
            "total": None,
            "unfiltered_total": None,
            "classified": False,
            "page": max(1, page),
            "page_size": page_size,
            "rows": [],
            "detail_message": f"Not Available. The pipeline gap list was not read ({type(exc).__name__}).",
            "populations": {"residential": 0, "commercial": 0},
            "segments": decision["segments"],
            "rule": PIPELINE_RULE,
        }
    payload["summary_count"] = summary if payload.get("classified") else None
    payload["sortable"] = _pipeline_sorts()
    payload["options"] = _pipeline_options(facts)
    payload["meta"] = _meta()
    payload["trap"] = _pipeline_trap(
        summary,
        "Expected minus Snowflake is not the gap count. Upstream-only monitors are the gap count from this read."
        if supported
        else payload.get("detail_message") or "",
        commercial_warning,
    )
    payload.setdefault("rule", PIPELINE_RULE)
    payload.setdefault("segments", decision["segments"])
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
    mapping_status: str | None = None,
    fleet_type: str | None = None,
    recovery_type: str | None = None,
    state: str | None = None,
    postal_code: str | None = None,
    data_availability: str | None = None,
    last_reported: str | None = None,
    q: str | None = None,
    include_excluded: bool = False,
    pipeline_gap_only: bool = False,
    exceptions_only: bool = False,
    sort: str = "system_id",
    sort_dir: str = "asc",
    preset: str | None = None,
    detail: bool = False,
    detail_q: str | None = None,
    detail_q_field: str | None = None,
    detail_originator: str | None = None,
    detail_oem: str | None = None,
    detail_fleet_type: str | None = None,
    detail_finance_type: str | None = None,
    detail_financial_account: str | None = None,
    detail_fund: str | None = None,
    detail_reporting_status: str | None = None,
    detail_recovery_type: str | None = None,
    detail_last_measurement: str | None = None,
    detail_last_ingestion: str | None = None,
    detail_mapping_status: str | None = None,
):
    filename = "fleet-telemetry-details.csv" if detail else "fleet-intelligence.csv"
    narrow = _table_narrow(
        detail_q,
        detail_q_field,
        detail_originator,
        detail_oem,
        detail_fleet_type,
        detail_finance_type,
        detail_financial_account,
        detail_fund,
        detail_reporting_status,
        detail_recovery_type,
        detail_last_measurement,
        detail_last_ingestion,
        detail_mapping_status,
    )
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
        mapping_status=mapping_status,
        fleet_type=fleet_type,
        recovery_type=recovery_type,
        state=state,
        postal_code=postal_code,
        data_availability=data_availability,
        last_reported=last_reported,
        q=q,
        include_excluded=include_excluded,
        pipeline_gap_only=pipeline_gap_only,
        exceptions_only=exceptions_only,
        sort=sort,
        sort_dir=sort_dir,
    )
    if live_enabled() and pipeline_gap_only:
        start, end = _bounds(window_start, window_end)
        decision = listing_decision(
            population=population,
            originator=originator,
            fleet_type=fleet_type,
            oem=oem,
            finance_type=finance_type,
            recovery_type=recovery_type,
            fund=fund,
            financial_account=financial_account,
            mapping_status=mapping_status,
            window_days=window_days,
            window_start=start,
            window_end=end,
        )
        if not decision["list_rows"]:
            body = unavailable_gap_csv(decision["reason"] or "Not Available.")
        else:
            _guard(filters, "export")
            try:
                rows = fetch_pipeline_gap_export(
                    population=population,
                    originator=originator,
                    finance_type=finance_type,
                    fleet_type=fleet_type,
                    window_days=window_days,
                    window_start=start,
                    window_end=end,
                    reporting_status=reporting_status,
                    q=q,
                    sort=sort,
                    sort_dir=sort_dir,
                )
                body = live_detail_rows_csv(rows)
                if "SYS-" in body or "FA-SN-" in body or "SITE-" in body or "mock snapshot" in body.lower():
                    body = unavailable_gap_csv("Not Available. The pipeline gap export did not return a live row.")
            except Exception as exc:
                text = str(exc)
                reason = text if text.startswith("Not Available") else f"Not Available. The pipeline gap list was not read ({type(exc).__name__})."
                body = unavailable_gap_csv(reason)
        return PlainTextResponse(
            body,
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=fleet-pipeline-gaps.csv"},
        )
    _guard(filters, "export")
    blocked = table_filter_block(narrow, live=live_enabled(), grain=detail_grain(originator, population, live_enabled()), global_originator=originator)
    if live_enabled():
        start, end = _bounds(window_start, window_end)
        try:
            if blocked:
                raise RuntimeError(blocked)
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
                **_detail_fetch_kwargs(narrow),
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
        matched = apply_filters(records_for(app.state.settings, filters), filters)
        if blocked:
            matched = []
        else:
            matched = [row for row in matched if table_row_match(row, narrow)]
        rows = sort_rows(matched, filters.sort, filters.sort_dir)
        body = to_csv(rows)
    return PlainTextResponse(
        body,
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )
