import type { OverviewBlock } from "@/lib/types";

function emptyKpis(block: OverviewBlock, label: string): OverviewBlock["kpis"] {
  return {
    ...block.kpis,
    label,
    expected: 0,
    input_present: 0,
    input_unknown: 0,
    input_absent: 0,
    input_of_expected: null,
    snowflake_present: 0,
    snowflake_unknown: 0,
    snowflake_absent: 0,
    snowflake_not_applicable: 0,
    reporting: 0,
    reporting_rate: null,
    snowflake_of_expected: null,
    pipeline_gaps: null,
    unmapped: null,
    downstream_status: "not_split",
    pipeline_gap_status: "not_split",
  };
}

/**
 * Use the payload's own KPIs when this block is already the selected OEM.
 * Slice only a multi-OEM book. Re-slicing an OEM response would replace the
 * API unmapped count with the row flag.
 */
export function narrowLiveOem(block: OverviewBlock, oem: string): OverviewBlock {
  const needle = oem.trim().toLowerCase();
  const rows = block.oems.filter((row) => row.key.toLowerCase() === needle);
  if (rows.length === 1 && rows[0].expected === block.kpis.expected && block.oems.length === 1) return block;
  return sliceLiveOem(block, oem);
}

/** Narrow a live overview block to one OEM using the counts already on that row. */
export function sliceLiveOem(block: OverviewBlock, oem: string): OverviewBlock {
  const row = block.oems.find((item) => item.key.toLowerCase() === oem.trim().toLowerCase());
  if (!row) {
    return {
      ...block,
      kpis: emptyKpis(block, oem),
      stages: [
        { key: "expected", label: "Configured", value: 0, unknown: 0, not_applicable: 0 },
        { key: "input", label: "Upstream", value: 0, unknown: 0, not_applicable: 0 },
      ],
      status_distribution: [],
      status_title: "Upstream in the window",
      status_caption: "This OEM is not in the Snowflake cut.",
      groups: [],
      oems: [],
      freshness: [],
      exceptions: [],
      exception_count: null,
      exception_note: "This OEM is not in the Snowflake cut.",
      exception_metric: null,
    };
  }
  const configured = row.expected;
  const upstream = row.input_present;
  return {
    ...block,
    kpis: {
      ...block.kpis,
      label: row.key,
      expected: configured,
      input_present: upstream,
      input_unknown: 0,
      input_absent: configured - upstream,
      input_of_expected: row.coverage,
      snowflake_present: 0,
      snowflake_unknown: configured,
      snowflake_absent: 0,
      snowflake_not_applicable: 0,
      reporting: 0,
      reporting_rate: null,
      snowflake_of_expected: null,
      pipeline_gaps: null,
      unmapped: row.unmapped,
      downstream_status: "not_split",
      pipeline_gap_status: "not_split",
    },
    stages: [
      { key: "expected", label: "Configured", value: configured, unknown: 0, not_applicable: 0 },
      { key: "input", label: "Upstream", value: upstream, unknown: 0, not_applicable: 0 },
    ],
    status_distribution: [
      { status: "UPSTREAM", count: upstream },
      { status: "NO_INTERVAL", count: configured - upstream },
    ],
    status_title: "Upstream in the window",
    status_caption: "Downstream status is not split by OEM.",
    groups: [row],
    oems: [row],
    freshness: [
      { bucket: "Interval in window", count: upstream },
      { bucket: "No interval in window", count: configured - upstream },
    ],
    exceptions: block.oems.length <= 1 ? block.exceptions : [],
    exception_count: block.oems.length <= 1 ? block.exception_count : null,
    exception_note: block.oems.length <= 1
      ? block.exception_note
      : row.key === "No live meter row"
        ? `${configured.toLocaleString()} dataloggers have no live meter row. That is a mapping gap, not an offline device.`
        : "Pipeline gaps are not split by OEM. Downstream intervals are joined on the parent system, not by monitor serial.",
    exception_metric: block.oems.length <= 1 ? block.exception_metric : null,
  };
}
