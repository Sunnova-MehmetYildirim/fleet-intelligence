"""Confirmed pipeline-gap rows use the dashboard predicate and do not invent a count."""

import inspect
from datetime import date

from fastapi.testclient import TestClient

from app.live_detail import _gap_expr
from app.live_sunnova import WINDOW_END, WINDOW_START, _fetch, confirmed_pipeline_gap
from app.main import app
from app.pipeline_gaps import build_pipeline_gap_sql, is_confirmed_gap, listing_decision
from app.snowflake_provider import connect_or_raise


def _client():
    return TestClient(app)


def _validated():
    return {"window_start": WINDOW_START, "window_end": WINDOW_END, "population": "residential"}


def _kpi_any_row(has_upstream: bool, interval_rows: list[int | None]) -> bool:
    """Dashboard join: one monitor counts when any joined rolling value is zero."""
    if not has_upstream:
        return False
    if not interval_rows:
        return True
    return any((0 if value is None else int(value)) == 0 for value in interval_rows)


def _detail_min(has_upstream: bool, interval_rows: list[int | None]) -> bool:
    if not interval_rows:
        minimum = None
    else:
        minimum = min(0 if value is None else int(value) for value in interval_rows)
    return is_confirmed_gap(has_upstream, minimum, True)


def test_detail_predicate_matches_the_kpi_predicate():
    kpi = confirmed_pipeline_gap("u.meter_serial_number", "d.actual_intervals_7day")
    source = inspect.getsource(_fetch)
    assert kpi in source
    assert "u.meter_serial_number IS NULL AND COALESCE(d.actual_intervals_7day, 0) > 0" in source
    detail = confirmed_pipeline_gap("up.meter_serial_number", "down.min_intervals")
    cases = [
        (False, []),
        (False, [0]),
        (False, [5]),
        (True, []),
        (True, [0]),
        (True, [5]),
        (True, [5, 0]),
        (True, [None]),
        (True, [5, None]),
    ]
    for upstream, rows in cases:
        assert _detail_min(upstream, rows) is _kpi_any_row(upstream, rows)
    sql = build_pipeline_gap_sql(start=date.fromisoformat(WINDOW_START), end=date.fromisoformat(WINDOW_END))
    assert detail in sql["page_sql"]
    assert "MIN(COALESCE(actual_intervals_7day, 0))" in sql["page_sql"]
    assert _gap_expr(True) != detail


def test_missing_telemetry_and_downstream_only_are_excluded():
    assert is_confirmed_gap(False, None, True) is False
    assert is_confirmed_gap(False, 0, True) is False
    assert is_confirmed_gap(False, 5, True) is False
    assert is_confirmed_gap(True, 5, True) is False
    assert is_confirmed_gap(True, 0, False) is False
    assert is_confirmed_gap(True, None, True) is True
    assert is_confirmed_gap(True, 0, True) is True
    sql = build_pipeline_gap_sql(
        start=date.fromisoformat(WINDOW_START),
        end=date.fromisoformat(WINDOW_END),
        q="DL-100",
        finance_type="Lease",
        limit=25,
        offset=25,
    )["page_sql"]
    assert "up.meter_serial_number IS NULL AND" not in sql
    assert "WHERE up.meter_serial_number IS NOT NULL AND COALESCE(down.min_intervals, 0) = 0" in sql
    assert "serial_number ILIKE" in sql
    assert "finance_type = 'Lease'" in sql
    narrowed_at = sql.index("narrowed_rows")
    assert sql.index("COUNT(*) FROM gaps") > narrowed_at or "SELECT COUNT(*) FROM gaps" in sql
    assert sql.index("WHERE up.meter_serial_number IS NOT NULL") < narrowed_at
    assert "LIMIT 25 OFFSET 25" in sql
    export = build_pipeline_gap_sql(
        start=date.fromisoformat(WINDOW_START),
        end=date.fromisoformat(WINDOW_END),
        q="DL-100",
        export=True,
    )["page_sql"]
    assert "LIMIT " not in export
    assert "OFFSET " not in export
    for verb in ("CREATE ", "INSERT ", "UPDATE ", "DELETE ", "MERGE "):
        assert verb not in export.upper()


def test_detail_total_matches_kpi_and_search_changes_only_the_detail(monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")
    calls = []

    def facts(*_args, **_kwargs):
        return {"upstream_only": 77, "downstream_supported": True, "finance": [], "oems": []}

    def page(**kwargs):
        calls.append(kwargs)
        narrowed = bool((kwargs.get("q") or "").strip() or kwargs.get("finance_type"))
        return {
            "data_mode": "live",
            "total": 2 if narrowed else 77,
            "unfiltered_total": 77,
            "classified": True,
            "page": kwargs.get("page") or 1,
            "page_size": kwargs.get("page_size") or 25,
            "rows": [{"system_id": "100", "meter_serial": "DL-100", "pipeline_gap": True}],
            "detail_message": None,
            "populations": {"residential": 2 if narrowed else 77, "commercial": 0},
        }

    monkeypatch.setattr("app.main.load_facts", facts)
    monkeypatch.setattr("app.main.fetch_pipeline_gap_page", page)
    monkeypatch.setattr("app.pipeline_gaps.connect_or_raise", lambda: (_ for _ in ()).throw(AssertionError("connected")))
    client = _client()
    same = client.get("/api/pipeline", params={**_validated(), "originator": "Sunnova", "page": 2, "page_size": 25})
    assert same.status_code == 200
    body = same.json()
    assert body["total"] == 77
    assert body["summary_count"] == 77
    assert body["classified"] is True
    assert body["populations"]["commercial"] == 0
    assert calls[-1]["page"] == 2
    assert calls[-1]["page_size"] == 25
    assert calls[-1]["q"] in (None, "")
    narrowed = client.get(
        "/api/pipeline",
        params={**_validated(), "originator": "Sunnova", "q": "DL-100", "finance_type": "Lease", "reporting_status": "PIPELINE_GAP"},
    )
    assert narrowed.status_code == 200
    changed = narrowed.json()
    assert changed["total"] == 2
    assert changed["summary_count"] == 77
    assert calls[-1]["q"] == "DL-100"
    assert calls[-1]["finance_type"] == "Lease"
    assert calls[-1]["reporting_status"] == "PIPELINE_GAP"


def test_blocked_books_are_not_a_zero_and_do_not_query(monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")

    def explode(*_args, **_kwargs):
        raise AssertionError("pipeline rows were queried")

    monkeypatch.setattr("app.main.load_facts", explode)
    monkeypatch.setattr("app.main.fetch_pipeline_gap_page", explode)
    monkeypatch.setattr("app.pipeline_gaps.connect_or_raise", explode)
    client = _client()
    cases = [
        ({**_validated(), "originator": "Sunnova", "oem": "Enphase"}, "not split by OEM"),
        ({**_validated(), "originator": "SunPower"}, "upstream ingest was not read"),
        ({**_validated(), "originator": "GoodLeap"}, "downstream evidence"),
        ({**_validated(), "originator": "PosiGen"}, "Downstream is Not Available"),
        ({"population": "commercial", "window_start": WINDOW_START, "window_end": WINDOW_END}, "not authorized"),
        ({**_validated(), "originator": "Sunnova", "window_start": "2020-01-01", "window_end": "2020-01-07"}, "This period is"),
    ]
    for params, reason in cases:
        response = client.get("/api/pipeline", params=params)
        assert response.status_code == 200
        body = response.json()
        assert body["total"] is None
        assert body["summary_count"] is None
        assert body["classified"] is False
        assert body["rows"] == []
        assert reason in (body["detail_message"] or "")
        assert body["populations"]["commercial"] == 0


def test_export_keeps_filters_without_a_page_cap_and_blocks_other_books(monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")
    seen = []

    def rows(**kwargs):
        seen.append(kwargs)
        return [{"system_id": "100", "meter_serial": "DL-100", "population": "residential", "pipeline_gap": True, "finance_type": "Lease"}]

    monkeypatch.setattr("app.main.fetch_pipeline_gap_export", rows)
    monkeypatch.setattr("app.pipeline_gaps.connect_or_raise", lambda: (_ for _ in ()).throw(AssertionError("connected")))
    client = _client()
    response = client.get(
        "/api/export.csv",
        params={**_validated(), "originator": "Sunnova", "pipeline_gap_only": "true", "q": "DL-100", "finance_type": "Lease"},
    )
    assert response.status_code == 200
    assert seen[-1]["q"] == "DL-100"
    assert seen[-1]["finance_type"] == "Lease"
    assert "DL-100" in response.text
    blocked = client.get("/api/export.csv", params={**_validated(), "originator": "SunPower", "pipeline_gap_only": "true"})
    assert blocked.status_code == 200
    assert "Not Available" in blocked.text
    assert len(seen) == 1
    decision = listing_decision(
        population="residential",
        originator="Sunnova",
        fleet_type="residential",
        oem=None,
        finance_type=None,
        recovery_type=None,
        fund=None,
        financial_account=None,
        mapping_status=None,
        window_days=None,
        window_start=date.fromisoformat(WINDOW_START),
        window_end=date.fromisoformat(WINDOW_END),
    )
    assert decision["list_rows"] is True
    assert connect_or_raise is not None
