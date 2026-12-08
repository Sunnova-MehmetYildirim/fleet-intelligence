import { ChevronRight, Code2, Search, Truck, Wifi } from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, LabelList } from "recharts";
import { DONUT_COLOR, NOT_AVAILABLE, STATUS_LABEL, formatCount, formatPercent } from "@/lib/format";
import { RATE_BAR_FILL, RATE_TEXT_CLASS, isMappingGap, oemRateTone } from "@/lib/oemRates";
import type { OverviewBlock, RecoveryCounts } from "@/lib/types";
import { RecordIdButton } from "@/components/RecordIdButton";
import { StatusChip } from "@/components/StatusChip";
import { primaryRecordId } from "@/lib/recordId";
import { Link, useSearchParams } from "react-router-dom";
import { useApp } from "@/context";
import { readFilters, toQuery } from "@/lib/filters";

function countNoun(unit: string, population: "residential" | "commercial"): string {
  if (population === "commercial" || unit === "sites") return "Sites";
  if (unit === "dataloggers") return "Dataloggers";
  return "Systems";
}

function useChartInk() {
  const { theme } = useApp();
  return theme === "dark"
    ? { tick: "#9aabba", grid: "#243140", track: "#243140", strong: "#e8eef4" }
    : { tick: "#5c6b7c", grid: "#e6e9ef", track: "#e5e7eb", strong: "#142033" };
}

function StageValueLabel({
  x = 0,
  y = 0,
  width = 0,
  value = 0,
  total,
  fill,
  muted,
}: {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  value?: number | string;
  total: number;
  fill: string;
  muted: string;
}) {
  const count = Number(value);
  const cx = Number(x) + Number(width) / 2;
  const top = Number(y);
  return (
    <g>
      <text x={cx} y={top - 14} textAnchor="middle" fill={fill} fontSize={12} fontWeight={700}>
        {formatCount(count)}
      </text>
      <text x={cx} y={top - 2} textAnchor="middle" fill={muted} fontSize={10}>
        {formatPercent(total ? count / total : null)}
      </text>
    </g>
  );
}

export function DashboardCharts({
  block,
  population,
  compact = false,
  recoveryCounts = null,
}: {
  block: OverviewBlock;
  population: "residential" | "commercial";
  compact?: boolean;
  recoveryCounts?: RecoveryCounts | null;
}) {
  const donut = block.status_distribution.map((item) => ({
    name: STATUS_LABEL[item.status] || item.status,
    status: item.status,
    value: item.count,
  }));
  const total = block.kpis.expected;
  const ink = useChartInk();
  const noun = countNoun(block.kpis.unit, population);
  const series = noun.toLowerCase();
  if (block.queried === false) {
    const reason = unavailableReason(block);
    return (
      <div className={compact ? "grid h-full min-h-0 gap-1.5 xl:grid-cols-3" : "grid gap-2 xl:grid-cols-3"} data-testid="unavailable-metrics">
        <UnavailablePanel title="Telemetry Pipeline Coverage" reason={reason} />
        <UnavailablePanel title={block.status_title || "Reporting Status Distribution"} reason={reason} />
        <RecoveryOpportunitiesPanel compact={compact} counts={recoveryCounts} population={population} />
      </div>
    );
  }
  return (
    <div className={compact ? "grid h-full min-h-0 gap-1.5 xl:grid-cols-3" : "grid gap-2 xl:grid-cols-3"}>
      <article className={compact ? "flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-[var(--line)] bg-[var(--card)] px-2.5 py-1.5 shadow-card" : "rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card"}>
        <h3 className="text-[15px] font-semibold text-[var(--text)]">Telemetry Pipeline Coverage</h3>
        <p className="line-clamp-1 text-[13px] leading-snug text-[var(--muted)]">
          {noun === "Dataloggers"
            ? "Bars count dataloggers: configured, upstream, and downstream. Unknown stages are not drawn as zero."
            : "Present counts only. Unknown and not-applicable stages are not drawn as zero."}
        </p>
        <div className={compact ? "min-h-0 flex-1" : "h-64"}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={block.stages} margin={{ top: 30, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke={ink.grid} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: ink.tick }}
                interval={0}
                tickFormatter={(label: string) => (label.length > 22 ? `${label.slice(0, 21)}…` : label)}
              />
              <YAxis tick={{ fontSize: 11, fill: ink.tick }} allowDecimals={false} width={64} tickFormatter={(value) => formatCount(Number(value))} />
              <Tooltip formatter={(value, _name, item) => {
                const stage = (item?.payload as { label?: string } | undefined)?.label || "";
                return [formatCount(Number(value)), stage ? `${stage} · ${series}` : series];
              }} />
              <Bar
                dataKey="value"
                name={noun}
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
                label={(props) => (
                  <StageValueLabel {...props} total={total} fill={ink.strong} muted={ink.tick} />
                )}
              >
                {block.stages.map((stage) => (
                  <Cell key={stage.key} fill={stage.key === "expected" ? "#94a3b8" : stage.key === "input" ? "#3b82f6" : "#12a150"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        {compact ? (
          <p className="mt-1 text-[13px] leading-snug text-[var(--muted)]">
            {block.stages.filter((stage) => stage.unknown || stage.not_applicable).map((stage) => (
              <span key={stage.key} className="mr-2">{stage.label}: {formatCount(stage.unknown)} unknown, {formatCount(stage.not_applicable)} not applicable.</span>
            ))}
            Freshness {block.freshness.map((bucket) => `${bucket.bucket} ${formatCount(bucket.count)}`).join(" · ")}.
          </p>
        ) : (
          <>
            <ul className="mt-2 space-y-1 text-xs text-[var(--muted)]">
              {block.stages.filter((stage) => stage.unknown || stage.not_applicable).map((stage) => (
                <li key={stage.key}>
                  {stage.label}: {formatCount(stage.unknown)} unknown, {formatCount(stage.not_applicable)} not applicable
                </li>
              ))}
            </ul>
            <div className="mt-3">
              <div className="text-xs font-medium text-[var(--muted)]">Freshness of the measurement clock</div>
              <div className="mt-2 space-y-1">
                {block.freshness.map((bucket) => (
                  <div key={bucket.bucket} className="flex items-center gap-2 text-xs">
                    <span className="w-28 text-[var(--muted)]">{bucket.bucket}</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <span
                        className="block h-full rounded-full bg-teal-600"
                        style={{ width: total ? `${(bucket.count / total) * 100}%` : "0%" }}
                      />
                    </span>
                    <span className="shrink-0 tabular-nums">{formatCount(bucket.count)}</span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </article>

      <article className={compact ? "flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-[var(--line)] bg-[var(--card)] px-2.5 py-1.5 shadow-card" : "rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card"}>
        <h3 className="text-[15px] font-semibold text-[var(--text)]">{block.status_title || "Reporting Status Distribution"}</h3>
        <p className="line-clamp-1 text-[13px] leading-snug text-[var(--muted)]">{block.status_caption || "One measurement status per system. Pipeline gaps are a separate count."}</p>
        <div className={compact ? "mt-1 flex min-h-0 flex-1 items-center gap-2" : "mt-2 flex items-center gap-3"}>
          <div className={compact ? "relative h-full min-h-[8.5rem] w-[46%] shrink-0" : "relative h-56 w-56 shrink-0"}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={donut} dataKey="value" nameKey="name" innerRadius={compact ? "52%" : 62} outerRadius={compact ? "78%" : 84} stroke="none">
                  {donut.map((entry) => (
                    <Cell key={entry.status} fill={DONUT_COLOR[entry.status] || "#94a3b8"} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <div className={compact ? "text-base font-semibold leading-none" : "text-2xl font-semibold"}>{formatCount(total)}</div>
              <div className="text-[13px] text-[var(--muted)]">{noun}</div>
            </div>
          </div>
          <ul className={compact ? "min-w-0 flex-1 space-y-0.5 text-[13px]" : "min-w-0 flex-1 space-y-1 text-sm"}>
            {donut.map((entry) => (
              <li key={entry.status} className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: DONUT_COLOR[entry.status] }} />
                  <span className="truncate">{entry.name}</span>
                </span>
                <span className="shrink-0 tabular-nums text-[var(--muted)]">
                  {formatCount(entry.value)}{" "}
                  <span className="font-bold text-[var(--text)]">({formatPercent(total ? entry.value / total : null)})</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </article>

      <RecoveryOpportunitiesPanel compact={compact} counts={recoveryCounts} population={population} />
    </div>
  );
}

const RECOVERY_ROWS: {
  key: keyof RecoveryCounts;
  label: string;
  detail: string;
  icon: typeof Code2;
  tone: string;
}[] = [
  { key: "backend", label: "Backend Fixes", detail: "Software, data, and pipeline fixes (no homeowner contact)", icon: Code2, tone: "bg-emerald-50 text-emerald-700" },
  { key: "remote", label: "Remote Recovery", detail: "Potential recovery without a truck roll (may require homeowner contact)", icon: Wifi, tone: "bg-sky-50 text-sky-700" },
  { key: "truck_roll", label: "Truck Roll Candidates", detail: "On-site intervention likely required", icon: Truck, tone: "bg-amber-50 text-amber-700" },
  { key: "needs_investigation", label: "Needs Investigation", detail: "Insufficient diagnostic evidence. Requires deeper review before classification.", icon: Search, tone: "bg-slate-100 text-slate-600" },
];

function unavailableReason(block: OverviewBlock): string {
  return block.exception_note || block.status_caption || block.spear?.note || "Not Available. This population was not queried.";
}

function UnavailablePanel({ title, reason }: { title: string; reason: string }) {
  return (
    <article className="rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card">
      <h3 className="text-[15px] font-semibold text-[var(--text)]">{title}</h3>
      <p className="mt-2 text-[13px] leading-snug text-[var(--muted)]">{reason}</p>
    </article>
  );
}

function RecoveryOpportunitiesPanel({
  compact = false,
  counts = null,
  population,
}: {
  compact?: boolean;
  counts?: RecoveryCounts | null;
  population: "residential" | "commercial";
}) {
  const [params] = useSearchParams();
  function href(category?: string) {
    const next = new URLSearchParams(params);
    next.set("recovery_scope", population);
    next.delete("page");
    if (population === "commercial") next.delete("originator");
    if (category) next.set("category", category);
    return `/recovery?${next.toString()}`;
  }
  return (
    <article className={compact ? "flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-emerald-200 bg-[var(--card)] px-2.5 py-1.5 shadow-card" : "rounded-lg border border-emerald-200 bg-[var(--card)] p-3 shadow-card"}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold text-[var(--text)]">Recovery Opportunities</h3>
          <p className="text-[12px] leading-tight text-[var(--muted)]">
            {population === "commercial"
              ? "Potential recovery paths for non-reporting sites"
              : "Potential recovery paths for non-reporting dataloggers"}
          </p>
        </div>
        <Link to={href()} className="shrink-0 text-xs font-medium text-[var(--green)]">View All →</Link>
      </div>
      <ul className="mt-1 min-h-0 flex-1 space-y-1 overflow-auto">
        {RECOVERY_ROWS.map((row) => (
          <li key={row.key}>
            <Link to={href(row.key)} className="flex items-center gap-2 rounded-md border border-[var(--line)] px-2 py-1 hover:border-[var(--green)]">
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${row.tone}`}>
                <row.icon className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold leading-tight text-[var(--text)]">{row.label}</span>
                <span className="block truncate text-[11px] leading-tight text-[var(--muted)]">{row.detail}</span>
              </span>
              <span data-testid={`dashboard-recovery-${row.key}`} className={counts && counts[row.key] != null ? "shrink-0 text-[13px] font-semibold tabular-nums text-[var(--text)]" : "shrink-0 text-[12px] font-medium text-[var(--muted)]"}>{counts && counts[row.key] != null ? formatCount(counts[row.key]) : NOT_AVAILABLE}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[11px] leading-snug text-[var(--muted)]">Counts stay Not Available until diagnostic evidence supports a class. Missing telemetry alone is not a truck roll.</p>
    </article>
  );
}

function OemCountCells({
  row,
  compact,
}: {
  row: OverviewBlock["oems"][number];
  compact: boolean;
}) {
  const tone = RATE_TEXT_CLASS[oemRateTone(row.coverage)];
  const pad = compact ? "whitespace-nowrap py-0.5 pr-1" : "whitespace-nowrap py-1.5 pr-2";
  const snowflake = row.snowflake_unknown && !row.snowflake_present ? NOT_AVAILABLE : formatCount(row.snowflake_present);
  return (
    <>
      <td className={pad}>{formatCount(row.expected)}</td>
      <td className={pad}>
        {formatCount(row.input_present)}
        {row.input_unknown ? <span className="text-[var(--muted)]"> +{formatCount(row.input_unknown)} unk</span> : null}
      </td>
      <td className={row.snowflake_unknown && !row.snowflake_present ? `${pad} text-[var(--muted)]` : pad}>{snowflake}</td>
      <td className={`${pad} text-right font-bold ${tone}`}>{formatPercent(row.coverage)}</td>
    </>
  );
}

function liveExceptionExplanation(block: OverviewBlock): string {
  if (block.exception_note) return block.exception_note;
  if (block.kpis.population === "commercial" || block.queried === false) {
    return "Not Available. Commercial sites were not queried.";
  }
  if (block.kpis.pipeline_gaps == null && block.kpis.pipeline_gap_status === "not_split") {
    const unmapped = block.kpis.unmapped
      ? ` ${formatCount(block.kpis.unmapped)} dataloggers have no live meter row (unmapped, not offline).`
      : "";
    return `Pipeline gaps are not split by OEM. Downstream intervals are joined on the parent system, not by monitor serial.${unmapped}`;
  }
  if (block.kpis.pipeline_gaps == null) {
    return `${formatCount(block.kpis.input_absent)} dataloggers have no upstream interval in PRODUCTION_DAILY_SYS for this period. That is missing upstream evidence, not an offline device. Individual monitors were not loaded.`;
  }
  return `Pipeline-gap monitors were not loaded. The pipeline gap count is ${formatCount(block.kpis.pipeline_gaps)}: an upstream interval in PRODUCTION_DAILY_SYS and actual_intervals_7day = 0 on the parent system. ${formatCount(block.kpis.unmapped)} dataloggers have no live meter row. That is a mapping gap, not an offline device.`;
}

function exceptionCaption(block: OverviewBlock, shown: number, compact: boolean): string {
  const total = formatCount(block.exception_count);
  const note = block.exception_note ? ` ${block.exception_note}` : "";
  if (block.exception_metric === "pipeline_gaps") {
    return compact
      ? `Showing ${shown} of ${total} pipeline-gap monitors.${note} Last report is the measurement date, not ingestion.`
      : `${total} pipeline-gap monitors.${note} Last report is the measurement date, not ingestion.`;
  }
  if (block.exception_metric === "input_absent") {
    return `Showing ${shown} of ${total} dataloggers with no upstream interval in PRODUCTION_DAILY_SYS.${note} Last report is the measurement date, not ingestion.`;
  }
  if (block.exception_metric === "unmapped") {
    return `Showing ${shown} of ${total} unmapped dataloggers.${note} Last report is the measurement date, not ingestion.`;
  }
  return compact
    ? `Showing ${shown} of ${total} exceptions. Last report is the measurement date, not ingestion.`
    : `${total} exceptions in this population. Last report is the measurement date, not ingestion.`;
}

export function CoverageAndTables({
  block,
  compact = false,
  onSelectOem,
  detailUnavailable = false,
}: {
  block: OverviewBlock;
  compact?: boolean;
  onSelectOem?: (oem: string) => void;
  detailUnavailable?: boolean;
}) {
  const ink = useChartInk();
  const [params] = useSearchParams();
  if (block.queried === false) {
    const reason = block.exception_note || block.status_caption || "Not Available. This population was not queried.";
    const oemTitle = block.kpis.population === "commercial" ? "OEM reporting" : "Reporting by OEM";
    const exceptionTitle = block.kpis.population === "commercial" ? "Site exceptions" : "Exceptions";
    return (
      <div className={compact ? "grid h-full min-h-0 items-stretch gap-1.5 xl:grid-cols-3" : "grid gap-2 xl:grid-cols-3"}>
        <UnavailablePanel title={block.group_title || "Reporting"} reason={reason} />
        <UnavailablePanel title={oemTitle} reason={reason} />
        <UnavailablePanel title={exceptionTitle} reason={reason} />
      </div>
    );
  }
  const filters = readFilters(params);
  const exceptionPopulation = block.kpis.population === "commercial" ? "commercial" : "residential";
  const viewAll = `/explorer?${toQuery(filters, { population: exceptionPopulation, exceptions_only: "1", page: "1" })}`;
  const idLabel = block.kpis.unit === "dataloggers" ? "Datalogger" : block.group_kind === "originator" ? "System ID" : "Site ID";
  const expectedHeader = block.kpis.unit === "dataloggers" ? "Dataloggers" : "Expected";
  const inputHeader = block.kpis.unit === "dataloggers" ? "Upstream" : "Input";
  const oemRows = block.oems.filter((row) => !isMappingGap(row.key));
  const gapRows = block.oems.filter((row) => isMappingGap(row.key));
  const chartRows = block.groups.filter((row) => !isMappingGap(row.key)).map((row) => ({
    name: row.key,
    rate: row.coverage,
    coverage: row.coverage == null ? 0 : Math.round(row.coverage * 1000) / 10,
    label: formatPercent(row.coverage),
  }));
  const visible = (detailUnavailable
    ? block.exceptions.filter((row) => row.data_mode !== "mock" && !String(row.system_id).startsWith("SYS-"))
    : block.exceptions);
  const shown = compact ? visible.slice(0, 5) : visible.slice(0, 10);
  const explanation = shown.length === 0 && (detailUnavailable || block.exception_note)
    ? (block.exception_note || liveExceptionExplanation(block))
    : null;
  const coverageCaption = block.kpis.unit === "dataloggers"
    ? "Coverage is the upstream communication rate for configured dataloggers. Unknown is excluded from the rate."
    : `${block.group_title}. Unknown is excluded from the rate, not counted as zero.${block.group_kind === "originator" ? " Commercial sites are not an originator and are not on this chart." : " Commercial sites have no residential originator."}`;
  return (
    <div className={compact ? "grid h-full min-h-0 items-stretch gap-1.5 xl:grid-cols-3" : "grid gap-2 xl:grid-cols-3"}>
      <article className={compact ? "flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-[var(--line)] bg-[var(--card)] px-2.5 py-1.5 shadow-card" : "rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card"}>
        <h3 className="text-[15px] font-semibold text-[var(--text)]">{block.group_title}</h3>
        <p className="line-clamp-2 text-[13px] leading-snug text-[var(--muted)]">{coverageCaption}</p>
        <div className={compact ? "min-h-0 flex-1" : "h-56"}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartRows} layout="vertical" margin={{ left: 4, right: 88, top: 4, bottom: 4 }}>
              <XAxis type="number" domain={[0, 100]} hide />
              <YAxis
                type="category"
                dataKey="name"
                width={108}
                tick={{ fontSize: 11, fill: ink.tick }}
                tickFormatter={(name: string) => (name.length > 16 ? `${name.slice(0, 15)}…` : name)}
              />
              <Tooltip formatter={(_value, _name, item) => {
                const row = item?.payload as { name?: string; label?: string } | undefined;
                return [row?.label || NOT_AVAILABLE, row?.name ? `${row.name} coverage` : "Coverage"];
              }} />
              <Bar
                dataKey="coverage"
                name="Coverage"
                barSize={compact ? 14 : 12}
                radius={6}
                isAnimationActive={false}
                className={onSelectOem ? "cursor-pointer" : undefined}
                onClick={(item) => {
                  const name = item && typeof item === "object" && "payload" in item ? (item.payload as { name?: string })?.name : (item as { name?: string } | undefined)?.name;
                  if (name && onSelectOem && !isMappingGap(name)) onSelectOem(name);
                }}
              >
                {chartRows.map((row) => (
                  <Cell key={row.name} fill={RATE_BAR_FILL[oemRateTone(row.rate)]} />
                ))}
                <LabelList
                  dataKey="label"
                  position="right"
                  content={(props) => {
                    const view = props as { x?: number; y?: number; width?: number; height?: number; value?: string; index?: number };
                    const tone = oemRateTone(chartRows[view.index ?? 0]?.rate);
                    return (
                      <text
                        x={Number(view.x) + Number(view.width) + 6}
                        y={Number(view.y) + Number(view.height) / 2}
                        dominantBaseline="middle"
                        fill={RATE_BAR_FILL[tone]}
                        fontSize={12}
                        fontWeight={700}
                      >
                        {view.value}
                      </text>
                    );
                  }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        {gapRows.length ? (
          <p className="mt-1 text-[12px] leading-snug text-[var(--muted)]">
            {gapRows.map((row) => `${row.key} (${formatCount(row.expected)} dataloggers)`).join(", ")} is a mapping gap with no DATA_SOURCE_SITE_METER row. It is not an OEM and is listed under the table.
          </p>
        ) : null}
      </article>
      <article className={compact ? "flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-[var(--line)] bg-[var(--card)] px-2.5 py-1.5 shadow-card" : "rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card"}>
        <h3 className="shrink-0 text-[15px] font-semibold text-[var(--text)]">Reporting by OEM</h3>
        <div className={compact ? "mt-0.5 min-h-0 flex-1 overflow-auto" : "mt-3 overflow-x-auto"}>
          <table className={compact ? "w-full table-fixed text-left text-[12px] leading-tight" : "w-full text-left text-sm"}>
            <thead className="bg-slate-50 text-[var(--text)] dark:bg-white/[0.06]">
              <tr>
                <th className={compact ? "w-[26%] py-1 pr-1 font-bold tracking-tight" : "py-1.5 font-bold"}>OEM</th>
                <th className={compact ? "w-[16%] py-1 pr-1 font-bold tracking-tight" : "py-1.5 font-bold"}>{expectedHeader}</th>
                <th className={compact ? "w-[18%] py-1 pr-1 font-bold tracking-tight" : "py-1.5 font-bold"}>{inputHeader}</th>
                <th className={compact ? "w-[20%] py-1 pr-1 font-bold tracking-tight" : "py-1.5 font-bold"}>Snowflake</th>
                <th className={compact ? "w-[20%] py-1 text-right font-bold tracking-tight" : "py-1.5 font-bold"}>Coverage</th>
              </tr>
            </thead>
            <tbody>
              {oemRows.map((row) => (
                <tr
                  key={row.key}
                  className={`border-t border-[var(--line)] ${onSelectOem ? "group cursor-pointer hover:bg-[var(--green-soft)]" : ""}`}
                  onClick={onSelectOem ? () => onSelectOem(row.key) : undefined}
                >
                  <td className={compact ? "max-w-[8.5rem] overflow-hidden py-0.5 pr-1" : "py-1.5 pr-2"} title={row.key}>
                    {onSelectOem ? (
                      <button
                        type="button"
                        className="inline-flex max-w-full min-w-0 cursor-pointer items-center gap-0.5 overflow-hidden rounded-sm border-0 bg-transparent p-0 text-left font-medium text-[var(--green)] underline-offset-2 hover:underline group-hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--green)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--card)]"
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelectOem(row.key);
                        }}
                      >
                        <span className="min-w-0 truncate">{row.key}</span>
                        <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </button>
                    ) : (
                      <span className={compact ? "block truncate" : undefined}>{row.key}</span>
                    )}
                  </td>
                  <OemCountCells row={row} compact={compact} />
                </tr>
              ))}
              {gapRows.length ? (
                <tr>
                  <td colSpan={5} className="border-t border-[var(--line)] pt-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                    Mapping gap — no DATA_SOURCE_SITE_METER row
                  </td>
                </tr>
              ) : null}
              {gapRows.map((row) => (
                <tr key={row.key} className="border-t border-[var(--line)] bg-slate-50/70 dark:bg-white/[0.03]">
                  <td className={compact ? "max-w-[8.5rem] overflow-hidden py-0.5 pr-1 text-[var(--muted)]" : "py-1.5 pr-2 text-[var(--muted)]"} title={row.key}>
                    <span className={compact ? "block truncate" : undefined}>{row.key}</span>
                  </td>
                  <OemCountCells row={row} compact={compact} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
      <article className={compact ? "flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-[var(--line)] bg-[var(--card)] px-2.5 py-1.5 shadow-card" : "rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card"}>
        <div className="flex shrink-0 items-center justify-between">
          <h3 className="text-[15px] font-semibold text-[var(--text)]">{block.kpis.unit === "dataloggers" ? "Datalogger Exceptions" : "Exceptions"}</h3>
          <Link to={viewAll} className="text-xs font-medium text-[var(--green)]">View All</Link>
        </div>
        {explanation ? (
          <p className="mt-2 text-[13px] leading-snug text-[var(--muted)]">{explanation}</p>
        ) : (
          <>
            <table className={compact ? "mt-1 w-full text-left text-[13px] leading-tight" : "mt-2 w-full text-left text-sm"}>
              <thead className="bg-slate-50 text-[var(--text)] dark:bg-white/[0.06]">
                <tr>
                  <th className="py-1 font-bold">{idLabel}</th>
                  <th className="py-1 font-bold">Originator</th>
                  <th className="py-1 font-bold">OEM</th>
                  <th className="py-1 font-bold">Status</th>
                  <th className="py-1 font-bold">Last Report</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.monitor_asset_id || row.meter_serial || row.system_id} className="border-t border-[var(--line)]">
                    <td className={compact ? "py-0.5 font-medium" : "py-2 font-medium"}>
                      <RecordIdButton id={primaryRecordId(row)} />
                    </td>
                    <td>{row.originator || "—"}</td>
                    <td>{row.oem_display}</td>
                    <td>
                      <span className="inline-flex flex-wrap gap-1">
                        <StatusChip status={row.reporting_status} />
                        {row.pipeline_gap && row.reporting_status !== "PIPELINE_GAP" ? <StatusChip status="PIPELINE_GAP" /> : null}
                      </span>
                    </td>
                    <td>{row.last_measurement_on || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-[13px] text-[var(--muted)]">{exceptionCaption(block, shown.length, compact)}</p>
          </>
        )}
      </article>
    </div>
  );
}
