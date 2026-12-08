"""API tests: mock mode, CSV, and Snowflake failure without taking the app down."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import ProvisionalSettings
from app.snowflake_provider import UnverifiedSqlError, execute_sql, sql_catalog


@pytest.fixture(autouse=True)
def _reset_settings():
    app.state.settings = ProvisionalSettings()
    yield
    app.state.settings = ProvisionalSettings()


@pytest.fixture
def client():
    return TestClient(app)


def test_health_is_mock(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["data_mode"] == "mock"
    assert body["snowflake_executed"] is False
    assert "combined" not in body["note"] or "not added" in body["note"]


def test_overview_has_two_populations_and_no_combined_total(client):
    response = client.get("/api/overview")
    assert response.status_code == 200
    body = response.json()
    assert "combined_expected" not in body
    assert "fleet_expected" not in body
    residential = body["banner"]["residential_expected"]
    commercial = body["banner"]["commercial_expected"]
    assert residential > 0 and commercial > 0
    assert body["active"]["kpis"]["expected"] == residential
    assert body["active"]["kpis"]["expected"] != residential + commercial
    assert body["residential"]["kpis"]["expected"] == residential
    assert body["commercial"]["kpis"]["expected"] == commercial
    assert body["commercial"]["spear"]["applicable"] is False
    assert body["residential"]["spear"]["applicable"] is True
    assert body["data_mode"] == "mock"


def test_csv_endpoint(client, monkeypatch):
    monkeypatch.delenv("SNOWFLAKE_LIVE", raising=False)
    response = client.get("/api/export.csv", params={"population": "residential"})
    assert response.status_code == 200
    assert "text/csv" in response.headers["content-type"]
    text = response.text
    assert "data_mode" in text.splitlines()[0]
    assert "SYS-SN-001" in text
    assert "SITE-C-001" not in text
    assert "mock" in text


def test_live_export_does_not_return_mock_catalog(client, monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")

    def facts(*_args, **_kwargs):
        return {
            "queried_at": "2026-11-30T00:00:00+00:00",
            "configured": 449180,
            "upstream": 260347,
            "downstream": 260778,
            "upstream_only": 77,
            "downstream_only": 508,
            "multi_serial": 242,
            "finance": [("Lease", 149267)],
            "oems": [("Enphase", 212752, 189188), ("SolarEdge", 124861, 6323)],
            "account": "RYB99197",
            "user": "reader",
            "role": "SUNPOWER_ANALYST",
            "warehouse": "SUNPOWER_HUMAN_USAGE",
        }

    def detail_unavailable(*_args, **_kwargs):
        raise ConnectionError("detail unavailable")

    monkeypatch.setattr("app.live_sunnova.snapshot", facts)
    monkeypatch.setattr("app.main.snapshot", facts)
    monkeypatch.setattr("app.main.fetch_monitor_export", detail_unavailable)
    response = client.get(
        "/api/export.csv",
        params={"population": "residential", "window_start": "2026-11-22", "window_end": "2026-11-28"},
    )
    assert response.status_code == 200
    text = response.text
    assert "SYS-SN" not in text
    assert "mock snapshot" not in text.lower()
    assert "Synthetic" not in text
    assert "Live detail data not yet available." in text
    assert text.splitlines()[0].startswith("data_mode,")
    assert text.splitlines()[1].startswith("live,")
    assert "mock" not in response.headers["content-disposition"].lower()


def test_live_detail_export_is_not_the_header_file(client, monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")
    facts = {
        "queried_at": "2026-11-30T00:00:00+00:00",
        "configured": 449180,
        "upstream": 260347,
        "downstream": 260778,
        "upstream_only": 77,
        "downstream_only": 508,
        "multi_serial": 242,
        "finance": [("Lease", 149267)],
        "oems": [("Enphase", 212752, 189188), ("SolarEdge", 124861, 6323)],
        "account": "RYB99197",
        "user": "reader",
        "role": "SUNPOWER_ANALYST",
        "warehouse": "SUNPOWER_HUMAN_USAGE",
    }
    monkeypatch.setattr("app.live_sunnova.snapshot", lambda force=False, **_kwargs: facts)
    header = client.get("/api/export.csv", params={"window_days": 7, "population": "residential"})
    detail = client.get(
        "/api/export.csv",
        params={"window_days": 7, "population": "residential", "q": "meter", "oem": "Enphase", "detail": 1},
    )
    assert header.status_code == 200
    assert detail.status_code == 200
    assert header.text != detail.text
    assert "SYS-" not in header.text
    assert "SYS-" not in detail.text
    assert "FA-SN-" not in detail.text
    assert "mock snapshot" not in detail.text.lower()
    assert "Live detail data not yet available." in detail.text
    assert "Configured dataloggers" not in detail.text
    assert "449,180" not in detail.text
    assert detail.text.splitlines()[1].startswith("live,")
    assert "449,180" in header.text
    assert "fleet-telemetry-details.csv" in detail.headers["content-disposition"]


def test_mock_detail_export_keeps_filtered_catalog(client, monkeypatch):
    monkeypatch.delenv("SNOWFLAKE_LIVE", raising=False)
    response = client.get("/api/export.csv", params={"population": "residential", "detail": 1})
    assert response.status_code == 200
    assert "SYS-SN-001" in response.text
    assert "SITE-C-001" not in response.text


def test_filter_finance_type_is_case_sensitive(client):
    lease = client.get("/api/systems", params={"population": "residential", "finance_type": "Lease", "page_size": 100})
    upper = client.get("/api/systems", params={"population": "residential", "finance_type": "LEASE", "page_size": 100})
    lease_ids = {row["system_id"] for row in lease.json()["rows"]}
    upper_ids = {row["system_id"] for row in upper.json()["rows"]}
    assert "SYS-SN-001" in lease_ids
    assert "SYS-SP-001" not in lease_ids
    assert "SYS-SP-001" in upper_ids
    assert "SYS-SN-001" not in upper_ids


def test_search_and_pagination(client):
    found = client.get("/api/systems", params={"q": "4452190", "page_size": 10})
    body = found.json()
    assert body["total"] == 3
    assert {row["originator"] for row in body["rows"]} == {"SunPower", "GoodLeap", "PosiGen"}
    page = client.get("/api/systems", params={"population": "residential", "page": 1, "page_size": 2, "sort": "system_id"})
    payload = page.json()
    assert payload["page_size"] == 2
    assert len(payload["rows"]) == 2
    assert payload["total"] > 2
    assert payload["populations"]["commercial"] == 0


def test_sql_files_are_unverified_and_not_executed():
    files = sql_catalog()
    assert {item["originator"] for item in files} >= {"sunnova", "sunpower", "goodleap", "posigen", "commercial"}
    for item in files:
        assert item["executed"] is False
        assert item["unverified"] is True
        assert "UNVERIFIED" in item["text"]
        assert "NOT EXECUTED" in item["text"]
        with pytest.raises(UnverifiedSqlError):
            execute_sql(item["text"])


def test_snowflake_disabled_stays_mock(client, monkeypatch):
    monkeypatch.delenv("SNOWFLAKE_ENABLED", raising=False)
    response = client.post("/api/snowflake/probe")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is False
    assert body["mode"] == "mock"
    assert body["snowflake_executed"] is False
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["data_mode"] == "mock"


def test_live_overview_does_not_fall_back_to_mock(client, monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")

    def boom(*_args, **_kwargs):
        raise ConnectionError("sso required")

    monkeypatch.setattr("app.main.overview_payload", boom)
    response = client.get("/api/overview")
    assert response.status_code == 503
    assert "SYS-SN" not in response.text
    assert client.get("/api/health").json()["data_mode"] == "live"


def test_live_refresh_drops_cached_snapshots_and_rereads(client, monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")
    from app.live_goodleap import _CACHE as goodleap_cache
    from app.live_goodleap import _LATEST as goodleap_latest
    from app.live_posigen import _CACHE as posigen_cache
    from app.live_posigen import _LATEST as posigen_latest
    from app.live_sunnova import _CACHE as sunnova_cache
    from app.live_sunnova import _LATEST as sunnova_latest
    from app.live_sunpower import _CACHE as sunpower_cache
    from app.live_sunpower import _LATEST as sunpower_latest

    calls = {"n": 0}

    def facts(force=False, start=None, end=None, **_kwargs):
        calls["n"] += 1
        return {
            "queried_at": "2026-12-03T15:00:00+00:00",
            "configured": 449180,
            "upstream": 260347,
            "downstream": 260778,
            "upstream_only": 77,
            "downstream_only": 508,
            "multi_serial": 242,
            "finance": [("Lease", 149267)],
            "oems": [("Enphase", 212752, 189188)],
            "account": "hidden",
            "user": "hidden",
            "role": "SUNPOWER_ANALYST",
            "warehouse": "SUNPOWER_HUMAN_USAGE",
        }

    monkeypatch.setattr("app.live_sunnova.snapshot", facts)
    sunnova_cache[("2026-11-22", "2026-11-28")] = {"configured": 8, "queried_at": "2026-11-27T16:00:00-06:00"}
    sunpower_cache[("2026-11-22", "2026-11-28", "", "")] = {"configured": 8}
    goodleap_cache[("2026-11-22", "2026-11-28", "", "")] = {"configured": 8}
    posigen_cache[("2026-11-22", "2026-11-28", "", "")] = {"configured": 8}
    sunnova_latest["2026-12-03"] = None
    sunpower_latest["2026-12-03"] = None
    goodleap_latest["2026-12-03"] = None
    posigen_latest["2026-12-03"] = None
    try:
        cleared = client.post("/api/snowflake/refresh")
        assert cleared.status_code == 200
        assert cleared.json()["data_mode"] == "live"
        assert cleared.json()["refreshed"] is True
        assert "SYS-SN-001" not in cleared.text
        assert "FA-SN-001" not in cleared.text
        assert sunnova_cache == {}
        assert sunpower_cache == {}
        assert goodleap_cache == {}
        assert posigen_cache == {}
        assert sunnova_latest == {}
        assert sunpower_latest == {}
        assert goodleap_latest == {}
        assert posigen_latest == {}

        first = client.get("/api/overview", params={"originator": "Sunnova", "window_days": 7})
        assert first.status_code == 200
        assert first.json()["active"]["kpis"]["expected"] == 449180
        assert first.json()["reporting_period"]["start"] == "2026-11-22"
        assert first.json()["reporting_period"]["end"] == "2026-11-28"
        assert "SYS-SN-001" not in first.text
        assert calls["n"] == 1

        again = client.post("/api/snowflake/refresh")
        assert again.json()["refreshed"] is True
        second = client.get("/api/overview", params={"originator": "Sunnova", "window_days": 7})
        assert second.status_code == 200
        assert second.json()["reporting_period"]["end"] == "2026-11-28"
        assert "SYS-SN-001" not in second.text
        assert calls["n"] == 2
    finally:
        sunnova_cache.clear()
        sunpower_cache.clear()
        goodleap_cache.clear()
        posigen_cache.clear()
        sunnova_latest.clear()
        sunpower_latest.clear()
        goodleap_latest.clear()
        posigen_latest.clear()


def test_failed_live_read_after_refresh_is_not_the_mock_catalog(client, monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")

    def boom(*_args, **_kwargs):
        raise ConnectionError("sso required")

    monkeypatch.setattr("app.live_sunnova.snapshot", boom)
    client.post("/api/snowflake/refresh")
    response = client.get("/api/overview", params={"originator": "Sunnova", "window_days": 7})
    assert response.status_code == 503
    assert "SYS-SN-001" not in response.text
    assert "FA-SN-001" not in response.text
    assert "2026-11-27T16:00:00" not in response.text


def test_snowflake_connection_failure_keeps_the_app_up(client, monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_ENABLED", "true")
    monkeypatch.setenv("SNOWFLAKE_ACCOUNT", "not-a-real-account")
    monkeypatch.setenv("SNOWFLAKE_USER", "mock_user")
    monkeypatch.setenv("SNOWFLAKE_PASSWORD", "not-a-real-password")

    def explode():
        raise ConnectionError("connection refused")

    monkeypatch.setattr("app.snowflake_provider.connect_or_raise", explode)
    response = client.post("/api/snowflake/probe")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is False
    assert body["mode"] == "mock"
    assert body["snowflake_executed"] is False
    assert "failed" in body["message"].lower()
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/overview").status_code == 200


def test_live_overview_oem_shows_only_that_oem(client, monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")
    facts = {
        "queried_at": "2026-11-30T00:00:00+00:00",
        "configured": 449180,
        "upstream": 260347,
        "downstream": 260778,
        "upstream_only": 77,
        "downstream_only": 508,
        "multi_serial": 242,
        "finance": [("Lease", 149267)],
        "oems": [("Enphase", 212752, 189188), ("SolarEdge", 124861, 6323)],
        "account": "RYB99197",
        "user": "reader",
        "role": "SUNPOWER_ANALYST",
        "warehouse": "SUNPOWER_HUMAN_USAGE",
    }
    monkeypatch.setattr("app.live_sunnova.snapshot", lambda force=False, **_kwargs: facts)

    body = client.get("/api/overview", params={"population": "residential", "oem": "SolarEdge"}).json()
    kpis = body["active"]["kpis"]
    assert kpis["expected"] == 124861
    assert kpis["input_present"] == 6323
    assert kpis["reporting_rate"] is None
    assert kpis["pipeline_gaps"] is None
    assert kpis["snowflake_unknown"] == 124861
    assert [row["key"] for row in body["active"]["oems"]] == ["SolarEdge"]
    assert body["banner"]["residential_expected"] == 124861
    assert "Enphase" not in response_oem_names(body)

    missing = client.get("/api/overview", params={"oem": "Nope"}).json()
    assert missing["active"]["kpis"]["expected"] == 0
    assert missing["active"]["oems"] == []

    full = client.get("/api/overview").json()
    assert full["active"]["kpis"]["expected"] == 449180
    assert len(full["active"]["oems"]) == 2


def test_live_fourteen_day_window_and_no_synthetic_rows(client, monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")
    facts = {
        "queried_at": "2026-11-30T00:00:00+00:00",
        "configured": 449180,
        "upstream": 260347,
        "downstream": 260778,
        "upstream_only": 77,
        "downstream_only": 508,
        "multi_serial": 242,
        "finance": [("Lease", 149267)],
        "oems": [("Enphase", 212752, 189188), ("SolarEdge", 124861, 6323), ("No live meter row", 40, 1)],
        "account": "RYB99197",
        "user": "reader",
        "role": "SUNPOWER_ANALYST",
        "warehouse": "SUNPOWER_HUMAN_USAGE",
    }
    monkeypatch.setattr("app.live_sunnova.snapshot", lambda force=False, **_kwargs: facts)

    wide = client.get("/api/overview", params={"window_days": 14}).json()
    assert wide["reporting_period"]["start"] == "2026-11-15"
    assert wide["reporting_period"]["end"] == "2026-11-28"
    assert wide["reporting_period"]["downstream_supported"] is False
    assert wide["active"]["kpis"]["expected"] == 449180
    assert wide["active"]["kpis"]["pipeline_gaps"] is None
    assert wide["active"]["kpis"]["reporting_rate"] is None
    assert wide["active"]["kpis"]["pipeline_gap_status"] == "unavailable"
    assert wide["banner"]["commercial_expected"] is None
    assert wide["active"]["spear"]["queried"] is False
    assert wide["commercial"]["queried"] is False

    week = client.get("/api/overview", params={"window_days": 7}).json()
    assert week["reporting_period"]["downstream_supported"] is True
    assert week["reporting_period"]["start"] == "2026-11-22"
    assert week["reporting_period"]["end"] == "2026-11-28"
    assert week["active"]["kpis"]["expected"] == 449180
    assert week["active"]["kpis"]["pipeline_gaps"] == 77

    systems = client.get("/api/systems", params={"population": "residential", "exceptions_only": True})
    assert systems.status_code == 200
    assert systems.json()["rows"] == []
    assert "SYS-" not in systems.text
    assert "Live detail data not yet available." in systems.text

    detail = client.get("/api/systems/SYS-SN-001")
    assert detail.json()["found"] is False
    assert "SYS-" not in detail.text
    assert detail.json()["detail_message"] == "Live detail data not yet available."

    exported = client.get("/api/export.csv", params={"window_days": 14, "population": "residential"})
    assert exported.status_code == 200
    assert "SYS-" not in exported.text
    assert "212,752" in exported.text
    assert "449,180" in exported.text
    assert "Live detail data not yet available." in exported.text


def test_live_exceptions_match_pipeline_gaps_without_mock_ids(client, monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")
    facts = {
        "queried_at": "2026-11-30T00:00:00+00:00",
        "configured": 449180,
        "upstream": 260347,
        "downstream": 260778,
        "upstream_only": 77,
        "downstream_only": 508,
        "multi_serial": 242,
        "finance": [("Lease", 149267)],
        "oems": [("Enphase", 212752, 189188), ("SolarEdge", 124861, 6323), ("No live meter row", 40, 1)],
        "account": "RYB99197",
        "user": "reader",
        "role": "SUNPOWER_ANALYST",
        "warehouse": "SUNPOWER_HUMAN_USAGE",
    }
    monkeypatch.setattr("app.live_sunnova.snapshot", lambda force=False, **_kwargs: facts)
    from datetime import date

    from app.live_detail import build_live_detail_sql

    sql = build_live_detail_sql(
        start=date(2026, 11, 22),
        end=date(2026, 11, 28),
        downstream=True,
        oem="Enphase",
        exceptions_only=True,
        limit=8,
        offset=0,
    )["page_sql"]
    assert "DATE '2026-11-22'" in sql
    assert "DATE '2026-11-28'" in sql
    assert "Enphase" in sql
    assert "LIMIT 8" in sql
    assert "pipeline_gap" in sql

    rows = [
        {
            "data_mode": "live",
            "system_id": "a0A000000000001AAA",
            "monitor_asset_id": "02i000000000001AAA",
            "originator": "Sunnova",
            "oem_display": "Enphase",
            "reporting_status": "PIPELINE_GAP",
            "pipeline_gap": True,
            "last_measurement_on": "2026-11-28",
            "meter_serial": "METER-1",
        },
        {
            "data_mode": "live",
            "system_id": "a0A000000000002AAA",
            "monitor_asset_id": "02i000000000002AAA",
            "originator": "Sunnova",
            "oem_display": "SolarEdge",
            "reporting_status": "PIPELINE_GAP",
            "pipeline_gap": True,
            "last_measurement_on": "2026-11-27",
            "meter_serial": "METER-2",
        },
    ]

    def fake_page(**_filters):
        return {
            "data_mode": "live",
            "total": 77,
            "unfiltered_total": 449180,
            "page": 1,
            "page_size": 8,
            "rows": rows,
            "detail_message": None,
            "populations": {"residential": 77, "commercial": 0},
        }

    monkeypatch.setattr("app.live_detail.fetch_monitor_page", fake_page)
    monkeypatch.setattr("app.main.fetch_monitor_page", fake_page)

    overview = client.get("/api/overview", params={"window_days": 7, "population": "residential"}).json()
    assert overview["active"]["kpis"]["pipeline_gaps"] == 77
    assert overview["active"]["exception_count"] == 77
    assert overview["active"]["exception_metric"] == "pipeline_gaps"
    assert len(overview["active"]["exceptions"]) == 2
    assert all(not row["system_id"].startswith("SYS-") for row in overview["active"]["exceptions"])
    assert "SYS-" not in str(overview["active"]["exceptions"])

    listed = client.get(
        "/api/systems",
        params={"population": "residential", "exceptions_only": True, "window_days": 7, "page_size": 8},
    ).json()
    assert listed["total"] == 77
    assert len(listed["rows"]) == 2
    assert all(not row["system_id"].startswith("SYS-") for row in listed["rows"])


def response_oem_names(body: dict) -> list[str]:
    return [row["key"] for row in body["active"]["oems"]]


def test_sources_lists_open_questions(client):
    body = client.get("/api/sources").json()
    text = " ".join(body["open_questions"])
    assert "In Service" in text or "expected" in text.lower()
    assert "Snowflake" in text
    assert "PosiGen" in text
    assert "ASSET_ID" in text
    assert "AS_OF_DATE" in text
    assert all(item["executed"] is False for item in body["sql"])
