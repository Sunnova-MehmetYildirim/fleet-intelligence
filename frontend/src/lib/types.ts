export type StageObs = { state: string; evidence: string };

export type SystemRow = {
  data_mode: "mock" | "live";
  population: "residential" | "commercial";
  population_label: string;
  originator: string | null;
  system_id: string;
  monitor_asset_id?: string | null;
  record_kind: string;
  financial_account_id: string | null;
  contract_number: string | null;
  site_id: string | null;
  site_key: string | null;
  pid: string | null;
  oem_id: string | null;
  oem_display: string;
  oem_verified: boolean;
  finance_type: string | null;
  finance_type_verified: boolean;
  fund: string | null;
  fund_verified: boolean;
  reporting_status: string;
  status_reason: string;
  pipeline_gap: boolean;
  pipeline_gap_detail: string | null;
  chip_status: string;
  measurement_state: string;
  measurement_value: number | null;
  measurement_evidence: string;
  last_measurement_on: string | null;
  last_ingested_on: string | null;
  decoy_as_of_date: string | null;
  window_days: number;
  expected: boolean;
  expected_reason: string | null;
  estimate_only: boolean;
  asset_status: string | null;
  account_status: string | null;
  commercial_status: string | null;
  asset_owner: string | null;
  ssm_id: string | null;
  meter_serial: string | null;
  data_source_id: number | null;
  oem_mapped: StageObs;
  source_reported: StageObs;
  in_pdr_share: StageObs;
  in_snowflake_fact: StageObs;
  spear_configured: StageObs;
  spear_simulating: StageObs;
  billing_r: StageObs;
  extra_stages: { name: string; state: string; evidence: string }[];
  notes: string[];
};

export type Kpis = {
  population: string;
  label: string;
  unit: string;
  expected: number;
  input_present: number;
  input_unknown: number;
  input_absent: number;
  input_not_applicable: number;
  snowflake_present: number;
  snowflake_unknown: number;
  snowflake_absent: number;
  snowflake_not_applicable: number;
  reporting: number;
  reporting_rate: number | null;
  pipeline_gaps: number | null;
  unmapped: number | null;
  input_of_expected: number | null;
  snowflake_of_expected: number | null;
  downstream_status?: "available" | "unavailable" | "not_split";
  pipeline_gap_status?: "available" | "unavailable" | "not_split";
};

export type GroupRow = {
  key: string;
  expected: number;
  reporting: number;
  input_present: number;
  input_unknown: number;
  snowflake_present: number;
  snowflake_unknown: number;
  pipeline_gaps: number;
  unmapped: number;
  coverage: number | null;
};

export type OverviewBlock = {
  queried?: boolean;
  kpis: Kpis;
  stages: { key: string; label: string; value: number; unknown: number; not_applicable: number }[];
  status_distribution: { status: string; count: number }[];
  status_title?: string;
  status_caption?: string;
  groups: GroupRow[];
  group_kind: string;
  group_title: string;
  oems: GroupRow[];
  freshness: { bucket: string; count: number }[];
  spear: {
    applicable: boolean;
    applicable_systems: number;
    configured: number;
    simulating: number;
    configured_not_simulating: number;
    not_configured: number;
    rate: number | null;
    by_originator: { originator: string; applicable: number; simulating: number; rate: number }[];
    note: string;
    queried?: boolean;
  };
  exceptions: SystemRow[];
  exception_count: number | null;
  exception_note?: string | null;
  exception_metric?: "pipeline_gaps" | "input_absent" | "unmapped" | null;
  provisional?: boolean;
};

export type FilterOptions = {
  originators: string[];
  oems: string[];
  financial_accounts: string[];
  finance_types: string[];
  funds: string[];
  statuses: string[];
  windows: { value: string; label: string }[];
};

export type RecoveryCounts = {
  backend: number | null;
  remote: number | null;
  truck_roll: number | null;
  needs_investigation: number | null;
};

export type RecoveryReasons = {
  backend: string | null;
  remote: string | null;
  truck_roll: string | null;
  needs_investigation: string | null;
};

export type RecoverySummary = {
  population: "residential" | "commercial";
  label: string;
  expected: number | null;
  opportunities: number | null;
  counts: RecoveryCounts;
  reasons?: RecoveryReasons;
  verified_restores: number | null;
  provisional: boolean;
  data_mode: "mock" | "live";
};

export type OverviewResponse = {
  data_mode: "mock" | "live";
  as_of?: string;
  snapshot_at: string;
  latest_available_on?: string | null;
  snapshot_label: string;
  note: string;
  active_population: "residential" | "commercial";
  reporting_period?: { start: string; end: string; downstream_supported: boolean; label: string };
  banner: {
    residential_expected: number;
    commercial_expected: number | null;
    residential_label?: string;
    residential_unit?: string;
    commercial_label?: string;
    commercial_unit?: string;
    commercial_queried?: boolean;
  };
  active: OverviewBlock;
  residential: OverviewBlock;
  commercial: OverviewBlock;
  recovery: {
    provisional: boolean;
    data_mode: "mock" | "live";
    rule: string;
    disclaimer: string;
    residential: RecoverySummary;
    commercial: RecoverySummary;
  };
  options: FilterOptions;
};
