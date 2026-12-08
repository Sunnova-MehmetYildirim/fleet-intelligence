"""Advanced filters: OR inside a category, AND across categories, and a limited search."""

import pytest

from app.metrics import apply_filters
from app.models import FilterQuery, ProvisionalSettings
from app.search_filters import MULTI_SEP, collect_matches, live_categories, mock_categories, request_conflict, search_grains
from app.classify import classify_all
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture
def client():
    return TestClient(app)


def _rows():
    return classify_all(ProvisionalSettings(), 21, False)


def test_or_within_oem_and_across_finance_type():
    rows = _rows()
    both = apply_filters(
        rows,
        FilterQuery(
            population="residential",
            originator="Sunnova",
            oem=f"Enphase{MULTI_SEP}SolarEdge",
            finance_type="Lease",
        ),
    )
    ids = {row.system_id for row in both}
    assert "SYS-SN-001" in ids
    assert "SYS-SN-002" in ids
    assert "SYS-SN-004" not in ids
    assert all(row.finance_type == "Lease" for row in both)
    assert all(row.oem_display in {"Enphase", "SolarEdge"} for row in both)

    narrowed = apply_filters(
        rows,
        FilterQuery(population="residential", originator="Sunnova", oem="Enphase", finance_type="PPA"),
    )
    assert all(row.system_id != "SYS-SN-001" for row in narrowed)


def test_two_portfolios_are_not_combined_into_one_rate(client):
    response = client.get("/api/overview", params={"originator": f"Sunnova{MULTI_SEP}SunPower"})
    assert response.status_code == 400
    assert "not combined" in response.json()["detail"]


def test_commercial_fleet_type_blocks_a_residential_portfolio(client):
    response = client.get(
        "/api/overview",
        params={"population": "residential", "originator": "Sunnova", "fleet_type": "commercial"},
    )
    assert response.status_code == 400
    assert "Commercial fleet type" in response.json()["detail"]


def test_search_returns_a_limited_page_and_does_not_dump_the_fleet(client):
    response = client.get("/api/search", params={"q": "SYS-SN", "limit": 2, "population": "all"})
    assert response.status_code == 200
    body = response.json()
    assert body["loaded_fleet"] is False
    assert body["limit"] == 2
    assert body["returned"] == 2
    assert len(body["results"]) == 2
    assert body["truncated"] is True
    assert "rows" not in body
    assert "SYS-SN-001" not in {hit["system_id"] for hit in body["results"]} or body["returned"] == 2
    serial = client.get("/api/search", params={"q": "M-SN-001", "limit": 8})
    hit = serial.json()["results"][0]
    assert hit["system_id"] == "SYS-SN-001"
    assert hit["originator"] == "Sunnova"
    assert hit["oem"] == "Enphase"
    assert hit["fleet_type"] == "Residential"
    assert "reporting_status" in hit


def test_search_stops_after_the_requested_page():
    pulled = {"count": 0}

    def source():
        for index in range(500):
            pulled["count"] += 1
            yield index

    found, truncated = collect_matches(source(), lambda item: item >= 10, 3)
    assert found == [10, 11, 12]
    assert truncated is True
    assert pulled["count"] == 14


def test_unsupported_filters_stay_unavailable(client):
    catalog = client.get("/api/filter-options", params={"originator": "Sunnova", "population": "residential"})
    assert catalog.status_code == 200
    categories = {item["id"]: item for item in catalog.json()["categories"]}
    assert categories["oem"]["available"] is True
    assert "Enphase" in {option["value"] for option in categories["oem"]["options"]}
    for key in ("geography", "data_availability", "last_reported"):
        assert categories[key]["available"] is False
        assert categories[key]["options"] == []
        assert "Not Available" in categories[key]["reason"]
    blocked = client.get("/api/systems", params={"state": "TX"})
    assert blocked.status_code == 400
    assert "Geography" in blocked.json()["detail"]


def test_csv_export_uses_the_same_filters_as_the_table(client):
    params = {
        "population": "residential",
        "originator": "Sunnova",
        "oem": f"Enphase{MULTI_SEP}SolarEdge",
        "finance_type": "Lease",
        "page_size": 100,
    }
    table = client.get("/api/systems", params=params)
    export = client.get("/api/export.csv", params=params)
    assert table.status_code == 200
    assert export.status_code == 200
    ids = {row["system_id"] for row in table.json()["rows"]}
    exported = {line.split(",")[3] for line in export.text.splitlines()[1:] if line}
    assert ids
    assert exported == ids
    assert "SYS-SN-004" not in exported


def test_empty_filter_result_names_the_empty_state(client):
    response = client.get(
        "/api/systems",
        params={"population": "residential", "originator": "Sunnova", "oem": "Enphase", "finance_type": "PPA"},
    )
    body = response.json()
    assert body["total"] == 0
    assert body["rows"] == []
    assert body["detail_message"] == "No records match these filters."


def test_live_search_does_not_invent_rows_for_an_unavailable_grain():
    calls = []

    def fetch(book, query, size):
        calls.append((book, query, size))
        if book == "SunPower":
            return {"rows": [], "detail_message": "Not Available. SunPower search was not run."}
        return {
            "rows": [{
                "system_id": "a0P-1",
                "originator": book,
                "oem_display": "Enphase",
                "population": "residential",
                "reporting_status": "REPORTING",
            }],
        }

    payload = search_grains("a0P", 8, ["Sunnova", "SunPower"], fetch)
    assert payload["loaded_fleet"] is False
    assert [hit["system_id"] for hit in payload["results"]] == ["a0P-1"]
    assert calls == [("Sunnova", "a0P", 8), ("SunPower", "a0P", 7)]
    commercial = next(item for item in payload["grains"] if item["grain"] == "Commercial")
    assert commercial["status"] == "unavailable"
    sunpower = next(item for item in payload["grains"] if item["grain"] == "SunPower")
    assert sunpower["status"] == "unavailable"
    assert "Not Available" in sunpower["reason"]


def test_live_option_catalog_does_not_invent_geography():
    categories = {item["id"]: item for item in live_categories("SunPower", "residential", {"oems": [], "finance": [("Lease", 3)]})}
    assert categories["oem"]["available"] is False
    assert "OEM" in categories["oem"]["reason"]
    assert categories["finance_type"]["available"] is True
    assert categories["finance_type"]["options"] == [{"value": "Lease", "label": "Lease"}]
    assert categories["geography"]["available"] is False
    assert categories["recovery_type"]["available"] is False


def test_conflict_helper_rejects_a_commercial_only_mix():
    message = request_conflict(
        FilterQuery(population="residential", originator="GoodLeap", fleet_type="commercial"),
        live=False,
        surface="overview",
    )
    assert message
    assert "Commercial fleet type" in message
