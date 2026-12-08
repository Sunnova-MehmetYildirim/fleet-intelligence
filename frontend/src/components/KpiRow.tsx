import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Activity, AlertTriangle, Database, Radio, Unplug, Users } from "lucide-react";
import { NOT_AVAILABLE, formatCount, formatDay, formatLastUpdated, formatPercent } from "@/lib/format";
import { RATE_TEXT_CLASS, oemRateTone, type RateTone } from "@/lib/oemRates";
import type { Kpis } from "@/lib/types";
import { cn } from "@/lib/utils";

const RATE_ICON_CLASS: Record<RateTone, string> = {
  green: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200",
  amber: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-200",
  red: "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-200",
  muted: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-300",
};

function unitNoun(unit: string): string {
  if (unit.toLowerCase() === "pids") return "PIDs";
  return unit.toLowerCase();
}

function expectedUnit(kpis: Kpis): string {
  if (kpis.population === "commercial") return "Monitored Sites";
  if (kpis.unit === "dataloggers") return "Configured Dataloggers";
  if (kpis.unit === "sites") return "Sites";
  if (kpis.unit === "pids") return "PIDs";
  return "Expected records";
}

function unmappedTitle(kpis: Kpis): string {
  if (kpis.unit === "dataloggers") return "Unmapped Dataloggers";
  if (kpis.unit === "sites") return "Unmapped Sites";
  if (kpis.unit === "pids") return "Unmapped PIDs";
  return "Unmapped Records";
}

function share(count: number, expected: number): string {
  if (!expected) return NOT_AVAILABLE;
  return `${formatPercent(count / expected)} of expected`;
}

export function KpiRow({
  kpis,
  queried = true,
  provisional = false,
  live = false,
  snapshotAt,
  latestAvailable,
  windowLabel,
  pipelineHref,
}: {
  kpis: Kpis;
  queried?: boolean;
  provisional?: boolean;
  compact?: boolean;
  live?: boolean;
  snapshotAt?: string;
  latestAvailable?: string | null;
  windowLabel?: string;
  pipelineHref?: string;
}) {
  const closed = !queried;
  const upstreamKnown = !closed && kpis.input_of_expected != null;
  const downstreamStatus = kpis.downstream_status;
  const downstreamKnown = !closed && downstreamStatus !== "unavailable" && downstreamStatus !== "not_split" && kpis.reporting_rate != null;
  const pipelineStatus = kpis.pipeline_gap_status;
  const pipelineKnown = !closed && pipelineStatus !== "unavailable" && pipelineStatus !== "not_split" && kpis.pipeline_gaps != null;
  const unmappedKnown = !closed && kpis.unmapped != null;
  const upstreamTone = oemRateTone(upstreamKnown ? kpis.input_of_expected : null);
  const downstreamTone = oemRateTone(downstreamKnown ? kpis.reporting_rate : null);
  const noun = unitNoun(kpis.unit);

  const downstreamDetail = closed
    ? "Inventory was not queried."
    : downstreamStatus === "not_split"
      ? "Not split by OEM."
      : downstreamStatus === "unavailable" || kpis.reporting_rate == null
        ? "Downstream reporting is not available for this portfolio."
        : `${formatCount(kpis.reporting)} / ${formatCount(kpis.expected)} ${noun}`;

  const pipelineDetail = closed
    ? "Inventory was not queried."
    : pipelineStatus === "not_split"
      ? "Not available. Pipeline gaps are not split by OEM."
      : pipelineStatus === "unavailable" || kpis.pipeline_gaps == null
        ? "Matched-window pipeline evidence is not available."
        : share(kpis.pipeline_gaps, kpis.expected);

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-[var(--text)]">
          {kpis.label}
          {provisional ? (
            <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200">
              Provisional
            </span>
          ) : live ? (
            <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 ring-1 ring-emerald-200">
              Live Snowflake
            </span>
          ) : null}
        </h2>
        <p className="shrink-0 text-right text-[12px] leading-tight text-[var(--muted)]">
          <span data-testid="last-refreshed" className="block">
            Last Refreshed: {snapshotAt ? formatLastUpdated(snapshotAt) : NOT_AVAILABLE}
          </span>
          <span data-testid="latest-available" className="mt-0.5 block">
            Latest Available Data: {latestAvailable ? formatDay(latestAvailable) : NOT_AVAILABLE}
          </span>
          {windowLabel ? <span className="mt-0.5 block">SQL window: {windowLabel}</span> : null}
        </p>
      </div>
      <div data-testid="kpi-row" className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
        <Card
          testId="kpi-expected"
          icon={<Users className="h-3.5 w-3.5" />}
          iconClass="bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-200"
          title="Expected Population"
          value={closed ? NOT_AVAILABLE : formatCount(kpis.expected)}
          valueClass={closed ? "text-[var(--muted)]" : "text-slate-700 dark:text-slate-200"}
          detail={closed ? "Inventory was not queried." : expectedUnit(kpis)}
        />
        <Card
          testId="kpi-upstream"
          icon={<Radio className="h-3.5 w-3.5" />}
          iconClass={RATE_ICON_CLASS[upstreamTone]}
          title="Upstream Communication Rate"
          value={upstreamKnown ? formatPercent(kpis.input_of_expected) : NOT_AVAILABLE}
          valueClass={RATE_TEXT_CLASS[upstreamTone]}
          detail={upstreamKnown
            ? `${formatCount(kpis.input_present)} / ${formatCount(kpis.expected)} ${noun}`
            : "Upstream evidence was not read. Missing telemetry is not a confirmed physical failure."}
        />
        <Card
          testId="kpi-downstream"
          icon={<Activity className="h-3.5 w-3.5" />}
          iconClass={RATE_ICON_CLASS[downstreamTone]}
          title="Downstream Reporting Rate"
          value={downstreamKnown ? formatPercent(kpis.reporting_rate) : NOT_AVAILABLE}
          valueClass={RATE_TEXT_CLASS[downstreamTone]}
          detail={downstreamDetail}
        />
        <Card
          testId="kpi-pipeline"
          icon={<AlertTriangle className="h-3.5 w-3.5" />}
          iconClass="bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
          title="Pipeline Gaps"
          href={pipelineHref}
          value={pipelineKnown ? formatCount(kpis.pipeline_gaps) : NOT_AVAILABLE}
          valueClass={pipelineKnown ? "text-amber-700 dark:text-amber-200" : "text-[var(--muted)]"}
          detail={pipelineDetail}
        />
        <Card
          testId="kpi-unmapped"
          icon={<Unplug className="h-3.5 w-3.5" />}
          iconClass="bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-200"
          title={unmappedTitle(kpis)}
          value={unmappedKnown ? formatCount(kpis.unmapped) : NOT_AVAILABLE}
          valueClass={unmappedKnown ? "text-violet-700 dark:text-violet-200" : "text-[var(--muted)]"}
          detail={unmappedKnown ? `${share(kpis.unmapped ?? 0, kpis.expected)}. Not an equipment failure.` : NOT_AVAILABLE}
        />
        <Card
          testId="kpi-missing"
          icon={<Database className="h-3.5 w-3.5" />}
          iconClass="bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-200"
          title="Missing Telemetry"
          value={upstreamKnown ? formatCount(kpis.input_absent) : NOT_AVAILABLE}
          valueClass={upstreamKnown ? "text-rose-700 dark:text-rose-200" : "text-[var(--muted)]"}
          detail={upstreamKnown
            ? `${share(kpis.input_absent, kpis.expected)}. Upstream stage: no interval in the reporting window. Not offline.`
            : "Upstream evidence was not read. Missing telemetry is not offline."}
        />
      </div>
    </section>
  );
}

function Card({
  testId,
  icon,
  iconClass,
  title,
  value,
  valueClass,
  detail,
  href,
}: {
  testId: string;
  icon: ReactNode;
  iconClass: string;
  title: string;
  value: string;
  valueClass: string;
  detail: string;
  href?: string;
}) {
  const article = (
    <article data-testid={testId} className="flex h-full flex-col rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-3 shadow-card">
      <div className="flex items-center gap-1.5 text-[12px] font-medium leading-tight text-[var(--text)]">
        <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-md", iconClass)}>{icon}</span>
        <span>{title}</span>
      </div>
      <div className={cn("mt-2 text-[1.65rem] font-semibold leading-none tabular-nums", valueClass)}>{value}</div>
      <div className="mt-1.5 text-[12px] leading-snug text-[var(--muted)]">{detail}</div>
    </article>
  );
  if (!href) return article;
  return (
    <Link to={href} data-testid={`${testId}-link`} className="block h-full rounded-lg no-underline">
      {article}
    </Link>
  );
}
