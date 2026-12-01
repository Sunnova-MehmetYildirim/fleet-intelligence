import type { FilterState } from "@/lib/filters";

export type ReportingPeriod = {
  value: string;
  label: string;
  disabled?: boolean;
  reason?: string;
};

/** Sunnova production and the mock clocks are daily. Hourly is not available. */
export const REPORTING_PERIODS: ReportingPeriod[] = [
  {
    value: "24h",
    label: "Last 24 hours",
    disabled: true,
    reason: "Not available. This source is daily production dates, not hourly intervals. Commercial minute-level data was not queried.",
  },
  { value: "3", label: "Last 3 days" },
  { value: "7", label: "Last 7 days" },
  { value: "14", label: "Last 14 days" },
  { value: "21", label: "Last 21 days" },
  { value: "30", label: "Last 30 days" },
  { value: "60", label: "Last 60 days" },
  { value: "90", label: "Last 90 days" },
  { value: "custom", label: "Custom date range" },
];

export const DEFAULT_PERIOD = "7";

export function selectedPeriod(window: string): string {
  if (!window || window === "24h") return DEFAULT_PERIOD;
  return window;
}

export function periodLabel(filters: Pick<FilterState, "window" | "window_start" | "window_end">): string {
  const value = selectedPeriod(filters.window);
  if (value === "custom" && filters.window_start && filters.window_end) {
    return `${filters.window_start} to ${filters.window_end}`;
  }
  return REPORTING_PERIODS.find((item) => item.value === value)?.label || "Last 7 days";
}
