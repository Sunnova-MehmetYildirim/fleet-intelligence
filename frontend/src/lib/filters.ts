export type FilterState = {
  originator: string;
  oem: string;
  financial_account: string;
  finance_type: string;
  fund: string;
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

export const EMPTY_FILTERS: FilterState = {
  originator: "",
  oem: "",
  financial_account: "",
  finance_type: "",
  fund: "",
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
  const pass = ["originator", "oem", "financial_account", "finance_type", "fund", "reporting_status", "q", "sort", "sort_dir"] as const;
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
