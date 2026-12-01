"""Route live overview, KPI, and detail by originator.

Sunnova stays on its own module. Other books are not added into its
datalogger total. Commercial stays unavailable.
"""

from __future__ import annotations

from app.live_book import ORIGINATORS, overview_shell, kpi_shell, pytest_skips_books, unavailable_page
from app.live_sunnova import kpi_payload, overview_payload

_BOOKS = {
    "sunpower": "app.live_sunpower",
    "goodleap": "app.live_goodleap",
    "posigen": "app.live_posigen",
}


def _module(originator: str):
    key = originator.strip().casefold()
    path = _BOOKS.get(key)
    if path is None:
        return None
    import importlib
    return importlib.import_module(path)


def annotate_sunnova(payload: dict) -> dict:
    options = payload.setdefault("options", {})
    options["originators"] = list(ORIGINATORS)
    extra = (
        " SunPower sites, GoodLeap sites, and PosiGen PIDs are separate populations. "
        "Select an originator to open one. They are not added to this datalogger total. "
        "Commercial sites were not queried because database FLEET is not authorized for SUNPOWER_ANALYST."
    )
    payload["note"] = (payload.get("note") or "") + extra
    return payload


def live_overview(population, originator, oem, window_days, start, end, finance_type=None, financial_account=None):
    selected = (originator or "").strip()
    if selected and selected.casefold() != "sunnova" and not pytest_skips_books():
        module = _module(selected)
        if module is None:
            payload = overview_payload(population, oem, window_days, start, end)
            payload["note"] = (
                f"{selected} is not a validated portfolio in this catalog. "
                "It is not shown as zero and is not added to the Sunnova datalogger total."
            )
            return annotate_sunnova(payload)
        facts = module.load_facts(window_days, start, end, finance_type, financial_account)
        return overview_shell(facts, oem, population)
    payload = overview_payload(population, oem, window_days, start, end)
    if not pytest_skips_books():
        annotate_sunnova(payload)
    return payload


def live_kpi(originator, oem, window_days, start, end, finance_type=None, financial_account=None):
    selected = (originator or "").strip()
    if selected and selected.casefold() != "sunnova" and not pytest_skips_books():
        module = _module(selected)
        if module is None:
            payload = kpi_payload(oem, window_days, start, end)
            payload["disclaimer"] = f"{selected} was not queried. The rate is Not Available."
            return payload
        facts = module.load_facts(window_days, start, end, finance_type, financial_account)
        return kpi_shell(facts, oem)
    return kpi_payload(oem, window_days, start, end)


def fetch_book_page(originator: str, filters: dict) -> dict:
    if pytest_skips_books():
        raise RuntimeError("Snowflake detail query is not run under pytest.")
    module = _module(originator)
    page = int(filters.get("page") or 1)
    size = int(filters.get("page_size") or 25)
    if module is None:
        return unavailable_page(page, size, f"Not Available. {originator} has no validated telemetry join.")
    return module.fetch_page(**filters)


def fetch_book_export(originator: str, filters: dict) -> list[dict]:
    page = fetch_book_page(originator, {**filters, "_export": True, "page": 1})
    if page.get("detail_message") and not page.get("rows"):
        raise RuntimeError(page["detail_message"])
    return page.get("rows") or []


def find_book_row(system_id: str, window_start, window_end):
    if pytest_skips_books():
        return None
    for name in ("SunPower", "GoodLeap", "PosiGen"):
        module = _module(name)
        page = module.fetch_page(
            exact_id=system_id,
            page=1,
            page_size=25,
            window_start=window_start,
            window_end=window_end,
        )
        for row in page.get("rows") or []:
            if row.get("system_id") == system_id or row.get("site_key") == system_id or row.get("pid") == system_id:
                return row
    return None
