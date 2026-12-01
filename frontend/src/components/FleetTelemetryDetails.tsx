import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { DataTable } from "@/components/DataTable";
import { downloadCsv, useApi } from "@/lib/api";
import { apiFetch } from "@/lib/http";
import { useApp } from "@/context";
import { toQuery } from "@/lib/filters";
import { STATUS_LABEL, formatCount } from "@/lib/format";
import { useFilterControls } from "@/lib/useFilters";
import type { FilterOptions, SystemRow } from "@/lib/types";

const PAGE_SIZES = ["25", "50", "100"] as const;
const FALLBACK_STATUSES = ["REPORTING", "MISSING", "UNKNOWN", "STALE", "ZERO_PRODUCTION", "NULL_PRODUCTION", "UNMAPPED", "PIPELINE_GAP", "NOT_APPLICABLE"];
const LIVE_DETAIL_NOTE = "Live detail data not yet available.";

function syntheticRow(row: SystemRow): boolean {
  const site = `${row.site_id || ""}${row.site_key || ""}`;
  return row.data_mode === "mock"
    || String(row.system_id || "").startsWith("SYS-")
    || String(row.financial_account_id || "").startsWith("FA-SN-")
    || site.startsWith("SITE-");
}

type SystemsPayload = {
  data_mode?: string;
  total: number;
  unfiltered_total?: number;
  page: number;
  page_size: number;
  rows: SystemRow[];
  options?: FilterOptions;
  detail_message?: string | null;
};

export function FleetTelemetryDetails({
  mode,
  population,
  onOptions,
}: {
  mode: "residential" | "commercial" | "explorer";
  population: string;
  onOptions?: (options: FilterOptions) => void;
}) {
  const { filters, onChange, setSort } = useFilterControls();
  const [params, setParams] = useSearchParams();
  const { openSystem } = useApp();
  const [text, setText] = useState(filters.q);
  const [appLive, setAppLive] = useState(false);
  const pageSize = PAGE_SIZES.includes(filters.page_size as (typeof PAGE_SIZES)[number]) ? filters.page_size : "25";
  const listQuery = toQuery(filters, {
    population,
    page: filters.page || "1",
    page_size: pageSize,
  });
  const list = useApi<SystemsPayload>(`/api/systems?${listQuery}`);
  const filtered = list.data?.total ?? 0;
  const unfiltered = list.data?.unfiltered_total ?? list.data?.total ?? 0;
  const page = list.data?.page || Number(filters.page) || 1;
  const pages = list.data ? Math.max(1, Math.ceil(filtered / (list.data.page_size || Number(pageSize)))) : 1;
  const statuses = list.data?.options?.statuses?.length ? list.data.options.statuses : FALLBACK_STATUSES;

  useEffect(() => {
    setText(filters.q);
  }, [filters.q]);

  useEffect(() => {
    if (text.trim() === filters.q) return;
    const timer = window.setTimeout(() => {
      setParams((current) => {
        const next = new URLSearchParams(current);
        const value = text.trim();
        if (value) next.set("q", value);
        else next.delete("q");
        next.delete("page");
        return next;
      }, { replace: true });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [text, filters.q, setParams]);

  useEffect(() => {
    if (list.data?.options) onOptions?.(list.data.options);
  }, [list.data?.options, onOptions]);

  function clearSearch() {
    setText("");
    const next = new URLSearchParams(params);
    next.delete("q");
    next.delete("page");
    setParams(next, { replace: true });
  }

  function resetFilters() {
    setText("");
    const next = new URLSearchParams(params);
    next.delete("q");
    next.delete("reporting_status");
    next.delete("page");
    next.delete("page_size");
    setParams(next, { replace: true });
  }

  useEffect(() => {
    let cancelled = false;
    apiFetch("/api/health")
      .then((response) => response.json())
      .then((body: { data_mode?: string }) => {
        if (!cancelled) setAppLive(body.data_mode === "live");
      })
      .catch(() => {
        if (!cancelled) setAppLive(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const payloadRows = list.data?.rows || [];
  const mockCatalog = appLive && payloadRows.some(syntheticRow);
  const rows = mockCatalog ? payloadRows.filter((row) => !syntheticRow(row)) : payloadRows;
  const liveCatalogBlocked = mockCatalog && rows.length === 0;
  const count = !list.data
    ? "Loading…"
    : liveCatalogBlocked
      ? LIVE_DETAIL_NOTE
      : `${formatCount(filtered)} of ${formatCount(unfiltered)} dataloggers`;

  return (
    <section className="mt-2 rounded-lg border border-[var(--line)] bg-[var(--card)] p-2 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-2 px-1">
        <h2 className="text-[15px] font-semibold text-[var(--text)]">Fleet Telemetry Details</h2>
        <p className="text-[13px] font-semibold text-[var(--green)]">{count}</p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <div className="flex h-8 w-1/2 min-w-[14rem] max-w-[50%] items-stretch overflow-hidden rounded-md border border-[var(--line)] bg-white focus-within:border-[var(--green)] dark:bg-[var(--card)]">
          <input
            value={text}
            placeholder="Search system id, serial, account, OEM, originator"
            aria-label="Search telemetry records"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onChange("q", text.trim());
              }
            }}
            className="h-full min-w-0 flex-1 border-0 bg-transparent px-2 text-[13px] text-[var(--text)] outline-none placeholder:text-slate-400"
          />
          <select
            aria-label="Status"
            value={filters.reporting_status}
            onChange={(event) => onChange("reporting_status", event.target.value)}
            className="h-full w-[9.25rem] shrink-0 cursor-pointer border-0 border-l border-[var(--line)] bg-white px-1.5 text-[13px] text-[var(--text)] outline-none dark:bg-[var(--card)]"
          >
            <option value="">All statuses</option>
            {statuses.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABEL[status] || status}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-1 text-[13px] text-[var(--muted)]">
          Rows per page
          <select
            aria-label="Rows per page"
            value={pageSize}
            onChange={(event) => onChange("page_size", event.target.value)}
            className="h-8 rounded-md border border-[var(--line)] bg-white px-2 text-[13px] text-[var(--text)] dark:bg-[var(--card)]"
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="rounded-md border border-[var(--line)] px-2 py-1 text-[13px] text-[var(--text)] hover:border-[var(--green)] hover:text-[var(--green)]" onClick={clearSearch}>
          Clear search
        </button>
        <button type="button" className="rounded-md border border-[var(--line)] px-2 py-1 text-[13px] text-[var(--text)] hover:border-[var(--green)] hover:text-[var(--green)]" onClick={resetFilters}>
          Reset filters
        </button>
        <button
          type="button"
          className="rounded-md border border-[var(--green)] bg-[var(--green)] px-2 py-1 text-[13px] font-medium text-white"
          onClick={() => {
            const query = toQuery(filters, { population, page: "" });
            downloadCsv(`${query}&detail=1`, "fleet-telemetry-details.csv").catch(() => undefined);
          }}
        >
          Export CSV
        </button>
      </div>
      {list.error ? <p className="mt-2 text-sm text-rose-700">{list.data?.data_mode === "live" ? "Live detail data not yet available." : list.error}</p> : null}
      <div className="mt-2">
        <DataTable
          rows={rows}
          mode={mode}
          sort={filters.sort}
          sortDir={filters.sort_dir}
          onSort={setSort}
          onOpen={(row) => openSystem(row.system_id)}
          emptyMessage={liveCatalogBlocked ? LIVE_DETAIL_NOTE : (list.data?.detail_message || undefined)}
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[13px] text-[var(--muted)]">
        <span>{count}</span>
        <div className="flex items-center gap-2">
          <button type="button" className="rounded border border-[var(--line)] px-2 py-1 hover:border-[var(--green)] hover:text-[var(--green)] disabled:opacity-50" disabled={page <= 1} onClick={() => onChange("page", String(page - 1))}>
            Previous
          </button>
          <span>Page {liveCatalogBlocked ? 1 : page} of {liveCatalogBlocked ? 1 : pages}</span>
          <button type="button" className="rounded border border-[var(--line)] px-2 py-1 hover:border-[var(--green)] hover:text-[var(--green)] disabled:opacity-50" disabled={liveCatalogBlocked || page >= pages} onClick={() => onChange("page", String(page + 1))}>
            Next
          </button>
        </div>
      </div>
    </section>
  );
}
