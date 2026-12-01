"""Live datalogger paging: SQL shape and a patched page, no Snowflake connection."""

from datetime import date

from fastapi.testclient import TestClient

from app.live_detail import build_live_detail_sql, classify_status, is_synthetic_row
from app.main import app


def test_detail_sql_limits_the_page_and_keeps_the_search_on_the_population():
    built = build_live_detail_sql(
        start=date(2026, 11, 22),
        end=date(2026, 11, 28),
        downstream=True,
        q="ENP%_1",
        sort="system_id",
        sort_dir="asc",
        limit=10,
        offset=25,
    )
    sql = built["page_sql"]
    assert "DATE '2026-11-22'" in sql
    assert "DATE '2026-11-28'" in sql
    assert "production_date >= DATE '2026-11-22'" in sql
    assert "production_date <= DATE '2026-11-28'" in sql
    assert "interval_count > 0" in sql
    assert "_fivetran_deleted = FALSE" in sql
    assert "LIMIT 10 OFFSET 25" in sql
    assert "ILIKE '%ENP\\%\\_1%' ESCAPE '\\'" in sql
    assert "serial_number ILIKE" in sql
    assert "financial_account_id ILIKE" in sql
    assert "oem_name ILIKE" in sql
    assert "originator ILIKE" in sql
    assert "system_asset_id ILIKE" in sql
    assert "meter_serial_number IN (SELECT serial_number FROM detail_page)" in sql
    assert "asset_sfdc_id IN (SELECT system_asset_id FROM detail_page)" in sql
    assert "CREATE " not in sql.upper()
    assert built["export_sql"].count("LIMIT ") == 0


def test_status_filter_classifies_before_limit_and_other_windows_skip_downstream():
    filtered = build_live_detail_sql(
        start=date(2026, 11, 22),
        end=date(2026, 11, 28),
        downstream=True,
        q="meter-9",
        reporting_status="MISSING",
        sort="reporting_status",
        limit=50,
    )["page_sql"]
    assert "meter_serial_number IN (SELECT serial_number FROM searched)" in filtered
    assert "LIMIT 50 OFFSET 0" in filtered
    assert "reporting_status = 'MISSING'" in filtered
    assert "COALESCE(down.actual_intervals_7day, 0)" in filtered

    other = build_live_detail_sql(
        start=date(2026, 11, 8),
        end=date(2026, 11, 28),
        downstream=False,
        q="meter-9",
        limit=100,
    )["page_sql"]
    assert "DATE '2026-11-08'" in other
    assert "DATE '2026-11-28'" in other
    assert "CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING" not in other
    assert "COALESCE(down.actual_intervals_7day, 0)" not in other
    assert "CAST(NULL AS NUMBER)" in other


def test_sort_column_is_allow_listed():
    sql = build_live_detail_sql(
        start=date(2026, 11, 22),
        end=date(2026, 11, 28),
        downstream=True,
        sort="system_id; drop table monitors",
        sort_dir="sideways",
        limit=25,
    )["page_sql"]
    assert "DROP" not in sql.upper()
    assert "ORDER BY system_id ASC" in sql


def test_downstream_unavailable_is_not_zero():
    assert classify_status(True, None, False)[0] == "UNKNOWN"
    assert classify_status(False, None, False) == (
        "MISSING",
        False,
        "No upstream interval in PRODUCTION_DAILY_SYS for this reporting period. This is missing upstream evidence, not an offline device.",
    )
    assert classify_status(True, 0, True)[1] is True
    assert classify_status(True, 4, True)[0] == "REPORTING"


def test_cached_detail_for_the_same_window_does_not_connect(monkeypatch):
    from app.live_detail import _execute_page, _query_args, _remember_detail, build_live_detail_sql, clear_live_detail_cache

    def explode():
        raise AssertionError("connect")

    monkeypatch.setattr("app.live_detail.connect_or_raise", explode)
    filters = {"window_days": 7, "page": 1, "page_size": 25, "sort": "system_id", "sort_dir": "asc"}
    args = _query_args(filters)
    built = build_live_detail_sql(
        start=args["start"],
        end=args["end"],
        downstream=args["downstream"],
        q=None,
        reporting_status=None,
        oem=None,
        financial_account=None,
        finance_type=None,
        sort="system_id",
        sort_dir="asc",
        limit=args["size"],
        offset=0,
        exceptions_only=False,
        pipeline_gap_only=False,
        exact_id=None,
    )
    _remember_detail((False, built["page_sql"]), ([{"system_id": "a0P-parent"}], 1, 9, 25))
    try:
        rows, filtered, unfiltered, size = _execute_page(filters, export=False)
    finally:
        clear_live_detail_cache()
    assert rows == [{"system_id": "a0P-parent"}]
    assert (filtered, unfiltered, size) == (1, 9, 25)


def test_live_systems_search_returns_one_page_and_no_synthetic_ids():
    client = TestClient(app)

    def page(**_kwargs):
        return {
            "data_mode": "live",
            "total": 80,
            "unfiltered_total": 449179,
            "page": 1,
            "page_size": 25,
            "rows": [
                {"system_id": "a0P-parent-1", "financial_account_id": "001-account", "meter_serial": "DL-100", "originator": "Sunnova", "oem_display": "Enphase", "data_mode": "live"},
                {"system_id": "a0P-parent-2", "financial_account_id": "001-account-2", "meter_serial": "DL-200", "originator": "Sunnova", "oem_display": "SolarEdge", "data_mode": "live"},
                {"system_id": "SYS-SN-001", "financial_account_id": "FA-SN-001", "site_id": "SITE-C-001", "data_mode": "mock"},
            ],
            "populations": {"residential": 80, "commercial": 0},
        }

    import app.main as main

    original = main.fetch_monitor_page
    main.fetch_monitor_page = page
    try:
        import os

        os.environ["SNOWFLAKE_LIVE"] = "true"
        response = client.get(
            "/api/systems",
            params={"population": "residential", "q": "DL-100", "page": 1, "page_size": 25, "sort": "system_id"},
        )
    finally:
        os.environ.pop("SNOWFLAKE_LIVE", None)
        main.fetch_monitor_page = original

    assert response.status_code == 200
    body = response.json()
    assert body["data_mode"] == "live"
    assert body["total"] == 80
    assert body["unfiltered_total"] == 449179
    assert body["page_size"] == 25
    assert len(body["rows"]) == 2
    assert len(body["rows"]) < body["total"]
    ids = [row["system_id"] for row in body["rows"]]
    assert ids == ["a0P-parent-1", "a0P-parent-2"]
    assert "SYS-" not in response.text
    assert "FA-SN-" not in response.text
    assert "SITE-" not in response.text
    assert is_synthetic_row({"system_id": "SYS-SN-001"})
