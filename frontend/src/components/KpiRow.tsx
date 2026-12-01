import type { ReactNode } from "react";
import { Activity, AlertTriangle, Database, Radio, Unplug, Users } from "lucide-react";
import { NOT_AVAILABLE, formatCount, formatLastUpdated, formatPercent } from "@/lib/format";
import { RATE_TEXT_CLASS, oemRateTone } from "@/lib/oemRates";
import type { Kpis } from "@/lib/types";

function downstreamCards(kpis: Kpis): { count: string; countSub: string; rate: string; rateSub: string } {
  if (kpis.downstream_status === "unavailable") {
    return { count: NOT_AVAILABLE, countSub: NOT_AVAILABLE, rate: NOT_AVAILABLE, rateSub: NOT_AVAILABLE };
  }
  const notSplit = kpis.downstream_status === "not_split" || (kpis.reporting_rate == null && kpis.snowflake_unknown > 0 && kpis.snowflake_present === 0);
  if (notSplit) {
    return { count: NOT_AVAILABLE, countSub: "Not split by OEM", rate: NOT_AVAILABLE, rateSub: "Not split by OEM" };
  }
  return {
    count: formatCount(kpis.snowflake_present),
    countSub: `${formatPercent(kpis.snowflake_of_expected)} of expected`,
    rate: formatPercent(kpis.reporting_rate),
    rateSub: `${formatCount(kpis.reporting)} of ${formatCount(kpis.expected)} ${kpis.unit}`,
  };
}

function gapCard(kpis: Kpis): { value: string; sub: string } {
  if (kpis.pipeline_gaps == null) {
    if (kpis.pipeline_gap_status === "unavailable") return { value: NOT_AVAILABLE, sub: NOT_AVAILABLE };
    return { value: NOT_AVAILABLE, sub: "Not split by OEM" };
  }
  const ratio = kpis.expected ? kpis.pipeline_gaps / kpis.expected : null;
  return { value: formatCount(kpis.pipeline_gaps), sub: `${formatPercent(ratio)} of expected` };
}

export function KpiRow({
  kpis,
  compact = false,
  live = false,
  snapshotAt,
  windowLabel,
}: {
  kpis: Kpis;
  compact?: boolean;
  live?: boolean;
  snapshotAt?: string;
  windowLabel?: string;
}) {
  const unit = kpis.unit;
  const downstream = downstreamCards(kpis);
  const gap = gapCard(kpis);
  const configuredLabel = unit === "dataloggers" ? "Configured dataloggers" : unit === "sites" ? "Configured sites" : unit === "pids" ? "Configured PIDs" : "Expected systems";
  const unmappedLabel = unit === "dataloggers" ? "Unmapped dataloggers" : unit === "sites" ? "Unmapped sites" : "Unmapped records";
  const missingKnown = kpis.input_of_expected != null;
  const missingValue = missingKnown ? formatCount(kpis.input_absent) : NOT_AVAILABLE;
  const unmappedValue = kpis.unmapped == null ? NOT_AVAILABLE : formatCount(kpis.unmapped);
  const unmappedSub = kpis.unmapped == null || !kpis.expected ? NOT_AVAILABLE : `${formatPercent(kpis.unmapped / kpis.expected)} of expected`;
  return (
    <section className={compact ? "space-y-1" : "space-y-2"}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-[var(--text)]">
          {kpis.label}
          {live ? (
            <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 ring-1 ring-emerald-200">
              Live Snowflake
            </span>
          ) : null}
        </h2>
        <p className="shrink-0 text-right text-[12px] leading-tight text-[var(--muted)]">
          Last updated: {snapshotAt ? formatLastUpdated(snapshotAt) : "—"}
          {windowLabel ? <span className="mt-0.5 block">SQL window: {windowLabel}</span> : null}
        </p>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        <RateCard
          icon={<Radio className="h-5 w-5" />}
          label="Upstream Communication Rate"
          rate={kpis.input_of_expected}
          detail={missingKnown ? `${formatCount(kpis.input_present)} of ${formatCount(kpis.expected)} ${unit}` : "Upstream evidence was not read"}
        />
        <RateCard
          icon={<Activity className="h-5 w-5" />}
          label="Downstream Reporting Rate"
          rate={kpis.reporting_rate}
          detail={kpis.downstream_status === "available" ? `${formatCount(kpis.reporting)} of ${formatCount(kpis.expected)} ${unit}` : downstream.rateSub}
        />
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <Card icon={<Users className="h-4 w-4" />} tone="bg-slate-100 text-slate-700" label={configuredLabel} value={formatCount(kpis.expected)} sub="Same denominator for both rates" />
        <Card icon={<AlertTriangle className="h-4 w-4" />} tone="bg-orange-50 text-orange-700" label="Pipeline gaps" value={gap.value} sub={gap.sub} hint="Confirmed only when upstream evidence exists and downstream evidence is absent. Missing telemetry alone is not a gap." />
        <Card icon={<Unplug className="h-4 w-4" />} tone="bg-violet-50 text-violet-700" label={unmappedLabel} value={unmappedValue} sub={unmappedSub} hint="No identity map. Not an offline device." />
        <Card icon={<Database className="h-4 w-4" />} tone="bg-sky-50 text-sky-800" label="Missing telemetry" value={missingValue} sub={missingKnown ? "No upstream evidence in the SQL window" : NOT_AVAILABLE} hint="Missing telemetry is not proof of a physical communication failure." />
      </div>
      <p className="mt-1 text-right text-[12px] text-[var(--muted)]">Confirmed physical communication failures: {NOT_AVAILABLE}. Missing telemetry is not a truck roll.</p>
    </section>
  );
}

function RateCard({ icon, label, rate, detail }: { icon: ReactNode; label: string; rate: number | null; detail: string }) {
  return (
    <article className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-4 py-3 shadow-card">
      <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text)]">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">{icon}</span>
        {label}
      </div>
      <div className={`mt-1 text-4xl font-bold leading-none ${RATE_TEXT_CLASS[oemRateTone(rate)]}`}>{formatPercent(rate)}</div>
      <div className="mt-1 text-[13px] text-[var(--muted)]">{detail}</div>
    </article>
  );
}

function PercentText({ text }: { text: string }) {
  const match = text.match(/^(\d+\.\d+%|—)/);
  if (!match) return <>{text}</>;
  return (
    <>
      <span className="font-bold text-[var(--text)]">{match[1]}</span>
      {text.slice(match[1].length)}
    </>
  );
}

function Card({
  icon,
  tone,
  label,
  value,
  sub,
  hint,
  compact = false,
}: {
  icon: ReactNode;
  tone: string;
  label: string;
  value: string;
  sub: string;
  hint?: string;
  compact?: boolean;
}) {
  return (
    <article
      title={hint}
      className={
        compact
          ? "flex min-h-[8.25rem] flex-col justify-center rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-3 text-left shadow-card"
          : "rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-2 shadow-card"
      }
    >
      {compact ? (
        <>
          <div className="flex items-center gap-2">
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${tone}`}>{icon}</span>
            <span className="text-[13px] font-medium leading-tight text-[var(--text)]">{label}</span>
          </div>
          <div className="mt-2 text-center">
            <div className="text-3xl font-bold leading-none text-[var(--text)]">{value}</div>
            <div className="mt-1.5 text-[13px] text-[var(--muted)]"><PercentText text={sub} /></div>
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center gap-1.5 text-[13px] text-[var(--muted)]">
            <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded ${tone}`}>{icon}</span>
            <span className="truncate">{label}</span>
          </div>
          <div className="mt-1 text-[1.75rem] font-bold leading-none text-[var(--text)]">{value}</div>
          <div className="mt-1 text-sm text-[var(--muted)]"><PercentText text={sub} /></div>
        </>
      )}
    </article>
  );
}
