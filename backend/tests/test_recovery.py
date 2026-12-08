"""Recovery classification stays separate from verified restores."""

from fastapi.testclient import TestClient

from app.catalog import RECOVERY_DIAGNOSTICS
from app.classify import classify_all
from app.main import app
from app.models import ProvisionalSettings, ReportingStatus
from app.recovery import decide_category, population_recovery
from app.recovery_live import classify_record, recovery_from_facts


def _rows():
    return classify_all(ProvisionalSettings(), 21, False)


def test_each_population_has_all_four_categories_and_no_combined_total():
    rows = _rows()
    residential = population_recovery(rows, "residential")
    commercial = population_recovery(rows, "commercial")
    assert residential["expected"] == 47
    assert commercial["expected"] == 14
    for block in (residential, commercial):
        assert set(block["counts"]) == {"backend", "remote", "truck_roll", "needs_investigation"}
        assert all(count > 0 for count in block["counts"].values())
        assert block["opportunities"] == sum(block["counts"].values())
        assert "combined" not in block
    assert residential["opportunities"] + commercial["opportunities"] != residential["expected"] + commercial["expected"]


def test_missing_telemetry_alone_is_not_a_truck_roll():
    rows = {row.system_id: row for row in _rows()}
    for system_id in ("SYS-SN-002", "SYS-GL-004", "SITE-C-005", "SITE-C-018"):
        case = decide_category(rows[system_id], RECOVERY_DIAGNOSTICS.get(system_id))
        assert case["category"] == "needs_investigation"
        assert case["verified_restore"] is False
    forced = decide_category(
        rows["SYS-GL-004"],
        {
            "category": "truck_roll",
            "evidence_kind": "missing_telemetry_only",
            "suspected_root_cause": "not reporting",
            "recommended_action": "roll a truck",
            "supporting_evidence": "no daily row",
            "confidence": "high",
        },
    )
    assert forced["category"] == "needs_investigation"
    assert "not a truck roll" in forced["supporting_evidence"].lower()


def test_on_site_evidence_is_required_for_truck_roll():
    rows = {row.system_id: row for row in _rows()}
    assert decide_category(rows["SYS-SN-007"], RECOVERY_DIAGNOSTICS["SYS-SN-007"])["category"] == "truck_roll"
    assert decide_category(rows["SITE-C-013"], RECOVERY_DIAGNOSTICS["SITE-C-013"])["category"] == "truck_roll"
    stale_without_diagnostic = decide_category(rows["SYS-SP-004"], None)
    assert stale_without_diagnostic["category"] == "remote"
    assert rows["SYS-SN-001"].reporting_status == ReportingStatus.REPORTING
    residential = population_recovery(_rows(), "residential")
    assert "SYS-SN-001" not in {case["system_id"] for case in residential["cases"]}
    assert "SYS-SN-001" in {event["system_id"] for event in residential["verified"]["events"]}


def test_verified_restores_are_not_open_opportunities():
    client = TestClient(app)
    body = client.get("/api/recovery").json()
    assert body["data_mode"] == "mock"
    assert "combined" not in body
    assert "combined_expected" not in body
    for population in ("residential", "commercial"):
        block = body[population]
        open_ids = {case["system_id"] for case in block["cases"]}
        verified_ids = {event["system_id"] for event in block["verified"]["events"]}
        assert open_ids.isdisjoint(verified_ids)
        assert block["verified"]["restored"] == len(block["verified"]["events"])
        assert block["opportunities"] != block["verified"]["restored"]
        for case in block["cases"]:
            assert case["financial_account_id"] is not None or population == "commercial"
            assert case["oem_display"]
            assert case["suspected_root_cause"]
            assert case["recommended_action"]
            assert case["supporting_evidence"]
            assert case["confidence"] in {"high", "medium", "low"}
            assert case["verified_restore"] is False


def test_kpi_rates_use_configured_dataloggers_not_financial_accounts():
    client = TestClient(app)
    body = client.get("/api/kpi-performance").json()
    assert body["data_mode"] == "mock"
    assert "financial account" in body["rule"].lower()
    assert "combined" not in body
    residential = body["residential"]
    commercial = body["commercial"]
    assert set(residential["metrics"]) == {"upstream_communication_rate", "downstream_reporting_rate"}
    upstream = residential["metrics"]["upstream_communication_rate"]
    downstream = residential["metrics"]["downstream_reporting_rate"]
    assert upstream["mock"] is True and downstream["mock"] is True
    assert upstream["denominator"] == downstream["denominator"] == residential["configured_dataloggers"]
    assert upstream["denominator"] > residential["distinct_financial_accounts"]
    assert upstream["denominator"] != residential["distinct_financial_accounts"]
    assert upstream["value"] == upstream["numerator"] / upstream["denominator"]
    assert downstream["value"] == downstream["numerator"] / downstream["denominator"]
    assert commercial["metrics"]["upstream_communication_rate"]["denominator"] == commercial["configured_dataloggers"]
    assert commercial["configured_dataloggers"] > 0
    assert commercial["distinct_financial_accounts"] == 0
    account_rows = residential["dimensions"]["financial_account"]
    assert sum(row["dataloggers"] for row in account_rows) == residential["configured_dataloggers"]
    assert any(row["dataloggers"] > 1 for row in account_rows)
    trend = residential["trends"]["upstream_communication_rate"]
    assert trend[-1]["month"] == "2026-11"
    assert trend[-1]["rate"] == upstream["value"]
    assert trend[-1]["synthetic_history"] is False
    assert any(point["synthetic_history"] for point in trend[:-1])
    by_oem = client.get("/api/kpi-performance", params={"oem": "AlsoEnergy"}).json()
    assert by_oem["residential"]["configured_dataloggers"] == 0
    assert by_oem["residential"]["metrics"]["upstream_communication_rate"]["value"] is None
    assert 0 < by_oem["commercial"]["configured_dataloggers"] < commercial["configured_dataloggers"]


def test_recovery_work_list_restorations_and_rpe_stay_separate():
    client = TestClient(app)
    body = client.get("/api/recovery").json()
    for population in ("residential", "commercial"):
        block = body[population]
        assert {item["category"] for item in block["work_list"]} == {
            "backend",
            "remote",
            "truck_roll",
            "needs_investigation",
        }
        assert [item["queue_position"] for item in block["work_list"]] == list(range(1, len(block["work_list"]) + 1))
        assert all(item["priority_label"] == "Mock queue" for item in block["work_list"])
        assert all("not a validated priority rule" in item["priority_note"].lower() for item in block["work_list"])
        open_ids = {item["system_id"] for item in block["work_list"]}
        restored_ids = {event["system_id"] for event in block["verified"]["events"]}
        assert open_ids.isdisjoint(restored_ids)
        assert all(event["telemetry_restored"] is True and event["opportunity"] is False for event in block["verified"]["events"])
        rpe = block["rpe"]
        assert rpe["data_mode"] == "mock" and rpe["provisional"] is True
        assert rpe["verified_restorations"] == block["verified"]["restored"]
        assert rpe["open_exposure"] == block["opportunities"]
        assert rpe["verified_restorations"] != rpe["open_exposure"]
        assert "not ticket" in rpe["note"].lower()
        for pattern in rpe["recurring_patterns"]:
            assert pattern["open_count"] >= 2
            assert set(pattern["system_ids"]).issubset(open_ids)


def test_missing_telemetry_is_not_a_truck_roll_and_pipeline_is_backend():
    missing = classify_record({
        "system_id": "M-1",
        "has_upstream": False,
        "downstream_read": True,
        "downstream_intervals": 0,
        "mapped": True,
        "category": "truck_roll",
        "evidence_kind": "missing_telemetry_only",
    })
    assert missing is not None
    assert missing["category"] == "needs_investigation"
    assert "truck" not in missing["recommended_action"].lower()
    assert "truck" not in missing["suspected_root_cause"].lower()

    pipeline = classify_record({
        "system_id": "M-2",
        "has_upstream": True,
        "downstream_read": True,
        "downstream_intervals": 0,
        "mapped": True,
    })
    assert pipeline is not None
    assert pipeline["category"] == "backend"
    assert pipeline["confirmation"] == "confirmed"
    assert pipeline["confidence"] == "high"

    suspected = classify_record({
        "system_id": "M-3",
        "has_upstream": False,
        "downstream_read": True,
        "downstream_intervals": 4,
        "mapped": True,
        "suspected_backend": True,
    })
    assert suspected is not None
    assert suspected["category"] == "needs_investigation"
    assert suspected["category"] != "backend"


def test_counts_are_not_double_counted_and_unread_is_not_zero():
    records = [
        {"system_id": "pipe", "has_upstream": True, "downstream_read": True, "downstream_intervals": 0, "mapped": False},
        {"system_id": "gap", "has_upstream": False, "downstream_read": True, "downstream_intervals": 0, "mapped": True},
        {"system_id": "down", "has_upstream": False, "downstream_read": True, "downstream_intervals": 2, "mapped": True},
        {"system_id": "ok", "has_upstream": True, "downstream_read": True, "downstream_intervals": 3, "mapped": True},
    ]
    classes = [classify_record(row) for row in records]
    opened = [row for row in classes if row is not None]
    assert [row["system_id"] for row in opened] == ["pipe", "gap", "down"]
    assert len({row["system_id"] for row in opened}) == len(opened)
    assert classes[0]["category"] == "backend"
    assert classes[3] is None

    counted = recovery_from_facts({
        "configured": 10,
        "upstream": 6,
        "upstream_only": 2,
        "downstream_supported": True,
        "oems": [("No live meter row", 3, 1), ("Enphase", 7, 5)],
    }, book="sunnova")
    counts = counted["counts"]
    assert counts["backend"] == 4
    assert counts["needs_investigation"] == 2
    assert counts["backend"] + counts["needs_investigation"] == 6
    assert counts["remote"] is None
    assert counts["truck_roll"] is None
    assert 3 not in counts.values()

    unread = recovery_from_facts({
        "label": "SunPower sites",
        "unit": "sites",
        "configured": 10,
        "upstream": None,
        "downstream": None,
        "downstream_status": "unavailable",
        "unmapped": None,
        "oems": [],
    }, book="sunpower")
    assert unread["counts"]["backend"] is None
    assert unread["counts"]["needs_investigation"] is None
    assert unread["counts"]["remote"] is None
    assert unread["counts"]["truck_roll"] is None
    assert 0 not in unread["counts"].values()

    goodleap = recovery_from_facts({
        "label": "GoodLeap sites",
        "unit": "sites",
        "configured": 100,
        "upstream": 80,
        "oems": [("No manufacturer", 10, 4), ("Enphase", 90, 76)],
    }, book="goodleap")
    assert goodleap["counts"]["backend"] == 10
    assert goodleap["counts"]["needs_investigation"] == 14
    assert goodleap["counts"]["truck_roll"] is None

    posigen = recovery_from_facts({
        "label": "PosiGen PIDs",
        "unit": "pids",
        "configured": 50,
        "upstream": 40,
        "unmapped": 8,
        "oems": [],
    }, book="posigen")
    assert posigen["counts"]["backend"] == 8
    assert posigen["counts"]["needs_investigation"] == 2
    assert posigen["counts"]["remote"] is None
    assert posigen["counts"]["backend"] + posigen["counts"]["needs_investigation"] + 40 == 50

    empty = recovery_from_facts({
        "label": "SunPower sites",
        "unit": "sites",
        "configured": 4,
        "upstream": None,
        "downstream": 4,
        "oems": [],
    }, book="sunpower")
    assert empty["counts"]["needs_investigation"] == 0
    assert empty["counts"]["backend"] is None
    assert empty["counts"]["truck_roll"] is None


def test_overview_recovery_summary_keeps_populations_separate():
    client = TestClient(app)
    body = client.get("/api/overview").json()
    recovery = body["recovery"]
    assert "combined" not in recovery
    assert recovery["residential"]["expected"] == 47
    assert recovery["commercial"]["expected"] == 14
    assert sum(recovery["residential"]["counts"].values()) == recovery["residential"]["opportunities"]
    assert sum(recovery["commercial"]["counts"].values()) == recovery["commercial"]["opportunities"]
    assert recovery["residential"]["opportunities"] != recovery["residential"]["verified_restores"]
