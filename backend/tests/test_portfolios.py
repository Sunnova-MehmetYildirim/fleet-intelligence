"""Portfolio adapters: SQL shape and unavailable metrics. No Snowflake connection."""

from datetime import date

from fastapi.testclient import TestClient

from app.live_book import block_from_facts
from app.main import app
from app.live_goodleap import build_aggregate_sql as goodleap_totals
from app.live_goodleap import build_detail_sql as goodleap_page
from app.live_posigen import build_detail_sql as posigen_page
from app.live_sunpower import build_aggregate_sql as sunpower_totals
from app.live_sunpower import build_detail_sql as sunpower_page


def _assert_bounded(sql: str, start: str, end: str, limit: str):
    assert f"DATE '{start}'" in sql
    assert f"DATE '{end}'" in sql
    assert limit in sql
    assert "SYS-" not in sql
    assert "actual_intervals_7day" not in sql.lower()
    assert "CREATE " not in sql.upper()
    assert "MERGE " not in sql.upper()
    assert "UPDATE " not in sql.upper()


def test_sunpower_sql_is_site_grain_and_date_bounded():
    page = sunpower_page(date(2026, 11, 15), date(2026, 11, 28), limit=25, offset=50, q="key_1")
    _assert_bounded(page, "2026-11-15", "2026-11-28", "LIMIT 25 OFFSET 50")
    assert "DIMSITE_ENERGY_CONTRACT_MDS" in page
    assert "FACTPRODMETRICS_DAILY" in page
    assert "PRODUCTION_DAILY_SYS" not in page
    totals = sunpower_totals(date(2026, 11, 22), date(2026, 11, 28))
    assert "DATE '2026-11-22'" in totals["downstream"]
    assert "DATE '2026-11-28'" in totals["downstream"]
    assert "CAST(date AS DATE) <= DATE '2026-11-28'" in totals["downstream"]
    assert "solar_energy_production_kwh IS NOT NULL" in totals["downstream"]


def test_goodleap_and_posigen_sql_do_not_reuse_sunnova_downstream():
    goodleap = goodleap_page(date(2026, 11, 8), date(2026, 11, 28), limit=50, offset=0)
    _assert_bounded(goodleap, "2026-11-08", "2026-11-28", "LIMIT 50 OFFSET 0")
    assert "PUBLIC_PRODUCTION_DATA" in goodleap
    assert "PUBLIC_SYSTEM_DESIGN" in goodleap
    assert "FACT_ASSET_SOLAR_TELEMETRY_DAILY" not in goodleap
    posigen = posigen_page(date(2026, 11, 22), date(2026, 11, 28), limit=25, offset=25)
    _assert_bounded(posigen, "2026-11-22", "2026-11-28", "LIMIT 25 OFFSET 25")
    assert "PUBLIC_POSIGEN_DATA_TAPE" in posigen
    assert "DATA_SOURCE_SITE_METER" in posigen
    assert "FACT_ASSET_PRODUCTION_MONTHLY" not in posigen
    rolled = goodleap_totals(date(2026, 11, 22), date(2026, 11, 28))["totals"]
    assert "production_date >= DATE '2026-11-22'" in rolled
    assert "energy_produced_kwh IS NOT NULL" in rolled


def test_unavailable_upstream_is_not_a_zero_rate():
    block = block_from_facts({
        "label": "SunPower sites",
        "unit": "sites",
        "configured": 10,
        "upstream": None,
        "upstream_status": "unavailable",
        "downstream": 4,
        "unmapped": None,
        "oems": [],
        "note": "provisional",
    })
    assert block["kpis"]["expected"] == 10
    assert block["kpis"]["input_of_expected"] is None
    assert block["kpis"]["reporting_rate"] == 0.4
    assert block["kpis"]["pipeline_gaps"] is None
    assert block["kpis"]["unmapped"] is None
    assert block["kpis"]["pipeline_gap_status"] == "unavailable"


def test_sunpower_originator_is_not_added_to_sunnova(monkeypatch):
    client = TestClient(app)
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")
    monkeypatch.setenv("FLEET_PORTFOLIO_EXPAND", "1")
    monkeypatch.setattr(
        "app.live_sunnova.snapshot",
        lambda force=False, **_kwargs: {
            "queried_at": "2026-11-30T00:00:00+00:00",
            "configured": 449180,
            "upstream": 260347,
            "downstream": 260778,
            "upstream_only": 77,
            "downstream_only": 508,
            "multi_serial": 0,
            "finance": [],
            "oems": [("Enphase", 10, 9)],
            "account": "acct",
            "user": "reader",
            "role": "SUNPOWER_ANALYST",
            "warehouse": "SUNPOWER_HUMAN_USAGE",
        },
    )

    def sunpower_facts(*_args, **_kwargs):
        return {
            "label": "SunPower sites",
            "unit": "sites",
            "configured": 120,
            "upstream": None,
            "upstream_status": "unavailable",
            "downstream": 80,
            "unmapped": None,
            "oems": [],
            "finance": [("Lease", 120)],
            "window_start": "2026-11-22",
            "window_end": "2026-11-28",
            "provisional": True,
            "note": "SunPower sites are separate.",
            "queried_at": "2026-11-30T00:00:00+00:00",
            "upstream_detail": "Not Available",
            "downstream_detail": "fact",
        }

    monkeypatch.setattr("app.live_sunpower.load_facts", sunpower_facts)
    response = client.get("/api/overview", params={"originator": "SunPower", "window_days": 7})
    assert response.status_code == 200
    body = response.json()
    assert body["active"]["kpis"]["expected"] == 120
    assert body["active"]["kpis"]["unit"] == "sites"
    assert body["active"]["kpis"]["input_of_expected"] is None
    assert body["active"]["kpis"]["pipeline_gaps"] is None
    assert body["commercial"]["queried"] is False
    assert body["banner"]["commercial_expected"] is None
    assert "SYS-" not in response.text
    home = client.get("/api/overview", params={"window_days": 7}).json()
    assert home["active"]["kpis"]["expected"] == 449180
    assert home["active"]["kpis"]["unit"] == "dataloggers"


def test_live_recovery_and_commercial_are_not_fake_counts(monkeypatch):
    client = TestClient(app)
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")
    facts = {
        "queried_at": "2026-11-30T00:00:00+00:00",
        "configured": 3,
        "upstream": 1,
        "downstream": 1,
        "upstream_only": 0,
        "downstream_only": 0,
        "multi_serial": 0,
        "finance": [],
        "oems": [],
        "account": "acct",
        "user": "reader",
        "role": "SUNPOWER_ANALYST",
        "warehouse": "SUNPOWER_HUMAN_USAGE",
    }
    monkeypatch.setattr("app.live_sunnova.snapshot", lambda force=False, **_kwargs: facts)
    monkeypatch.setattr("app.main.snapshot", lambda force=False, **_kwargs: facts)
    response = client.get("/api/recovery")
    assert response.status_code == 200
    body = response.json()
    assert body["data_mode"] == "live"
    assert body["evaluated"] is True
    assert body["residential"]["counts"]["backend"] is None
    assert body["residential"]["counts"]["needs_investigation"] == 2
    assert body["residential"]["counts"]["remote"] is None
    assert body["residential"]["counts"]["truck_roll"] is None
    for key in ("backend", "remote", "truck_roll", "needs_investigation"):
        assert body["commercial"]["counts"][key] is None
    assert "38421" not in response.text
    assert "91238" not in response.text
    assert "SYS-" not in response.text
    systems = client.get("/api/systems", params={"population": "commercial"})
    assert systems.status_code == 200
    assert systems.json()["rows"] == []
    assert "Not Available" in systems.json()["detail_message"]
    assert "SYS-" not in systems.text
