export const NOT_AVAILABLE = "Not Available";

export function formatCount(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "—";
  return new Intl.NumberFormat("en-US").format(value);
}

export function formatPercent(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return NOT_AVAILABLE;
  const pct = value * 100;
  if (pct === 0) return "0.0%";
  const coarse = pct.toFixed(1);
  if (coarse === "0.0" || coarse === "-0.0") {
    let digits = 2;
    while (digits < 6 && Number(pct.toFixed(digits)) === 0) digits += 1;
    const sign = pct < 0 ? "-" : "";
    return `${sign}${Math.abs(pct).toFixed(digits)}%`;
  }
  return `${coarse}%`;
}

export function formatSnapshot(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

export function formatLastUpdated(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  })
    .format(date)
    .replace(/[\u202f\u00a0]/g, " ");
}

export function formatDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

export const STATUS_LABEL: Record<string, string> = {
  REPORTING: "Reporting",
  STALE: "Stale",
  MISSING: "Missing",
  ZERO_PRODUCTION: "Zero Production",
  NULL_PRODUCTION: "Null Production",
  UNMAPPED: "Unmapped",
  PIPELINE_GAP: "Pipeline Gap",
  UNKNOWN: "Unknown",
  NOT_APPLICABLE: "Not Applicable",
  UPSTREAM: "Interval in window",
  NO_INTERVAL: "No interval in window",
};

export const STATUS_CLASS: Record<string, string> = {
  REPORTING: "bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-200 dark:ring-emerald-900",
  STALE: "bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700",
  MISSING: "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:ring-rose-900",
  ZERO_PRODUCTION: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-100 dark:ring-amber-900",
  NULL_PRODUCTION: "bg-sky-50 text-sky-800 ring-sky-200 dark:bg-sky-950/40 dark:text-sky-100 dark:ring-sky-900",
  UNMAPPED: "bg-violet-50 text-violet-800 ring-violet-200 dark:bg-violet-950/40 dark:text-violet-100 dark:ring-violet-900",
  PIPELINE_GAP: "bg-orange-50 text-orange-800 ring-orange-200 dark:bg-orange-950/40 dark:text-orange-100 dark:ring-orange-900",
  UNKNOWN: "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700",
  NOT_APPLICABLE: "bg-slate-50 text-slate-500 ring-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-700",
};

export const DONUT_COLOR: Record<string, string> = {
  REPORTING: "#12a150",
  STALE: "#94a3b8",
  ZERO_PRODUCTION: "#e8b339",
  MISSING: "#ef6f64",
  NULL_PRODUCTION: "#38bdf8",
  UNMAPPED: "#a78bfa",
  UNKNOWN: "#64748b",
  NOT_APPLICABLE: "#cbd5e1",
  UPSTREAM: "#12a150",
  NO_INTERVAL: "#94a3b8",
};
