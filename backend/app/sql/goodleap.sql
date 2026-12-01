-- UNVERIFIED — NOT EXECUTED
-- Proposed shape check from the IN-119 source inventory (2026-11-27).
-- Fleet Intelligence does not run this file.
-- UPDATE_TIMESTAMP_UTC is load time, not last production.

-- SELECT
--   COUNT(*) AS rows,
--   COUNT_IF(energy_produced_kwh IS NULL) AS null_kwh,
--   COUNT_IF(energy_produced_kwh = 0) AS zero_kwh,
--   MAX(production_date) AS last_production_date,
--   MAX(update_timestamp_utc) AS last_load_timestamp
-- FROM SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_GOODLEAP.PUBLIC_PRODUCTION_DATA;

-- Objects named for this book, not selected here:
--   SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_GOODLEAP.PUBLIC_PRODUCTION_DATA
--   SUNPOWER_DATAWAREHOUSE.PUBLIC_SSM_GOODLEAP.PUBLIC_SYSTEM_DESIGN
--   RAW_SSM_GOODLEAP.PRODUCTION_DATA
-- The daily fact ASSET_ID for this branch is GoodLeap SITE_ID.
-- Do not join that column without an originator discriminator.
