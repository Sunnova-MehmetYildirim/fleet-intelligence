"""Reporting window follows the latest complete day. It is not frozen on November."""

from datetime import date, datetime

import pytest
from fastapi.testclient import TestClient

from app.live_book import as_calendar_date, complete_observed_day
from app.live_goodleap import latest_sql as goodleap_latest
from app.live_posigen import latest_sql as posigen_latest
from app.live_sunnova import latest_sql as sunnova_latest
from app.live_sunnova import resolve_reporting_window
from app.live_sunpower import latest_sql as sunpower_latest
from app.main import app
from app.models import ProvisionalSettings


@pytest.fixture(autouse=True)
def _reset_settings():
    app.state.settings = ProvisionalSettings()
    yield
    app.state.settings = ProvisionalSettings()


@pytest.fixture
def client():
    return TestClient(app)
def _facts():
    return {
        "queried_at": "2026-12-03T19:05:00+00:00",
        "configured": 449180,
        "upstream": 260347,
        "downstream": 260778,
        "upstream_only": 77,
        "downstream_only": 508,
        "multi_serial": 242,
        "finance": [("Lease", 149267)],
        "oems": [("Enphase", 212752, 189188), ("SolarEdge", 124861, 6323)],
        "account": "hidden",
        "user": "hidden",
        "role": "SUNPOWER_ANALYST",
        "warehouse": "SUNPOWER_HUMAN_USAGE",
    }


def test_window_is_not_frozen_when_a_later_complete_day_is_supplied():
    today = date(2026, 12, 3)
    latest = date(2026, 12, 1)
    start, end, downstream = resolve_reporting_window(7, None, None, latest, today)
    assert end == latest
    assert start == date(2026, 11, 25)
    assert (start.isoformat(), end.isoformat()) != ("2026-11-22", "2026-11-28")
    assert downstream is False

    wide_start, wide_end, wide_downstream = resolve_reporting_window(14, None, None, date(2026, 12, 2), today)
    assert wide_end == date(2026, 12, 2)
    assert (wide_end - wide_start).days + 1 == 14
    assert wide_downstream is False


def test_validated_week_still_supports_downstream():
    start, end, downstream = resolve_reporting_window(
        7, None, None, date(2026, 11, 28), date(2026, 12, 3),
    )
    assert start == date(2026, 11, 22)
    assert end == date(2026, 11, 28)
    assert downstream is True
    custom_start, custom_end, custom_downstream = resolve_reporting_window(
        7, date(2026, 11, 22), date(2026, 11, 28), date(2026, 12, 1), date(2026, 12, 3),
    )
    assert (custom_start, custom_end) == (date(2026, 11, 22), date(2026, 11, 28))
    assert custom_downstream is True


def test_incomplete_current_day_is_excluded():
    today = date(2026, 12, 3)
    assert complete_observed_day(today, today) is None
    assert complete_observed_day(date(2026, 12, 2), today) == date(2026, 12, 2)
    assert as_calendar_date(datetime(2026, 12, 2, 8, 0)) == date(2026, 12, 2)
    assert complete_observed_day(as_calendar_date(datetime(2026, 12, 3, 10, 0)), today) is None
    start, end, _downstream = resolve_reporting_window(7, None, None, today, today)
    assert end != today
    assert end == date(2026, 11, 28)


def test_latest_day_sql_excludes_today_and_is_not_a_november_literal():
    today = date(2026, 12, 3)
    queries = {
        "sunnova": sunnova_latest(today),
        "sunpower": sunpower_latest(today),
        "goodleap": goodleap_latest(today),
        "posigen": posigen_latest(today),
    }
    assert "PRODUCTION_DAILY_SYS" in queries["sunnova"]
    assert "FACTPRODMETRICS_DAILY" in queries["sunpower"]
    assert "PUBLIC_PRODUCTION_DATA" in queries["goodleap"]
    assert "PUBLIC_POSIGEN_DATA_TAPE" in queries["posigen"]
    for name, sql in queries.items():
        assert "DATE '2026-12-03'" in sql, name
        assert "<" in sql, name
        assert "2026-11-22" not in sql, name
        assert "2026-11-28" not in sql, name
        assert "CREATE " not in sql.upper(), name
        assert "MERGE " not in sql.upper(), name
        assert "UPDATE " not in sql.upper(), name


def test_live_overview_uses_the_later_day_and_keeps_downstream_unavailable(client, monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")
    monkeypatch.setattr("app.live_sunnova.latest_complete_day", lambda force=False, today=None: date(2026, 12, 1))
    monkeypatch.setattr("app.live_sunnova.snapshot", lambda force=False, start=None, end=None, **_kwargs: _facts())
    body = client.get("/api/overview", params={"originator": "Sunnova", "window_days": 7}).json()
    assert body["reporting_period"]["start"] == "2026-11-25"
    assert body["reporting_period"]["end"] == "2026-12-01"
    assert body["reporting_period"]["downstream_supported"] is False
    assert body["latest_available_on"] == "2026-12-01"
    assert body["snapshot_at"] == "2026-12-03T19:05:00+00:00"
    assert body["snapshot_at"] != body["latest_available_on"]
    assert body["active"]["kpis"]["reporting_rate"] is None
    assert body["active"]["kpis"]["pipeline_gaps"] is None
    assert body["active"]["kpis"]["expected"] == 449180
