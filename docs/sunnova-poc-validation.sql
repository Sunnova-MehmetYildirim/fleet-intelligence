-- SUNNOVA PROOF OF CONCEPT — READ ONLY
-- Prepared 2026-11-30. Fleet Intelligence does not load or run this file.
-- It is not under backend/app/sql.
--
-- EXECUTED 2026-11-30 on account RYB99197 (sunstrong-sunstrongwest),
-- role SUNPOWER_ANALYST, warehouse SUNPOWER_HUMAN_USAGE. SSO. No writes.
-- Sunnova-only filter originator_formula_c = 'Sunnova' was added after the
-- unfiltered join also returned 6,571 PosiGen monitors.
-- Window PRODUCTION_DATE 2026-11-22 through 2026-11-28.
-- Result on that denominator:
--   configured_dataloggers       449,180
--   upstream_recent              260,347
--   downstream_in_snowflake      260,778
--   upstream_communication_rate  0.579605
--   downstream_reporting_rate    0.580565
--   upstream_only                77
--   downstream_only              508
--   serials on more than one data source  242
-- DIM_FINANCIAL_ACCOUNT is not granted to SUNPOWER_ANALYST.
-- Finance type below is FINANCEABLE_ASSET_TYPE_C on the Salesforce view.
--
-- Do not CREATE, INSERT, UPDATE, DELETE, MERGE, CALL, or change a warehouse.
-- SUNPOWER_ANALYST cannot see the ELT warehouse. The run above used
-- SUNPOWER_HUMAN_USAGE because the date filter pruned the share to about
-- 13.7 GB and finished in a few seconds. Do not drop that date filter.
--
-- Role needs SELECT on:
--   SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE
--   SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_PDR
--   SUNPOWER_DATAWAREHOUSE.DATAMART_COMMON
--   SUNPOWER_DATAWAREHOUSE.RAW_SSM_MDM
--   PRD_RPT.PDR
-- Documented app roles (DAYLIGHT_APP / DATA_APP_READONLY) were not shown a PRD_RPT grant.
-- dbt's prod role ELT_WH is the role that already reads the share. Live grants were not queried.
--
-- Denominator (working assumption, not a column named datalogger):
--   one installed Salesforce monitor with a serial, under an In Service parent asset,
--   joined to a financial account on FIN_SERV_SOURCE_SYSTEM_ID_C = DM_SUNNOVA_SF_ID_C.
--   This is the monitor list inside core_pdr_solar_performance_daily_rolling.sql,
--   without that model's QUALIFY that collapses null serials.
--
-- "Recent" (assumption, same seven dates as the model's *_7DAY columns):
--   PRODUCTION_DATE from CURRENT_DATE() - 8 through CURRENT_DATE() - 2.
--
-- Upstream  = INTERVAL_COUNT > 0 on PRD_RPT.PDR.PRODUCTION_DAILY_SYS in that window.
--             That share is already Snowflake. A device heartbeat before the share
--             (OEM API, PDR Postgres, DynamoDB pdr-oem-system-ledger-*) is not in these objects.
-- Downstream = parent system has ACTUAL_INTERVALS_7DAY > 0 on
--             PUBLIC_SSM_PDR.CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING.
--             That column is one number per system, copied onto every monitor.
-- Both rates divide by the same configured-monitor count.
--
-- If a statement fails on _FIVETRAN_DELETED, drop only that predicate and rerun.
-- The column is used on other PDR share tables in dbt. It is not in the Postgres DDL
-- for data_source_site_meter. Do not widen the date filter to compensate.

-- ---------------------------------------------------------------------------
-- 0. Object and column gate. Cheap. Run this before any fact or share scan.
--    A missing row means stop. Do not invent the column.
-- ---------------------------------------------------------------------------

SELECT 'SUNPOWER_DATAWAREHOUSE' AS database_name,
       table_schema,
       table_name,
       table_type
FROM SUNPOWER_DATAWAREHOUSE.INFORMATION_SCHEMA.TABLES
WHERE (table_schema, table_name) IN (
  ('PUBLIC_SSM_SALESFORCE', 'V_FIN_SERV_FINANCIAL_ACCOUNT_C'),
  ('PUBLIC_SSM_SALESFORCE', 'V_ASSET'),
  ('PUBLIC_SSM_PDR', 'CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING'),
  ('DATAMART_COMMON', 'DIM_FINANCIAL_ACCOUNT'),
  ('RAW_SSM_MDM', 'ASSET'),
  ('RAW_SSM_MDM', 'FINANCIAL_ACCOUNT')
)
ORDER BY table_schema, table_name;

SELECT table_schema, table_name, table_type
FROM PRD_RPT.INFORMATION_SCHEMA.TABLES
WHERE table_schema = 'PDR'
  AND table_name IN (
    'PRODUCTION_DAILY_SYS',
    'DATA_SOURCE_SITE_METER',
    'DATA_SOURCE'
  )
ORDER BY table_name;

SELECT table_name, column_name, data_type
FROM SUNPOWER_DATAWAREHOUSE.INFORMATION_SCHEMA.COLUMNS
WHERE (table_schema, table_name, column_name) IN (
  ('PUBLIC_SSM_SALESFORCE', 'V_FIN_SERV_FINANCIAL_ACCOUNT_C', 'ID'),
  ('PUBLIC_SSM_SALESFORCE', 'V_FIN_SERV_FINANCIAL_ACCOUNT_C', 'FIN_SERV_SOURCE_SYSTEM_ID_C'),
  ('PUBLIC_SSM_SALESFORCE', 'V_FIN_SERV_FINANCIAL_ACCOUNT_C', 'IS_DELETED'),
  ('PUBLIC_SSM_SALESFORCE', 'V_ASSET', 'ID'),
  ('PUBLIC_SSM_SALESFORCE', 'V_ASSET', 'PARENT_ID'),
  ('PUBLIC_SSM_SALESFORCE', 'V_ASSET', 'DM_SUNNOVA_SF_ID_C'),
  ('PUBLIC_SSM_SALESFORCE', 'V_ASSET', 'STATUS'),
  ('PUBLIC_SSM_SALESFORCE', 'V_ASSET', 'ASSET_TYPE_C'),
  ('PUBLIC_SSM_SALESFORCE', 'V_ASSET', 'SERIAL_NUMBER'),
  ('PUBLIC_SSM_PDR', 'CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING', 'ASSET_SFDC_ID'),
  ('PUBLIC_SSM_PDR', 'CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING', 'ACTUAL_INTERVALS_7DAY'),
  ('PUBLIC_SSM_PDR', 'CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING', 'SOLAR_ENERGY_PRODUCTION_KWH_7DAY'),
  ('DATAMART_COMMON', 'DIM_FINANCIAL_ACCOUNT', 'FINANCIAL_ACCOUNT_SFDC_ID'),
  ('DATAMART_COMMON', 'DIM_FINANCIAL_ACCOUNT', 'FINANCE_TYPE'),
  ('DATAMART_COMMON', 'DIM_FINANCIAL_ACCOUNT', 'ORIGINATOR_NAME'),
  ('RAW_SSM_MDM', 'ASSET', 'ASSET_MDM_ID'),
  ('RAW_SSM_MDM', 'ASSET', 'DATALOGGER_SERIAL_NUMBER'),
  ('RAW_SSM_MDM', 'FINANCIAL_ACCOUNT', 'ASSET_MDM_ID'),
  ('RAW_SSM_MDM', 'FINANCIAL_ACCOUNT', 'ORIGINATOR')
)
ORDER BY table_name, column_name;

SELECT table_name, column_name, data_type
FROM PRD_RPT.INFORMATION_SCHEMA.COLUMNS
WHERE table_schema = 'PDR'
  AND (table_name, column_name) IN (
    ('PRODUCTION_DAILY_SYS', 'DATA_SOURCE_ID'),
    ('PRODUCTION_DAILY_SYS', 'METER_SERIAL_NUMBER'),
    ('PRODUCTION_DAILY_SYS', 'PRODUCTION_DATE'),
    ('PRODUCTION_DAILY_SYS', 'INTERVAL_COUNT'),
    ('PRODUCTION_DAILY_SYS', 'VALUE'),
    ('PRODUCTION_DAILY_SYS', '_FIVETRAN_DELETED'),
    ('DATA_SOURCE_SITE_METER', 'DATA_SOURCE_ID'),
    ('DATA_SOURCE_SITE_METER', 'SITE_ID'),
    ('DATA_SOURCE_SITE_METER', 'METER_SERIAL_NUMBER'),
    ('DATA_SOURCE_SITE_METER', '_FIVETRAN_DELETED'),
    ('DATA_SOURCE', 'DATA_SOURCE_ID'),
    ('DATA_SOURCE', 'NAME')
  )
ORDER BY table_name, column_name;

-- ---------------------------------------------------------------------------
-- 1. Shape of the denominator. Compare three candidate populations.
--    The five numbers in statement 2 use only installed Salesforce monitors
--    with a serial. If that count and the MDM Sunnova serial count disagree
--    by a wide margin, stop and do not publish statement 2.
--    MDM ORIGINATOR = 'Sunnova' is an unverified string.
-- ---------------------------------------------------------------------------

WITH sf_monitors AS (
  SELECT
    mon.id AS monitor_asset_id,
    mon.serial_number AS meter_serial_number,
    parent.id AS system_asset_id
  FROM SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_FIN_SERV_FINANCIAL_ACCOUNT_C fin
  JOIN SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_ASSET parent
    ON fin.fin_serv_source_system_id_c = parent.dm_sunnova_sf_id_c
  LEFT JOIN SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_ASSET mon
    ON parent.id = mon.parent_id
   AND mon.asset_type_c = 'Equipment - Monitor'
   AND mon.status = 'Installed'
  WHERE fin.is_deleted = FALSE
    AND parent.status = 'In Service'
),
pdr_meters AS (
  SELECT data_source_id, site_id, meter_serial_number
  FROM PRD_RPT.PDR.DATA_SOURCE_SITE_METER
  WHERE _fivetran_deleted = FALSE
),
mdm AS (
  SELECT a.asset_mdm_id, a.datalogger_serial_number, f.originator
  FROM SUNPOWER_DATAWAREHOUSE.RAW_SSM_MDM.ASSET a
  LEFT JOIN SUNPOWER_DATAWAREHOUSE.RAW_SSM_MDM.FINANCIAL_ACCOUNT f
    ON f.asset_mdm_id = a.asset_mdm_id
)
SELECT
  (SELECT COUNT(DISTINCT system_asset_id) FROM sf_monitors) AS in_service_sunnova_systems,
  (SELECT COUNT(DISTINCT system_asset_id) FROM sf_monitors WHERE monitor_asset_id IS NULL) AS systems_with_no_installed_monitor,
  (SELECT COUNT(DISTINCT monitor_asset_id) FROM sf_monitors WHERE meter_serial_number IS NOT NULL) AS installed_monitors_with_serial,
  (SELECT COUNT(DISTINCT monitor_asset_id) FROM sf_monitors WHERE monitor_asset_id IS NOT NULL AND meter_serial_number IS NULL) AS installed_monitors_without_serial,
  (SELECT COUNT(*) FROM pdr_meters) AS pdr_meter_rows,
  (SELECT COUNT(DISTINCT asset_mdm_id) FROM mdm WHERE datalogger_serial_number IS NOT NULL AND originator = 'Sunnova') AS mdm_assets_originator_sunnova_with_serial;

-- ---------------------------------------------------------------------------
-- 2. The five numbers, plus the two disagreement counts.
--    configured_dataloggers          denominator
--    upstream_recent                 intervals on the PDR share in the window
--    downstream_in_snowflake         parent system's 7-day interval total > 0
--    upstream_communication_rate     upstream_recent / configured_dataloggers
--    downstream_reporting_rate       downstream_in_snowflake / configured_dataloggers
--    upstream_only / downstream_only are diagnostics, not extra rates.
--    A downstream_only count above zero means the fact and the share window disagree
--    or the fact is stale relative to the share.
--    serials_on_more_than_one_data_source above zero means the serial-only join
--    can attach another OEM's intervals. The rolling model makes that same join.
-- ---------------------------------------------------------------------------

WITH monitors AS (
  SELECT
    mon.id AS monitor_asset_id,
    mon.serial_number AS meter_serial_number,
    parent.id AS system_asset_id,
    fin.id AS financial_account_id
  FROM SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_FIN_SERV_FINANCIAL_ACCOUNT_C fin
  JOIN SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_ASSET parent
    ON fin.fin_serv_source_system_id_c = parent.dm_sunnova_sf_id_c
  JOIN SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_ASSET mon
    ON parent.id = mon.parent_id
   AND mon.asset_type_c = 'Equipment - Monitor'
   AND mon.status = 'Installed'
   AND mon.serial_number IS NOT NULL
  WHERE fin.is_deleted = FALSE
    AND parent.status = 'In Service'
),
upstream AS (
  SELECT
    meter_serial_number,
    MAX(production_date) AS last_interval_date,
    COUNT(DISTINCT data_source_id) AS data_source_ids
  FROM PRD_RPT.PDR.PRODUCTION_DAILY_SYS
  WHERE _fivetran_deleted = FALSE
    AND production_date >= CURRENT_DATE() - 8
    AND production_date <= CURRENT_DATE() - 2
    AND interval_count > 0
  GROUP BY meter_serial_number
),
downstream AS (
  SELECT
    asset_sfdc_id,
    actual_intervals_7day
  FROM SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_PDR.CORE_PDR_SOLAR_PERFORMANCE_DAILY_ROLLING
)
SELECT
  COUNT(DISTINCT m.monitor_asset_id) AS configured_dataloggers,
  COUNT(DISTINCT CASE WHEN u.last_interval_date IS NOT NULL THEN m.monitor_asset_id END) AS upstream_recent,
  COUNT(DISTINCT CASE WHEN COALESCE(d.actual_intervals_7day, 0) > 0 THEN m.monitor_asset_id END) AS downstream_in_snowflake,
  DIV0(
    COUNT(DISTINCT CASE WHEN u.last_interval_date IS NOT NULL THEN m.monitor_asset_id END),
    COUNT(DISTINCT m.monitor_asset_id)
  ) AS upstream_communication_rate,
  DIV0(
    COUNT(DISTINCT CASE WHEN COALESCE(d.actual_intervals_7day, 0) > 0 THEN m.monitor_asset_id END),
    COUNT(DISTINCT m.monitor_asset_id)
  ) AS downstream_reporting_rate,
  COUNT(DISTINCT CASE
    WHEN u.last_interval_date IS NOT NULL AND COALESCE(d.actual_intervals_7day, 0) = 0
    THEN m.monitor_asset_id END) AS upstream_only,
  COUNT(DISTINCT CASE
    WHEN u.last_interval_date IS NULL AND COALESCE(d.actual_intervals_7day, 0) > 0
    THEN m.monitor_asset_id END) AS downstream_only,
  COUNT(DISTINCT CASE WHEN u.data_source_ids > 1 THEN m.meter_serial_number END) AS serials_on_more_than_one_data_source
FROM monitors m
LEFT JOIN upstream u
  ON u.meter_serial_number = m.meter_serial_number
LEFT JOIN downstream d
  ON d.asset_sfdc_id = m.system_asset_id;

-- ---------------------------------------------------------------------------
-- 3. Finance type and OEM. A cut, not a rate.
--    One serial on two DATA_SOURCE_ID values multiplies the row.
--    Count DISTINCT monitor_asset_id. Do not sum this result into statement 2.
--    If DATA_SOURCE.NAME is absent, stop and use DATA_SOURCE_ID plus the PDR
--    code enum. Do not join dwh_source_id to DATA_SOURCE_ID.
--    Preserve FINANCE_TYPE casing. Uppercase LEASE and title-case Lease are
--    different originator signals in Daylight and must stay separate here.
-- ---------------------------------------------------------------------------

WITH monitors AS (
  SELECT
    mon.id AS monitor_asset_id,
    mon.serial_number AS meter_serial_number,
    fin.id AS financial_account_id
  FROM SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_FIN_SERV_FINANCIAL_ACCOUNT_C fin
  JOIN SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_ASSET parent
    ON fin.fin_serv_source_system_id_c = parent.dm_sunnova_sf_id_c
  JOIN SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_ASSET mon
    ON parent.id = mon.parent_id
   AND mon.asset_type_c = 'Equipment - Monitor'
   AND mon.status = 'Installed'
   AND mon.serial_number IS NOT NULL
  WHERE fin.is_deleted = FALSE
    AND parent.status = 'In Service'
)
SELECT
  dim.finance_type,
  dim.originator_name,
  ds.name AS oem_name,
  mtr.data_source_id,
  COUNT(DISTINCT mon.monitor_asset_id) AS monitors
FROM monitors mon
LEFT JOIN SUNPOWER_DATAWAREHOUSE.DATAMART_COMMON.DIM_FINANCIAL_ACCOUNT dim
  ON dim.financial_account_sfdc_id = mon.financial_account_id
LEFT JOIN PRD_RPT.PDR.DATA_SOURCE_SITE_METER mtr
  ON mtr.meter_serial_number = mon.meter_serial_number
 AND mtr._fivetran_deleted = FALSE
LEFT JOIN PRD_RPT.PDR.DATA_SOURCE ds
  ON ds.data_source_id = mtr.data_source_id
GROUP BY 1, 2, 3, 4
ORDER BY monitors DESC;

-- Not in this proof of concept, on purpose:
--   BILLING_SUPER_TABLE. Charge type R is a metered read. Charge type E is an estimate.
--   Neither is the communication numerator. The table is large.
--   FACT_ASSET_SOLAR_TELEMETRY_DAILY. ASSET_ID on the PDR branch is the financial-account
--   name, with no originator column. About 2.2 billion rows as of 2026-09-28.
--   IS_CURRENTLY_COMMUNICATING and AS_OF_DATE on the rolling fact. The first is true only
--   for an R row on exactly CURRENT_DATE() - 2. The second advances on non-meter rows.
--   COMMUNICATION_RATE_7DAY. That is interval completeness at system grain
--   (intervals / meters / 96). It is not dataloggers-with-telemetry / configured dataloggers.
--   FLEET_ANALYTICS.ELT.SITE_METADATA_MDS_FULL. That is the SunPower PVS inventory.
--   SunPower, GoodLeap, PosiGen, and Commercial use different grains. Copying this SQL
--   onto those books attaches the wrong population.
