import { useState } from "react";
import { useLocation } from "react-router-dom";
import type { VisibilityState } from "@tanstack/react-table";
import { DataTable, type GapGrain } from "@/components/DataTable";
import { QueryBar } from "@/components/QueryBar";
import { PageHeader } from "@/components/PageHeader";
import { NOT_AVAILABLE, formatCount } from "@/lib/format";
import { downloadCsv, useApi } from "@/lib/api";
import { useApp } from "@/context";
import { primaryRecordId } from "@/lib/recordId";
import { filterConflict, toQuery, unpackTerms } from "@/lib/filters";
import { PORTFOLIO_CARDS, singlePortfolio } from "@/lib/portfolios";
import { useFilterControls } from "@/lib/useFilters";
import { usePerBookApi } from "@/lib/usePortfolioOverviews";
import type { SystemRow } from "@/lib/types";

type PipelinePayload = {
  total: number | null;
  summary_count?: number | null;
  classified?: boolean;
  page: number;
  page_size: number;
  rows: SystemRow[];
  detail_message?: string | null;
  rule?: string;
  sortable?: string[];
  trap?: {
    residential: Trap;
    commercial: Trap;
  };
};

type Trap = {
  label: string;
  queried?: boolean;
  stage_walk_gaps: number | null;
  expected_minus_snowflake_present: number | null;
  warning: string;
};

const PAGE_SIZES = ["25", "50", "100"] as const;
const LOCKS: Record<string, string> = {
  oem: "Not available. Pipeline gaps are not split by OEM.",
  recovery_type: "Not Available. Recovery classes were not read from Snowflake.",
  fund: "Not Available. No validated fund list is returned by the current sources.",
  financial_account: "Not Available. No validated account list is returned without a full-fleet scan. Search by account ID.",
  mapping_status: "Not Available. Mapping status is not a confirmed pipeline-gap filter.",
  geography: "Not Available. No validated state or ZIP list is returned by the current sources.",
};
const RULE = "A confirmed pipeline gap is matched upstream telemetry for the reporting window and missing downstream telemetry for that same window. Missing telemetry alone is not a pipeline gap.";

function gapGrain(originator: string): GapGrain {
  const book = originator.trim().toLowerCase();
  if (book === "sunpower" || book === "goodleap" || book === "posigen") return book;
  return "sunnova";
}

function listQuery(filters: ReturnType<typeof useFilterControls>["filters"], originator: string, population: string) {
  return toQuery(
    { ...filters, originator },
    { population, pipeline_gap_only: "true", page: filters.page || "1", page_size: filters.page_size || "25" },
  );
}

export function PipelinePage() {
  const { filters, onChange, setSort } = useFilterControls();
  const { openSystem } = useApp();
  const location = useLocation();
  const [hidden, setHidden] = useState<VisibilityState>({});
  const [columnsOpen, setColumnsOpen] = useState(false);
  const fleet = unpackTerms(filters.fleet_type);
  const commercial = fleet.length === 1 && fleet[0] === "commercial";
  const population = commercial ? "commercial" : "residential";
  const selected = commercial ? "" : singlePortfolio(filters.originator);
  const bookReads = usePerBookApi<PipelinePayload>(filters, (originator) => {
    if (commercial || selected) return null;
    const next = { ...filters, originator };
    if (filterConflict(next, "residential", { rates: false, perBook: true })) return null;
    return `/api/pipeline?${listQuery(next, originator, "residential")}`;
  });
  const singleFilters = { ...filters, originator: selected };
  const conflict = commercial
    ? null
    : filterConflict(singleFilters, "residential", { rates: false, perBook: true });
  const single = useApi<PipelinePayload>(
    commercial ? `/api/pipeline?${toQuery(filters, { population: "commercial", pipeline_gap_only: "true", page: filters.page || "1", page_size: filters.page_size || "25" })}`
      : !selected || conflict ? null : `/api/pipeline?${listQuery(singleFilters, selected, "residential")}`,
  );
  const active = commercial || selected ? single.data : bookReads.find((item) => item.id === "Sunnova")?.data || null;
  const error = commercial || selected ? single.error : bookReads.find((item) => item.error)?.error || null;

  function exportGaps() {
    const books = commercial ? [""] : selected ? [selected] : PORTFOLIO_CARDS.map((item) => item.id);
    for (const originator of books) {
      const params = new URLSearchParams(toQuery(
        originator ? { ...filters, originator } : filters,
        { population, pipeline_gap_only: "true" },
      ));
      params.delete("page");
      params.delete("page_size");
      const filename = originator ? `fleet-pipeline-gaps-${originator}.csv` : "fleet-pipeline-gaps-commercial.csv";
      void downloadCsv(params.toString(), filename);
    }
  }

  return (
    <div>
      <PageHeader
        onExport={exportGaps}
        tabs={false}
        portfolioSelector={!commercial}
        population={population}
        toolbar={(
          <QueryBar
            filters={filters}
            options={null}
            population={population}
            onChange={onChange}
            stayOnPage
            applySearch
            locks={LOCKS}
          />
        )}
      />
      <div className="mt-2 space-y-2">
        <p className="text-[15px] text-[var(--muted)]">{active?.rule || RULE}</p>
        {commercial ? (
          <p className="rounded-md border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--muted)]">
            {single.data?.detail_message || "Commercial sites. Not Available. Database FLEET is not authorized for SUNPOWER_ANALYST."}
          </p>
        ) : null}
        {!commercial && !selected ? (
          <div className="space-y-2" data-testid="per-book-pipeline">
            <p className="text-[13px] text-[var(--muted)]">Each portfolio stays separate. Pipeline gaps are not added across books.</p>
            {bookReads.map((read) => (
              <BookSection
                key={read.id}
                id={read.id}
                data={read.data}
                loading={read.loading}
                showTable={read.id === "Sunnova"}
                hidden={hidden}
                columnsOpen={columnsOpen}
                setColumnsOpen={setColumnsOpen}
                setHidden={setHidden}
                filters={filters}
                onChange={onChange}
                setSort={setSort}
                onOpen={(row) => openSystem(primaryRecordId(row))}
              />
            ))}
            <p className="text-[13px] text-[var(--muted)]">Commercial sites. {NOT_AVAILABLE}. Commercial sites are not included in these residential books.</p>
          </div>
        ) : null}
        {!commercial && selected ? (
          <BookSection
            id={selected}
            data={single.data}
            loading={single.loading}
            showTable
            hidden={hidden}
            columnsOpen={columnsOpen}
            setColumnsOpen={setColumnsOpen}
            setHidden={setHidden}
            filters={filters}
            onChange={onChange}
            setSort={setSort}
            onOpen={(row) => openSystem(primaryRecordId(row))}
            conflict={conflict}
          />
        ) : null}
        {error ? <p className="text-sm text-rose-700">{error}</p> : null}
        <p className="sr-only" data-testid="pipeline-route">{location.pathname}</p>
      </div>
    </div>
  );
}

function BookSection({
  id,
  data,
  loading,
  showTable,
  hidden,
  columnsOpen,
  setColumnsOpen,
  setHidden,
  filters,
  onChange,
  setSort,
  onOpen,
  conflict,
}: {
  id: string;
  data: PipelinePayload | null;
  loading: boolean;
  showTable: boolean;
  hidden: VisibilityState;
  columnsOpen: boolean;
  setColumnsOpen: (value: boolean | ((open: boolean) => boolean)) => void;
  setHidden: (value: VisibilityState | ((current: VisibilityState) => VisibilityState)) => void;
  filters: ReturnType<typeof useFilterControls>["filters"];
  onChange: (key: "page" | "page_size", value: string) => void;
  setSort: (id: string, dir: "asc" | "desc") => void;
  onOpen: (row: SystemRow) => void;
  conflict?: string | null;
}) {
  const total = data?.total;
  const pageSize = data?.page_size || Number(filters.page_size || "25");
  const pages = total == null ? 1 : Math.max(1, Math.ceil(total / pageSize));
  const label = conflict
    ? conflict
    : !data
      ? "Loading…"
      : total == null
        ? data.detail_message || NOT_AVAILABLE
        : data.detail_message && total === 0
          ? data.detail_message
          : `${formatCount(total)} pipeline gaps`;
  return (
    <section data-testid={`pipeline-book-${id}`} className="space-y-2">
      <h2 className="text-[15px] font-semibold text-[var(--text)]">{id}</h2>
      {loading && !data ? <p className="text-[13px] text-[var(--muted)]">Loading…</p> : null}
      {data?.trap ? <TrapCard trap={{ ...data.trap.residential, label: id }} /> : null}
      {!showTable && data?.detail_message ? <p className="text-[13px] text-[var(--muted)]">{data.detail_message}</p> : null}
      {!showTable && !loading && !data ? <p className="text-[13px] text-[var(--muted)]">{NOT_AVAILABLE}. Pipeline gaps were not returned for this portfolio.</p> : null}
      {showTable ? (
        <div className="rounded-lg border border-[var(--line)] bg-[var(--card)] p-2 shadow-card">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <ColumnMenu columnsOpen={columnsOpen} setColumnsOpen={setColumnsOpen} hidden={hidden} setHidden={setHidden} />
            <label className="flex items-center gap-1 text-[13px] text-[var(--muted)]">
              Rows per page
              <select
                aria-label="Rows per page"
                value={filters.page_size || "25"}
                onChange={(event) => {
                  onChange("page_size", event.target.value);
                  onChange("page", "1");
                }}
                className="h-8 rounded-md border border-[var(--line)] bg-white px-2 text-[13px] dark:bg-[var(--card)]"
              >
                {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
          </div>
          <DataTable
            rows={data?.rows || []}
            mode="gaps"
            grain={gapGrain(id)}
            sort={filters.sort}
            sortDir={filters.sort_dir}
            sortable={data?.sortable || ["system_id", "meter_serial", "originator", "oem_display", "financial_account_id", "finance_type", "last_measurement_on"]}
            columnVisibility={hidden}
            loading={loading && !data}
            onSort={setSort}
            onOpen={onOpen}
            emptyMessage={conflict || data?.detail_message || undefined}
          />
          <div className="mt-1.5 flex items-center justify-between text-[13px] text-[var(--muted)]">
            <span>{label}</span>
            <div className="flex items-center gap-2">
              <button type="button" className="rounded border border-[var(--line)] px-2 py-1 disabled:opacity-50" disabled={(Number(filters.page) || 1) <= 1 || total == null} onClick={() => onChange("page", String((Number(filters.page) || 1) - 1))}>Previous</button>
              <span>Page {data?.page || 1} of {pages}</span>
              <button type="button" className="rounded border border-[var(--line)] px-2 py-1 disabled:opacity-50" disabled={total == null || (data?.page || 1) >= pages} onClick={() => onChange("page", String((Number(filters.page) || 1) + 1))}>Next</button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function ColumnMenu({
  columnsOpen,
  setColumnsOpen,
  hidden,
  setHidden,
}: {
  columnsOpen: boolean;
  setColumnsOpen: (value: boolean | ((open: boolean) => boolean)) => void;
  hidden: VisibilityState;
  setHidden: (value: VisibilityState | ((current: VisibilityState) => VisibilityState)) => void;
}) {
  return (
    <div className="relative">
      <button type="button" aria-label="Columns" aria-expanded={columnsOpen} onClick={() => setColumnsOpen((open) => !open)} className="h-8 rounded-md border border-[var(--line)] px-2 text-[13px]">
        Columns
      </button>
      {columnsOpen ? (
        <div className="absolute left-0 top-9 z-30 w-56 rounded-xl border border-[var(--line)] bg-white p-2 shadow-lg dark:bg-[var(--card)]">
          {["system_id", "meter_serial", "originator", "oem_display", "financial_account_id", "finance_type", "upstream_status", "downstream_status", "last_measurement_on", "last_ingested_on", "gap_duration", "suspected_cause", "recovery_category"].map((id) => (
            <label key={id} className="flex items-center gap-2 px-1 py-1 text-[13px]">
              <input type="checkbox" checked={hidden[id] !== false} onChange={() => setHidden((current) => ({ ...current, [id]: current[id] === false }))} />
              {id.replaceAll("_", " ")}
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function showCount(value: number | null | undefined): string {
  if (value == null) return NOT_AVAILABLE;
  return formatCount(value);
}

function TrapCard({ trap }: { trap: Trap }) {
  if (trap.queried === false || trap.stage_walk_gaps == null) {
    return (
      <article className="rounded-md border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--muted)]">
        <h2 className="font-semibold text-[var(--text)]">{trap.label}</h2>
        <p className="mt-1">{trap.warning || NOT_AVAILABLE}</p>
      </article>
    );
  }
  return (
    <article className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[15px] text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-50">
      <h2 className="font-semibold text-[var(--text)] dark:text-amber-50">{trap.label}</h2>
      <p className="mt-1">Confirmed pipeline gaps: <strong>{showCount(trap.stage_walk_gaps)}</strong></p>
      <p className="mt-2 text-xs">{trap.warning}</p>
    </article>
  );
}
