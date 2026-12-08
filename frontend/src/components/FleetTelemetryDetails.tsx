import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { DataTable } from "@/components/DataTable";
import { TwoColumnFilterMenu, type FilterCategory } from "@/components/TwoColumnFilterMenu";
import { downloadCsv, useApi } from "@/lib/api";
import { useApp } from "@/context";
import { primaryRecordId } from "@/lib/recordId";
import { tablePanelCategories } from "@/lib/filterCatalog";
import { ADVANCED_KEYS, emptyFilterMessage, filterConflict, packTerms, toQuery, unpackTerms, type FilterState } from "@/lib/filters";
import { PORTFOLIO_CARDS, selectedPortfolio, singlePortfolio } from "@/lib/portfolios";
import { NOT_AVAILABLE, formatCount } from "@/lib/format";
import { useFilterControls } from "@/lib/useFilters";
import type { FilterOptions, SystemRow } from "@/lib/types";
import type { VisibilityState } from "@tanstack/react-table";

const PAGE_SIZES = ["25", "50", "100"] as const;
const LIVE_DETAIL_NOTE = "Live detail data not yet available.";

const COLUMN_CHOICES: { id: string; label: string; modes: string[] }[] = [
  { id: "population_label", label: "Population", modes: ["explorer", "gaps"] },
  { id: "system_id", label: "System ID", modes: ["residential", "commercial", "explorer", "gaps"] },
  { id: "meter_serial", label: "Datalogger Serial Number", modes: ["residential", "commercial", "explorer"] },
  { id: "originator", label: "Originator", modes: ["residential", "explorer", "gaps"] },
  { id: "oem_display", label: "OEM", modes: ["residential", "commercial", "explorer", "gaps"] },
  { id: "financial_account_id", label: "Financial Account", modes: ["residential", "explorer", "gaps"] },
  { id: "site_id", label: "Site ID", modes: ["residential", "explorer", "gaps"] },
  { id: "pid", label: "PID", modes: ["residential", "explorer", "gaps"] },
  { id: "finance_type", label: "Finance Type", modes: ["residential", "explorer", "gaps"] },
  { id: "fund", label: "Fund", modes: ["residential", "commercial", "explorer", "gaps"] },
  { id: "reporting_status", label: "Status", modes: ["residential", "commercial", "explorer", "gaps"] },
  { id: "last_measurement_on", label: "Last Measurement", modes: ["residential", "commercial", "explorer", "gaps"] },
  { id: "last_ingested_on", label: "Last Ingestion", modes: ["residential", "commercial", "explorer", "gaps"] },
];

type SystemsPayload = {
  data_mode?: string;
  total: number;
  unfiltered_total?: number;
  page: number;
  page_size: number;
  rows: SystemRow[];
  options?: FilterOptions;
  detail_message?: string | null;
  table_filters?: FilterCategory[];
  sortable?: string[];
};

function syntheticRow(row: SystemRow): boolean {
  const site = `${row.site_id || ""}${row.site_key || ""}`;
  return row.data_mode === "mock"
    || String(row.system_id || "").startsWith("SYS-")
    || String(row.financial_account_id || "").startsWith("FA-SN-")
    || site.startsWith("SITE-");
}

function scopedSystemsPath(query: string, originator: string) {
  const params = new URLSearchParams(query);
  params.set("originator", originator);
  return `/api/systems?${params}`;
}

function inheritedLabel(key: string, value: string) {
  const values = unpackTerms(value);
  return `${key.replaceAll("_", " ")}: ${values.join(" or ")}`;
}

export function FleetTelemetryDetails({
  mode,
  population,
  onOptions,
}: {
  mode: "residential" | "commercial" | "explorer";
  population: string;
  onOptions?: (options: FilterOptions) => void;
}) {
  const { filters } = useFilterControls();
  const location = useLocation();
  const { openSystem } = useApp();
  const anchorRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const suppressOpen = useRef(false);
  const [menuBox, setMenuBox] = useState<{ top: number; left: number; width: number } | null>(null);
  const [text, setText] = useState("");
  const [appliedQ, setAppliedQ] = useState("");
  const [local, setLocal] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [filterOpen, setFilterOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState(0);
  const [valueQuery, setValueQuery] = useState("");
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [hidden, setHidden] = useState<VisibilityState>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<(typeof PAGE_SIZES)[number]>("25");
  const [sort, setSort] = useState("system_id");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const sourceFilters = population === "commercial" ? { ...filters, originator: "" } : filters;
  const scope = population === "commercial" || population === "residential" || population === "all" ? population : "all";
  const conflict = filterConflict(sourceFilters, scope, { rates: false, keepOriginator: population === "commercial" });
  const sortableHint = useMemo(() => ["system_id"], []);
  const listQuery = useMemo(() => {
    const base = toQuery(sourceFilters, {
      population: population === "all" && !singlePortfolio(filters.originator) ? "residential" : population,
      page: String(page),
      page_size: pageSize,
      sort,
      sort_dir: sortDir,
    });
    const params = new URLSearchParams(base);
    if (appliedQ) params.set("detail_q", appliedQ);
    for (const [key, value] of Object.entries(local)) {
      if (value) params.set(`detail_${key}`, value);
    }
    return params.toString();
  }, [sourceFilters, population, page, pageSize, sort, sortDir, appliedQ, local, filters.originator]);
  const selectedBook = population === "commercial" ? "" : singlePortfolio(filters.originator);
  const fanOut = population !== "commercial" && !selectedBook && !conflict;
  const list = useApi<SystemsPayload>(conflict || fanOut ? null : `/api/systems?${listQuery}`);
  const sunnovaList = useApi<SystemsPayload>(fanOut ? scopedSystemsPath(listQuery, "Sunnova") : null);
  const sunpowerList = useApi<SystemsPayload>(fanOut ? scopedSystemsPath(listQuery, "SunPower") : null);
  const goodleapList = useApi<SystemsPayload>(fanOut ? scopedSystemsPath(listQuery, "GoodLeap") : null);
  const posigenList = useApi<SystemsPayload>(fanOut ? scopedSystemsPath(listQuery, "PosiGen") : null);
  const fanLists = useMemo(
    () => [
      { id: "Sunnova", read: sunnovaList },
      { id: "SunPower", read: sunpowerList },
      { id: "GoodLeap", read: goodleapList },
      { id: "PosiGen", read: posigenList },
    ],
    [sunnovaList, sunpowerList, goodleapList, posigenList],
  );
  const fanPayload = fanLists.map((item) => item.read.data).find((item) => item?.table_filters || item?.options) || fanLists.find((item) => item.read.data)?.read.data || null;
  const activePayload = fanOut ? fanPayload : list.data;
  const filtered = activePayload?.total ?? 0;
  const unfiltered = activePayload?.unfiltered_total ?? activePayload?.total ?? 0;
  const currentPage = activePayload?.page || page;
  const pages = fanOut
    ? Math.max(1, ...fanLists.map((item) => {
        const total = item.read.data?.total ?? 0;
        const size = item.read.data?.page_size || Number(pageSize);
        return item.read.data ? Math.max(1, Math.ceil(total / size)) : 1;
      }))
    : list.data
      ? Math.max(1, Math.ceil(filtered / (list.data.page_size || Number(pageSize))))
      : 1;
  const categories = useMemo(
    () => tablePanelCategories(activePayload?.table_filters),
    [activePayload?.table_filters],
  );
  const sortable = activePayload?.sortable || sortableHint;
  const selectedCount = Object.values(local).reduce((sum, value) => sum + unpackTerms(value).length, 0);

  useEffect(() => {
    if (text.trim() === appliedQ) return;
    const timer = window.setTimeout(() => {
      setAppliedQ(text.trim());
      setPage(1);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [text, appliedQ]);

  useEffect(() => {
    if (activePayload?.options) onOptions?.(activePayload.options);
  }, [activePayload?.options, onOptions]);

  useEffect(() => {
    const allowed = activePayload?.sortable;
    if (allowed && allowed.length && !allowed.includes(sort)) {
      setSort(allowed[0]);
      setSortDir("asc");
    }
  }, [activePayload?.sortable, sort]);

  useEffect(() => {
    setPage(1);
  }, [filters.originator, filters.oem, filters.finance_type, filters.financial_account, filters.fund, filters.fleet_type, filters.recovery_type, filters.reporting_status, filters.q, filters.window, filters.window_start, filters.window_end]);

  function placeTableMenu() {
    const box = anchorRef.current?.getBoundingClientRect();
    if (!box) return;
    const width = Math.min(Math.max(box.width, 560), window.innerWidth - 16);
    const left = Math.min(Math.max(8, box.left), Math.max(8, window.innerWidth - width - 8));
    const next = { top: box.bottom + 6, left, width };
    setMenuBox((current) => (current && current.top === next.top && current.left === next.left && current.width === next.width ? current : next));
  }

  function openTableFilters() {
    if (suppressOpen.current) return;
    setColumnsOpen(false);
    if (!filterOpen) {
      setDraft({ ...local });
      setValueQuery("");
    }
    setFilterOpen(true);
  }

  function closeTablePanel() {
    suppressOpen.current = true;
    setFilterOpen(false);
    inputRef.current?.focus();
    suppressOpen.current = false;
  }

  useEffect(() => {
    if (!filterOpen) return;
    placeTableMenu();
    function onReflow() {
      placeTableMenu();
    }
    function onPointer(event: MouseEvent) {
      const target = event.target;
      const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
      if (element?.closest("[data-table-filter-layer]")) return;
      if (anchorRef.current?.contains(target as Node)) return;
      closeTablePanel();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") closeTablePanel();
    }
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [filterOpen]);

  function toggleDraft(categoryId: string, value: string) {
    if (!categories.find((category) => category.id === categoryId)?.available) return;
    setDraft((current) => {
      if (categoryId === "originator") {
        const selected = unpackTerms(current.originator);
        const next = selected.length === 1 && selected[0] === value ? "" : value;
        return { ...current, originator: next };
      }
      const selected = unpackTerms(current[categoryId]);
      const nextValues = selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value];
      return { ...current, [categoryId]: packTerms(nextValues) };
    });
  }

  function applyLocal() {
    const next: Record<string, string> = {};
    for (const [key, value] of Object.entries(draft)) {
      if (!value) continue;
      next[key] = value;
    }
    setLocal(next);
    setPage(1);
    setFilterOpen(false);
  }

  function clearLocal() {
    setDraft({});
    setLocal({});
    setPage(1);
  }

  function removeLocal(key: string) {
    setLocal((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    setPage(1);
  }

  const payloadRows = fanOut
    ? fanLists.flatMap((item) => (item.read.data?.rows || []).map((row) => ({ ...row, originator: row.originator || item.id })))
    : list.data?.rows || [];
  const responseLive = fanOut
    ? fanLists.some((item) => item.read.data?.data_mode === "live")
    : list.data?.data_mode === "live";
  const rows = responseLive ? payloadRows.filter((row) => !syntheticRow(row)) : payloadRows;
  const liveCatalogBlocked = responseLive && payloadRows.length > 0 && rows.length === 0;
  const grain = population === "commercial" ? "sites" : (selectedPortfolio(filters.originator, location.pathname)?.grain || "records").toLowerCase();
  const fanCount = fanLists.map((item) => {
    const portfolio = PORTFOLIO_CARDS.find((card) => card.id === item.id);
    const grainName = (portfolio?.grain || "records").toLowerCase();
    if (item.read.loading && !item.read.data) return `${item.id}: Loading…`;
    if (item.read.error || !item.read.data) return `${item.id}: ${NOT_AVAILABLE}`;
    return `${item.id}: ${formatCount(item.read.data.total)} of ${formatCount(item.read.data.unfiltered_total ?? item.read.data.total)} ${grainName}`;
  }).join(" · ");
  const count = conflict
    ? conflict
    : fanOut
      ? fanCount
      : !list.data
        ? "Loading…"
        : liveCatalogBlocked
          ? LIVE_DETAIL_NOTE
          : `${formatCount(filtered)} of ${formatCount(unfiltered)} ${grain}`;
  const inherited = (["q", ...ADVANCED_KEYS] as (keyof FilterState)[])
    .filter((key) => filters[key])
    .map((key) => ({ key, label: inheritedLabel(key === "q" ? "search" : key, filters[key]) }));
  const columnChoices = COLUMN_CHOICES.filter((column) => column.modes.includes(mode));

  return (
    <section className="mt-2 rounded-lg border border-[var(--line)] bg-[var(--card)] p-2 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-2 px-1">
        <h2 className="text-[15px] font-semibold text-[var(--text)]">Fleet Telemetry Details</h2>
        <p className="text-[13px] font-semibold text-[var(--green)]">{count}</p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <div ref={anchorRef} className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-[40rem] sm:min-w-[16rem]">
          <div
            onMouseDown={(event) => {
              const target = event.target;
              if (!(target instanceof Element) || target.closest("input, select")) return;
              event.preventDefault();
              inputRef.current?.focus();
            }}
            className="flex h-8 min-w-0 flex-1 items-center gap-2 overflow-hidden rounded-md border border-[var(--line)] bg-white px-2 focus-within:border-[var(--green)] dark:bg-[var(--card)]"
          >
            <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
            <input
              ref={inputRef}
              value={text}
              placeholder="Search this table"
              aria-label="Search telemetry records"
              aria-expanded={filterOpen}
              aria-controls={filterOpen ? "table-filter-panel" : undefined}
              aria-haspopup="dialog"
              onFocus={openTableFilters}
              onClick={openTableFilters}
              onChange={(event) => {
                setText(event.target.value);
                openTableFilters();
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  setAppliedQ(text.trim());
                  setPage(1);
                }
              }}
              className="h-full min-w-0 flex-1 border-0 bg-transparent text-[13px] text-[var(--text)] outline-none placeholder:text-slate-400"
            />
          </div>
        </div>
        {filterOpen && menuBox
          ? createPortal(
              <div
                ref={panelRef}
                data-table-filter-layer=""
                id="table-filter-panel"
                role="dialog"
                aria-label="Table filters"
                style={{ position: "fixed", top: menuBox.top, left: menuBox.left, width: menuBox.width, zIndex: 60 }}
                className="max-h-[calc(100vh-4.5rem)] max-w-[calc(100vw-1rem)] overflow-auto rounded-xl border border-[var(--line)] bg-white shadow-[0_8px_24px_rgba(15,23,42,0.12)] dark:bg-[var(--card)]"
              >
                <TwoColumnFilterMenu
                  categories={categories}
                  draft={draft}
                  activeIndex={activeCategory}
                  valueQuery={valueQuery}
                  onActiveIndex={setActiveCategory}
                  onValueQuery={setValueQuery}
                  onToggle={toggleDraft}
                  onClear={clearLocal}
                  onApply={applyLocal}
                  applyLabel="Apply"
                />
              </div>,
              document.body,
            )
          : null}
        <div className="relative">
          <button
            type="button"
            aria-label="Columns"
            aria-expanded={columnsOpen}
            onClick={() => {
              setColumnsOpen((open) => !open);
              setFilterOpen(false);
            }}
            className="h-8 rounded-md border border-[var(--line)] px-2 text-[13px] text-[var(--text)] hover:border-[var(--green)]"
          >
            Columns
          </button>
          {columnsOpen ? (
            <div className="absolute left-0 top-9 z-30 w-56 rounded-xl border border-[var(--line)] bg-white p-2 shadow-lg dark:bg-[var(--card)]">
              {columnChoices.map((column) => (
                <label key={column.id} className="flex items-center gap-2 px-1 py-1 text-[13px] text-[var(--text)]">
                  <input
                    type="checkbox"
                    checked={hidden[column.id] !== false}
                    onChange={() => setHidden((current) => ({ ...current, [column.id]: current[column.id] === false }))}
                  />
                  {column.label}
                </label>
              ))}
            </div>
          ) : null}
        </div>
        <label className="flex items-center gap-1 text-[13px] text-[var(--muted)]">
          Rows per page
          <select
            aria-label="Rows per page"
            value={pageSize}
            onChange={(event) => {
              setPageSize(event.target.value as (typeof PAGE_SIZES)[number]);
              setPage(1);
            }}
            className="h-8 rounded-md border border-[var(--line)] bg-white px-2 text-[13px] text-[var(--text)] dark:bg-[var(--card)]"
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </label>
        <button type="button" className="rounded-md border border-[var(--line)] px-2 py-1 text-[13px] text-[var(--text)] hover:border-[var(--green)] hover:text-[var(--green)]" onClick={() => { setText(""); setAppliedQ(""); setPage(1); }}>
          Clear search
        </button>
        <button type="button" className="rounded-md border border-[var(--line)] px-2 py-1 text-[13px] text-[var(--text)] hover:border-[var(--green)] hover:text-[var(--green)]" onClick={clearLocal}>
          Reset table filters
        </button>
        <button
          type="button"
          className="rounded-md border border-[var(--green)] bg-[var(--green)] px-2 py-1 text-[13px] font-medium text-white"
          onClick={() => {
            const books = fanOut ? PORTFOLIO_CARDS.map((item) => item.id) : [selectedBook || ""];
            for (const originator of books) {
              const params = new URLSearchParams(listQuery);
              if (originator) params.set("originator", originator);
              params.delete("page");
              params.delete("page_size");
              params.set("detail", "1");
              const filename = originator ? `fleet-telemetry-details-${originator}.csv` : "fleet-telemetry-details.csv";
              downloadCsv(params.toString(), filename).catch(() => undefined);
            }
          }}
        >
          Export CSV
        </button>
      </div>
      {inherited.length || selectedCount ? (
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {inherited.map((chip) => (
            <span key={chip.key} className="rounded-full border border-dashed border-sky-300 bg-sky-50 px-2 py-0.5 text-[12px] text-sky-900">
              Dashboard · {chip.label}
            </span>
          ))}
          {Object.entries(local).flatMap(([key, value]) => unpackTerms(value).map((item) => (
            <button
              key={`${key}:${item}`}
              type="button"
              onClick={() => {
                const rest = unpackTerms(value).filter((entry) => entry !== item);
                if (rest.length) setLocal((current) => ({ ...current, [key]: packTerms(rest) }));
                else removeLocal(key);
              }}
              className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[12px] text-emerald-900"
            >
              Table · {key.replaceAll("_", " ")}: {item} ×
            </button>
          )))}
        </div>
      ) : null}
      {list.error ? <p className="mt-2 text-sm text-rose-700" role="alert">{list.data?.data_mode === "live" ? "Live detail data not yet available." : list.error}</p> : null}
      {fanOut ? fanLists.filter((item) => item.read.error).map((item) => (
        <p key={item.id} className="mt-2 text-sm text-rose-700" role="alert">{item.id}: {item.read.error}</p>
      )) : null}
      {(fanOut ? fanLists.some((item) => item.read.loading && !item.read.data) : list.loading && !list.data) ? <p className="mt-2 text-sm text-[var(--muted)]">Loading…</p> : null}
      <div className="mt-2">
        <DataTable
          rows={rows}
          mode={mode}
          sort={sort}
          sortDir={sortDir}
          sortable={sortable}
          columnVisibility={hidden}
          loading={(fanOut ? fanLists.some((item) => item.read.loading) : list.loading) && !rows.length}
          onSort={(id, dir) => {
            if (sortable.length && !sortable.includes(id)) return;
            setSort(id);
            setSortDir(dir);
            setPage(1);
          }}
          onOpen={(row) => openSystem(primaryRecordId(row))}
          emptyMessage={conflict || (liveCatalogBlocked ? LIVE_DETAIL_NOTE : (activePayload?.detail_message || emptyFilterMessage(filtered, filters) || undefined))}
        />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--muted)]">
        <span>{count}</span>
        <div className="flex items-center gap-2">
          <button type="button" className="rounded border border-[var(--line)] px-2 py-1 hover:border-[var(--green)] hover:text-[var(--green)] disabled:opacity-50" disabled={currentPage <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>
            Previous
          </button>
          <span>Page {liveCatalogBlocked ? 1 : currentPage} of {liveCatalogBlocked ? 1 : pages}</span>
          <button type="button" className="rounded border border-[var(--line)] px-2 py-1 hover:border-[var(--green)] hover:text-[var(--green)] disabled:opacity-50" disabled={liveCatalogBlocked || currentPage >= pages} onClick={() => setPage((value) => value + 1)}>
            Next
          </button>
        </div>
      </div>
    </section>
  );
}
