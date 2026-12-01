import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { DashboardCharts, CoverageAndTables } from "@/components/DashboardCharts";
import { FleetTelemetryDetails } from "@/components/FleetTelemetryDetails";
import { QueryBar } from "@/components/QueryBar";
import { KpiRow } from "@/components/KpiRow";
import { OemFilterHeader } from "@/components/OemFilterHeader";
import { commercialNotQueried } from "@/lib/availability";
import { NOT_AVAILABLE } from "@/lib/format";
import { periodLabel } from "@/lib/reportingPeriod";
import { PageHeader } from "@/components/PageHeader";
import { downloadCsv, useApi } from "@/lib/api";
import { toQuery } from "@/lib/filters";
import { sliceLiveOem } from "@/lib/oemSlice";
import { useFilterControls } from "@/lib/useFilters";
import type { FilterOptions, OverviewResponse } from "@/lib/types";

export function SystemsPage({ mode }: { mode: "residential" | "commercial" | "explorer" }) {
  const { filters, onChange } = useFilterControls();
  const [params] = useSearchParams();
  const [tableOptions, setTableOptions] = useState<FilterOptions | null>(null);
  const requested = params.get("population");
  const population = mode === "explorer"
    ? (requested === "residential" || requested === "commercial" ? requested : "all")
    : mode;
  const overviewQuery = toQuery(filters, { population });
  const overview = useApi<OverviewResponse>(mode === "explorer" ? null : `/api/overview?${overviewQuery}`);
  const liveOem = overview.data?.data_mode === "live" && mode === "residential" ? filters.oem : "";
  const residential = overview.data ? (liveOem ? sliceLiveOem(overview.data.residential, liveOem) : overview.data.residential) : null;
  const block = overview.data ? (mode === "commercial" ? overview.data.commercial : residential) : null;
  const commercialOff = overview.data
    ? commercialNotQueried({
        dataMode: overview.data.data_mode,
        queried: overview.data.commercial.queried ?? overview.data.banner.commercial_queried,
        unit: overview.data.banner.commercial_unit,
      })
    : false;
  const showBlock = block && !(commercialOff && mode === "commercial");

  return (
    <div>
      <PageHeader
        onExport={() => downloadCsv(toQuery(filters, { population }))}
        tabs={mode !== "explorer"}
        toolbar={<QueryBar filters={filters} options={overview.data?.options || tableOptions} population={population} onChange={onChange} />}
      />
      <div className="mt-2 space-y-2">
        {mode === "explorer" ? (
          <>
            <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
              <input
                type="checkbox"
                checked={filters.include_excluded === "1"}
                onChange={(event) => onChange("include_excluded", event.target.checked ? "1" : "")}
              />
              Include rows outside the denominator
            </label>
          </>
        ) : null}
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
            fleets={overview.data?.options.originators || []}
            onFleet={(value) => onChange("originator", value)}
            onClear={() => onChange("oem", "")}
          />
        ) : null}
        {commercialOff && mode === "commercial" ? (
          <p className="rounded-md border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--muted)]">Commercial sites. {NOT_AVAILABLE}</p>
        ) : null}
        {showBlock && block ? (
          <>
            {liveOem ? null : <KpiRow kpis={block.kpis} snapshotAt={overview.data?.snapshot_at} windowLabel={overview.data?.reporting_period?.label} />}
            <DashboardCharts block={block} population={mode === "commercial" ? "commercial" : "residential"} />
            <CoverageAndTables
              block={block}
              detailUnavailable={overview.data?.data_mode === "live"}
              onSelectOem={mode === "residential" ? (oem) => onChange("oem", oem) : undefined}
            />
          </>
        ) : null}
        <FleetTelemetryDetails mode={mode} population={population} onOptions={setTableOptions} />
      </div>
    </div>
  );
}

