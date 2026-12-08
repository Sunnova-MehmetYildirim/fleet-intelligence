"""App snapshot contract.

These fields are the Fleet Intelligence v0.1 model. They are not Snowflake
columns. Source object names cited on each stage come from the IN-119
discovery notes and are named there, not re-checked against a live catalog.
"""

from __future__ import annotations

from datetime import date, datetime
from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field


class StageState(str, Enum):
    PRESENT = "PRESENT"
    ABSENT = "ABSENT"
    UNKNOWN = "UNKNOWN"
    NOT_APPLICABLE = "NOT_APPLICABLE"


class ReportingStatus(str, Enum):
    REPORTING = "REPORTING"
    STALE = "STALE"
    MISSING = "MISSING"
    ZERO_PRODUCTION = "ZERO_PRODUCTION"
    NULL_PRODUCTION = "NULL_PRODUCTION"
    UNMAPPED = "UNMAPPED"
    PIPELINE_GAP = "PIPELINE_GAP"
    UNKNOWN = "UNKNOWN"
    NOT_APPLICABLE = "NOT_APPLICABLE"


class StageObs(BaseModel):
    state: StageState
    evidence: str


class SystemRecord(BaseModel):
    data_mode: Literal["mock"] = "mock"
    population: Literal["residential", "commercial"]
    population_label: str
    originator: str | None = None
    system_id: str
    record_kind: str
    financial_account_id: str | None = None
    sfdc_financial_account_id: str | None = None
    contract_number: str | None = None
    asset_id: str | None = None
    account_name: str | None = None
    site_id: str | None = None
    site_key: str | None = None
    pid: str | None = None
    oem_id: str | None = None
    meter_serial: str | None = None
    data_source_id: int | None = None
    legacy_system_id: str | None = None
    ssm_id: str | None = None
    vendor_site_id: str | None = None
    oem_name: str | None = None
    oem_display: str
    oem_verified: bool = False
    finance_type: str | None = None
    finance_type_verified: bool = False
    fund: str | None = None
    fund_verified: bool = False
    asset_status: str | None = None
    account_status: str | None = None
    commercial_status: str | None = None
    commercial_status_verified: bool = False
    asset_owner: str | None = None
    product_type: str | None = None
    current_owner: str | None = None
    design_manufacturer: str | None = None
    expected: bool
    expected_reason: str | None = None
    reporting_status: ReportingStatus
    status_reason: str
    pipeline_gap: bool
    pipeline_gap_detail: str | None = None
    measurement_state: StageState
    measurement_value: float | None = None
    measurement_evidence: str
    last_measurement_on: date | None = None
    last_ingested_on: date | None = None
    decoy_as_of_date: date | None = None
    window_days: int
    estimate_only: bool = False
    oem_mapped: StageObs
    source_reported: StageObs
    in_pdr_share: StageObs
    in_snowflake_fact: StageObs
    spear_configured: StageObs
    spear_simulating: StageObs
    billing_r: StageObs
    extra_stages: list[dict] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)
    chip_status: str


class ProvisionalSettings(BaseModel):
    """Thresholds and eligibility are provisional. See assumptions doc."""

    required_asset_status: str = "In Service"
    require_open_account: bool = False
    require_posigen_placed_in_service: bool = True
    exclude_posigen_roof_prepaid: bool = False
    sunpower_owner_only: bool = False
    sunpower_required_owner: str = "SunStrong Capital Holdings, LLC"
    commercial_statuses: list[str] = Field(default_factory=lambda: ["Active"])
    originator_windows: dict[str, int] = Field(
        default_factory=lambda: {
            "Sunnova": 21,
            "SunPower": 90,
            "GoodLeap": 90,
            "PosiGen": 90,
        }
    )
    commercial_window_days: int = 2
    default_window_days: int = 21
    provisional: bool = True


class FilterQuery(BaseModel):
    population: Literal["residential", "commercial", "all"] = "all"
    originator: str | None = None
    oem: str | None = None
    financial_account: str | None = None
    finance_type: str | None = None
    fund: str | None = None
    window_days: int | None = 21
    use_book_windows: bool = False
    window_start: date | None = None
    window_end: date | None = None
    reporting_status: str | None = None
    mapping_status: str | None = None
    fleet_type: str | None = None
    recovery_type: str | None = None
    state: str | None = None
    postal_code: str | None = None
    data_availability: str | None = None
    last_reported: str | None = None
    q: str | None = None
    include_excluded: bool = False
    pipeline_gap_only: bool = False
    exceptions_only: bool = False
    page: int = 1
    page_size: int = 10
    sort: str = "system_id"
    sort_dir: Literal["asc", "desc"] = "asc"


AS_OF = date(2026, 11, 27)
SNAPSHOT_AT = datetime.fromisoformat("2026-11-27T16:00:00-06:00")
DATA_MODE = "mock"
