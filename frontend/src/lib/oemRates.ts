/** OEM communication-rate colors. Change the cutoffs here; they are ratios, not percents. */
export const OEM_RATE_THRESHOLDS = {
  greenMin: 0.8,
  amberMin: 0.5,
} as const;

export type RateTone = "green" | "amber" | "red" | "muted";

export function oemRateTone(rate: number | null | undefined): RateTone {
  if (rate == null || Number.isNaN(rate)) return "muted";
  if (rate >= OEM_RATE_THRESHOLDS.greenMin) return "green";
  if (rate >= OEM_RATE_THRESHOLDS.amberMin) return "amber";
  return "red";
}

export const RATE_BAR_FILL: Record<RateTone, string> = {
  green: "#12a150",
  amber: "#e8b339",
  red: "#ef6f64",
  muted: "#94a3b8",
};

export const RATE_TEXT_CLASS: Record<RateTone, string> = {
  green: "text-[var(--green)]",
  amber: "text-amber-700 dark:text-amber-200",
  red: "text-rose-700 dark:text-rose-200",
  muted: "font-medium text-[var(--muted)]",
};

/** Installed monitors with no DATA_SOURCE_SITE_METER row. Not a manufacturer. */
export const MAPPING_GAP_LABEL = "No live meter row";

export function isMappingGap(key: string): boolean {
  return key.trim().toLowerCase() === MAPPING_GAP_LABEL.toLowerCase();
}
