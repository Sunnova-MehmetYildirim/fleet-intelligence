import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { TwoColumnFilterMenu, type FilterCategory } from "@/components/TwoColumnFilterMenu";
import { useApp } from "@/context";
import { primaryRecordId } from "@/lib/recordId";
import { apiFetch } from "@/lib/http";
import { STATUS_LABEL } from "@/lib/format";
import {
  ADVANCED_KEYS,
  packTerms,
  unpackTerms,
  writeOriginatorParam,
  type FilterState,
} from "@/lib/filters";
import { headerFilterCategories, headerOptionMatches } from "@/lib/filterCatalog";
import { useFilterControls } from "@/lib/useFilters";
import type { FilterOptions } from "@/lib/types";
import { cn } from "@/lib/utils";

type SearchHit = {
  system_id: string;
  originator?: string | null;
  oem?: string | null;
  fleet_type?: string | null;
  reporting_status?: string | null;
  meter_serial?: string | null;
  site_id?: string | null;
  site_key?: string | null;
  pid?: string | null;
  matched_field?: string | null;
  matched_value?: string | null;
};

type SearchGrain = {
  grain: string;
  status: string;
  reason?: string | null;
};

function withLocks(categories: FilterCategory[], locks?: Record<string, string>): FilterCategory[] {
  if (!locks) return categories;
  return categories.map((category) => {
    const reason = locks[category.id];
    if (!reason) return category;
    return { ...category, available: false, reason, options: [] };
  });
}

export function QueryBar({
  filters,
  population,
  onChange,
  stayOnPage = false,
  applySearch = false,
  locks,
}: {
  filters: FilterState;
  options: FilterOptions | null;
  population: "residential" | "commercial" | "all";
  onChange: (key: keyof FilterState, value: string) => void;
  stayOnPage?: boolean;
  applySearch?: boolean;
  locks?: Record<string, string>;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { openSystem } = useApp();
  const { replaceFilters } = useFilterControls();
  const rootRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const suppressOpen = useRef(false);
  const listId = useId();
  const panelId = useId();
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftQuery, setDraftQuery] = useState(filters.q);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [grains, setGrains] = useState<SearchGrain[]>([]);
  const [active, setActive] = useState(0);
  const [menuBox, setMenuBox] = useState<{ top: number; left: number; width: number } | null>(null);
  const [categories, setCategories] = useState<FilterCategory[]>(() => withLocks(headerFilterCategories(null), locks));
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [activeCategory, setActiveCategory] = useState(0);
  const [valueQuery, setValueQuery] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const typedQuery = draftQuery.trim();
  const showHits = filterOpen && typedQuery.length >= 2;
  const visibleCategories = population === "commercial" ? categories.filter((category) => category.id !== "originator") : categories;
  const matchGroups = filterOpen && typedQuery ? headerOptionMatches(visibleCategories, typedQuery) : [];

  function placeMenu(anchor: HTMLElement | null, minWidth: number) {
    const box = anchor?.getBoundingClientRect();
    if (!box) return;
    const width = Math.min(Math.max(box.width, minWidth), window.innerWidth - 16);
    const left = Math.min(Math.max(8, box.left), window.innerWidth - width - 8);
    setMenuBox({ top: box.bottom + 8, left, width });
  }

  useEffect(() => {
    setDraftQuery(filters.q);
  }, [filters.q]);

  useEffect(() => {
    if (!applySearch) return;
    const handle = window.setTimeout(() => {
      const next = draftQuery.trim();
      if (next !== filters.q) onChangeRef.current("q", next);
    }, 400);
    return () => window.clearTimeout(handle);
  }, [applySearch, draftQuery, filters.q]);

  useEffect(() => {
    const params = new URLSearchParams();
    params.set("population", population);
    if (population !== "commercial" && filters.originator) params.set("originator", filters.originator);
    const controller = new AbortController();
    apiFetch(`/api/filter-options?${params}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("options"))))
      .then((body: { categories?: FilterCategory[] }) => {
        if (controller.signal.aborted) return;
        setCategories(withLocks(headerFilterCategories(body.categories), locks));
      })
      .catch(() => {
        if (!controller.signal.aborted) setCategories(withLocks(headerFilterCategories(null), locks));
      });
    return () => controller.abort();
  }, [filters.originator, population, locks]);

  useEffect(() => {
    const query = draftQuery.trim();
    if (!filterOpen || query.length < 2) {
      setHits([]);
      setGrains([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: query, limit: "8", population });
      for (const key of ["originator", "oem", "fleet_type", "finance_type", "financial_account", "reporting_status", "mapping_status", "fund", "recovery_type"] as const) {
        if (key === "originator" && population === "commercial") continue;
        if (filters[key]) params.set(key, filters[key]);
      }
      if (filters.window === "custom" && filters.window_start && filters.window_end) {
        params.set("window_start", filters.window_start);
        params.set("window_end", filters.window_end);
      } else if (filters.window && filters.window !== "24h") {
        params.set("window_days", filters.window === "book" ? "7" : filters.window);
      }
      apiFetch(`/api/search?${params}`, { signal: controller.signal })
        .then((response) => (response.ok ? response.json() : Promise.reject(new Error("search"))))
        .then((body) => {
          if (controller.signal.aborted) return;
          setHits(body.results || []);
          setGrains(body.grains || []);
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setHits([]);
            setGrains([]);
          }
        });
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [draftQuery, filterOpen, population, filters]);

  useEffect(() => {
    if (!filterOpen) return;
    placeMenu(fieldRef.current, 640);
    function onReflow() {
      placeMenu(fieldRef.current, 640);
    }
    function onPointer(event: MouseEvent) {
      const target = event.target;
      const element = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
      if (element?.closest("[data-fleet-layer]")) return;
      if (!rootRef.current?.contains(target as Node) && !menuRef.current?.contains(target as Node) && !panelRef.current?.contains(target as Node)) {
        suppressOpen.current = true;
        setFilterOpen(false);
        inputRef.current?.focus();
        suppressOpen.current = false;
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        suppressOpen.current = true;
        setFilterOpen(false);
        inputRef.current?.focus();
        suppressOpen.current = false;
      }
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

  useEffect(() => {
    setActive(0);
  }, [draftQuery, hits.length]);

  function openFilters() {
    if (suppressOpen.current) return;
    if (!filterOpen) {
      const next: Record<string, string> = {};
      for (const key of ADVANCED_KEYS) next[key] = filters[key];
      setDraft(next);
      setValueQuery("");
    }
    setFilterOpen(true);
  }

  function nextSelection(current: Record<string, string>, categoryId: string, value: string) {
    if (categoryId === "originator") {
      if (value === "all") return { ...current, originator: "" };
      const selected = unpackTerms(current.originator);
      const next = selected.length === 1 && selected[0] === value ? "" : value;
      return { ...current, originator: next };
    }
    const selected = unpackTerms(current[categoryId]);
    const nextValues = selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value];
    const updated = { ...current, [categoryId]: packTerms(nextValues) };
    return updated;
  }

  function toggle(categoryId: string, value: string) {
    if (!visibleCategories.find((category) => category.id === categoryId)?.available) return;
    setDraft((current) => nextSelection(current, categoryId, value));
  }

  function commitFilters(next: Record<string, string>, close: boolean) {
    const fleet = unpackTerms(next.fleet_type);
    const applied = { ...next };
    const params = new URLSearchParams(location.search);
    for (const key of ADVANCED_KEYS) {
      const value = applied[key] || "";
      if (key === "originator") writeOriginatorParam(params, value);
      else if (!value) params.delete(key);
      else params.set(key, value);
    }
    params.delete("page");
    const search = params.toString();
    if (close) setFilterOpen(false);
    if (!stayOnPage && fleet.length === 1 && fleet[0] === "commercial" && location.pathname !== "/commercial") {
      navigate({ pathname: "/commercial", search });
      return;
    }
    if (!stayOnPage && fleet.length === 1 && fleet[0] === "residential" && location.pathname !== "/residential") {
      navigate({ pathname: "/residential", search });
      return;
    }
    if (!stayOnPage && fleet.length === 0 && (location.pathname === "/residential" || location.pathname === "/commercial")) {
      navigate({ pathname: "/", search });
      return;
    }
    replaceFilters(applied);
  }

  function applyFilters() {
    commitFilters(draft, true);
  }

  function chooseMatch(categoryId: string, value: string) {
    const category = visibleCategories.find((item) => item.id === categoryId);
    if (!category?.available || !category.options.some((option) => option.value === value && !option.disabled)) return;
    const next = nextSelection(draft, categoryId, value);
    setDraft(next);
    commitFilters(next, false);
  }

  function clearAll() {
    const cleared: Record<string, string> = {};
    for (const key of ADVANCED_KEYS) cleared[key] = "";
    setDraft(cleared);
    replaceFilters(cleared);
  }

  function chooseHit(hit: SearchHit) {
    const recordId = primaryRecordId({
      originator: hit.originator,
      population: hit.fleet_type === "Commercial" ? "commercial" : undefined,
      meter_serial: hit.meter_serial,
      system_id: hit.system_id,
      site_id: hit.site_id,
      site_key: hit.site_key,
      pid: hit.pid,
    }) || hit.system_id;
    setFilterOpen(false);
    openSystem(recordId);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      openFilters();
      setActive((index) => Math.min(hits.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Escape") {
      suppressOpen.current = true;
      setFilterOpen(false);
      suppressOpen.current = false;
    } else if (event.key === "Enter" && showHits && hits[active]) {
      event.preventDefault();
      chooseHit(hits[active]);
    }
  }

  function detail(hit: SearchHit) {
    const parts = [
      hit.matched_field && hit.matched_value ? `Matched ${hit.matched_field} ${hit.matched_value}` : "",
      hit.originator ? `Portfolio ${hit.originator}` : "",
      hit.oem ? `OEM ${hit.oem}` : "",
      hit.fleet_type ? hit.fleet_type : "",
      hit.reporting_status ? (STATUS_LABEL[hit.reporting_status] || hit.reporting_status) : "",
    ].filter(Boolean);
    return parts.join(" · ");
  }

  const unavailableGrains = grains.filter((grain) => grain.status === "unavailable" && grain.reason);

  return (
    <div ref={rootRef} className="relative w-full min-w-[18rem]">
      <div className="flex items-center gap-2">
        <div
          ref={fieldRef}
          onMouseDown={(event) => {
            const target = event.target;
            if (!(target instanceof Element) || target.closest("input")) return;
            event.preventDefault();
            inputRef.current?.focus();
          }}
          className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full border border-[var(--line)] bg-white px-3 shadow-sm dark:bg-[var(--card)]"
        >
          <Search className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded={filterOpen}
            aria-controls={filterOpen ? panelId : undefined}
            aria-autocomplete="list"
            aria-haspopup="dialog"
            aria-label="Search records"
            value={draftQuery}
            placeholder="Search records"
            onFocus={openFilters}
            onClick={openFilters}
            onChange={(event) => {
              setDraftQuery(event.target.value);
              openFilters();
            }}
            onKeyDown={onKeyDown}
            className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-[var(--text)] outline-none placeholder:text-slate-400"
          />
        </div>
      </div>
      {filterOpen && menuBox
        ? createPortal(
            <div
              ref={menuRef}
              data-fleet-layer="search"
              style={{ position: "fixed", top: menuBox.top, left: menuBox.left, width: menuBox.width, zIndex: 60 }}
              className="max-h-[calc(100vh-4.5rem)] max-w-[calc(100vw-1rem)] overflow-auto rounded-xl border border-[var(--line)] bg-white shadow-[0_8px_24px_rgba(15,23,42,0.12)] dark:bg-[var(--card)]"
            >
              {typedQuery ? (
                <div role="listbox" aria-label="Filter matches" className="border-b border-[var(--line)] py-2">
                  {matchGroups.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-[var(--muted)]">No matching options</p>
                  ) : (
                    matchGroups.map((group) => (
                      <div key={group.id} role="group" aria-label={group.label}>
                        <p className="px-4 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-slate-400">{group.label}</p>
                        {group.options.map((option) => (
                          <button
                            key={`${group.id}:${option.value}`}
                            type="button"
                            role="option"
                            onClick={() => chooseMatch(group.id, option.value)}
                            className="mx-2 flex w-[calc(100%-1rem)] flex-col rounded-lg px-2 py-1.5 text-left text-sm text-[var(--text)] hover:bg-slate-100 dark:hover:bg-white/10"
                          >
                            <span className="truncate font-medium">{option.label}</span>
                          </button>
                        ))}
                      </div>
                    ))
                  )}
                </div>
              ) : null}
              {showHits ? (
                <div
                  id={listId}
                  role="listbox"
                  aria-label="Search results"
                  className="max-h-36 overflow-y-auto border-b border-[var(--line)] py-2"
                >
                  <p className="px-4 pb-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">Records</p>
                  {hits.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-[var(--muted)]">No records match this search.</p>
                  ) : (
                    hits.map((hit, index) => (
                      <button
                        key={hit.system_id}
                        type="button"
                        role="option"
                        aria-selected={index === active}
                        data-record-id={primaryRecordId(hit) || hit.system_id}
                        onMouseEnter={() => setActive(index)}
                        onClick={() => chooseHit(hit)}
                        className={cn(
                          "mx-2 flex w-[calc(100%-1rem)] flex-col rounded-lg px-2 py-1.5 text-left text-sm text-[var(--text)]",
                          index === active && "bg-slate-100 dark:bg-white/10",
                        )}
                      >
                        <span className="truncate font-medium">{hit.system_id}</span>
                        {detail(hit) ? <span className="truncate text-xs text-[var(--muted)]">{detail(hit)}</span> : null}
                      </button>
                    ))
                  )}
                  {unavailableGrains.map((grain) => (
                    <p key={grain.grain} className="px-4 py-1 text-xs text-[var(--muted)]">
                      {grain.grain}: {grain.reason}
                    </p>
                  ))}
                </div>
              ) : null}
              {filterOpen && !typedQuery ? (
                <div ref={panelRef} data-fleet-layer="filters" id={panelId} role="dialog" aria-label="Advanced filters">
                  <TwoColumnFilterMenu
                    categories={visibleCategories}
                    draft={draft}
                    activeIndex={activeCategory}
                    valueQuery={valueQuery}
                    onActiveIndex={setActiveCategory}
                    onValueQuery={setValueQuery}
                    onToggle={toggle}
                    onClear={clearAll}
                    onApply={applyFilters}
                    compact={showHits}
                  />
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
