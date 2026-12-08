"""Telemetry table search and local filters. No Snowflake connection."""

from datetime import date

from fastapi.testclient import TestClient

from app.live_detail import build_live_detail_sql
from app.live_goodleap import build_detail_sql as goodleap_detail
from app.live_posigen import build_detail_sql as posigen_detail
from app.live_sunpower import build_detail_sql as sunpower_detail
from app.main import app
from app.search_filters import MULTI_SEP, annotate_match, search_clause, table_filter_block, table_search_match

client = TestClient(app)


def _sql(**kwargs) -> str:
    built = build_live_detail_sql(
        start=date(2026, 11, 22),
        end=date(2026, 11, 28),
        downstream=True,
        limit=25,
        offset=0,
        **kwargs,
    )
    return built["page_sql"]


def test_identifier_search_is_exact_first_and_keeps_partial_matches():
    exact = _sql(detail_q="a0P-parent", detail_q_field="system_id")
    assert "system_id = 'a0P-parent'" in exact
    assert "system_asset_id = 'a0P-parent'" in exact
    assert "serial_number = 'a0P-parent'" in exact
    assert "monitor_asset_id = 'a0P-parent'" in exact
    assert "system_id ILIKE '%a0P-parent%' ESCAPE '\\'" in exact
    assert "CASE WHEN system_id = 'a0P-parent'" in exact
    assert "site_id" not in exact
    assert "oem_id" not in exact
    assert "= a0P-parent" not in exact

    partial = _sql(detail_q="M-SN*", detail_q_field="serial")
    assert "serial_number ILIKE '%M-SN%' ESCAPE '\\'" in partial
    assert "serial_number = 'M-SN'" not in partial
    assert "CASE WHEN system_id = 'M-SN'" not in partial

    zeros = _sql(detail_q="00123")
    assert "system_id = '00123'" in zeros
    assert "financial_account_id = '00123'" in zeros
    assert "= 00123" not in zeros
    assert "TO_NUMBER" not in zeros

    everything = _sql(detail_q="meter-9")
    assert "serial_number ILIKE '%meter-9%' ESCAPE '\\'" in everything
    assert "financial_account_id ILIKE '%meter-9%' ESCAPE '\\'" in everything
    assert "finance_type ILIKE '%meter-9%' ESCAPE '\\'" in everything
    assert "oem_name ILIKE '%meter-9%' ESCAPE '\\'" in everything


def test_local_filters_are_or_within_a_category_and_and_across_categories():
    sql = _sql(
        oem="Enphase",
        detail_oem=f"Enphase{MULTI_SEP}SolarEdge",
        detail_finance_type="Lease",
        detail_reporting_status=f"MISSING{MULTI_SEP}REPORTING",
    )
    assert "oem_name = 'Enphase'" in sql
    assert "oem_name IN ('Enphase', 'SolarEdge')" in sql
    assert "finance_type = 'Lease'" in sql
    assert "reporting_status IN ('MISSING', 'REPORTING')" in sql
    export_sql = build_live_detail_sql(
        start=date(2026, 11, 22),
        end=date(2026, 11, 28),
        downstream=True,
        detail_q="a0P-parent",
        detail_q_field="system_id",
        detail_oem="Enphase",
        limit=25,
    )["export_sql"]
    assert "LIMIT " not in export_sql
    assert "system_id = 'a0P-parent'" in export_sql
    assert "oem_name = 'Enphase'" in export_sql


def test_disabled_grains_do_not_invent_a_filter():
    assert "OEM is Not Available" in table_filter_block(
        {"oem": "Enphase"}, live=True, grain="sunpower", global_originator="SunPower",
    )
    assert table_filter_block(
        {"last_measurement": "7d"}, live=False, grain="mock", global_originator="Sunnova",
    )
    assert table_filter_block({}, live=True, grain="commercial", global_originator="Commercial") is None
    assert table_filter_block(
        {"oem": "Enphase"}, live=True, grain="commercial", global_originator="Commercial",
    )


def test_table_filters_do_not_change_the_overview_and_export_is_not_one_page():
    overview = client.get("/api/overview", params={"population": "residential", "originator": "Sunnova"})
    tainted = client.get(
        "/api/overview",
        params={"population": "residential", "originator": "Sunnova", "detail_oem": "Enphase", "detail_q": "M-SN-001"},
    )
    assert overview.status_code == 200
    assert tainted.status_code == 200
    assert tainted.json()["residential"]["kpis"]["expected"] == overview.json()["residential"]["kpis"]["expected"]

    page = client.get(
        "/api/systems",
        params={
            "population": "residential",
            "originator": "Sunnova",
            "page": 1,
            "page_size": 1,
            "detail_oem": f"Enphase{MULTI_SEP}SolarEdge",
            "detail_finance_type": "Lease",
            "detail_q": "M-SN-001",
            "detail_q_field": "serial",
        },
    )
    assert page.status_code == 200
    body = page.json()
    assert body["page_size"] == 1
    assert len(body["rows"]) == 1
    assert body["rows"][0]["meter_serial"] == "M-SN-001"
    assert body["rows"][0]["finance_type"] == "Lease"
    assert body["total"] >= 1
    assert body["unfiltered_total"] > body["total"]
    assert any(item["id"] == "last_measurement" and item["available"] is False for item in body["table_filters"])
    assert "system_id" in body["sortable"]
    assert any(item["id"] == "datalogger_serial" and item["available"] for item in body["search_fields"])
    assert any(item["id"] == "site_id" and item["available"] is False for item in body["search_fields"])

    broad = client.get(
        "/api/systems",
        params={
            "population": "residential",
            "originator": "Sunnova",
            "page_size": 100,
            "detail_oem": f"Enphase{MULTI_SEP}SolarEdge",
            "detail_finance_type": "Lease",
        },
    )
    ids = {row["system_id"] for row in broad.json()["rows"]}
    assert "SYS-SN-001" in ids
    assert "SYS-SN-002" in ids
    assert "SYS-SN-004" not in ids

    partial = client.get(
        "/api/systems",
        params={
            "population": "residential",
            "originator": "Sunnova",
            "page_size": 100,
            "detail_q": "M-SN*",
            "detail_q_field": "serial",
        },
    )
    partial_serials = {row["meter_serial"] for row in partial.json()["rows"]}
    assert "M-SN-001" in partial_serials
    assert "M-SN-002" in partial_serials
    exact_prefix = client.get(
        "/api/systems",
        params={
            "population": "residential",
            "originator": "Sunnova",
            "page_size": 100,
            "detail_q": "M-SN",
            "detail_q_field": "serial",
        },
    )
    prefix_rows = exact_prefix.json()["rows"]
    prefix_serials = {row["meter_serial"] for row in prefix_rows}
    assert "M-SN-001" in prefix_serials
    assert "M-SN-002" in prefix_serials
    ranked = client.get(
        "/api/systems",
        params={
            "population": "residential",
            "originator": "Sunnova",
            "page_size": 100,
            "detail_q": "M-SN-001",
        },
    )
    assert ranked.json()["rows"][0]["meter_serial"] == "M-SN-001"

    exported = client.get(
        "/api/export.csv",
        params={
            "population": "residential",
            "originator": "Sunnova",
            "detail": "true",
            "detail_oem": f"Enphase{MULTI_SEP}SolarEdge",
            "detail_finance_type": "Lease",
        },
    )
    assert exported.status_code == 200
    lines = [line for line in exported.text.splitlines() if line]
    assert len(lines) - 1 > 1
    assert "SYS-SN-001" in exported.text
    assert "SYS-SN-004" not in exported.text


def test_mock_catalog_detail_search_finds_system_and_account_ids(monkeypatch):
    """Catalog ids prove the matcher. They are not live Snowflake monitors."""
    monkeypatch.delenv("SNOWFLAKE_LIVE", raising=False)
    overview = client.get("/api/overview", params={"population": "residential", "originator": "Sunnova"})
    assert overview.status_code == 200
    assert "detail_q" not in str(overview.request.url)
    expected = overview.json()["residential"]["kpis"]["expected"]

    system = client.get(
        "/api/systems",
        params={"population": "residential", "originator": "Sunnova", "page_size": 25, "detail_q": "SYS-SN-001"},
    )
    assert system.status_code == 200
    body = system.json()
    assert body["data_mode"] == "mock"
    assert [row["system_id"] for row in body["rows"]] == ["SYS-SN-001"]
    assert body["rows"][0]["financial_account_id"] == "FA-SN-001"

    account = client.get(
        "/api/systems",
        params={"population": "residential", "originator": "Sunnova", "page_size": 25, "detail_q": "FA-SN-001"},
    )
    assert {row["system_id"] for row in account.json()["rows"]} == {"SYS-SN-001", "SYS-SN-002", "SYS-SN-003"}
    assert all(row["financial_account_id"] == "FA-SN-001" for row in account.json()["rows"])

    untouched = client.get("/api/overview", params={"population": "residential", "originator": "Sunnova"})
    assert "detail_q" not in str(untouched.request.url)
    assert untouched.json()["residential"]["kpis"]["expected"] == expected


def test_exact_identifier_outranks_a_partial_and_wildcards_stay_literal():
    exact = {"system_id": "other", "meter_serial": "M-SN-001", "financial_account_id": "FA-1"}
    partial = {"system_id": "M-SN-001-extra", "meter_serial": "ZZ", "financial_account_id": "FA-2"}
    assert annotate_match(exact, "M-SN-001")["match_rank"] == 0
    assert annotate_match(partial, "M-SN-001")["match_rank"] == 1
    assert annotate_match({"system_id": "00123"}, "00123")["match_rank"] == 0
    assert annotate_match({"system_id": "123"}, "00123").get("match_rank") != 0
    assert table_search_match({"system_id": "00123"}, "00123", None)
    assert table_search_match({"system_id": "123"}, "00123", None) is False
    assert table_search_match({"system_id": "100%"}, "100%", None)
    assert table_search_match({"system_id": "100X"}, "100%", None) is False
    assert table_search_match({"system_id": "a_b"}, "a_b", None)
    assert table_search_match({"system_id": "axb"}, "a_b", None) is False
    assert table_search_match({"financial_account_id": "FA-SN-001"}, "FA-SN*", None)
    assert table_search_match({"ssm_id": "SSM-9", "system_id": "other"}, "SSM-9", None)
    assert table_search_match({"vendor_site_id": "SITE-9", "system_id": "other"}, "SITE-9", None)


def test_live_table_search_uses_the_same_columns_as_global_search():
    """A live book searches its own columns. Mock catalog ids are not injected."""
    token = "00123"
    start, end = date(2026, 11, 22), date(2026, 11, 28)
    sunnova_table = _sql(detail_q=token)
    sunnova_global = _sql(q=token)
    assert sunnova_table == sunnova_global
    predicate, rank = search_clause("sunnova", token)
    assert predicate is not None and predicate in sunnova_table
    assert rank is not None and "THEN 0 ELSE 1" in rank
    for column in (
        "system_id",
        "serial_number",
        "system_asset_id",
        "monitor_asset_id",
        "financial_account_id",
    ):
        assert f"{column} = '00123'" in sunnova_table
    for column in ("oem_name", "finance_type", "originator"):
        assert f"{column} ILIKE '%00123%' ESCAPE '\\'" in sunnova_table
        assert f"{column} = '00123'" not in sunnova_table
    assert "site_id" not in sunnova_table
    assert "oem_id" not in sunnova_table
    assert "SYS-SN-001" not in sunnova_table
    assert "FA-SN-001" not in sunnova_table
    assert "= 00123" not in sunnova_table

    literal = _sql(detail_q="100%")
    assert "100\\%" in literal
    assert "SYS-SN-001" not in literal
    contains = _sql(detail_q="M-SN*")
    assert "serial_number ILIKE '%M-SN%' ESCAPE '\\'" in contains
    assert "= 'M-SN'" not in contains

    sunpower_table = sunpower_detail(start, end, detail_q=token)
    sunpower_global = sunpower_detail(start, end, q=token)
    assert sunpower_table == sunpower_global
    for column in ("site_key", "energy_contract_id", "contract_number"):
        assert f"{column} = '00123'" in sunpower_table
    assert "finance_type ILIKE '%00123%' ESCAPE '\\'" in sunpower_table
    assert "finance_type = '00123'" not in sunpower_table
    assert "SYS-SN-001" not in sunpower_table
    assert "FA-SN-001" not in sunpower_table

    goodleap_table = goodleap_detail(start, end, detail_q=token)
    goodleap_global = goodleap_detail(start, end, q=token)
    assert goodleap_table == goodleap_global
    for column in ("site_id", "finance_account_id"):
        assert f"{column} = '00123'" in goodleap_table
    for column in ("manufacturer", "contract_type"):
        assert f"{column} ILIKE '%00123%' ESCAPE '\\'" in goodleap_table
        assert f"{column} = '00123'" not in goodleap_table
    assert "SYS-SN-001" not in goodleap_table

    posigen_table = posigen_detail(start, end, detail_q=token)
    posigen_global = posigen_detail(start, end, q=token)
    assert posigen_table == posigen_global
    for column in ("pid", "oem_id", "meter_serial_number", "account_opp_id", "contract_number"):
        assert f"{column} = '00123'" in posigen_table
    for column in ("manufacturer", "contract_type"):
        assert f"{column} ILIKE '%00123%' ESCAPE '\\'" in posigen_table
        assert f"{column} = '00123'" not in posigen_table
    assert "SYS-SN-001" not in posigen_table
    assert "FA-SN-001" not in posigen_table

    blocked, _rank = search_clause("commercial", token)
    assert blocked == "1 = 0"
    assert table_filter_block(
        {"q": token}, live=True, grain="commercial", global_originator="Commercial",
    )
