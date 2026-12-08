export type FilterState = {
  originator: string;
  oem: string;
  financial_account: string;
  finance_type: string;
  fund: string;
  fleet_type: string;
  recovery_type: string;
  mapping_status: string;
  state: string;
  postal_code: string;
  data_availability: string;
  last_reported: string;
  window: string;
  window_start: string;
  window_end: string;
  reporting_status: string;
  q: string;
  page: string;
  page_size: string;
  sort: string;
  sort_dir: string;
  include_excluded: string;
  exceptions_only: string;
};

/** Unit separator. It does not appear in portfolio, OEM, or account values. */
export const MULTI_SEP = "\u001f";

export const ADVANCED_KEYS = [
  "originator",
  "oem",
  "fleet_type",
  "finance_type",
  "reporting_status",
  "mapping_status",
  "recovery_type",
  "financial_account",
  "fund",
] as const satisfies readonly (keyof FilterState)[];

export function unpackTerms(value: string | null | undefined): string[] {
  if (!value) return [];
  const text = value.trim();
  if (!text) return [];
  if (!text.includes(MULTI_SEP)) return [text];
  return text.split(MULTI_SEP).map((part) => part.trim()).filter(Boolean);
}

export function packTerms(values: string[]): string {
  return values.map((value) => value.trim()).filter(Boolean).join(MULTI_SEP);
}

/** Read the one selected portfolio. Repeated, packed, or comma-separated values keep the first name only. */
export function originatorTerms(params: URLSearchParams): string[] {
  const terms: string[] = [];
  for (const value of params.getAll("originator")) {
    if (value.includes(MULTI_SEP)) terms.push(...unpackTerms(value));
    else if (value.includes(",")) {
      for (const part of value.split(",")) {
        const trimmed = part.trim();
        if (trimmed) terms.push(trimmed);
      }
    } else if (value.trim()) terms.push(value.trim());
  }
  return terms.length ? [terms[0]] : [];
}

/** Page URL form. One portfolio is one param. A second name replaces the first. */
export function writeOriginatorParam(params: URLSearchParams, value: string) {
  params.delete("originator");
  const term = unpackTerms(value)[0];
  if (term) params.set("originator", term);
}

export function selectedFilterCount(filters: FilterState): number {
  return ADVANCED_KEYS.reduce((sum, key) => sum + unpackTerms(filters[key]).length, 0);
}

export function filterConflict(
  filters: FilterState,
  population: "residential" | "commercial" | "all",
  options: { rates?: boolean; perBook?: boolean; keepOriginator?: boolean } = {},
): string | null {
  const origins = unpackTerms(filters.originator);
  const fleet = unpackTerms(filters.fleet_type);
  if (unpackTerms(filters.state).length || unpackTerms(filters.postal_code).length) {
    return "Geography is Not Available. No validated state or ZIP list is returned by the current sources.";
  }
  if (unpackTerms(filters.data_availability).length) {
    return "Data availability is Not Available. No validated availability list is returned by the current sources.";
  }
  if (unpackTerms(filters.last_reported).length) {
    return "Last reported is Not Available. There is no validated bucket list that avoids a full-fleet scan.";
  }
  if (origins.length > 1 && options.rates && !options.perBook) {
    return "Select one portfolio. Reporting rates are not combined across portfolios.";
  }
  if (!options.keepOriginator && population === "commercial" && origins.length) {
    return "Commercial sites have no residential originator. Clear the portfolio filter.";
  }
  if (!options.keepOriginator && fleet.length === 1 && fleet[0] === "commercial" && origins.length) {
    return "Commercial fleet type cannot be combined with a residential portfolio. Clear the portfolio or switch the fleet type.";
  }
  if (fleet.length === 1 && fleet[0] === "commercial" && population === "residential") {
    return "Commercial fleet type is a separate segment. Open Commercial, or clear the fleet type filter.";
  }
  if (fleet.length === 1 && fleet[0] === "residential" && population === "commercial") {
    return "Residential fleet type does not apply on the commercial segment. Clear the fleet type filter.";
  }
  return null;
}

export function emptyFilterMessage(total: number, filters: FilterState): string | null {
  const narrowed = ADVANCED_KEYS.some((key) => unpackTerms(filters[key]).length > 0) || Boolean(filters.q);
  if (total === 0 && narrowed) return "No records match these filters.";
  return null;
}

export const EMPTY_FILTERS: FilterState = {
  originator: "",
  oem: "",
  financial_account: "",
  finance_type: "",
  fund: "",
  fleet_type: "",
  recovery_type: "",
  mapping_status: "",
  state: "",
  postal_code: "",
  data_availability: "",
  last_reported: "",
  window: "7",
  window_start: "",
  window_end: "",
  reporting_status: "",
  q: "",
  page: "1",
  page_size: "",
  sort: "system_id",
  sort_dir: "asc",
  include_excluded: "",
  exceptions_only: "",
};

export function readFilters(params: URLSearchParams): FilterState {
  const next = { ...EMPTY_FILTERS };
  (Object.keys(next) as (keyof FilterState)[]).forEach((key) => {
    if (key === "originator") {
      const terms = originatorTerms(params);
      if (terms.length) next.originator = packTerms(terms);
      return;
    }
    const value = params.get(key);
    if (value) next[key] = value;
  });
  return next;
}

export function toQuery(filters: FilterState, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  const window = extra.window ?? filters.window;
  const windowStart = extra.window_start ?? filters.window_start;
  const windowEnd = extra.window_end ?? filters.window_end;
  if (window === "custom" && windowStart && windowEnd) {
    params.set("window_start", windowStart);
    params.set("window_end", windowEnd);
  } else if (window === "book") {
    params.set("use_book_windows", "true");
  } else if (window && window !== "24h" && window !== "custom") {
    params.set("window_days", window);
  } else {
    params.set("window_days", "7");
    if (window === "24h") params.set("preset", "24h");
  }
  const pass = [
    "originator",
    "oem",
    "financial_account",
    "finance_type",
    "fund",
    "fleet_type",
    "recovery_type",
    "state",
    "postal_code",
    "data_availability",
    "last_reported",
    "reporting_status",
    "mapping_status",
    "q",
    "sort",
    "sort_dir",
  ] as const;
  for (const key of pass) {
    const value = extra[key] ?? filters[key];
    if (value) params.set(key, value);
  }
  if ((extra.page ?? filters.page) && (extra.page ?? filters.page) !== "1") {
    params.set("page", extra.page ?? filters.page);
  } else if (extra.page) {
    params.set("page", extra.page);
  }
  if ((extra.include_excluded ?? filters.include_excluded) === "1") params.set("include_excluded", "true");
  const exceptionsOnly = extra.exceptions_only ?? filters.exceptions_only;
  if (exceptionsOnly === "1" || exceptionsOnly === "true") params.set("exceptions_only", "true");
  if (extra.population) params.set("population", extra.population);
  if (extra.pipeline_gap_only) params.set("pipeline_gap_only", extra.pipeline_gap_only);
  if (extra.page_size) params.set("page_size", extra.page_size);
  return params.toString();
}

/** Pipeline Gaps keeps the dashboard portfolio, OEM, fleet type, and reporting period. */
export function pipelineHref(filters: FilterState, segment: "residential" | "commercial" | "all"): string {
  const params = new URLSearchParams(toQuery(filters, { population: segment === "all" ? "all" : segment }));
  if (segment !== "all" && !params.get("fleet_type")) params.set("fleet_type", segment);
  params.delete("page");
  params.delete("page_size");
  const search = params.toString();
  return search ? `/gaps?${search}` : "/gaps";
}
