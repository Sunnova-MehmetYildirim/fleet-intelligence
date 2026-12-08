import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { DashboardCharts, CoverageAndTables } from "@/components/DashboardCharts";
import { FleetComparative } from "@/components/FleetComparative";
import { FleetTelemetryDetails } from "@/components/FleetTelemetryDetails";
import { QueryBar } from "@/components/QueryBar";
import { KpiRow } from "@/components/KpiRow";
import { OemFilterHeader } from "@/components/OemFilterHeader";
import { PortfolioOverview } from "@/components/PortfolioOverview";
import { verifiedRecoveryCounts } from "@/lib/comparative";
import { commercialNotQueried } from "@/lib/availability";
import { NOT_AVAILABLE } from "@/lib/format";
import { periodLabel } from "@/lib/reportingPeriod";
import { PageHeader } from "@/components/PageHeader";
import { downloadCsv, useApi } from "@/lib/api";
import { filterConflict, pipelineHref, toQuery, unpackTerms, type FilterState } from "@/lib/filters";
import { narrowLiveOem } from "@/lib/oemSlice";
import { PORTFOLIO_CARDS, singlePortfolio } from "@/lib/portfolios";
import { useFilterControls } from "@/lib/useFilters";
import { usePortfolioOverviews } from "@/lib/usePortfolioOverviews";
import { usePortfolioSelection } from "@/lib/usePortfolioSelection";
import type { FilterOptions, Kpis, OverviewResponse } from "@/lib/types";

const CLOSED_COMMERCIAL: Kpis = {
  population: "commercial",
  label: "Commercial sites",
  unit: "sites",
  expected: 0,
  input_present: 0,
  input_unknown: 0,
  input_absent: 0,
  input_not_applicable: 0,
  snowflake_present: 0,
  snowflake_unknown: 0,
  snowflake_absent: 0,
  snowflake_not_applicable: 0,
  reporting: 0,
  reporting_rate: null,
  pipeline_gaps: null,
  unmapped: null,
  input_of_expected: null,
  snowflake_of_expected: null,
  downstream_status: "unavailable",
  pipeline_gap_status: "unavailable",
};

export function SystemsPage({ mode }: { mode: "residential" | "commercial" | "explorer" }) {
  if (mode === "residential") return <ResidentialSegment />;
  if (mode === "commercial") return <CommercialSegment />;
  return <ExplorerSegment />;
}

function ResidentialSegment() {
  const { filters, onChange } = useFilterControls();
  const { selectPortfolio } = usePortfolioSelection();
  const reads = usePortfolioOverviews(filters);
  const detailId = singlePortfolio(filters.originator);
  const cardRead = detailId ? reads.find((item) => item.id === detailId) ?? null : null;
  const fleet = unpackTerms(filters.fleet_type).filter((value) => value !== "residential");
  const detailNarrowed = Boolean(unpackTerms(filters.oem).length || fleet.length);
  const needsDirect = Boolean(detailId) && (detailNarrowed || !cardRead);
  const conflict = filterConflict(filters, "residential", { rates: true, perBook: !detailId });
  const query = toQuery({ ...filters, originator: detailId }, { population: "residential" });
  const direct = useApi<OverviewResponse>(needsDirect && !conflict ? `/api/overview?${query}` : null);
  const data = conflict ? null : needsDirect ? direct.data : cardRead?.data ?? null;
  const error = needsDirect ? direct.error : cardRead?.error ?? null;
  const loading = needsDirect ? direct.loading : Boolean(cardRead?.loading);
  const liveOem = data?.data_mode === "live" && unpackTerms(filters.oem).length === 1 ? filters.oem : "";
  const residential = data ? (liveOem ? narrowLiveOem(data.residential, liveOem) : data.residential) : null;
  const options = data?.options || reads.find((item) => item.data?.options)?.data?.options || null;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-auto pb-4">
      <PageHeader
        onExport={() => exportResidential(filters)}
        population="residential"
        rates
        toolbar={<QueryBar filters={filters} options={options} population="residential" onChange={onChange} />}
      />
      <div className="mt-1">
        <PortfolioOverview filters={filters} reads={reads} onSelect={selectPortfolio} showCommercial={false} />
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
              windowLabel={data?.reporting_period?.label}
              pipelineHref={pipelineHref(filters, "residential")}
            />
          ) : null}
          {residential ? (
            <>
              <DashboardCharts
                block={residential}
                population="residential"
                recoveryCounts={verifiedRecoveryCounts(data)}
              />
              <CoverageAndTables
                block={residential}
                onSelectOem={(oem) => onChange("oem", oem)}
                detailUnavailable={data?.data_mode === "live"}
              />
            </>
          ) : null}
          <FleetTelemetryDetails mode="residential" population="residential" />
        </div>
      ) : null}
    </div>
  );
}

function exportResidential(filters: FilterState) {
  const id = singlePortfolio(filters.originator);
  const books = id ? [id] : PORTFOLIO_CARDS.map((item) => item.id);
  for (const originator of books) {
    void downloadCsv(toQuery({ ...filters, originator }, { population: "residential" }), `fleet-intelligence-${originator}.csv`);
  }
}

function CommercialSegment() {
  const { filters, onChange } = useFilterControls();
  const [tableOptions, setTableOptions] = useState<FilterOptions | null>(null);
  const requestFilters = { ...filters, originator: "" };
  const conflict = filterConflict(requestFilters, "commercial", { rates: true, keepOriginator: true });
  const overviewQuery = toQuery(requestFilters, { population: "commercial" });
  const overview = useApi<OverviewResponse>(conflict ? null : `/api/overview?${overviewQuery}`);
  const commercial = overview.data?.commercial ?? null;
  const commercialOff = overview.data
    ? commercialNotQueried({
        dataMode: overview.data.data_mode,
        queried: overview.data.commercial.queried ?? overview.data.banner.commercial_queried,
        unit: overview.data.banner.commercial_unit,
      })
    : !overview.data;
  const display = commercial
    ? { ...commercial, queried: commercialOff ? false : commercial.queried }
    : null;
  const reason = display
    ? display.exception_note || display.status_caption || display.spear?.note || "Not Available. Commercial metrics were not returned for this reporting period."
    : "Not Available. Commercial metrics were not returned for this reporting period.";

  return (
    <div>
      <PageHeader
        onExport={() => downloadCsv(toQuery(requestFilters, { population: "commercial" }))}
        population="commercial"
        rates
        toolbar={<QueryBar filters={filters} options={overview.data?.options || tableOptions} population="commercial" onChange={onChange} />}
      />
      <section className="mt-2 space-y-2" data-testid="commercial-dashboard">
        <h2 className="text-[15px] font-semibold text-[var(--text)]">Commercial and Utility</h2>
        {overview.error ? <p className="text-sm text-rose-700">{overview.error}</p> : null}
        {overview.loading && !overview.data ? <p className="text-sm text-[var(--muted)]">Loading…</p> : null}
        <KpiRow
          kpis={display?.kpis ?? CLOSED_COMMERCIAL}
          queried={display?.queried !== false && Boolean(display)}
          provisional={Boolean(display?.provisional)}
          live={overview.data?.data_mode === "live"}
          snapshotAt={overview.data?.snapshot_at}
          latestAvailable={overview.data?.latest_available_on}
          windowLabel={overview.data?.reporting_period?.label}
          pipelineHref={pipelineHref(filters, "commercial")}
        />
        {display ? (
          <>
            <DashboardCharts
              block={display}
              population="commercial"
              recoveryCounts={verifiedRecoveryCounts(overview.data, "commercial")}
            />
            <CoverageAndTables block={display} detailUnavailable={overview.data?.data_mode === "live" || display.queried === false} />
          </>
        ) : (
          <p className="rounded-md border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--muted)]">
            Commercial sites. {NOT_AVAILABLE}. {reason}
          </p>
        )}
        <FleetTelemetryDetails mode="commercial" population="commercial" onOptions={setTableOptions} />
      </section>
    </div>
  );
}

function ExplorerSegment() {
  const { filters, onChange } = useFilterControls();
  const [params] = useSearchParams();
  const [tableOptions, setTableOptions] = useState<FilterOptions | null>(null);
  const requested = params.get("population");
  const population = requested === "residential" || requested === "commercial" ? requested : "all";
  const selected = singlePortfolio(filters.originator);
  const requestFilters = population === "commercial" ? { ...filters, originator: "" } : filters;
  const conflict = filterConflict(requestFilters, population, { rates: false, keepOriginator: population === "commercial" });
  const overviewQuery = toQuery(
    population === "commercial" || !selected ? requestFilters : { ...filters, originator: selected },
    { population: population === "all" && selected ? "residential" : population },
  );
  const overview = useApi<OverviewResponse>(!selected || population === "commercial" || conflict ? null : `/api/overview?${overviewQuery}`);
  const liveOem = overview.data?.data_mode === "live" && unpackTerms(filters.oem).length === 1 ? filters.oem : "";
  const residential = overview.data ? (liveOem ? narrowLiveOem(overview.data.residential, liveOem) : overview.data.residential) : null;
  const block = overview.data ? (population === "commercial" ? overview.data.commercial : residential) : null;

  return (
    <div>
      <PageHeader
        onExport={() => {
          if (population === "commercial" || !selected) {
            const books = population === "commercial" ? [""] : PORTFOLIO_CARDS.map((item) => item.id);
            for (const originator of books) {
              const scoped = originator ? { ...filters, originator } : { ...filters, originator: "" };
              void downloadCsv(toQuery(scoped, { population: originator ? "residential" : "commercial" }));
            }
            return;
          }
          void downloadCsv(toQuery({ ...filters, originator: selected }, { population: "residential" }));
        }}
        tabs={false}
        portfolioSelector
        population={population}
        toolbar={<QueryBar filters={filters} options={overview.data?.options || tableOptions} population={population} onChange={onChange} />}
      />
      <div className="mt-2 space-y-2">
        <label className="flex items-center gap-2 text-xs text-[var(--muted)]">
          <input
            type="checkbox"
            checked={filters.include_excluded === "1"}
            onChange={(event) => onChange("include_excluded", event.target.checked ? "1" : "")}
          />
          Include rows outside the denominator
        </label>
        {liveOem && residential && population !== "commercial" ? (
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
        {block ? (
          <>
            <KpiRow
              kpis={block.kpis}
              queried={block.queried !== false}
              provisional={Boolean(block.provisional)}
              live={overview.data?.data_mode === "live"}
              snapshotAt={overview.data?.snapshot_at}
              latestAvailable={overview.data?.latest_available_on}
              windowLabel={overview.data?.reporting_period?.label}
              pipelineHref={pipelineHref(filters, population === "commercial" ? "commercial" : "residential")}
            />
            <DashboardCharts
              block={block}
              population={population === "commercial" ? "commercial" : "residential"}
              recoveryCounts={verifiedRecoveryCounts(overview.data, population === "commercial" ? "commercial" : "residential")}
            />
            <CoverageAndTables block={block} detailUnavailable={overview.data?.data_mode === "live"} />
          </>
        ) : selected ? null : (
          <p className="text-[13px] text-[var(--muted)]">Each portfolio stays separate. Records are not added across books.</p>
        )}
        <FleetTelemetryDetails mode="explorer" population={population} onOptions={setTableOptions} />
      </div>
    </div>
  );
}
