import {
  Building2,
  Calendar,
  CircleDot,
  Database,
  GitBranch,
  Home,
  Landmark,
  LayoutDashboard,
  LifeBuoy,
  LineChart,
  Search,
  Settings,
  Sun,
  Tag,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { useApp } from "@/context";
import { apiFetch } from "@/lib/http";
import { STATUS_LABEL } from "@/lib/format";
import type { FilterState } from "@/lib/filters";
import type { FilterOptions } from "@/lib/types";
import { cn } from "@/lib/utils";

const PAGES: { to: string; label: string; icon: LucideIcon }[] = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/residential", label: "Residential", icon: Home },
  { to: "/commercial", label: "Commercial", icon: Building2 },
  { to: "/gaps", label: "Pipeline Gaps", icon: GitBranch },
  { to: "/recovery", label: "Recovery Opportunities", icon: LifeBuoy },
  { to: "/kpi-performance", label: "KPI Performance", icon: LineChart },
  { to: "/explorer", label: "System Explorer", icon: Search },
  { to: "/sources", label: "Data Sources", icon: Database },
  { to: "/settings", label: "Settings", icon: Settings },
];

type SystemHit = {
  system_id: string;
  contract_number: string | null;
  originator: string | null;
  population_label: string;
};

type Row =
  | { kind: "page"; id: string; group: string; label: string; to: string; icon: LucideIcon }
  | { kind: "filter"; id: string; group: string; label: string; filterKey: keyof FilterState; value: string; icon: LucideIcon }
  | { kind: "system"; id: string; group: string; label: string; detail: string; icon: LucideIcon };

function matches(label: string, needle: string) {
  return !needle || label.toLowerCase().includes(needle);
}

export function QueryBar({
  filters,
  options,
  onChange,
}: {
  filters: FilterState;
  options: FilterOptions | null;
  population: "residential" | "commercial" | "all";
  onChange: (key: keyof FilterState, value: string) => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { openSystem } = useApp();
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filters.q);
  const [systems, setSystems] = useState<SystemHit[]>([]);
  const [active, setActive] = useState(0);
  const [menuBox, setMenuBox] = useState<{ top: number; left: number; width: number } | null>(null);

  function placeMenu() {
    const box = rootRef.current?.getBoundingClientRect();
    if (!box) return;
    const width = Math.max(box.width, 320);
    const left = Math.min(Math.max(8, box.left), window.innerWidth - width - 8);
    setMenuBox({ top: box.bottom + 8, left, width });
  }

  useEffect(() => {
    setDraft(filters.q);
  }, [filters.q]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const tag = document.activeElement?.tagName;
      if (event.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    placeMenu();
    function onReflow() {
      placeMenu();
    }
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open, draft]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open]);

  useEffect(() => {
    const q = draft.trim();
    if (!open || !q) {
      setSystems([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({
        q,
        page_size: "6",
        population: "all",
        include_excluded: "true",
        window_days: filters.window === "book" || filters.window === "custom" || filters.window === "24h" ? "7" : filters.window || "7",
      });
      if (filters.window === "custom" && filters.window_start && filters.window_end) {
        params.delete("window_days");
        params.set("window_start", filters.window_start);
        params.set("window_end", filters.window_end);
      }
      apiFetch(`/api/systems?${params}`, { signal: controller.signal })
        .then((response) => response.json())
        .then((body) => {
          if (!controller.signal.aborted) setSystems(body.rows || []);
        })
        .catch(() => {
          if (!controller.signal.aborted) setSystems([]);
        });
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [draft, open, filters.window, filters.window_start, filters.window_end]);

  const needle = draft.trim().toLowerCase();
  const rows = useMemo(() => {
    const next: Row[] = [];
    for (const page of PAGES) {
      if (matches(page.label, needle)) {
        next.push({ kind: "page", id: `page:${page.to}`, group: "Pages", label: page.label, to: page.to, icon: page.icon });
      }
    }
    const groups: { group: string; key: keyof FilterState; icon: LucideIcon; values: { value: string; label: string }[] }[] = [
      { group: "Originator", key: "originator", icon: Sun, values: (options?.originators || []).map((value) => ({ value, label: value })) },
      { group: "OEM", key: "oem", icon: Tag, values: (options?.oems || []).map((value) => ({ value, label: value })) },
      { group: "Finance Type", key: "finance_type", icon: Landmark, values: (options?.finance_types || []).map((value) => ({ value, label: value })) },
      { group: "Fund", key: "fund", icon: Landmark, values: (options?.funds || []).map((value) => ({ value, label: value })) },
      { group: "Reporting Window", key: "window", icon: Calendar, values: options?.windows || [] },
      {
        group: "Reporting Status",
        key: "reporting_status",
        icon: CircleDot,
        values: (options?.statuses || []).map((value) => ({ value, label: STATUS_LABEL[value] || value })),
      },
    ];
    for (const group of groups) {
      for (const item of group.values) {
        if (matches(item.label, needle) || matches(item.value, needle)) {
          next.push({
            kind: "filter",
            id: `${group.key}:${item.value}`,
            group: group.group,
            label: item.label,
            filterKey: group.key,
            value: item.value,
            icon: group.icon,
          });
        }
      }
    }
    if (needle) {
      for (const system of systems) {
        const detail = [system.contract_number, system.originator, system.population_label].filter(Boolean).join(" · ");
        next.push({
          kind: "system",
          id: `system:${system.system_id}`,
          group: "Systems",
          label: system.system_id,
          detail,
          icon: Search,
        });
      }
    }
    return next;
  }, [needle, options, systems]);

  useEffect(() => {
    setActive(0);
  }, [needle, rows.length]);

  function choose(row: Row) {
    if (row.kind === "page") {
      navigate({ pathname: row.to, search: location.search });
    } else if (row.kind === "filter") {
      setDraft("");
      onChange(row.filterKey, row.value);
    } else {
      setDraft("");
      openSystem(row.label);
    }
    setOpen(false);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(rows.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Escape") {
      setOpen(false);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const row = rows[active];
      if (open && row) choose(row);
      else onChange("q", draft.trim());
    }
  }

  let lastGroup = "";

  return (
    <div ref={rootRef} className="relative w-full min-w-[18rem] max-w-xl">
      <div className="flex h-9 items-center gap-2 rounded-full border border-[var(--line)] bg-white px-3 shadow-sm dark:bg-[var(--card)]">
        <Search className="h-4 w-4 shrink-0 text-slate-400" />
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={open}
          aria-controls="fleet-search-menu"
          aria-autocomplete="list"
          aria-label="Search systems, pages, or filters"
          value={draft}
          placeholder="Search systems, pages, filters"
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            setDraft(event.target.value);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-[var(--text)] outline-none placeholder:text-slate-400"
        />
        <kbd className="hidden rounded border border-[var(--line)] px-1.5 py-0.5 text-[10px] text-slate-400 sm:inline">/</kbd>
      </div>
      {open && menuBox ? createPortal(
        <div
          ref={menuRef}
          id="fleet-search-menu"
          role="listbox"
          style={{ position: "fixed", top: menuBox.top, left: menuBox.left, width: menuBox.width, zIndex: 60 }}
          className="max-h-80 overflow-y-auto rounded-xl border border-[var(--line)] bg-white py-2 shadow-[0_8px_24px_rgba(15,23,42,0.12)] dark:bg-[var(--card)]"
        >
          {rows.length === 0 ? (
            <p className="px-4 py-3 text-sm text-[var(--muted)]">No matching pages, filters, or systems.</p>
          ) : (
            rows.map((row, index) => {
              const header = row.group !== lastGroup;
              lastGroup = row.group;
              const Icon = row.icon;
              return (
                <div key={row.id}>
                  {header ? (
                    <div className="px-4 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                      {row.group}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === active}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(row)}
                    className={cn(
                      "mx-2 flex w-[calc(100%-1rem)] items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm text-slate-700 dark:text-[var(--text)]",
                      index === active && "bg-slate-100 dark:bg-white/10",
                    )}
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500 dark:bg-white/10">
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate">{row.label}</span>
                      {row.kind === "system" && row.detail ? (
                        <span className="block truncate text-xs text-[var(--muted)]">{row.detail}</span>
                      ) : null}
                    </span>
                  </button>
                </div>
              );
            })
          )}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
