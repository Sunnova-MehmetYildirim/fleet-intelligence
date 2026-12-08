"""Record search uses only columns each portfolio already reads."""

from datetime import date

from fastapi.testclient import TestClient

from app.live_goodleap import build_aggregate_sql as goodleap_aggregate
from app.live_goodleap import build_detail_sql as goodleap_detail
from app.live_posigen import build_aggregate_sql as posigen_aggregate
from app.live_posigen import build_detail_sql as posigen_detail
from app.live_sunpower import build_aggregate_sql as sunpower_aggregate
from app.live_sunpower import build_detail_sql as sunpower_detail
from app.main import app
from app.search_filters import search_clause, search_support

NAMED = [
    "system_id",
    "system_name",
    "datalogger_id",
    "datalogger_serial",
    "site_id",
    "site_name",
    "asset_id",
    "asset_serial",
    "pid",
    "oem_id",
    "oem_name",
    "meter_id",
    "meter_serial",
    "inverter_serial",
    "monitor_id",
    "monitor_serial",
    "financial_account_id",
    "financial_account_name",
    "contract_id",
    "finance_type",
    "fund_id",
    "fund_name",
    "portfolio",
    "state",
    "zip",
]


def _by_id(grain: str) -> dict:
    rows = search_support(grain)
    assert [row["id"] for row in rows] == NAMED
    return {row["id"]: row for row in rows}


def test_each_portfolio_enables_only_columns_the_read_already_has():
    sunnova = _by_id("sunnova")
    assert sunnova["system_id"]["columns"] == ["system_id"]
    assert sunnova["asset_id"]["columns"] == ["system_asset_id"]
    assert sunnova["datalogger_serial"]["columns"] == ["serial_number"]
    assert sunnova["meter_serial"]["columns"] == ["serial_number"]
    assert sunnova["monitor_id"]["columns"] == ["monitor_asset_id"]
    assert sunnova["monitor_serial"]["columns"] == ["serial_number"]
    assert sunnova["financial_account_id"]["columns"] == ["financial_account_id"]
    assert sunnova["oem_name"]["columns"] == ["oem_name"]
    assert sunnova["finance_type"]["columns"] == ["finance_type"]
    assert sunnova["portfolio"]["columns"] == ["originator"]
    for field_id in ("system_name", "datalogger_id", "site_id", "site_name", "asset_serial", "pid", "oem_id", "meter_id", "inverter_serial", "financial_account_name", "contract_id", "fund_id", "fund_name", "state", "zip"):
        assert sunnova[field_id]["supported"] is False
        assert sunnova[field_id]["reason"]

    sunpower = _by_id("sunpower")
    assert sunpower["system_id"]["columns"] == ["site_key"]
    assert sunpower["site_id"]["columns"] == ["site_key"]
    assert sunpower["financial_account_id"]["columns"] == ["energy_contract_id"]
    assert sunpower["contract_id"]["columns"] == ["contract_number"]
    assert sunpower["finance_type"]["columns"] == ["finance_type"]
    assert sunpower["oem_name"]["supported"] is False
    assert "OEM" in sunpower["oem_name"]["reason"]
    assert sunpower["datalogger_serial"]["supported"] is False

    goodleap = _by_id("goodleap")
    assert goodleap["system_id"]["columns"] == ["site_id"]
    assert goodleap["site_id"]["columns"] == ["site_id"]
    assert goodleap["financial_account_id"]["columns"] == ["finance_account_id"]
    assert goodleap["oem_name"]["columns"] == ["manufacturer"]
    assert goodleap["finance_type"]["columns"] == ["contract_type"]
    assert goodleap["contract_id"]["supported"] is False
    assert "contract" in goodleap["contract_id"]["reason"].lower()

    posigen = _by_id("posigen")
    assert posigen["system_id"]["columns"] == ["pid"]
    assert posigen["pid"]["columns"] == ["pid"]
    assert posigen["oem_id"]["columns"] == ["oem_id"]
    assert posigen["oem_name"]["columns"] == ["manufacturer"]
    assert posigen["meter_serial"]["columns"] == ["meter_serial_number"]
    assert posigen["financial_account_id"]["columns"] == ["account_opp_id"]
    assert posigen["contract_id"]["columns"] == ["contract_number"]
    assert posigen["finance_type"]["columns"] == ["contract_type"]
    assert posigen["site_id"]["supported"] is False

    commercial = _by_id("commercial")
    assert all(item["supported"] is False for item in commercial.values())
    assert all("Not Available" in item["reason"] for item in commercial.values())


def test_exact_identifier_ranks_above_a_partial_and_leading_zeros_stay_strings():
    predicate, rank = search_clause("sunnova", "00123")
    assert predicate is not None and rank is not None
    assert "system_id = '00123'" in predicate
    assert "system_id ILIKE '%00123%' ESCAPE '\\'" in predicate
    assert "THEN 0 ELSE 1" in rank
    assert "= 00123" not in predicate
    assert "TO_NUMBER" not in predicate
    assert "CAST" not in predicate

    contains, no_rank = search_clause("sunnova", "00123*")
    assert contains is not None
    assert "ILIKE '%00123%' ESCAPE '\\'" in contains
    assert "= '00123'" not in contains
    assert no_rank is None

    literal, _ = search_clause("sunpower", "100%")
    assert literal is not None
    assert "100\\%" in literal
    assert "site_key ILIKE" in literal


def test_book_sql_searches_its_columns_and_metric_sql_does_not():
    sunpower = sunpower_detail(date(2026, 11, 1), date(2026, 11, 7), q="00123")
    assert "site_key = '00123'" in sunpower
    assert "energy_contract_id = '00123'" in sunpower
    assert "contract_number = '00123'" in sunpower
    assert "finance_type ILIKE '%00123%' ESCAPE '\\'" in sunpower
    assert "oem" not in sunpower.lower()
    assert "00123" not in sunpower_aggregate(date(2026, 11, 1), date(2026, 11, 7))["totals"]

    goodleap = goodleap_detail(date(2026, 11, 1), date(2026, 11, 7), q="GL-1")
    assert "site_id = 'GL-1'" in goodleap
    assert "finance_account_id = 'GL-1'" in goodleap
    assert "manufacturer ILIKE '%GL-1%' ESCAPE '\\'" in goodleap
    assert "GL-1" not in goodleap_aggregate(date(2026, 11, 1), date(2026, 11, 7))["totals"]

    posigen = posigen_detail(date(2026, 11, 1), date(2026, 11, 7), q="PID-9")
    assert "pid = 'PID-9'" in posigen
    assert "oem_id = 'PID-9'" in posigen
    assert "meter_serial_number = 'PID-9'" in posigen
    assert "account_opp_id = 'PID-9'" in posigen
    assert "PID-9" not in posigen_aggregate(date(2026, 11, 1), date(2026, 11, 7))["totals"]


def test_global_search_keeps_the_active_portfolio_scope():
    client = TestClient(app)
    scoped = client.get(
        "/api/search",
        params={"q": "SYS", "originator": "Sunnova", "oem": "Enphase", "fleet_type": "residential", "limit": 8},
    )
    assert scoped.status_code == 200
    body = scoped.json()
    assert body["loaded_fleet"] is False
    assert body["results"]
    assert all(hit["originator"] == "Sunnova" for hit in body["results"])
    assert all(hit["oem"] == "Enphase" for hit in body["results"])

    commercial = client.get("/api/search", params={"q": "SITE", "fleet_type": "commercial", "limit": 8})
    assert commercial.status_code == 200
    assert commercial.json()["results"] == []
    assert "Not Available" in commercial.json()["grains"][0]["reason"]
