import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { CoverageAndTables, DashboardCharts } from "@/components/DashboardCharts";
import { FleetTelemetryDetails } from "@/components/FleetTelemetryDetails";
import { QueryBar } from "@/components/QueryBar";
import { KpiRow } from "@/components/KpiRow";
import { PageHeader } from "@/components/PageHeader";
import { OemFilterHeader } from "@/components/OemFilterHeader";
import { commercialNotQueried } from "@/lib/availability";
import { NOT_AVAILABLE } from "@/lib/format";
import { periodLabel } from "@/lib/reportingPeriod";
import { PopulationBanner } from "@/components/PopulationBanner";
import { downloadCsv, useApi } from "@/lib/api";
import { toQuery } from "@/lib/filters";
import { sliceLiveOem } from "@/lib/oemSlice";
import { useFilterControls } from "@/lib/useFilters";
import type { OverviewResponse, RecoverySummary } from "@/lib/types";

const RECOVERY_CELLS: { key: keyof RecoverySummary["counts"]; label: string }[] = [
  { key: "backend", label: "Backend" },
  { key: "remote", label: "Remote" },
  { key: "truck_roll", label: "Truck roll" },
  { key: "needs_investigation", label: "Investigate" },
];

export function OverviewPage() {
  const { filters, onChange } = useFilterControls();
  const [scope, setScope] = useState<"residential" | "commercial">("residential");
  const query = toQuery(filters, { population: scope });
  const { data, error, loading } = useApi<OverviewResponse>(`/api/overview?${query}`);
  const liveOem = data?.data_mode === "live" ? filters.oem : "";
  const residential = data ? (liveOem ? sliceLiveOem(data.residential, liveOem) : data.residential) : null;
  const block = data ? (scope === "commercial" ? data.commercial : residential) : null;
  const commercialOff = data
    ? commercialNotQueried({
        dataMode: data.data_mode,
        queried: data.commercial.queried ?? data.banner.commercial_queried,
        unit: data.banner.commercial_unit,
      })
    : false;
  const windowLabel = data?.reporting_period?.label;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-auto pb-4">
      <PageHeader
        dense
        onExport={() => downloadCsv(toQuery(filters, { population: scope }))}
        toolbar={<QueryBar filters={filters} options={data?.options || null} population={scope} onChange={onChange} />}
      />
      <div className="mt-0.5 shrink-0 space-y-0.5">
        {data && !(liveOem && residential) ? (
          <PopulationBanner
            residential={residential ? residential.kpis.expected : data.banner.residential_expected}
            commercial={commercialOff ? null : data.banner.commercial_expected}
            residentialLabel={data.banner.residential_label}
            residentialUnit={data.banner.residential_unit}
            commercialLabel={data.banner.commercial_label}
            commercialUnit={data.banner.commercial_unit}
            active={scope}
            onSelect={setScope}
          />
        ) : null}
        {error ? <p className="text-sm text-rose-700">{error}</p> : null}
        {loading && !data ? <p className="text-sm text-[var(--muted)]">Loading…</p> : null}
        {liveOem && residential ? (
          <OemFilterHeader
            name={residential.kpis.label}
            configured={residential.kpis.expected}
            upstream={residential.kpis.input_present}
            upstreamRate={residential.kpis.input_of_expected}
            downstream={null}
            downstreamRate={residential.kpis.reporting_rate}
            periodLabel={periodLabel(filters)}
            fleet={filters.originator}
            fleets={data?.options.originators || []}
            onFleet={(value) => onChange("originator", value)}
            onClear={() => onChange("oem", "")}
          />
        ) : commercialOff && scope === "commercial" ? (
          <p className="rounded-md border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--muted)]">Commercial sites. {NOT_AVAILABLE}</p>
        ) : block ? <KpiRow kpis={block.kpis} compact live={data?.data_mode === "live"} snapshotAt={data?.snapshot_at} windowLabel={windowLabel} /> : null}
        {data?.recovery && data.data_mode !== "live" ? <RecoveryStrip summary={data.recovery[scope]} /> : null}
      </div>
      {commercialOff && scope === "commercial" ? null : block ? (
        <div className="mt-1 space-y-1">
          <div className="h-[280px]">
            <DashboardCharts block={block} population={scope} compact />
          </div>
          <div className="h-[280px]">
            <CoverageAndTables block={block} compact onSelectOem={(oem) => onChange("oem", oem)} detailUnavailable={data?.data_mode === "live"} />
          </div>
        </div>
      ) : null}
      <FleetTelemetryDetails mode={scope === "commercial" ? "commercial" : "residential"} population={scope} />
    </div>
  );
}

function RecoveryStrip({ summary }: { summary: RecoverySummary }) {
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  search.set("recovery_scope", summary.population);
  return (
    <Link
      to={{ pathname: "/recovery", search: search.toString() }}
      data-testid="recovery-summary"
      className="flex h-7 items-center gap-2 overflow-hidden rounded-md border border-[var(--line)] bg-[var(--card)] px-2 text-[12px] leading-none text-[var(--text)] shadow-card"
    >
      <span className="shrink-0 font-semibold">Recovery</span>
      <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 ring-1 ring-amber-200">Provisional</span>
      {RECOVERY_CELLS.map((cell) => (
        <span key={cell.key} className="shrink-0 text-[var(--muted)]">
          {cell.label} <span className="font-bold text-[var(--text)]">{summary.counts[cell.key]}</span>
        </span>
      ))}
      <span className="ml-auto truncate text-[var(--muted)]">Potential only. Not verified restores.</span>
    </Link>
  );
}
