import { CoverageAndTables, DashboardCharts } from "@/components/DashboardCharts";
import { FleetComparative } from "@/components/FleetComparative";
import { FleetTelemetryDetails } from "@/components/FleetTelemetryDetails";
import { QueryBar } from "@/components/QueryBar";
import { KpiRow } from "@/components/KpiRow";
import { PageHeader } from "@/components/PageHeader";
import { OemFilterHeader } from "@/components/OemFilterHeader";
import { PortfolioOverview } from "@/components/PortfolioOverview";
import { verifiedRecoveryCounts } from "@/lib/comparative";
import { periodLabel } from "@/lib/reportingPeriod";
import { downloadCsv, useApi } from "@/lib/api";
import { filterConflict, pipelineHref, toQuery, unpackTerms } from "@/lib/filters";
import { narrowLiveOem } from "@/lib/oemSlice";
import { PORTFOLIO_CARDS, singlePortfolio } from "@/lib/portfolios";
import { useFilterControls } from "@/lib/useFilters";
import { usePortfolioSelection } from "@/lib/usePortfolioSelection";
import { usePortfolioOverviews } from "@/lib/usePortfolioOverviews";
import type { OverviewResponse } from "@/lib/types";

export function OverviewPage() {
  const { filters, onChange } = useFilterControls();
  const { selectPortfolio } = usePortfolioSelection();
  const reads = usePortfolioOverviews(filters);
  const detailId = singlePortfolio(filters.originator);
  const cardRead = detailId ? reads.find((item) => item.id === detailId) ?? null : null;
  const conflict = filterConflict(filters, "residential", { rates: true, perBook: !detailId });
  const detailNarrowed = Boolean(unpackTerms(filters.oem).length || unpackTerms(filters.fleet_type).length);
  const needsDirect = Boolean(detailId) && (detailNarrowed || !cardRead);
  const query = toQuery({ ...filters, originator: detailId }, { population: "residential" });
  const direct = useApi<OverviewResponse>(needsDirect && !conflict ? `/api/overview?${query}` : null);
  const data = conflict ? null : needsDirect ? direct.data : cardRead?.data ?? null;
  const error = needsDirect ? direct.error : cardRead?.error ?? null;
  const loading = needsDirect ? direct.loading : Boolean(cardRead?.loading);
  const liveOem = data?.data_mode === "live" && unpackTerms(filters.oem).length === 1 ? filters.oem : "";
  const residential = data ? (liveOem ? narrowLiveOem(data.residential, liveOem) : data.residential) : null;
  const windowLabel = data?.reporting_period?.label;
  const options = data?.options || reads.find((item) => item.data?.options)?.data?.options || null;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-auto pb-4">
      <PageHeader
        dense
        onExport={() => {
          const id = singlePortfolio(filters.originator);
          const books = id ? [id] : PORTFOLIO_CARDS.map((item) => item.id);
          for (const originator of books) {
            void downloadCsv(toQuery({ ...filters, originator }, { population: "residential" }), `fleet-intelligence-${originator}.csv`);
          }
        }}
        toolbar={<QueryBar filters={filters} options={options} population="residential" onChange={onChange} />}
      />
      <div className="mt-1">
        <PortfolioOverview filters={filters} reads={reads} onSelect={selectPortfolio} />
      </div>
      {detailId ? null : <FleetComparative reads={reads} />}
      {detailId ? (
        <div className="mt-3 shrink-0 space-y-2">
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
              onClear={() => onChange("oem", "")}
              showMetrics={false}
            />
          ) : null}
          {residential ? (
            <KpiRow
              kpis={residential.kpis}
              queried={residential.queried !== false}
              provisional={Boolean(residential.provisional)}
              live={data?.data_mode === "live"}
              snapshotAt={data?.snapshot_at}
              latestAvailable={data?.latest_available_on}
              windowLabel={windowLabel}
              pipelineHref={pipelineHref(filters, "residential")}
            />
          ) : null}
        </div>
      ) : null}
      {detailId && residential ? (
        <div className="mt-1 space-y-1">
          <div className="h-[280px]">
            <DashboardCharts
              block={residential}
              population="residential"
              compact
              recoveryCounts={verifiedRecoveryCounts(data)}
            />
          </div>
          <div className="h-[280px]">
            <CoverageAndTables block={residential} compact onSelectOem={(oem) => onChange("oem", oem)} detailUnavailable={data?.data_mode === "live"} />
          </div>
        </div>
      ) : null}
      {detailId ? <FleetTelemetryDetails mode="residential" population="residential" /> : null}
    </div>
  );
}

