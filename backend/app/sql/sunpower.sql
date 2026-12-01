-- UNVERIFIED — NOT EXECUTED
-- Proposed shape check from the IN-119 source inventory (2026-11-27).
-- Fleet Intelligence does not run this file.
-- Nightvision ingest status is not a per-system Snowflake object in that inventory.

-- SELECT site_key,
--        MAX(date) AS last_non_null_day,
--        MAX(CASE WHEN solar_energy_production_kwh > 0 THEN date END) AS last_positive_day
-- FROM SP.PUBLIC.FACTPRODMETRICS_DAILY
-- GROUP BY site_key;

-- Objects named for this book, not selected here:
--   SP.PUBLIC.FACTPRODMETRICS_DAILY
--   SP.PUBLIC.V_SMSEDPFACTPRODMETRICS_DAILY
--   SP.PUBLIC.DIMSITE_ENERGY_CONTRACT_MDS
--   SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_SALESFORCE.V_LOCATION
--   SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_EDP.CORE_EDP_SOLAR_PERFORMANCE_DAILY_ROLLING
--   SP.PUBLIC.DIMSPEAR_PVCONFIG_RESIDENTIAL
--   SP.PUBLIC.FACTSIMULATEDENERGY
