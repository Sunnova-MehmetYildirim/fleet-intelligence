import { filterOptionLabel, type FilterCategory, type FilterOption } from "@/components/TwoColumnFilterMenu";
import { PORTFOLIO_CARDS } from "@/lib/portfolios";

/** Shown when a category's option list was not returned. It is not a stand-in for a whole empty menu. */
export const OPTIONS_DID_NOT_LOAD = "Not Available. Filter options did not load.";

const LAST_MEASUREMENT = "Not Available. There is no validated bucket list that avoids a full-fleet scan.";
const LAST_INGESTION = "Not Available. Last ingestion is not read for this grain.";

const FLEET_OPTIONS: FilterOption[] = [
  { value: "residential", label: "Residential" },
  { value: "commercial", label: "Commercial" },
];

function unavailable(id: string, label: string, reason = OPTIONS_DID_NOT_LOAD): FilterCategory {
  return { id, label, available: false, reason, options: [] };
}

export function catalogPortfolioCategory(): FilterCategory {
  return {
    id: "originator",
    label: "Portfolio",
    available: true,
    reason: null,
    options: PORTFOLIO_CARDS.map((item) => ({ value: item.id, label: item.label, detail: item.grain })),
  };
}

export function catalogFleetCategory(): FilterCategory {
  return {
    id: "fleet_type",
    label: "Fleet Type",
    available: true,
    reason: null,
    options: FLEET_OPTIONS.map((option) => ({ ...option })),
  };
}

function dashboardUnavailable(): FilterCategory[] {
  return [
    unavailable("oem", "OEM"),
    unavailable("finance_type", "Finance Type"),
    unavailable("reporting_status", "Reporting Status"),
    unavailable("recovery_type", "Recovery Type"),
    unavailable("financial_account", "Financial Account"),
    unavailable("fund", "Fund"),
    unavailable("geography", "Geography"),
    unavailable("data_availability", "Data Availability"),
    unavailable("last_reported", "Last Reported"),
  ];
}

function tableUnavailable(): FilterCategory[] {
  return [
    unavailable("oem", "OEM"),
    unavailable("finance_type", "Finance Type"),
    unavailable("financial_account", "Financial Account"),
    unavailable("fund", "Fund"),
    unavailable("reporting_status", "Reporting Status"),
    unavailable("recovery_type", "Recovery Type"),
    unavailable("last_measurement", "Last Measurement", LAST_MEASUREMENT),
    unavailable("last_ingestion", "Last Ingestion", LAST_INGESTION),
  ];
}

/** Portfolio and fleet type come from the app catalog. Every other list stays disabled. */
export function fallbackFilterCategories(scope: "dashboard" | "table"): FilterCategory[] {
  const portfolio = catalogPortfolioCategory();
  const fleet = catalogFleetCategory();
  if (scope === "table") {
    const rest = tableUnavailable();
    return [portfolio, rest[0], fleet, ...rest.slice(1)];
  }
  const rest = dashboardUnavailable();
  return [portfolio, rest[0], fleet, ...rest.slice(1)];
}

function usable(category: FilterCategory | undefined): category is FilterCategory {
  return Boolean(category && category.available && category.options.length > 0);
}

function withKnownFleetOptions(category: FilterCategory): FilterCategory {
  const seen = new Set(category.options.map((option) => option.value));
  const options = [...category.options];
  for (const option of FLEET_OPTIONS) {
    if (!seen.has(option.value)) options.push({ ...option });
  }
  return { ...category, available: true, reason: null, options };
}

function ensurePortfolioAndFleet(categories: FilterCategory[]): FilterCategory[] {
  const next = categories.map((category) => {
    if (category.id === "originator" && !usable(category)) return catalogPortfolioCategory();
    if (category.id === "fleet_type" && !usable(category)) return catalogFleetCategory();
    if (category.id === "fleet_type") return withKnownFleetOptions(category);
    return category;
  });
  if (!next.some((category) => category.id === "originator")) next.unshift(catalogPortfolioCategory());
  if (!next.some((category) => category.id === "fleet_type")) {
    const oemAt = next.findIndex((category) => category.id === "oem");
    next.splice(oemAt >= 0 ? oemAt + 1 : 1, 0, catalogFleetCategory());
  }
  return next;
}

const HEADER_ROWS: { id: string; label: string; hint: string }[] = [
  { id: "originator", label: "Portfolio", hint: "All, Sunnova, SunPower, GoodLeap, PosiGen" },
  { id: "fleet_type", label: "Fleet Type", hint: "All, Residential, Commercial" },
  { id: "oem", label: "OEM", hint: "Enphase, SolarEdge, Tesla, Locus, Generac..." },
  { id: "finance_type", label: "Finance Type", hint: "Lease, PPA, Loan" },
  { id: "reporting_status", label: "Reporting Status", hint: "Reporting, Missing, Pipeline Gap, Unknown" },
  { id: "mapping_status", label: "Mapping Status", hint: "Mapped, Unmapped" },
  { id: "recovery_type", label: "Recovery Type", hint: "Backend Fix, Remote Recovery, Truck Roll Candidate, Investigation" },
  { id: "fund", label: "Fund", hint: "Available financial funds" },
  { id: "geography", label: "Geography", hint: "State, ZIP Code" },
];

function realOptions(category: FilterCategory | undefined): FilterOption[] {
  if (!category?.available) return [];
  return category.options.filter((option) => option.value && option.label);
}

/** OEM names already present on catalog rows. */
const OEM_OPTIONS: FilterOption[] = ["Enphase", "SolarEdge", "Tesla", "Locus", "Generac"].map((name) => ({ value: name, label: name }));

/** Finance values already present on catalog rows. */
const FINANCE_OPTIONS: FilterOption[] = ["Lease", "PPA", "Loan"].map((name) => ({ value: name, label: name }));

/** Reporting statuses the table and mock rows already classify. */
const REPORTING_OPTIONS: FilterOption[] = [
  { value: "REPORTING", label: "Reporting" },
  { value: "MISSING", label: "Missing" },
  { value: "PIPELINE_GAP", label: "Pipeline Gap" },
  { value: "UNKNOWN", label: "Unknown" },
];

/** Mapped means the row is not reporting status UNMAPPED. */
const MAPPING_OPTIONS: FilterOption[] = [
  { value: "mapped", label: "Mapped" },
  { value: "unmapped", label: "Unmapped" },
];

/** Recovery classes from the recovery model. Values are the class keys. */
const RECOVERY_OPTIONS: FilterOption[] = [
  { value: "backend", label: "Backend Fix" },
  { value: "remote", label: "Remote Recovery" },
  { value: "truck_roll", label: "Truck Roll Candidate" },
  { value: "needs_investigation", label: "Investigation" },
];

/** Funds marked verified on catalog rows. Unverified synthetic funds are omitted. */
const FUND_OPTIONS: FilterOption[] = ["SAP IV", "TEP 8-A", "TEP 8-B", "TEP 8-D", "TEP 8-E", "TEP 8-F", "TEP 8-G", "TEP 8-I"].map((name) => ({ value: name, label: name }));

const CATALOG_OPTIONS: Record<string, FilterOption[]> = {
  oem: OEM_OPTIONS,
  finance_type: FINANCE_OPTIONS,
  reporting_status: REPORTING_OPTIONS,
  mapping_status: MAPPING_OPTIONS,
  recovery_type: RECOVERY_OPTIONS,
  fund: FUND_OPTIONS,
};

const GEOGRAPHY_EMPTY = "No geography values are loaded yet.";

function mergeOptions(base: FilterOption[], extra: FilterOption[]): FilterOption[] {
  const seen = new Set(base.map((option) => option.value.toLowerCase()));
  const next = base.map((option) => ({ ...option }));
  for (const option of extra) {
    const key = option.value.toLowerCase();
    if (!option.value || !option.label || seen.has(key)) continue;
    seen.add(key);
    next.push({ ...option });
  }
  return next;
}

function headerPortfolio(): FilterCategory {
  return {
    id: "originator",
    label: "Portfolio",
    hint: HEADER_ROWS[0].hint,
    available: true,
    reason: null,
    options: [
      { value: "all", label: "All" },
      ...PORTFOLIO_CARDS.map((item) => ({ value: item.id, label: item.label })),
    ],
  };
}

function catalogBacked(row: { id: string; label: string; hint: string }, loaded: FilterCategory | undefined): FilterCategory {
  const base = CATALOG_OPTIONS[row.id] || [];
  const options = mergeOptions(base, realOptions(loaded));
  return {
    id: row.id,
    label: row.label,
    hint: row.hint,
    available: true,
    reason: null,
    options,
  };
}

/**
 * The nine global categories, in picture order.
 * Subtitles stay the picture labels. Checkbox lists are the catalog plus any real loaded options.
 * Geography has no state or ZIP field, so it stays enabled with an empty pane.
 */
export function headerFilterCategories(loaded: FilterCategory[] | null | undefined): FilterCategory[] {
  const byId = new Map((Array.isArray(loaded) ? loaded : []).map((category) => [category.id, category]));
  return HEADER_ROWS.map((row) => {
    if (row.id === "originator") return headerPortfolio();
    if (row.id === "fleet_type") return { ...catalogFleetCategory(), hint: row.hint };
    if (row.id === "geography") {
      return {
        id: row.id,
        label: row.label,
        hint: row.hint,
        available: true,
        reason: null,
        options: [],
        emptyMessage: GEOGRAPHY_EMPTY,
      };
    }
    return catalogBacked(row, byId.get(row.id));
  });
}

export type HeaderMatchGroup = {
  id: string;
  label: string;
  options: FilterOption[];
};

/** Case-insensitive contains match across every category option. Empty categories are omitted. */
export function headerOptionMatches(categories: FilterCategory[], query: string): HeaderMatchGroup[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const groups: HeaderMatchGroup[] = [];
  for (const category of categories) {
    const options = category.options.filter((option) => {
      if (option.disabled) return false;
      const label = filterOptionLabel(category.id, option).toLowerCase();
      return label.includes(needle) || option.value.toLowerCase().includes(needle);
    });
    if (options.length) groups.push({ id: category.id, label: category.label, options });
  }
  return groups;
}

function tableBacked(loaded: FilterCategory[] | null | undefined, id: string, label: string, hint: string): FilterCategory {
  const found = (loaded || []).find((category) => category.id === id);
  return {
    id,
    label,
    hint,
    available: true,
    reason: null,
    options: mergeOptions(CATALOG_OPTIONS[id] || [], realOptions(found)),
  };
}

/** Table panel categories. This is not the nine-category global list. */
export function tablePanelCategories(
  loaded: FilterCategory[] | null | undefined,
): FilterCategory[] {
  const portfolio = catalogPortfolioCategory();
  portfolio.hint = "Sunnova, SunPower, GoodLeap, PosiGen";
  const fleet = catalogFleetCategory();
  fleet.options = fleet.options.filter((option) => option.value === "residential");
  fleet.hint = "Residential";
  return [
    portfolio,
    tableBacked(loaded, "oem", "OEM", "Enphase, SolarEdge, Tesla, Locus, Generac"),
    tableBacked(loaded, "finance_type", "Finance Type", "Lease, PPA, Loan"),
    tableBacked(loaded, "reporting_status", "Reporting Status", "Reporting, Missing, Pipeline Gap, Unknown"),
    tableBacked(loaded, "mapping_status", "Mapping Status", "Mapped, Unmapped"),
    tableBacked(loaded, "recovery_type", "Recovery Type", "Backend Fix, Remote Recovery, Truck Roll Candidate, Investigation"),
    tableBacked(loaded, "fund", "Fund", "SAP IV, TEP 8-A, TEP 8-B"),
    fleet,
    unavailable("geography", "Geography", "Not Available. This table has no state or ZIP column."),
    unavailable("last_measurement", "Last Measurement", LAST_MEASUREMENT),
    unavailable("last_ingestion", "Last Ingestion", LAST_INGESTION),
  ];
}

/**
 * Use a loaded category list when it exists.
 * All Portfolios still offers Portfolio and Fleet Type from the catalog when that list omitted them.
 * A failed or empty response uses only the catalog for those two and leaves every other category disabled.
 */
export function resolveFilterCategories(
  categories: FilterCategory[] | null | undefined,
  options: { scope: "dashboard" | "table"; allPortfolios: boolean },
): FilterCategory[] {
  if (!Array.isArray(categories) || categories.length === 0) return fallbackFilterCategories(options.scope);
  if (!options.allPortfolios) return categories;
  return ensurePortfolioAndFleet(categories);
}
