"""Extra deterministic systems appended to the hand-built catalog.

Each row is another input to the existing adapters. Reporting status, pipeline
gaps, and KPI percents are still computed. Nothing here is hardcoded onto a chart.
"""

from __future__ import annotations

NOTE = "Synthetic expansion row. KPIs are computed from these rows."

OEMS = [
    "Enphase",
    "SolarEdge",
    "Tesla",
    "Generac",
    "Locus",
    "Itron",
    "Solar-Log",
    "Tesla RGM",
    "Enphase SunStreet",
    "SolarEdge SunStreet",
]
OEM_SOURCE = {
    "Enphase": 1,
    "SolarEdge": 6,
    "Tesla": 11,
    "Generac": 10,
    "Locus": 2,
    "Itron": 5,
    "Solar-Log": 3,
    "Tesla RGM": 15,
    "Enphase SunStreet": 13,
    "SolarEdge SunStreet": 12,
}
ARCHETYPES = (
    "reporting",
    "gap_drop",
    "stale",
    "missing",
    "zero",
    "null",
    "unmapped",
    "gap_downstream",
)
FRESH = "2026-11-20"
STALE = "2026-09-15"
COUNT = 24


def expand_catalog(
    *,
    sunnova_systems,
    sunnova_daily,
    sunnova_billing,
    sunnova_rolling,
    sunpower_systems,
    sunpower_facts,
    goodleap_systems,
    goodleap_files,
    goodleap_snowflake,
    posigen_systems,
    posigen_crosswalk,
    posigen_meters,
    posigen_daily,
    posigen_monthly,
    commercial_sites,
    commercial_intervals,
    commercial_ingest,
    spear_leases,
    spear_not_simulating,
) -> None:
    _sunnova(sunnova_systems, sunnova_daily, sunnova_billing, sunnova_rolling, spear_leases, spear_not_simulating)
    _sunpower(sunpower_systems, sunpower_facts, spear_leases, spear_not_simulating)
    _goodleap(goodleap_systems, goodleap_files, goodleap_snowflake)
    _posigen(posigen_systems, posigen_crosswalk, posigen_meters, posigen_daily, posigen_monthly)
    _commercial(commercial_sites, commercial_intervals, commercial_ingest)


def _cycle(items, index):
    return items[index % len(items)]


def _sunnova(systems, daily, billing, rolling, spear_leases, not_simulating) -> None:
    funds = ["TEP 9-A", "TEP 9-B", "SAP V", "TEP 9-C"]
    finance = ["Lease", "PPA", "Loan", "Prepaid", "Cash"]
    for i in range(COUNT):
        n = i + 1
        kind = ARCHETYPES[i % len(ARCHETYPES)]
        sid = f"SYS-SN-X{n:03d}"
        contract = f"SN-X{n:04d}"
        asset = f"AST-SN-X{n:03d}"
        oem = None if kind == "unmapped" else _cycle(OEMS, i)
        serial = None if oem is None else f"M-SN-X{n:03d}"
        source = OEM_SOURCE.get(oem) if oem else None
        measured = STALE if kind == "stale" else FRESH
        value = 0.0 if kind == "zero" else round(4 + (n % 7) + 0.5, 1)
        systems.append(dict(
            system_id=sid,
            financial_account_id=f"FA-SN-X{n:03d}",
            sfdc_financial_account_id=f"001MOCKSNX{n:05d}",
            contract_number=contract,
            asset_id=asset,
            account_name=f"FA-NAME-SN-X{n:03d}",
            finance_type=_cycle(finance, i),
            finance_type_verified=_cycle(finance, i) == "Lease",
            fund=_cycle(funds, i),
            fund_verified=False,
            asset_status="In Service",
            account_status="Open",
            oem_name=oem,
            oem_verified=False,
            data_source_id=source,
            meter_serial=serial,
            legacy_system_id=f"SFID-SN-X{n:03d}",
            asset_owner="Synthetic Owner Expansion",
            notes=(NOTE,),
        ))
        if kind in {"reporting", "gap_drop", "stale", "zero"}:
            daily.append({
                "data_source_id": source,
                "meter_serial": serial,
                "production_date": measured,
                "value": value,
                "updated": measured,
            })
        if kind == "null":
            billing.append({
                "legacy_system_id": f"SFID-SN-X{n:03d}",
                "production_date": measured,
                "charge_type": "R",
                "value": None,
                "updated": measured,
            })
        if kind in {"reporting", "stale", "zero", "null", "gap_downstream"}:
            rolling.append({"asset_id": asset, "present": True, "decoy_as_of_date": "2026-11-26"})
        if kind != "unmapped":
            spear_leases[contract] = f"SPEAR-SK-{contract}"
            if kind == "stale":
                not_simulating.add(contract)


def _sunpower(systems, facts, spear_leases, not_simulating) -> None:
    funds = ["TEP 9-C", "SAP V", "TEP 9-D"]
    finance = ["LEASE", "PPA", "LOAN", "Prepaid"]
    names = ["Enphase", "SolarEdge", "Tesla", "Generac", "Locus", "Itron"]
    for i in range(COUNT):
        n = i + 1
        kind = ARCHETYPES[i % len(ARCHETYPES)]
        sid = f"SYS-SP-X{n:03d}"
        contract = f"SP-X{n:04d}"
        mapped = kind not in {"unmapped", "gap_downstream"}
        site_key = f"SK-SP-X{n:03d}" if mapped else None
        oem = _cycle(names, i) if mapped else None
        systems.append(dict(
            system_id=sid,
            financial_account_id=f"FA-SP-X{n:03d}",
            sfdc_financial_account_id=f"001MOCKSPX{n:05d}",
            contract_number=contract,
            asset_id=f"AST-SP-X{n:03d}",
            account_name=f"FA-NAME-SP-X{n:03d}",
            finance_type=_cycle(finance, i),
            finance_type_verified=_cycle(finance, i) == "LEASE",
            fund=_cycle(funds, i),
            fund_verified=False,
            asset_status="In Service",
            account_status="Open",
            site_key=site_key,
            asset_owner="SunStrong Capital Holdings, LLC",
            oem_name=oem,
            oem_verified=False,
            notes=(NOTE + " SunPower OEM name is a synthetic label. The fact has no OEM column.",),
        ))
        if kind in {"reporting", "stale", "zero", "null", "gap_downstream"}:
            kwh = None if kind == "null" else (0.0 if kind == "zero" else round(6 + (n % 5) + 0.25, 2))
            day = STALE if kind == "stale" else FRESH
            facts.append({
                "system_id": sid,
                "site_key": site_key,
                "production_date": day,
                "kwh": kwh,
                "ingested": day,
                "orphan": kind == "gap_downstream",
            })
        if mapped:
            spear_leases[contract] = f"SPEAR-SK-{contract}"
            if kind == "stale":
                not_simulating.add(contract)


def _goodleap(systems, files, snowflake) -> None:
    funds = ["TEP 9-D", "TEP 9-E", "TEP 8-G"]
    finance = ["Lease", "PPA", "Loan", "Prepaid"]
    names = ["Enphase", "Tesla", "SolarEdge", "Generac", "Locus", "Solar-Log"]
    for i in range(COUNT):
        n = i + 1
        kind = ARCHETYPES[i % len(ARCHETYPES)]
        site = f"GL-SITE-X{n:03d}"
        oem = None if kind == "unmapped" else _cycle(names, i)
        day = STALE if kind == "stale" else FRESH
        kwh = None if kind == "null" else (0.0 if kind == "zero" else round(5 + (n % 6), 1))
        systems.append(dict(
            system_id=f"SYS-GL-X{n:03d}",
            financial_account_id=f"FA-GL-X{n:03d}",
            sfdc_financial_account_id=f"001MOCKGLX{n:05d}",
            contract_number=f"GL-X{n:04d}",
            asset_id=f"AST-GL-X{n:03d}",
            site_id=site,
            finance_type=_cycle(finance, i),
            finance_type_verified=False,
            fund=_cycle(funds, i),
            fund_verified=False,
            asset_status="In Service",
            account_status="Open",
            design_manufacturer=oem,
            current_owner="Napoleon Solar Owner",
            asset_owner="Synthetic GL Owner",
            notes=(NOTE,),
        ))
        if kind in {"reporting", "gap_drop", "stale", "zero", "null"}:
            files.append({
                "site_id": site,
                "production_date": day,
                "kwh": kwh,
                "ingested": day,
                "manufacturer": oem,
            })
        if kind in {"reporting", "stale", "zero", "null", "gap_downstream"}:
            snowflake.append({"site_id": site, "production_date": day, "kwh": kwh})


def _posigen(systems, crosswalk, meters, daily, monthly) -> None:
    funds = ["TEP 9-F", "SAP V", "TEP 8-I"]
    finance = ["Lease", "PPA", "Loan", "Prepaid"]
    names = ["Tesla", "Enphase", "SolarEdge", "Generac", "Locus", "Itron"]
    sources = [11, 1, 6, 10, 2, 5]
    for i in range(COUNT):
        n = i + 1
        kind = ARCHETYPES[i % len(ARCHETYPES)]
        pid = f"PG-PID-X{n:03d}"
        oem_id = None if kind == "unmapped" else f"OEM-X{n:03d}"
        manufacturer = None if oem_id is None else _cycle(names, i)
        systems.append(dict(
            system_id=f"SYS-PG-X{n:03d}",
            financial_account_id=f"FA-PG-X{n:03d}",
            sfdc_financial_account_id=f"001MOCKPGX{n:05d}",
            contract_number=f"PG-X{n:04d}",
            asset_id=f"AST-PG-X{n:03d}",
            pid=pid,
            oem_id=oem_id,
            finance_type=_cycle(finance, i),
            finance_type_verified=False,
            fund=_cycle(funds, i),
            fund_verified=False,
            asset_status="In Service",
            account_status="Open",
            placed_in_service=True,
            product_type="standard",
            asset_owner="Synthetic PG Owner",
            notes=(NOTE,),
        ))
        if oem_id is None:
            continue
        crosswalk.append({"oem_id": oem_id, "pid": pid, "manufacturer": manufacturer, "is_latest": True})
        meters[oem_id] = {"data_source_id": _cycle(sources, i), "meter_serial": f"M-PG-X{n:03d}"}
        if kind in {"reporting", "gap_drop", "stale", "zero", "null"}:
            meter = meters[oem_id]
            daily.append({
                "data_source_id": meter["data_source_id"],
                "meter_serial": meter["meter_serial"],
                "production_date": STALE if kind == "stale" else FRESH,
                "value": None if kind == "null" else (0.0 if kind == "zero" else round(3 + (n % 4) + 0.25, 2)),
                "updated": FRESH,
            })
        if kind in {"reporting", "stale", "zero", "null", "gap_downstream"}:
            monthly.add(pid)


def _commercial(sites, intervals, ingest) -> None:
    funds = ["SYNTHETIC-COMM-NORTH", "SYNTHETIC-COMM-SOUTH", "SYNTHETIC-COMM-WEST"]
    finance = ["PPA", "Lease", "Host", "Prepaid"]
    sources = ["AlsoEnergy", "Enphase", "SMA", "Aderis", "Power Factors", "Blend", "PVCA", "SynaptiQ", "Locus", "Solar-Log"]
    for i in range(COUNT):
        n = i + 1
        kind = ARCHETYPES[i % len(ARCHETYPES)]
        site = f"SITE-C-X{n:03d}"
        datasource = None if kind == "unmapped" else _cycle(sources, i)
        sites.append(dict(
            system_id=site,
            site_id=site,
            datasource=datasource,
            oem_verified=False,
            fund=_cycle(funds, i),
            fund_verified=False,
            finance_type=_cycle(finance, i),
            finance_type_verified=False,
            commercial_status="Active",
            owner="Synthetic Site Owner",
            ssm_id=f"SSM-C-X{n:03d}",
            notes=(NOTE + " Commercial finance type is a synthetic label, not a residential account.",),
        ))
        if kind in {"reporting", "stale", "zero", "null"}:
            intervals.append({
                "site_id": site,
                "timestamp": STALE if kind == "stale" else FRESH,
                "value": None if kind == "null" else (0.0 if kind == "zero" else round(20 + n, 1)),
                "inserted": FRESH,
            })
        if kind in {"reporting", "gap_drop", "stale", "zero", "null", "gap_downstream"}:
            ingest[site] = "SUCCESS"
        elif kind == "missing":
            ingest[site] = "NO_DATA"
