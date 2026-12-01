# Data dictionary

Fields below are the app snapshot contract. They are not Snowflake columns. Mock mode fills them from the synthetic catalog. Live mode fills the same contract from the portfolio adapters in the README. Values marked synthetic apply to mock mode.

`data_mode` is `mock` or `live`.

## Identity

| Field | Meaning |
| --- | --- |
| `population` | `residential` or `commercial`. Never mixed in a KPI denominator. |
| `originator` | Sunnova, SunPower, GoodLeap, or PosiGen. Null on commercial sites. Commercial is not an originator. |
| `system_id` | App id. Synthetic. Not a warehouse key. |
| `financial_account_id` | Stand-in for `FINANCIAL_ACCOUNT_SFDC_ID`. Residential only. |
| `contract_number` | Stand-in for contract / lease / GoodLeap finance account id. Unsafe without originator. |
| `asset_id` | Stand-in for level-1 `V_ASSET.ID`. |
| `account_name` | Stand-in for the financial-account name that the PDR daily-fact branch stores in `ASSET_ID`. Not used for joins. |
| `site_id` | GoodLeap `SITE_ID`, or commercial FLEET `SITE_ID`. |
| `site_key` | SunPower site key. |
| `pid`, `oem_id` | PosiGen tape PID and OEM id. |
| `meter_serial`, `data_source_id` | PDR meter identity. Serial alone is not unique. `data_source_id` 1 is Enphase in the PV enum. It is not `dwh_source_id` 1. |
| `ssm_id` | Commercial SiteWorx key. Not joined to a financial account. |
| `vendor_site_id` | Unmapped commercial feed, null `SITE_ID`. |

## Dimensions

| Field | Meaning |
| --- | --- |
| `oem_display` | PDR `DATA_SOURCE.NAME`, GoodLeap manufacturer, or FLEET datasource code. SunPower fact rows have no OEM in the files reviewed and display `Unspecified (no OEM on SP fact)`. |
| `finance_type` | `Lease` and `LEASE` are the documented casing pair. `PPA` and `Loan` are synthetic and `finance_type_verified` is false. |
| `fund` | TEP 8 and SAP IV names are the monthly model’s fund list. Other fund labels are synthetic and unverified. |
| `asset_status` | `In Service` is the status string the production models filter on. `Retired` is used only so the provisional filter can exclude a row. |
| `account_status` | Stand-in for `FIN_SERV_STATUS_C`. `Open` is the Daylight active value. It is not the default denominator. |
| `commercial_status` | `DIM_SITE.STATUS` exists. The value list does not. `Active` and `Inactive` are provisional placeholders. |
| `asset_owner` | `SunStrong Capital Holdings, LLC` is the documented SunPower owner filter. Other owners are synthetic. |

## Measurement

| Field | Meaning |
| --- | --- |
| `measurement_value` | Energy value on the book’s measurement row. Null means the row exists and the value is null. |
| `measurement_state` | `PRESENT`, `ABSENT`, `UNKNOWN`, or `NOT_APPLICABLE`. |
| `last_measurement_on` | Production day or commercial `TIMESTAMP_NATIVE`. This is the reporting clock. |
| `last_ingested_on` | Load or insert time. Not last production. |
| `decoy_as_of_date` | Stand-in for PDR rolling `AS_OF_DATE`. Shown and not used. |
| `reporting_status` | The single measurement class. |
| `pipeline_gap` | Stage-walk result. Independent of `reporting_status`. |
| `window_days` | Window that produced the status. Default filter is 21 days. Book defaults differ and are provisional. |

## Stage states

`PRESENT` means a row or flag was observed. `ABSENT` means that store was observable and had no row. `UNKNOWN` means the store cannot be judged from the objects in the discovery notes. `NOT_APPLICABLE` means the book does not have that stage.

Stages on every row: `oem_mapped`, `source_reported`, `in_pdr_share`, `in_snowflake_fact`, `spear_configured`, `spear_simulating`, `billing_r`. Extra stages (OEM job, daily fact, monthly PDR fallback, freshness report) are drawer-only and are not forced into the gap walk when they would invent a zero.
