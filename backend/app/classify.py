"""Eligibility, reporting status, and per-system pipeline gaps.

Gaps are a walk of one system's stage flags. They are never
expected-minus-snowflake. Unknown and not-applicable stages are not zeros.
"""

from __future__ import annotations

from datetime import timedelta

from app.adapters import all_drafts
from app.models import AS_OF, ReportingStatus, StageState, SystemRecord, ProvisionalSettings

P = StageState.PRESENT
A = StageState.ABSENT
U = StageState.UNKNOWN
N = StageState.NOT_APPLICABLE

_DRAFTS: list[dict] | None = None


def drafts() -> list[dict]:
    global _DRAFTS
    if _DRAFTS is None:
        _DRAFTS = all_drafts()
    return _DRAFTS


def window_for(draft: dict, settings: ProvisionalSettings, window_days: int | None, use_book_windows: bool) -> int:
    if use_book_windows or window_days is None:
        if draft["population"] == "commercial":
            return settings.commercial_window_days
        return settings.originator_windows.get(draft.get("originator") or "", settings.default_window_days)
    return window_days


def eligibility(draft: dict, settings: ProvisionalSettings) -> tuple[bool, str | None]:
    if draft["force_not_applicable"]:
        return False, draft["not_applicable_reason"]
    if draft["record_kind"] == "unmapped_feed":
        return False, "Unmapped vendor feed has no SITE_ID. It is kept in the catalog and is not part of the site denominator."
    if draft["population"] == "commercial":
        status = draft.get("commercial_status")
        if status not in settings.commercial_statuses:
            return False, (
                f"DIM_SITE.STATUS placeholder {status!r} is outside the provisional included list "
                f"{list(settings.commercial_statuses)}. Those status values are not verified."
            )
        return True, None
    if draft.get("asset_status") != settings.required_asset_status:
        return False, (
            f"Asset status {draft.get('asset_status')!r} is not the provisional required value "
            f"{settings.required_asset_status!r}."
        )
    if settings.require_open_account and draft.get("account_status") != "Open":
        return False, "Account status is not Open. Whether Open is the expected population is unresolved."
    if draft.get("originator") == "PosiGen" and settings.require_posigen_placed_in_service and not draft["placed_in_service"]:
        return False, "The PosiGen monthly population requires a placed-in-service date. This exclusion is provisional."
    if (
        draft.get("originator") == "PosiGen"
        and settings.exclude_posigen_roof_prepaid
        and draft.get("product_type") in {"roof_rental", "prepaid_lease"}
    ):
        return False, "Daylight's roof-rental and prepaid exclusion is turned on. The monthly model does not apply it."
    if (
        draft.get("originator") == "SunPower"
        and settings.sunpower_owner_only
        and draft.get("asset_owner") != settings.sunpower_required_owner
    ):
        return False, "The SunPower asset-owner filter is turned on. It is the EDP rolling filter, not a confirmed fleet rule."
    return True, None


def find_pipeline_gap(draft: dict) -> tuple[bool, str | None]:
    """Disagreement between observed telemetry stages.

    OEM mapped and never reported is MISSING, not a gap. A gap is a later
    stage PRESENT after an earlier ABSENT, or PRESENT followed by ABSENT,
    skipping NOT_APPLICABLE and breaking the chain at UNKNOWN.
    """
    if draft["force_not_applicable"]:
        return False, None
    names = ("source_reported", "in_pdr_share", "in_snowflake_fact")
    states = [draft[name].state for name in names]
    if draft["oem_mapped"].state == A and any(state == P for state in states):
        return True, "OEM map is absent while a later telemetry stage is present."
    last_name = None
    last_state = None
    for name, state in zip(names, states):
        if state == N:
            continue
        if state == U:
            last_name = None
            last_state = None
            continue
        if last_state is not None and last_state != state:
            return True, f"{last_name} is {last_state.value} and {name} is {state.value}."
        last_name = name
        last_state = state
    return False, None


def reporting_status(draft: dict, fresh: bool) -> tuple[ReportingStatus, str]:
    if draft["force_not_applicable"]:
        return ReportingStatus.NOT_APPLICABLE, draft["not_applicable_reason"] or "Telemetry is not applicable."
    oem = draft["oem_mapped"].state
    if oem == A:
        return ReportingStatus.UNMAPPED, "No OEM, monitor, site key, or datasource map on this system."
    if oem == U:
        return ReportingStatus.UNKNOWN, "The OEM map is unknown."
    measured = draft["measurement_state"]
    if measured == U:
        return ReportingStatus.UNKNOWN, "The measurement store was not observable. That is not missing and not zero."
    if measured == N:
        return ReportingStatus.NOT_APPLICABLE, draft["measurement_evidence"] or "Measurement is not applicable."
    if measured == A:
        return ReportingStatus.MISSING, "No measurement row. Missing is not a zero reading."
    value = draft["measurement_value"]
    if value is None:
        return ReportingStatus.NULL_PRODUCTION, "A row is present and the energy value is null."
    if value == 0:
        return ReportingStatus.ZERO_PRODUCTION, "A row is present and the energy value is zero. Telemetry arrived."
    if value < 0:
        return ReportingStatus.UNKNOWN, "Negative energy is outside the provisional positive-kWh rule. It is not zero."
    if draft["last_measurement_on"] is None:
        return ReportingStatus.UNKNOWN, "Positive energy without a measurement date."
    if not fresh:
        return ReportingStatus.STALE, "Last measurement is outside the window. The ingestion timestamp is not the clock."
    return ReportingStatus.REPORTING, "Positive measurement inside the window."


def oem_display(draft: dict) -> str:
    if draft.get("oem_name"):
        return draft["oem_name"]
    if draft.get("originator") == "SunPower" and draft["oem_mapped"].state == P:
        return "Unspecified (no OEM on SP fact)"
    return "Unknown"


def classify_all(
    settings: ProvisionalSettings,
    window_days: int | None = 21,
    use_book_windows: bool = False,
) -> list[SystemRecord]:
    records: list[SystemRecord] = []
    for draft in drafts():
        expected, reason = eligibility(draft, settings)
        window = window_for(draft, settings, window_days, use_book_windows)
        measured_on = draft["last_measurement_on"]
        fresh = bool(measured_on and measured_on >= AS_OF - timedelta(days=window))
        status, status_reason = reporting_status(draft, fresh)
        gap, gap_detail = find_pipeline_gap(draft)
        chip = ReportingStatus.PIPELINE_GAP.value if gap else status.value
        population = draft["population"]
        records.append(SystemRecord(
            population=population,
            population_label="Residential accounts" if population == "residential" else "Commercial sites",
            originator=draft.get("originator"),
            system_id=draft["system_id"],
            record_kind=draft["record_kind"],
            financial_account_id=draft.get("financial_account_id"),
            sfdc_financial_account_id=draft.get("sfdc_financial_account_id"),
            contract_number=draft.get("contract_number"),
            asset_id=draft.get("asset_id"),
            account_name=draft.get("account_name"),
            site_id=draft.get("site_id"),
            site_key=draft.get("site_key"),
            pid=draft.get("pid"),
            oem_id=draft.get("oem_id"),
            meter_serial=draft.get("meter_serial"),
            data_source_id=draft.get("data_source_id"),
            legacy_system_id=draft.get("legacy_system_id"),
            ssm_id=draft.get("ssm_id"),
            vendor_site_id=draft.get("vendor_site_id"),
            oem_name=draft.get("oem_name"),
            oem_display=oem_display(draft),
            oem_verified=bool(draft.get("oem_verified")),
            finance_type=draft.get("finance_type"),
            finance_type_verified=bool(draft.get("finance_type_verified")),
            fund=draft.get("fund"),
            fund_verified=bool(draft.get("fund_verified")),
            asset_status=draft.get("asset_status"),
            account_status=draft.get("account_status"),
            commercial_status=draft.get("commercial_status"),
            commercial_status_verified=bool(draft.get("commercial_status_verified")),
            asset_owner=draft.get("asset_owner"),
            product_type=draft.get("product_type"),
            current_owner=draft.get("current_owner"),
            design_manufacturer=draft.get("design_manufacturer"),
            expected=expected,
            expected_reason=reason,
            reporting_status=status,
            status_reason=status_reason,
            pipeline_gap=gap,
            pipeline_gap_detail=gap_detail,
            measurement_state=draft["measurement_state"],
            measurement_value=draft["measurement_value"],
            measurement_evidence=draft["measurement_evidence"],
            last_measurement_on=measured_on,
            last_ingested_on=draft["last_ingested_on"],
            decoy_as_of_date=draft["decoy_as_of_date"],
            window_days=window,
            estimate_only=bool(draft.get("estimate_only")),
            oem_mapped=draft["oem_mapped"],
            source_reported=draft["source_reported"],
            in_pdr_share=draft["in_pdr_share"],
            in_snowflake_fact=draft["in_snowflake_fact"],
            spear_configured=draft["spear_configured"],
            spear_simulating=draft["spear_simulating"],
            billing_r=draft["billing_r"],
            extra_stages=[
                {"name": name, "state": obs.state.value, "evidence": obs.evidence}
                for name, obs in draft.get("extra_stages") or ()
            ],
            notes=list(draft.get("notes") or ()),
            chip_status=chip,
        ))
    return records
