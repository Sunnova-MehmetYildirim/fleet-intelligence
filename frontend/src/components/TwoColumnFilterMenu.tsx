import { useMemo, type KeyboardEvent } from "react";
import {
  Activity,
  Building2,
  ChevronRight,
  Clock,
  Cpu,
  Database,
  Hash,
  Landmark,
  Layers,
  LifeBuoy,
  Link2,
  MapPin,
  SlidersHorizontal,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { STATUS_LABEL } from "@/lib/format";
import { unpackTerms } from "@/lib/filters";
import { cn } from "@/lib/utils";

export type FilterOption = {
  value: string;
  label: string;
  detail?: string | null;
  disabled?: boolean;
};

export type FilterCategory = {
  id: string;
  label: string;
  available: boolean;
  reason: string | null;
  options: FilterOption[];
  /** Example text under the title. It is a label, not a selected filter. */
  hint?: string | null;
  /** Shown in the right pane when the category is enabled and has no checkbox list. */
  emptyMessage?: string | null;
};

const STATUS_KEYS = new Set(["reporting_status"]);

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  originator: Building2,
  oem: Cpu,
  fleet_type: Layers,
  finance_type: Landmark,
  reporting_status: Activity,
  mapping_status: Link2,
  recovery_type: LifeBuoy,
  financial_account: Hash,
  fund: Wallet,
  geography: MapPin,
  state: MapPin,
  postal_code: MapPin,
  data_availability: Database,
  last_reported: Clock,
  last_measurement: Clock,
  last_ingestion: Clock,
};

export function filterOptionLabel(categoryId: string, option: FilterOption) {
  if (STATUS_KEYS.has(categoryId)) return STATUS_LABEL[option.value] || option.label || option.value;
  return option.label || option.value;
}

export function categorySubtitle(item: FilterCategory): string {
  if (item.hint) return item.hint;
  if (!item.available) return item.reason || "Not Available";
  const labels = item.options.slice(0, 3).map((option) => filterOptionLabel(item.id, option));
  if (!labels.length) return "No values";
  const shown = labels.join(", ");
  return item.options.length > labels.length ? `${shown}, ...` : shown;
}

export function TwoColumnFilterMenu({
  categories,
  draft,
  activeIndex,
  valueQuery,
  onActiveIndex,
  onValueQuery,
  onToggle,
  onClear,
  onApply,
  applyLabel = "Apply Filters",
  compact = false,
}: {
  categories: FilterCategory[];
  draft: Record<string, string>;
  activeIndex: number;
  valueQuery: string;
  onActiveIndex: (index: number) => void;
  onValueQuery: (value: string) => void;
  onToggle: (categoryId: string, value: string) => void;
  onClear: () => void;
  onApply: () => void;
  applyLabel?: string;
  compact?: boolean;
}) {
  const safeIndex = categories.length ? Math.min(Math.max(activeIndex, 0), categories.length - 1) : 0;
  const category = categories[safeIndex] || null;
  const visibleOptions = useMemo(() => {
    if (!category?.available) return [];
    const needle = valueQuery.trim().toLowerCase();
    return category.options.filter((option) => {
      const label = filterOptionLabel(category.id, option).toLowerCase();
      const detail = option.detail?.toLowerCase() || "";
      return !needle || label.includes(needle) || detail.includes(needle) || option.value.toLowerCase().includes(needle);
    });
  }, [category, valueQuery]);

  function selectCategory(index: number) {
    if (!categories.length) return;
    const next = Math.min(Math.max(index, 0), categories.length - 1);
    if (next !== safeIndex) onValueQuery("");
    onActiveIndex(next);
  }
  const draftCount = Object.values(draft).reduce((sum, value) => sum + unpackTerms(value).length, 0);
  const columnMax = compact
    ? "max-h-40 sm:max-h-[min(16rem,calc(100vh-14rem))]"
    : "max-h-52 sm:max-h-[min(22rem,calc(100vh-9rem))]";
  const optionMax = compact
    ? "max-h-32 sm:max-h-[min(12rem,calc(100vh-18rem))]"
    : "max-h-44 sm:max-h-[min(18rem,calc(100vh-13rem))]";

  function onCategoryKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!categories.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      selectCategory((safeIndex + 1) % categories.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      selectCategory((safeIndex - 1 + categories.length) % categories.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      selectCategory(0);
    } else if (event.key === "End") {
      event.preventDefault();
      selectCategory(categories.length - 1);
    }
  }

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex min-h-0 w-full items-stretch">
        <div className={cn("w-[17.5rem] shrink-0 overflow-y-auto border-r border-[var(--line)]", columnMax)}>
          <div className="px-3 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-slate-400">Filter categories</div>
          <div
            className="divide-y divide-[var(--line)]"
            role="listbox"
            aria-label="Filter categories"
            onKeyDown={onCategoryKey}
          >
            {categories.map((item, index) => {
              const Icon = CATEGORY_ICONS[item.id] || SlidersHorizontal;
              const selectedCount = item.available && item.id !== "search_field" ? unpackTerms(draft[item.id]).length : 0;
              const active = index === safeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  aria-disabled={!item.available || undefined}
                  title={item.reason || undefined}
                  onMouseEnter={() => selectCategory(index)}
                  onFocus={() => selectCategory(index)}
                  onClick={() => selectCategory(index)}
                  className={cn(
                    "flex w-full items-center gap-2.5 px-3 py-2.5 text-left",
                    active ? "bg-slate-50 dark:bg-white/10" : "hover:bg-slate-50 dark:hover:bg-white/5",
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-[var(--text)]">{item.label}</span>
                    <span className="block truncate text-[12px] text-slate-400">{categorySubtitle(item)}</span>
                  </span>
                  {selectedCount ? (
                    <span className="shrink-0 text-xs font-medium text-emerald-800">{selectedCount}</span>
                  ) : null}
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex min-w-[12rem] flex-1 flex-col p-2">
          {category && !category.available ? (
            <div>
              <h3 className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">{category.label}</h3>
              <p className="px-2 py-3 text-sm text-[var(--muted)]">{category.reason || "Not Available"}</p>
            </div>
          ) : category && category.options.length === 0 ? (
            <div>
              <h3 className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">{category.label}</h3>
              <p className="px-2 py-3 text-sm text-[var(--muted)]">{category.emptyMessage || "No values match."}</p>
            </div>
          ) : category ? (
            <>
              <h3 className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">{category.label}</h3>
              <input
                aria-label={`Search ${category.label}`}
                value={valueQuery}
                onChange={(event) => onValueQuery(event.target.value)}
                placeholder={`Filter ${category.label}`}
                className="mb-1 h-7 shrink-0 rounded-md border border-[var(--line)] bg-white px-2 text-[13px] outline-none dark:bg-[var(--card)]"
              />
              <div className={cn("overflow-y-auto", optionMax)} role="group" aria-label={category.label}>
                {visibleOptions.length === 0 ? (
                  <p className="px-2 py-3 text-sm text-[var(--muted)]">No values match.</p>
                ) : (
                  visibleOptions.map((option) => {
                    const selectedTerms = unpackTerms(draft[category.id]);
                    const selected = category.id === "originator" && option.value === "all"
                      ? selectedTerms.length === 0
                      : category.id === "search_field"
                        ? (draft.search_field || "all") === option.value
                        : selectedTerms.includes(option.value);
                    const label = filterOptionLabel(category.id, option);
                    const detail = option.detail?.trim() || "";
                    if (option.disabled) {
                      return (
                        <p key={option.value} className="px-2 py-1.5 text-sm text-[var(--muted)]">{label}</p>
                      );
                    }
                    return (
                      <label key={option.value} className="flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm text-[var(--text)] hover:bg-slate-50 dark:hover:bg-white/5">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={selected}
                          onChange={() => onToggle(category.id, option.value)}
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{label}</span>
                          {detail ? <span className="block truncate text-xs text-[var(--muted)]">{detail}</span> : null}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--line)] px-3 py-2">
        <span className="text-xs text-[var(--muted)]">{draftCount} selected</span>
        <div className="flex gap-2">
          <button type="button" onClick={onClear} className="rounded-lg border border-[var(--line)] px-3 py-1.5 text-sm text-[var(--text)]">
            Clear All
          </button>
          <button type="button" onClick={onApply} className="rounded-lg bg-[var(--green)] px-3 py-1.5 text-sm font-medium text-white">
            {applyLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
