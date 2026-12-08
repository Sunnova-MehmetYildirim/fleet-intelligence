"""One-record drawer payload. No Snowflake connection."""

from fastapi.testclient import TestClient

from app.main import app
from app.record_detail import match_record, section_payload


def _stage(state: str, evidence: str) -> dict:
    return {"state": state, "evidence": evidence}


def _sunnova_row() -> dict:
    return {
        "data_mode": "live",
        "population": "residential",
        "population_label": "Sunnova dataloggers",
        "originator": "Sunnova",
        "system_id": "a0P-parent",
        "system_asset_id": "parent-asset",
        "record_kind": "datalogger",
        "financial_account_id": "001-account",
        "meter_serial": "DL-100",
        "site_id": None,
        "site_key": None,
        "pid": None,
        "oem_display": "Enphase",
        "oem_verified": True,
        "finance_type": "Lease",
        "contract_number": None,
        "reporting_status": "MISSING",
        "status_reason": "No upstream interval in PRODUCTION_DAILY_SYS for this reporting period. This is missing upstream evidence, not an offline device.",
        "pipeline_gap": False,
        "pipeline_gap_detail": None,
        "last_measurement_on": None,
        "last_ingested_on": None,
        "recommended_action": "Dispatch a truck roll",
        "notes": ["Roll a truck to the home."],
        "oem_mapped": _stage("PRESENT", "Enphase"),
        "source_reported": _stage("ABSENT", "No production row with interval_count above zero in the reporting window."),
        "in_pdr_share": _stage("UNKNOWN", "The PDR share hop was not read for this row."),
        "in_snowflake_fact": _stage("UNKNOWN", "Downstream status is unavailable for this reporting period."),
        "spear_configured": _stage("UNKNOWN", "SPEAR was not read for this row."),
        "spear_simulating": _stage("UNKNOWN", "SPEAR was not read for this row."),
        "billing_r": _stage("UNKNOWN", "Billing was not read for this row."),
    }


def test_match_record_uses_the_serial_and_skips_synthetic_rows():
    live = _sunnova_row()
    synthetic = {"system_id": "SYS-SN-001", "meter_serial": "DL-100", "financial_account_id": "FA-SN-001"}
    assert match_record([synthetic, live], "DL-100") is live
    assert match_record([live], "a0P-parent") is live
    assert match_record([synthetic], "SYS-SN-001") is None
    assert match_record([{"system_id": "site-key", "site_key": "site-key", "data_mode": "live", "pid": "PID-9"}], "PID-9")["system_id"] == "site-key"


def test_sections_do_not_invent_recovery_history_or_downstream():
    sections = section_payload(_sunnova_row(), data_mode="live")
    assert sections["recovery_recommendation"] == {
        "status": "not_available",
        "reason": "Not Available. Recovery has no validated diagnostic source for this record.",
        "recommendation": None,
    }
    assert sections["historical_reporting"]["series"] is None
    assert sections["diagnostic_evidence"]["evidence"] is None
    assert sections["last_measurement"]["last_measurement_on"] is None
    assert sections["last_measurement"]["last_ingested_on"] is None
    assert sections["telemetry_pipeline"]["downstream"]["status"] == "not_available"
    assert sections["telemetry_pipeline"]["pipeline_gap"]["status"] == "not_available"
    assert "truck" not in str(sections).lower()

    sunpower = _sunnova_row()
    sunpower["originator"] = "SunPower"
    sunpower["record_kind"] = "site"
    sunpower["meter_serial"] = None
    sunpower["site_key"] = "SP-SITE-1"
    sunpower["system_id"] = "SP-SITE-1"
    sunpower["in_snowflake_fact"] = _stage("PRESENT", "Non-null solar_energy_production_kwh.")
    sunpower["pipeline_gap"] = False
    powered = section_payload(sunpower, data_mode="live")
    assert powered["telemetry_pipeline"]["downstream"]["status"] == "available"
    assert powered["telemetry_pipeline"]["pipeline_gap"]["status"] == "not_available"
    site = next(field for field in powered["system_information"]["fields"] if field["label"] == "Site ID")
    serial = next(field for field in powered["system_information"]["fields"] if field["label"] == "Datalogger Serial Number")
    assert site["value"] == "SP-SITE-1"
    assert serial["status"] == "not_available"


def test_one_record_api_does_not_return_fabricated_recovery(monkeypatch):
    monkeypatch.setenv("SNOWFLAKE_LIVE", "true")

    def page(**kwargs):
        assert kwargs["exact_id"] == "DL-100"
        assert kwargs["page_size"] == 25
        return {"data_mode": "live", "rows": [_sunnova_row()], "detail_message": None}

    monkeypatch.setattr("app.main.fetch_monitor_page", page)
    response = TestClient(app).get("/api/systems/DL-100", params={"window_days": 7})
    assert response.status_code == 200
    body = response.json()
    text = response.text.lower()
    assert body["found"] is True
    assert body["system"]["meter_serial"] == "DL-100"
    assert body["system"]["notes"] == []
    assert "recommended_action" not in body["system"]
    assert body["sections"]["recovery_recommendation"]["recommendation"] is None
    assert body["sections"]["recovery_recommendation"]["status"] == "not_available"
    assert body["sections"]["historical_reporting"]["series"] is None
    assert body["sections"]["diagnostic_evidence"]["evidence"] is None
    assert "truck" not in text
    assert "recommended_action" not in text
    assert "dispatch" not in text


def test_synthetic_catalog_row_is_not_returned_as_a_live_monitor():
    response = TestClient(app).get("/api/systems/SYS-SN-001")
    body = response.json()
    assert body["found"] is False
    assert "system" not in body
    assert "SYS-" not in response.text
    assert body["sections"]["recovery_recommendation"]["recommendation"] is None
    assert "Not Available" in body["sections"]["system_information"]["reason"]
