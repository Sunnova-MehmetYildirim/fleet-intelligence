import { Check } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { navSearch } from "@/lib/segments";
import { NOT_AVAILABLE, formatCount, formatPercent } from "@/lib/format";
import type { FilterState } from "@/lib/filters";
import {
  PORTFOLIO_CARDS,
  PORTFOLIO_LOGOS,
  portfolioCardModel,
  selectedOriginators,
  type PortfolioCardModel,
  type PortfolioCardStatus,
} from "@/lib/portfolios";
import { usePortfolioOverviews, type PortfolioRead } from "@/lib/usePortfolioOverviews";
import { cn } from "@/lib/utils";

const STATUS_CLASS: Record<PortfolioCardStatus, string> = {
  Live: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  Partial: "bg-amber-50 text-amber-800 ring-amber-200",
  Provisional: "bg-amber-50 text-amber-800 ring-amber-200",
  "Not Available": "bg-slate-100 text-slate-500 ring-slate-200",
  Loading: "bg-slate-100 text-slate-500 ring-slate-200",
};

export function PortfolioOverview({
  filters,
  onSelect,
  reads,
  showCommercial = true,
}: {
  filters: FilterState;
  onSelect: (originator: string) => void;
  reads?: PortfolioRead[];
  showCommercial?: boolean;
}) {
  if (reads) return <PortfolioOverviewBody filters={filters} onSelect={onSelect} reads={reads} showCommercial={showCommercial} />;
  return <FetchingPortfolioOverview filters={filters} onSelect={onSelect} showCommercial={showCommercial} />;
}

function FetchingPortfolioOverview({
  filters,
  onSelect,
  showCommercial,
}: {
  filters: FilterState;
  onSelect: (originator: string) => void;
  showCommercial: boolean;
}) {
  const reads = usePortfolioOverviews(filters);
  return <PortfolioOverviewBody filters={filters} onSelect={onSelect} reads={reads} showCommercial={showCommercial} />;
}

function PortfolioOverviewBody({
  filters,
  onSelect,
  reads,
  showCommercial,
}: {
  filters: FilterState;
  onSelect: (originator: string) => void;
  reads: PortfolioRead[];
  showCommercial: boolean;
}) {
  const byId = new Map(reads.map((read) => [read.id, read]));
  const cards = PORTFOLIO_CARDS.map((item) => {
    const read = byId.get(item.id);
    return portfolioCardModel(item.id, read?.data ?? null, read?.error ?? null, read?.loading ?? false);
  });
  const commercialSource = reads.find((item) => item.data)?.data;
  const commercialQueried = commercialSource?.commercial.queried ?? commercialSource?.banner.commercial_queried ?? false;
  const selectedIds = selectedOriginators(filters.originator);
  const allActive = selectedIds.length === 0;
  const { search } = useLocation();

  function choose(id: string) {
    if (selectedIds.length === 1 && selectedIds[0] === id) onSelect("");
    else onSelect(id);
  }

  return (
    <section className="space-y-1" data-testid="portfolio-cards">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold text-[var(--text)]">Portfolio Cards</h2>
        <button
          type="button"
          aria-pressed={allActive}
          onClick={() => onSelect("")}
          className={cn(
            "inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[12px] font-medium",
            allActive
              ? "border-emerald-600 bg-emerald-50/80 text-[var(--text)]"
              : "border-[var(--line)] bg-[var(--card)] text-[var(--text)] hover:border-emerald-300",
          )}
        >
          {allActive ? <SelectionMark /> : null}
          All Portfolios
        </button>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => (
          <PortfolioCard key={card.id} card={card} selected={selectedIds.length === 1 && selectedIds[0] === card.id} onSelect={choose} />
        ))}
      </div>
      {showCommercial ? (
        <Link
          to={{ pathname: "/commercial", search: navSearch("/commercial", search) }}
          className="flex items-center justify-between rounded-md border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-left shadow-card"
        >
          <span>
            <span className="block text-[13px] font-medium text-[var(--text)]">Commercial sites</span>
            <span className="text-[12px] text-[var(--muted)]">Separate fleet segment</span>
          </span>
          <span className="text-sm font-semibold text-[var(--muted)]">
            {commercialQueried ? formatCount(commercialSource?.banner.commercial_expected) : NOT_AVAILABLE}
          </span>
        </Link>
      ) : null}
    </section>
  );
}

export function PortfolioCard({
  card,
  selected,
  onSelect,
}: {
  card: PortfolioCardModel;
  selected: boolean;
  onSelect: (originator: string) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(card.id)}
      className={cn(
        "min-w-0 rounded-lg border px-3 py-2 text-left shadow-card transition-colors",
        selected
          ? "border-emerald-600 bg-emerald-50/80"
          : "border-[var(--line)] bg-[var(--card)] hover:border-emerald-300",
      )}
    >
      <div className="flex min-h-4 items-center justify-between gap-1">
        <span className="text-[10px] uppercase tracking-wide text-[var(--muted)]">Integration</span>
        <span className="inline-flex items-center gap-1">
          {selected ? <SelectionMark /> : null}
          <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ring-1", STATUS_CLASS[card.status])}>
            {card.status}
          </span>
        </span>
      </div>
      <div className="mt-1 flex w-full min-w-0 flex-col items-center text-center">
        <PortfolioMark id={card.id} />
        <span className="sr-only">{card.label}</span>
        <div className="mt-1 text-lg font-bold leading-none tabular-nums text-[var(--text)]">
          {card.population == null ? NOT_AVAILABLE : formatCount(card.population)}
        </div>
        <div className="mt-0.5 text-[11px] text-[var(--muted)]">{card.unit}</div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-2">
        <Rate label="Upstream" value={card.upstreamRate} />
        <Rate label="Downstream" value={card.downstreamRate} />
      </div>
    </button>
  );
}

function SelectionMark() {
  return (
    <span data-testid="selection-indicator" className="inline-flex shrink-0 text-emerald-700" aria-hidden="true">
      <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
    </span>
  );
}

function Rate({ label, value }: { label: string; value: number | null }) {
  return (
    <div>
      <div className="text-[10px] uppercase tracking-wide text-[var(--muted)]">{label}</div>
      <div className="text-[13px] font-semibold tabular-nums text-[var(--text)]">{formatPercent(value)}</div>
    </div>
  );
}

function PortfolioMark({ id }: { id: string }) {
  const src = PORTFOLIO_LOGOS[id];
  return (
    <span className="inline-flex h-[39px] w-full min-w-0 items-center justify-center" aria-hidden="true">
      {src ? <img src={src} alt="" className="h-[39px] w-full min-w-0 max-w-full object-contain object-center" /> : null}
    </span>
  );
}
