import { DataTable } from "@/components/DataTable";
import { QueryBar } from "@/components/QueryBar";
import { PageHeader } from "@/components/PageHeader";
import { NOT_AVAILABLE, formatCount } from "@/lib/format";
import { downloadCsv, useApi } from "@/lib/api";
import { useApp } from "@/context";
import { toQuery } from "@/lib/filters";
import { useFilterControls } from "@/lib/useFilters";
import type { FilterOptions, SystemRow } from "@/lib/types";

type PipelinePayload = {
  total: number;
  page: number;
  page_size: number;
  rows: SystemRow[];
  detail_message?: string;
  options: FilterOptions;
  meta: { snapshot_at: string };
  trap: {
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

export function PipelinePage() {
  const { filters, onChange, setSort } = useFilterControls();
  const { openSystem } = useApp();
  const query = toQuery(filters, { population: "all", pipeline_gap_only: "true", page: filters.page || "1", page_size: "8" });
  const { data, error } = useApi<PipelinePayload>(`/api/pipeline?${query}`);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;

  return (
    <div>
      <PageHeader
        onExport={() => downloadCsv(toQuery(filters, { population: "all", pipeline_gap_only: "true" }))}
        tabs={false}
        toolbar={<QueryBar filters={filters} options={data?.options || null} population="all" onChange={onChange} />}
      />
      <div className="mt-2 space-y-2">
        <p className="text-[15px] text-[var(--muted)]">
          A pipeline gap is a disagreement on one system’s stage flags. SPEAR simulation gaps are not listed here.
        </p>
        {data ? (
          <div className="grid gap-2 md:grid-cols-2">
            <TrapCard trap={data.trap.residential} />
            <TrapCard trap={data.trap.commercial} />
          </div>
        ) : null}
        {error ? <p className="text-sm text-rose-700">{error}</p> : null}
        <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] p-2 shadow-card">
          <DataTable
            rows={data?.rows || []}
            mode="gaps"
            sort={filters.sort}
            sortDir={filters.sort_dir}
            onSort={setSort}
            onOpen={(row) => openSystem(row.system_id)}
            emptyMessage={data?.detail_message}
          />
          <div className="mt-1.5 flex items-center justify-between text-[13px] text-[var(--muted)]">
            <span>{data ? (data.detail_message && data.total === 0 ? data.detail_message : `${formatCount(data.total)} rows in this list. Population counts are on the cards above.`) : "Loading…"}</span>
            <div className="flex gap-2">
              <button type="button" className="rounded border border-[var(--line)] px-2 py-1" disabled={(Number(filters.page) || 1) <= 1} onClick={() => onChange("page", String((Number(filters.page) || 1) - 1))}>Previous</button>
              <span>Page {data?.page || 1} of {pages}</span>
              <button type="button" className="rounded border border-[var(--line)] px-2 py-1" disabled={(data?.page || 1) >= pages} onClick={() => onChange("page", String((Number(filters.page) || 1) + 1))}>Next</button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function showCount(value: number | null | undefined): string {
  if (value == null) return NOT_AVAILABLE;
  return formatCount(value);
}

function TrapCard({ trap }: { trap: Trap }) {
  if (trap.queried === false) {
    return (
      <article className="rounded-md border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--muted)]">
        <h2 className="font-semibold text-[var(--text)]">{trap.label}</h2>
        <p className="mt-1">{NOT_AVAILABLE}</p>
      </article>
    );
  }
  return (
    <article className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[15px] text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-50">
      <h2 className="font-semibold text-[var(--text)] dark:text-amber-50">{trap.label}</h2>
      <p className="mt-1">Stage-walk gaps: <strong>{showCount(trap.stage_walk_gaps)}</strong></p>
      <p>Expected minus Snowflake present: <strong>{showCount(trap.expected_minus_snowflake_present)}</strong> (not used)</p>
      <p className="mt-2 text-xs">{trap.warning}</p>
    </article>
  );
}
