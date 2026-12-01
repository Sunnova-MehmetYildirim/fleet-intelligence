"""Domain tests for the mock snapshot. These do not touch Snowflake."""

from datetime import date

import pytest

from app.catalog import COLLISION_ASSET_ALIAS, COLLISION_CONTRACT, COLLISION_SFDC_ID, DECOY_DAILY_FACT_ROWS, SPEAR_CONFIG_LEASES
from app.classify import classify_all
from app.metrics import apply_filters, population_kpis, subtraction_trap, to_csv
from app.models import FilterQuery, ProvisionalSettings, ReportingStatus, StageState

P = StageState.PRESENT
A = StageState.ABSENT
U = StageState.UNKNOWN
N = StageState.NOT_APPLICABLE


def _rows(window=21, book=False, settings=None):
    return classify_all(settings or ProvisionalSettings(), window, book)


def _by_id(rows):
    return {row.system_id: row for row in rows}


def test_kpis_reconcile_and_populations_stay_split():
    rows = _rows()
    residential = [row for row in rows if row.expected and row.population == "residential"]
    commercial = [row for row in rows if row.expected and row.population == "commercial"]
    assert residential and commercial
    res_k = population_kpis(residential, "residential")
    com_k = population_kpis(commercial, "commercial")
    assert res_k["expected"] == len(residential)
    assert com_k["expected"] == len(commercial)
    assert res_k["input_present"] == sum(1 for row in residential if row.source_reported.state == P)
    assert res_k["snowflake_present"] == sum(1 for row in residential if row.in_snowflake_fact.state == P)
    assert res_k["reporting"] == sum(1 for row in residential if row.reporting_status == ReportingStatus.REPORTING)
    assert res_k["reporting_rate"] == res_k["reporting"] / res_k["expected"]
    assert res_k["pipeline_gaps"] == sum(1 for row in residential if row.pipeline_gap)
    assert res_k["unmapped"] == sum(1 for row in residential if row.reporting_status == ReportingStatus.UNMAPPED)
    assert "combined_expected" not in res_k
    assert res_k["expected"] != res_k["expected"] + com_k["expected"]
    trap = subtraction_trap(residential, "residential")
    assert trap["stage_walk_gaps"] != trap["expected_minus_snowflake_present"]
    assert trap["used"] == "stage_walk_gaps"


def test_duplicate_serials_posigen_pid_and_goodleap_copies():
    rows = _by_id(_rows())
    enphase = rows["SYS-SN-017"]
    solaredge = rows["SYS-SN-018"]
    assert enphase.meter_serial == solaredge.meter_serial == "SHARED-1"
    assert enphase.data_source_id != solaredge.data_source_id
    assert enphase.measurement_value == 10.0
    assert solaredge.measurement_value == 0.0
    assert enphase.reporting_status == ReportingStatus.REPORTING
    assert solaredge.reporting_status == ReportingStatus.ZERO_PRODUCTION

    latest = rows["SYS-PG-001"]
    older = rows["SYS-PG-009"]
    assert latest.oem_id == older.oem_id == "OEM-1"
    assert latest.measurement_value == 7.0
    assert older.measurement_value is None
    assert older.reporting_status == ReportingStatus.UNMAPPED
    assert latest.measurement_value + (older.measurement_value or 0) == 7.0

    goodleap = rows["SYS-GL-001"]
    assert goodleap.measurement_value == 15.0
    assert goodleap.in_snowflake_fact.state == P


def test_one_financial_account_keeps_many_systems():
    rows = [row for row in _rows() if row.expected]
    sn = [row for row in rows if row.financial_account_id == "FA-SN-001"]
    assert {row.system_id for row in sn} == {"SYS-SN-001", "SYS-SN-002", "SYS-SN-003"}
    assert {row.reporting_status for row in sn} == {
        ReportingStatus.REPORTING,
        ReportingStatus.MISSING,
        ReportingStatus.UNMAPPED,
    }
    sp = [row for row in rows if row.financial_account_id == "FA-SP-007"]
    assert {row.system_id for row in sp} == {"SYS-SP-007", "SYS-SP-008"}
    gl = [row for row in rows if row.financial_account_id == "FA-GL-001"]
    assert {row.system_id for row in gl} == {"SYS-GL-001", "SYS-GL-002"}
    assert len({row.site_id for row in gl}) == 2


def test_originator_id_collisions_do_not_merge():
    rows = _by_id(_rows(settings=ProvisionalSettings()))
    collided = [row for row in rows.values() if row.contract_number == COLLISION_CONTRACT and row.expected]
    assert {row.originator for row in collided} == {"SunPower", "GoodLeap", "PosiGen"}
    assert len(collided) == 3
    by_origin = {row.originator: row for row in collided}
    assert by_origin["SunPower"].spear_configured.state == P
    assert by_origin["GoodLeap"].spear_configured.state == N
    assert by_origin["PosiGen"].spear_configured.state == N
    assert COLLISION_CONTRACT in SPEAR_CONFIG_LEASES

    alias_hits = [
        row for row in rows.values()
        if row.account_name == COLLISION_ASSET_ALIAS or row.site_id == COLLISION_ASSET_ALIAS
    ]
    assert {row.system_id for row in alias_hits} == {"SYS-SN-001", "SYS-SN-002", "SYS-SN-003", "SYS-GL-010"}
    assert DECOY_DAILY_FACT_ROWS[0]["actual_energy_kwh"] == 999
    assert all(row.measurement_value != 999 for row in rows.values())

    commercial = rows["SITE-C-015"]
    sunnova = rows["SYS-SN-001"]
    assert commercial.ssm_id == sunnova.sfdc_financial_account_id == COLLISION_SFDC_ID
    assert commercial.population != sunnova.population
    assert commercial.system_id != sunnova.system_id


def test_daily_fact_is_not_the_posigen_path():
    row = _by_id(_rows())["SYS-PG-001"]
    daily = next(stage for stage in row.extra_stages if stage["name"] == "daily_telemetry_fact")
    assert daily["state"] == N.value
    assert row.in_pdr_share.state == P
    assert "OEM_ID" in row.source_reported.evidence
    assert row.in_snowflake_fact.state == P
    assert "FACT_ASSET_PRODUCTION_MONTHLY" in row.in_snowflake_fact.evidence


def test_zero_is_not_missing():
    rows = _by_id(_rows())
    zero = rows["SYS-SN-005"]
    missing = rows["SYS-SN-002"]
    assert zero.reporting_status == ReportingStatus.ZERO_PRODUCTION
    assert zero.measurement_value == 0
    assert zero.source_reported.state == P
    assert zero.measurement_state == P
    assert missing.reporting_status == ReportingStatus.MISSING
    assert missing.measurement_value is None
    assert missing.source_reported.state == A
    assert missing.pipeline_gap is False
    residential = [row for row in rows.values() if row.expected and row.population == "residential"]
    kpis = population_kpis(residential, "residential")
    assert zero.system_id in {row.system_id for row in residential if row.source_reported.state == P}
    assert missing.source_reported.state != P
    assert kpis["input_present"] == sum(1 for row in residential if row.source_reported.state == P)


def test_null_measurement_is_its_own_status():
    rows = _by_id(_rows())
    for system_id in ("SYS-SN-006", "SYS-SP-003", "SYS-GL-002", "SITE-C-003"):
        row = rows[system_id]
        assert row.reporting_status == ReportingStatus.NULL_PRODUCTION, system_id
        assert row.measurement_value is None
        assert row.measurement_state == P
        assert row.reporting_status not in {ReportingStatus.MISSING, ReportingStatus.ZERO_PRODUCTION}


def test_unknown_and_not_applicable_are_not_zero():
    rows = _by_id(_rows())
    unknown_share = rows["SYS-SN-010"]
    assert unknown_share.source_reported.state == U
    assert unknown_share.in_pdr_share.state == U
    assert unknown_share.in_snowflake_fact.state == P
    assert unknown_share.pipeline_gap is False
    assert unknown_share.reporting_status == ReportingStatus.UNKNOWN

    sunpower = rows["SYS-SP-001"]
    assert sunpower.source_reported.state == U
    assert sunpower.source_reported.state != A
    assert sunpower.in_pdr_share.state == N
    assert sunpower.reporting_status == ReportingStatus.REPORTING
    assert sunpower.pipeline_gap is False

    negative = rows["SYS-SN-016"]
    assert negative.measurement_value < 0
    assert negative.reporting_status == ReportingStatus.UNKNOWN
    assert negative.reporting_status != ReportingStatus.ZERO_PRODUCTION

    pvs = rows["SITE-C-009"]
    solcast = rows["SITE-C-008"]
    assert pvs.expected is False and pvs.reporting_status == ReportingStatus.NOT_APPLICABLE
    assert solcast.expected is False and solcast.reporting_status == ReportingStatus.NOT_APPLICABLE
    assert pvs.pipeline_gap is False

    goodleap_spear = rows["SYS-GL-011"]
    assert goodleap_spear.spear_configured.state == N
    posigen_daily = next(stage for stage in rows["SYS-PG-004"].extra_stages if stage["name"] == "daily_telemetry_fact")
    assert posigen_daily["state"] == N.value

    residential = [row for row in rows.values() if row.expected and row.population == "residential"]
    kpis = population_kpis(residential, "residential")
    assert kpis["input_unknown"] == sum(1 for row in residential if row.source_reported.state == U)
    assert kpis["input_present"] + kpis["input_unknown"] + kpis["input_absent"] + kpis["input_not_applicable"] == kpis["expected"]


def test_as_of_date_decoy_is_not_last_production():
    row = _by_id(_rows())["SYS-SN-007"]
    assert row.last_measurement_on == date(2026, 10, 1)
    assert row.decoy_as_of_date == date(2026, 11, 26)
    assert row.last_ingested_on == date(2026, 11, 26)
    assert row.reporting_status == ReportingStatus.STALE
    fresh = _by_id(_rows(window=90))["SYS-SN-007"]
    assert fresh.reporting_status == ReportingStatus.REPORTING


def test_clocks_stay_separate_for_commercial_reload():
    row = _by_id(_rows())["SITE-C-004"]
    assert row.last_measurement_on == date(2026, 10, 15)
    assert row.last_ingested_on == date(2026, 11, 27)
    assert row.reporting_status == ReportingStatus.STALE


def test_filters_search_sort_and_pagination():
    rows = _rows()
    lease = apply_filters(rows, FilterQuery(population="residential", finance_type="Lease"))
    upper = apply_filters(rows, FilterQuery(population="residential", finance_type="LEASE"))
    assert any(row.system_id == "SYS-SN-001" for row in lease)
    assert all(row.finance_type == "Lease" for row in lease)
    assert any(row.system_id == "SYS-SP-009" for row in lease)
    assert all(row.system_id != "SYS-SP-001" for row in lease)
    assert any(row.system_id == "SYS-SP-001" for row in upper)
    assert all(row.system_id != "SYS-SN-001" for row in upper)

    found = apply_filters(rows, FilterQuery(population="all", q=COLLISION_CONTRACT))
    assert {row.originator for row in found} == {"SunPower", "GoodLeap", "PosiGen"}

    account = apply_filters(rows, FilterQuery(population="all", financial_account="FA-SN-001"))
    assert {row.system_id for row in account} == {"SYS-SN-001", "SYS-SN-002", "SYS-SN-003"}
    assert all(row.population == "residential" for row in account)

    zeros = apply_filters(rows, FilterQuery(population="all", reporting_status="ZERO_PRODUCTION"))
    assert zeros
    assert all(row.reporting_status == ReportingStatus.ZERO_PRODUCTION for row in zeros)

    page = apply_filters(rows, FilterQuery(population="residential", page_size=2))
    assert len(page) > 2
    ordered = sorted(page, key=lambda row: row.system_id)
    assert [row.system_id for row in ordered[:2]] == sorted(row.system_id for row in page)[:2]

    closed = _rows(settings=ProvisionalSettings(require_open_account=True))
    assert _by_id(closed)["SYS-SN-012"].expected is False
    assert _by_id(rows)["SYS-SN-012"].expected is True

    book = _by_id(_rows(book=True))
    default = _by_id(rows)
    assert default["SITE-C-019"].reporting_status == ReportingStatus.REPORTING
    assert book["SITE-C-019"].reporting_status == ReportingStatus.STALE


def test_csv_export_labels_mock_and_keeps_populations_apart():
    rows = _rows()
    residential = apply_filters(rows, FilterQuery(population="residential"))
    text = to_csv(residential)
    assert text.splitlines()[0].startswith("data_mode,")
    assert "SYS-SN-001" in text
    assert "SITE-C-001" not in text
    assert "mock" in text
    commercial = to_csv(apply_filters(rows, FilterQuery(population="commercial")))
    assert "SITE-C-001" in commercial
    assert "SYS-SN-001" not in commercial


def test_spear_gap_is_not_a_telemetry_gap():
    row = _by_id(_rows())["SYS-SN-014"]
    assert row.reporting_status == ReportingStatus.REPORTING
    assert row.spear_configured.state == P
    assert row.spear_simulating.state == A
    assert row.pipeline_gap is False


def test_pipeline_examples():
    rows = _by_id(_rows())
    assert rows["SYS-SN-004"].pipeline_gap is True
    assert rows["SYS-SN-004"].reporting_status == ReportingStatus.REPORTING
    assert rows["SYS-SN-009"].pipeline_gap is True
    assert rows["SYS-SN-009"].reporting_status == ReportingStatus.MISSING
    assert rows["SYS-GL-003"].pipeline_gap is True
    assert rows["SYS-PG-003"].pipeline_gap is True
    assert rows["SYS-PG-005"].pipeline_gap is True
    assert rows["SITE-C-007"].pipeline_gap is True
    assert rows["SITE-C-005"].pipeline_gap is False
    assert rows["SITE-C-005"].source_reported.state == U
    assert rows["SITE-C-010"].pipeline_gap is False
    assert rows["SYS-SP-006"].pipeline_gap is True
    assert rows["SYS-SP-006"].reporting_status == ReportingStatus.UNMAPPED
    assert rows["FEED-C-016"].expected is False
