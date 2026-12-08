"""One-record drawer payload.

Built from a row that live_detail or a portfolio fetcher already returned.
This module does not query Snowflake and does not invent diagnostics,
history, or a recovery action.
"""

from __future__ import annotations

from app.live_book import COMMERCIAL_BLOCKER, ORIGINATORS
from app.live_detail import is_synthetic_row

_ID_FIELDS = (
    "meter_serial",
    "pid",
    "site_id",
    "site_key",
    "system_id",
    "system_asset_id",
    "monitor_asset_id",
)
_PLACEHOLDER_OEMS = {
    "No OEM on SP fact",
    "No manufacturer",
    "No PDR meter for OEM_ID",
    "No live meter row",
}
_RECOVERY_KEYS = (
    "recommended_action",
    "suspected_root_cause",
    "supporting_evidence",
    "recovery",
    "category",
    "category_label",
)
_RECOVERY = {
    "status": "not_available",
    "reason": "Not Available. Recovery has no validated diagnostic source for this record.",
    "recommendation": None,
}
_HISTORICAL = {
    "status": "not_available",
    "reason": "Not Available. No historical reporting series is read for one record.",
    "series": None,
}
_DIAGNOSTIC = {
    "status": "not_available",
    "reason": "Not Available. No validated diagnostic source was read for this record.",
    "evidence": None,
}
_SOURCE_FIELDS = (
    ("oem_mapped", "OEM map"),
    ("source_reported", "Input telemetry"),
    ("in_pdr_share", "PDR share"),
    ("in_snowflake_fact", "Downstream fact"),
    ("spear_configured", "SPEAR configured"),
    ("spear_simulating", "SPEAR simulating"),
    ("billing_r", "Billing R"),
)


def match_record(rows: list[dict] | None, identifier: str) -> dict | None:
    """Return the one non-synthetic row that carries this identifier."""
    wanted = str(identifier)
    for key in _ID_FIELDS:
        for row in rows or []:
            if is_synthetic_row(row):
                continue
            value = row.get(key)
            if value is not None and str(value) == wanted:
                return row
    return None


def _na(reason: str) -> str:
    text = (reason or "").strip() or "No validated source was read for this record."
    if text.lower().startswith("not available"):
        return text[0].upper() + text[1:] if text[0].islower() else text
    return f"Not Available. {text}"


def _unavailable(reason: str) -> dict:
    text = _na(reason)
    return {
        "system_information": {"status": "not_available", "reason": text, "fields": []},
        "portfolio": {"status": "not_available", "reason": text, "fields": []},
        "financial": {"status": "not_available", "reason": text, "fields": []},
        "telemetry_pipeline": {"status": "not_available", "reason": text},
        "upstream_downstream": {"status": "not_available", "reason": text},
        "last_measurement": {
            "status": "not_available",
            "last_measurement_on": None,
            "measurement_reason": text,
            "last_ingested_on": None,
            "ingestion_status": "not_available",
            "ingestion_reason": "Not Available. An ingestion timestamp was not read for this record.",
        },
        "mapping_status": {"status": "not_available", "reason": text, "value": None},
        "historical_reporting": dict(_HISTORICAL),
        "diagnostic_evidence": dict(_DIAGNOSTIC),
        "recovery_recommendation": dict(_RECOVERY),
        "data_sources": {"status": "not_available", "reason": text, "sources": []},
    }


def _field(label: str, value, filter_key: str | None = None, missing: str | None = None) -> dict:
    text = None if value is None or str(value).strip() == "" else str(value)
    if text is None:
        return {
            "label": label,
            "value": None,
            "status": "not_available",
            "reason": missing or f"Not Available. {label} is not on this record.",
            "filter_key": None,
        }
    return {
        "label": label,
        "value": text,
        "status": "available",
        "reason": None,
        "filter_key": filter_key,
    }


def _oem_value(row: dict):
    oem = str(row.get("oem_display") or row.get("oem_name") or "").strip()
    if oem in _PLACEHOLDER_OEMS or not row.get("oem_verified"):
        return None, _na(oem or "OEM was not read for this record.")
    return oem, None


def _system_fields(row: dict) -> list[dict]:
    origin = str(row.get("originator") or "").strip()
    kind = str(row.get("record_kind") or "")
    serial = row.get("meter_serial")
    datalogger_serial = serial if kind == "datalogger" or origin == "Sunnova" else None
    if datalogger_serial:
        serial_field = _field("Datalogger Serial Number", datalogger_serial)
    elif origin == "Sunnova":
        serial_field = _field("Datalogger Serial Number", None, missing="Not Available. This Sunnova row has no serial.")
    else:
        serial_field = _field(
            "Datalogger Serial Number",
            None,
            missing=f"Not Available. {origin or 'This portfolio'} does not use a datalogger serial as its record grain.",
        )
    site = row.get("site_id") or row.get("site_key")
    if origin == "SunPower":
        site_field = _field("Site ID", site, missing="Not Available. The SunPower site key was not on this row.")
    elif origin == "GoodLeap":
        site_field = _field("Site ID", row.get("site_id") or row.get("system_id"), missing="Not Available. The GoodLeap site id was not on this row.")
    elif origin in {"Sunnova", "PosiGen"}:
        site_field = _field("Site ID", None, missing=f"Not Available. {origin} records are not site IDs.")
    else:
        site_field = _field("Site ID", site, missing="Not Available. Site ID is not on this record.")
    if origin == "PosiGen":
        pid_field = _field("PID", row.get("pid") or row.get("system_id"), missing="Not Available. The PosiGen PID was not on this row.")
    elif row.get("pid"):
        pid_field = _field("PID", row.get("pid"))
    else:
        pid_field = _field("PID", None, missing="Not Available. This portfolio does not use a PID as its record grain.")
    oem, oem_missing = _oem_value(row)
    meter_serial = serial if serial else None
    return [
        _field("System ID", row.get("system_id")),
        _field("System Name", row.get("system_name"), missing="Not Available. System name is not on this record."),
        _field("Datalogger ID", row.get("datalogger_id"), missing="Not Available. Datalogger ID is not on this record."),
        serial_field,
        site_field,
        _field("Site Name", row.get("site_name"), missing="Not Available. Site name is not on this record."),
        _field("Asset ID", row.get("system_asset_id") or row.get("asset_id"), missing="Not Available. Asset ID is not on this record."),
        _field("Asset Serial Number", row.get("asset_serial"), missing="Not Available. Asset serial is not on this record."),
        pid_field,
        _field("OEM ID", row.get("oem_id"), missing="Not Available. OEM ID is not on this record."),
        _field("OEM Name", oem, missing=oem_missing),
        _field("Meter ID", row.get("meter_id"), missing="Not Available. Meter ID is not on this record."),
        _field("Meter Serial Number", meter_serial, missing="Not Available. Meter serial is not on this record."),
        _field("Inverter Serial Number", row.get("inverter_serial"), missing="Not Available. Inverter serial is not on this record."),
        _field("Monitor ID", row.get("monitor_asset_id"), missing="Not Available. Monitor ID is not on this record."),
        _field("Monitor Serial Number", datalogger_serial, missing="Not Available. Monitor serial is not on this record."),
        _field("Contract ID", row.get("contract_number"), missing="Not Available. Contract ID is not on this record."),
    ]


def _portfolio_fields(row: dict) -> list[dict]:
    origin = str(row.get("originator") or "").strip()
    population = str(row.get("population") or "").strip().lower()
    fleet = "Residential" if population == "residential" else "Commercial" if population == "commercial" else None
    oem, oem_missing = _oem_value(row)
    if origin in ORIGINATORS:
        portfolio = _field("Portfolio", origin)
    else:
        portfolio = _field("Portfolio", None, missing="Not Available. Portfolio was not on this record.")
    return [
        portfolio,
        _field("OEM", oem, missing=oem_missing),
        _field("Fleet Type", fleet, missing="Not Available. Fleet type was not on this record."),
    ]


def _financial_fields(row: dict) -> list[dict]:
    return [
        _field("Financial Account", row.get("financial_account_id"), missing="Not Available. Financial account is not on this record."),
        _field("Financial Account Name", row.get("account_name"), missing="Not Available. Financial account name is not on this record."),
        _field("Finance Type", row.get("finance_type"), missing="Not Available. Finance type is not on this record."),
        _field("Fund", row.get("fund"), missing="Not Available. Fund is not on this record."),
    ]


def _mapping_section(row: dict) -> dict:
    status = str(row.get("reporting_status") or "")
    oem = str(row.get("oem_display") or "").strip()
    if status == "UNMAPPED" or oem in _PLACEHOLDER_OEMS:
        return {
            "status": "available",
            "value": "Unmapped",
            "reason": None,
            "detail": row.get("status_reason") or "This record has no validated OEM or meter map.",
        }
    if row.get("oem_verified"):
        return {
            "status": "available",
            "value": "Mapped",
            "reason": None,
            "detail": "OEM was read for this record.",
        }
    return {
        "status": "not_available",
        "value": None,
        "reason": "Not Available. Mapping status was not read for this record.",
        "detail": "Not Available. Mapping status was not read for this record.",
    }


def _stage_block(stage: dict | None, missing: str) -> dict:
    state = (stage or {}).get("state")
    evidence = (stage or {}).get("evidence") or missing
    if state in {"PRESENT", "ABSENT"}:
        return {"status": "available", "state": state, "detail": evidence}
    return {"status": "not_available", "state": state or "UNKNOWN", "detail": _na(evidence)}


def _source_rows(row: dict) -> list[dict]:
    sources = []
    for key, label in _SOURCE_FIELDS:
        stage = row.get(key) or {}
        state = stage.get("state") or "UNKNOWN"
        evidence = stage.get("evidence") or "This source was not read for this record."
        if state in {"PRESENT", "ABSENT"}:
            sources.append({"name": label, "status": "available", "state": state, "detail": evidence})
        else:
            sources.append({"name": label, "status": "not_available", "state": state, "detail": _na(evidence)})
    return sources


def _live_sections(row: dict) -> dict:
    snow = row.get("in_snowflake_fact") or {}
    snow_state = snow.get("state")
    if snow_state in {"PRESENT", "ABSENT"}:
        downstream = {"status": "available", "state": snow_state, "detail": snow.get("evidence") or ""}
    else:
        downstream = {
            "status": "not_available",
            "state": snow_state or "UNKNOWN",
            "detail": _na(snow.get("evidence") or "Downstream evidence was not read for this record."),
        }
    origin = str(row.get("originator") or "")
    if origin != "Sunnova" or downstream["status"] != "available":
        gap = {
            "status": "not_available",
            "detail": "Not Available. A pipeline gap is not claimed without a validated downstream read. Missing telemetry is not an offline device.",
        }
    elif row.get("pipeline_gap"):
        gap = {
            "status": "available",
            "value": True,
            "detail": row.get("pipeline_gap_detail") or row.get("status_reason") or "Upstream is present and downstream is absent.",
        }
    else:
        gap = {
            "status": "available",
            "value": False,
            "detail": row.get("status_reason") or "No pipeline gap on the validated downstream read.",
        }
    measured = row.get("last_measurement_on")
    ingested = row.get("last_ingested_on")
    upstream = _stage_block(
        row.get("source_reported"),
        "Not Available. Upstream evidence was not read for this record.",
    )
    return {
        "system_information": {"status": "available", "reason": None, "fields": _system_fields(row)},
        "portfolio": {"status": "available", "reason": None, "fields": _portfolio_fields(row)},
        "financial": {"status": "available", "reason": None, "fields": _financial_fields(row)},
        "telemetry_pipeline": {
            "status": "available",
            "reporting_status": row.get("reporting_status"),
            "status_reason": row.get("status_reason"),
            "downstream": downstream,
            "pipeline_gap": gap,
        },
        "upstream_downstream": {
            "status": "available",
            "upstream": upstream,
            "downstream": downstream,
        },
        "mapping_status": _mapping_section(row),
        "historical_reporting": dict(_HISTORICAL),
        "last_measurement": {
            "status": "available" if measured else "not_available",
            "last_measurement_on": measured,
            "measurement_reason": None if measured else "Not Available. No measurement date was returned for this reporting period. Missing telemetry is not an offline device.",
            "last_ingested_on": ingested if ingested else None,
            "ingestion_status": "available" if ingested else "not_available",
            "ingestion_reason": None if ingested else "Not Available. An ingestion timestamp was not read for this record.",
        },
        "diagnostic_evidence": dict(_DIAGNOSTIC),
        "recovery_recommendation": dict(_RECOVERY),
        "data_sources": {"status": "available", "reason": None, "sources": _source_rows(row)},
    }


def _presentable(row: dict | None, data_mode: str) -> bool:
    if not row or is_synthetic_row(row):
        return False
    return (row.get("data_mode") or data_mode) == "live"


def section_payload(row: dict | None, *, data_mode: str, detail_message: str | None = None) -> dict:
    if row and row.get("population") == "commercial" and not _presentable(row, data_mode):
        return _unavailable(COMMERCIAL_BLOCKER)
    if not _presentable(row, data_mode):
        if row and is_synthetic_row(row):
            return _unavailable("Synthetic catalog identifiers are not live monitors.")
        if row and (row.get("data_mode") or data_mode) != "live":
            return _unavailable("This record is not a validated Snowflake row.")
        return _unavailable(detail_message or "No validated Snowflake row was returned for this identifier.")
    return _live_sections(row)


def public_system(row: dict) -> dict:
    """Copy a row for the wire without recovery prose or catalog notes."""
    cleaned = dict(row)
    for key in _RECOVERY_KEYS:
        cleaned.pop(key, None)
    cleaned["notes"] = []
    return cleaned


def attach_sections(payload: dict) -> dict:
    data_mode = payload.get("data_mode") or "mock"
    system = payload.get("system") if payload.get("found") else None
    if isinstance(system, dict):
        system = public_system(system)
        if not _presentable(system, data_mode):
            payload = {key: value for key, value in payload.items() if key != "system"}
            payload["found"] = False
            if system.get("population") == "commercial":
                payload["detail_message"] = COMMERCIAL_BLOCKER
            else:
                payload["detail_message"] = "Not Available. This identifier is not a live Snowflake monitor."
            system = None
        else:
            payload["system"] = system
    payload["sections"] = section_payload(system, data_mode=data_mode, detail_message=payload.get("detail_message"))
    payload["sections"]["recovery_recommendation"] = dict(_RECOVERY)
    payload["sections"]["historical_reporting"] = dict(_HISTORICAL)
    payload["sections"]["diagnostic_evidence"] = dict(_DIAGNOSTIC)
    return payload
