import { Calendar, ChevronDown, Download, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { PortfolioNote, PortfolioSelector } from "@/components/PortfolioSelector";
import { portfolioLabel } from "@/lib/portfolios";
import { segmentSearch } from "@/lib/segments";
import { UserMenu } from "@/components/UserMenu";
import { Button } from "@/components/ui/button";
import { useApp } from "@/context";
import { useFilterControls } from "@/lib/useFilters";
import { filterConflict, packTerms, unpackTerms, type FilterState } from "@/lib/filters";
import { STATUS_LABEL } from "@/lib/format";
import { periodLabel, REPORTING_PERIODS, selectedPeriod, type ReportingPeriod } from "@/lib/reportingPeriod";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/", label: "Fleet Overview", end: true },
  { to: "/residential", label: "Residential", end: false },
  { to: "/commercial", label: "Commercial", end: false },
];

const tabClass = "inline-flex shrink-0 items-center rounded-lg border px-4 py-2 text-sm font-medium shadow-sm transition-colors";

export function PageHeader({
  onExport,
  toolbar,
  dense = false,
  tabs = true,
  population,
  rates = false,
  portfolioSelector = false,
}: {
  onExport: () => void;
  toolbar?: ReactNode;
  dense?: boolean;
  tabs?: boolean;
  population?: "residential" | "commercial" | "all";
  rates?: boolean;
  portfolioSelector?: boolean;
}) {
  const { refresh } = useApp();
  const location = useLocation();
  const { filters } = useFilterControls();
  const scope = population ?? scopeFromPath(location.pathname, location.search);
  const perBook = location.pathname === "/" || (location.pathname === "/residential" && !filters.originator);
  const keepOriginator = location.pathname === "/commercial";
  const conflict = filterConflict(filters, scope, { rates: rates || scopeRates(location.pathname), perBook, keepOriginator });
  const activePortfolio = portfolioLabel(filters.originator);
  const separateBooks = perBook && unpackTerms(filters.originator).length > 1;
  return (
    <header className={dense ? "mb-0.5" : "mb-2"}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="shrink-0">
          <h1 className="text-lg font-semibold text-[var(--text)]">Production Telemetry Dashboard</h1>
          {portfolioSelector ? (
            <p data-testid="active-portfolio" className="text-[13px] text-[var(--muted)]">{activePortfolio}</p>
          ) : null}
        </div>
        {toolbar ? (
          <div className="min-w-[18rem] flex-1">
            <div className="mx-auto w-full max-w-xl">{toolbar}</div>
          </div>
        ) : (
          <div className="flex-1" />
        )}
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <button type="button" aria-label="Refresh snapshot" onClick={refresh} className="rounded-lg border border-[var(--line)] p-2">
            <RefreshCw className="h-4 w-4" />
          </button>
          <Button onClick={onExport} disabled={Boolean(conflict) || separateBooks} title={separateBooks ? "Export one portfolio at a time. Rates are not combined." : undefined}>
            <Download className="h-4 w-4" />
            Export
          </Button>
          <UserMenu />
        </div>
      </div>
      <div className={cn(dense ? "mt-1" : "mt-2", "flex flex-wrap items-center gap-2")} role={tabs ? "group" : undefined} aria-label={tabs ? "Dashboard" : undefined}>
        {tabs
          ? TABS.map((tab) => (
              <NavLink
                key={tab.to}
                to={{ pathname: tab.to, search: segmentSearch(location.search, tab.to === "/" ? "overview" : tab.to === "/commercial" ? "commercial" : "residential") }}
                end={tab.end}
                className={({ isActive }) =>
                  cn(
                    tabClass,
                    isActive
                      ? "border-[var(--green)] bg-[var(--green)] text-white"
                      : "border-[var(--line)] bg-[var(--card)] text-[var(--text)] hover:border-[var(--green)] hover:text-[var(--green)]",
                  )
                }
              >
                {tab.label}
              </NavLink>
            ))
          : null}
        {portfolioSelector ? <PortfolioSelector /> : null}
        <ReportingPeriodControl />
      </div>
      <PortfolioNote />
      <ActiveFilters />
      {conflict ? (
        <p role="alert" className="mt-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          {conflict}
        </p>
      ) : null}
    </header>
  );
}

function scopeFromPath(pathname: string, search: string): "residential" | "commercial" | "all" {
  if (pathname === "/commercial") return "commercial";
  if (pathname === "/" || pathname === "/residential") return "residential";
  const requested = new URLSearchParams(search).get("population");
  if (requested === "residential" || requested === "commercial") return requested;
  return "all";
}

function scopeRates(pathname: string) {
  return pathname === "/" || pathname === "/kpi-performance" || pathname === "/recovery" || pathname === "/gaps";
}

const FILTER_LABELS: Partial<Record<keyof FilterState, string>> = {
  originator: "Portfolio",
  oem: "OEM",
  financial_account: "Financial account",
  finance_type: "Finance type",
  fund: "Fund",
  fleet_type: "Fleet type",
  recovery_type: "Recovery type",
  state: "State",
  postal_code: "ZIP",
  data_availability: "Data availability",
  last_reported: "Last reported",
  reporting_status: "Reporting status",
  mapping_status: "Mapping status",
  q: "Search",
};

const RECOVERY_LABELS: Record<string, string> = {
  backend: "Backend Fix",
  remote: "Remote Recovery",
  truck_roll: "Truck Roll Candidate",
  needs_investigation: "Investigation",
};

const MAPPING_LABELS: Record<string, string> = {
  mapped: "Mapped",
  unmapped: "Unmapped",
};

function chipText(key: keyof FilterState, value: string) {
  if (key === "reporting_status") return STATUS_LABEL[value] || value;
  if (key === "recovery_type") return RECOVERY_LABELS[value] || value;
  if (key === "mapping_status") return MAPPING_LABELS[value] || value;
  if (key === "fleet_type") return value === "commercial" ? "Commercial" : value === "residential" ? "Residential" : value;
  return value;
}

function ActiveFilters() {
  const { filters, onChange } = useFilterControls();
  const { pathname } = useLocation();
  const chips = (Object.keys(FILTER_LABELS) as (keyof FilterState)[]).flatMap((key) => {
    if (pathname === "/commercial" && key === "originator") return [];
    return unpackTerms(filters[key]).map((value) => ({ key, value, label: FILTER_LABELS[key] || key }));
  });
  if (!chips.length) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      <span className="text-[12px] text-[var(--muted)]">Active filters</span>
      {chips.map((chip) => (
        <button
          key={`${chip.key}:${chip.value}`}
          type="button"
          onClick={() => onChange(chip.key, packTerms(unpackTerms(filters[chip.key]).filter((value) => value !== chip.value)))}
          className="rounded-full border border-[var(--line)] bg-[var(--card)] px-2 py-0.5 text-[12px] text-[var(--text)]"
        >
          {chip.label}: {chipText(chip.key, chip.value)} ×
        </button>
      ))}
    </div>
  );
}

export function ReportingPeriodControl() {
  const { filters, setPeriod } = useFilterControls();
  const value = selectedPeriod(filters.window);
  const label = periodLabel(filters);
  const [open, setOpen] = useState(false);
  const selectedIndex = Math.max(0, REPORTING_PERIODS.findIndex((item) => item.value === value));
  const [active, setActive] = useState(selectedIndex);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    optionRefs.current[active]?.focus();
  }, [open, active]);

  function choose(item: ReportingPeriod) {
    if (item.disabled) return;
    setPeriod(item.value, filters.window_start, filters.window_end);
    setOpen(false);
    buttonRef.current?.focus();
  }

  function onButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setActive(selectedIndex);
      setOpen(true);
    }
  }

  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => (current + 1) % REPORTING_PERIODS.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => (current - 1 + REPORTING_PERIODS.length) % REPORTING_PERIODS.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActive(REPORTING_PERIODS.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const item = REPORTING_PERIODS[active];
      if (item) choose(item);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className="relative inline-flex flex-wrap items-center gap-2">
      <button
        ref={buttonRef}
        type="button"
        aria-label="Reporting Period"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          setActive(selectedIndex);
          setOpen((current) => !current);
        }}
        onKeyDown={onButtonKeyDown}
        className={cn(
          tabClass,
          "gap-2 border-[var(--line)] bg-[var(--card)] text-[var(--text)] hover:border-[var(--green)] hover:text-[var(--green)]",
        )}
      >
        <Calendar className="h-4 w-4 text-slate-400" aria-hidden="true" />
        <span>{label}</span>
        <ChevronDown className={cn("h-3.5 w-3.5 text-slate-400", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open ? (
        <div
          id={listId}
          role="listbox"
          aria-label="Reporting Period"
          onKeyDown={onListKeyDown}
          className="absolute left-0 top-[calc(100%+4px)] z-40 w-max min-w-[16rem] max-w-sm overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--card)] py-1 shadow-[0_8px_24px_rgba(15,23,42,0.12)]"
        >
          {REPORTING_PERIODS.map((item, index) => {
            const reasonId = item.reason ? `${listId}-reason-${item.value}` : undefined;
            return (
              <button
                key={item.value}
                ref={(node) => {
                  optionRefs.current[index] = node;
                }}
                type="button"
                role="option"
                tabIndex={index === active ? 0 : -1}
                aria-selected={item.value === value}
                aria-disabled={item.disabled || undefined}
                aria-describedby={reasonId}
                title={item.reason}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(item)}
                className={cn(
                  "flex w-full flex-col px-3 py-2 text-left text-sm",
                  item.disabled ? "cursor-not-allowed text-[var(--muted)]" : "text-[var(--text)]",
                  index === active && "bg-slate-100 dark:bg-white/10",
                  item.value === value && !item.disabled && "font-medium",
                )}
              >
                <span>{item.label}</span>
                {item.reason ? (
                  <span id={reasonId} className="mt-0.5 text-xs leading-snug text-[var(--muted)]">
                    {item.reason}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {value === "custom" ? (
        <div className="flex items-center gap-1 text-[12px]">
          <input
            aria-label="Period start"
            type="date"
            value={filters.window_start}
            onChange={(event) => setPeriod("custom", event.target.value, filters.window_end)}
            className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-2 py-1.5"
          />
          <span className="text-[var(--muted)]">to</span>
          <input
            aria-label="Period end"
            type="date"
            value={filters.window_end}
            onChange={(event) => setPeriod("custom", filters.window_start, event.target.value)}
            className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-2 py-1.5"
          />
        </div>
      ) : null}
    </div>
  );
}
