import { AlertTriangle, BarChart3, ChevronRight, ClipboardList, Cog, Info, Truck, Wifi, Wrench } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { NOT_AVAILABLE, formatCount, formatPercent } from "@/lib/format";
import {
  attentionItems,
  comparativeFooter,
  comparativeView,
  recoveryClassTiles,
  type AttentionItem,
  type ComparativeBook,
  type PortfolioReadLike,
  type RecoveryClassKey,
} from "@/lib/comparative";
import { cn } from "@/lib/utils";

const UPSTREAM_COLOR = "#3B82F6";
const DOWNSTREAM_COLOR = "#1F9D55";
const UNAVAILABLE_COLOR = "#c5ced8";
const AXIS = ["0%", "20%", "40%", "60%", "80%", "100%"];

const RECOVERY_TILES: {
  key: RecoveryClassKey;
  label: string;
  detail: string;
  icon: typeof Cog;
}[] = [
  {
    key: "backend",
    label: "Backend Fixes",
    detail: "Software, data, and pipeline fixes (no homeowner contact)",
    icon: Cog,
  },
  {
    key: "remote",
    label: "Remote Recovery",
    detail: "Potential recovery without a truck roll (may require homeowner contact)",
    icon: Wifi,
  },
  {
    key: "truck_roll",
    label: "Truck Roll Candidates",
    detail: "On-site intervention likely required",
    icon: Truck,
  },
  {
    key: "needs_investigation",
    label: "Needs Investigation",
    detail: "Insufficient diagnostic evidence. Requires deeper review before classification.",
    icon: ClipboardList,
  },
];

export function FleetComparative({
  reads,
  selected = [],
}: {
  reads: PortfolioReadLike[];
  selected?: string[];
}) {
  const view = comparativeView(reads, selected);
  const attention = attentionItems(view.books);
  const recovery = recoveryClassTiles(view.books);
  const tiles = new Map(recovery.map((item) => [item.key, item]));
  const footer = comparativeFooter(view.books, selected.length ? view.books.map((book) => book.label).join(", ") : "All portfolios");
  const { search } = useLocation();
  return (
    <div className="mt-3 space-y-3" data-testid="fleet-comparative">
      <div className="grid items-start gap-3 lg:grid-cols-3">
        <section
          data-testid="reporting-performance"
          className="rounded-xl border border-[var(--line)] bg-[var(--card)] p-4 shadow-card lg:col-span-2"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[var(--text)]">
              <BarChart3 className="h-4 w-4" aria-hidden="true" />
              Reporting Performance
            </h2>
            <div className="flex flex-col gap-1 text-[12px] text-[var(--muted)]">
              <Legend swatch={UPSTREAM_COLOR} label="Upstream Communication Rate" />
              <Legend swatch={DOWNSTREAM_COLOR} label="Downstream Reporting Rate" />
              <Legend swatch={UNAVAILABLE_COLOR} label="Not Available" />
            </div>
          </div>
          <ReportingChart books={view.books} />
        </section>
        <section
          data-testid="areas-requiring-attention"
          className="rounded-xl border border-[var(--line)] bg-[var(--card)] p-4 shadow-card"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[var(--text)]">
              <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden="true" />
              Areas Requiring Attention
            </h2>
            <Link to={explorerHref(search)} className="shrink-0 text-[13px] font-medium text-[var(--green)]">
              View All →
            </Link>
          </div>
          {attention.length === 0 ? (
            <p className="mt-3 text-[13px] text-[var(--muted)]">No areas requiring attention.</p>
          ) : (
            <ul className="mt-2 divide-y divide-[var(--line)]">
              {attention.map((row) => (
                <AttentionRow key={row.id} row={row} search={search} />
              ))}
            </ul>
          )}
        </section>
      </div>
      <section data-testid="comparative-recovery" className="rounded-xl border border-[var(--line)] bg-[var(--card)] p-4 shadow-card">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[var(--text)]">
          <Wrench className="h-4 w-4" aria-hidden="true" />
          Recovery Opportunities
        </h2>
        <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {RECOVERY_TILES.map((tile) => {
            const classified = tiles.get(tile.key);
            const count = classified?.count ?? null;
            const investigation = tile.key === "needs_investigation";
            const bookCounts = (classified?.books || []).filter((book) => book.count != null);
            const showBooks = bookCounts.length > 1;
            return (
              <li key={tile.key}>
                <Link
                  to={recoveryHref(search, tile.key)}
                  data-testid={`recovery-${tile.key}`}
                  className={cn(
                    "flex h-full flex-col rounded-xl px-3 py-3",
                    investigation ? "bg-[#FFF8E6] dark:bg-amber-950/40" : "bg-transparent",
                  )}
                >
                  <div className="flex items-start gap-2">
                    <tile.icon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text)]" aria-hidden="true" />
                    <span>
                      <span className="block text-[13px] font-semibold text-[var(--text)]">{tile.label}</span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-[var(--muted)]">{tile.detail}</span>
                    </span>
                  </div>
                  <span
                    className={cn(
                      "mt-3 text-[1.65rem] font-semibold leading-none tabular-nums",
                      count == null ? "text-[15px] font-medium text-[var(--muted)]" : "text-[var(--text)]",
                    )}
                  >
                    {count == null ? NOT_AVAILABLE : formatCount(count)}
                  </span>
                  {count == null && classified?.reason ? (
                    <span className="mt-1 text-[11px] leading-snug text-[var(--muted)]">{classified.reason}</span>
                  ) : null}
                  {showBooks ? (
                    <ul className="mt-2 space-y-0.5 text-[12px] text-[var(--muted)]">
                      {classified?.books.map((book) => (
                        <li key={book.id} className="flex justify-between gap-2">
                          <span>{book.label}</span>
                          <span className="tabular-nums text-[var(--text)]">{book.count == null ? NOT_AVAILABLE : formatCount(book.count)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      <p data-testid="comparative-footer" className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[12px] text-[var(--muted)]">
        <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{footer.scope}</span>
        <span data-testid="last-refreshed">· Last Refreshed: {footer.refreshed ?? "Not Available"}</span>
        <span data-testid="latest-available">· Latest Available Data: {footer.latestLabel}</span>
      </p>
    </div>
  );
}

function ReportingChart({ books }: { books: ComparativeBook[] }) {
  return (
    <div className="mt-4">
      <div className="grid grid-cols-[4.75rem_minmax(0,1fr)] items-center gap-x-3 gap-y-3">
        {books.map((book) => (
          <div key={book.id} className="contents">
            <div className="text-[13px] font-medium text-[var(--text)]">{book.label}</div>
            <div className="space-y-1.5" data-testid={`${book.id}-rates`}>
              <RateTrack rate={book.upstreamRate} color={UPSTREAM_COLOR} testId={`${book.id}-upstream`} />
              <RateTrack rate={book.downstreamRate} color={DOWNSTREAM_COLOR} testId={`${book.id}-downstream`} />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 grid grid-cols-[4.75rem_minmax(0,1fr)]">
        <div />
        <div className="mr-14 flex justify-between text-[11px] text-[var(--muted)]">
          {AXIS.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

function RateTrack({ rate, color, testId }: { rate: number | null; color: string; testId: string }) {
  if (rate == null || Number.isNaN(rate)) {
    return (
      <div className="relative h-3.5">
        <div
          data-testid={`${testId}-track`}
          data-track="empty"
          className="absolute inset-y-0 left-0 right-14 rounded-full bg-[#c5ced8] dark:bg-slate-600"
          aria-hidden="true"
        />
        <span
          data-testid={testId}
          data-bar="unavailable"
          className="absolute top-1/2 -translate-y-1/2 text-[12px] font-semibold tabular-nums text-[var(--muted)]"
          style={{ left: "calc(100% - 3.5rem + 6px)" }}
        >
          N/A
        </span>
      </div>
    );
  }
  const width = Math.max(0, Math.min(100, rate * 100));
  return (
    <div className="relative h-3.5">
      <div className="absolute inset-y-0 left-0 right-14 overflow-hidden rounded-full bg-[#e8edf2] dark:bg-slate-800" aria-hidden="true">
        <div className="h-full rounded-full" style={{ width: `${width}%`, backgroundColor: color }} />
      </div>
      <span
        data-testid={testId}
        data-bar={rate === 0 ? "zero" : "value"}
        className="absolute top-1/2 -translate-y-1/2 text-[12px] font-semibold tabular-nums text-[var(--text)]"
        style={{ left: `calc((100% - 3.5rem) * ${width / 100} + 6px)` }}
      >
        {formatPercent(rate)}
      </span>
    </div>
  );
}

function AttentionRow({ row, search }: { row: AttentionItem; search: string }) {
  const href = row.kind === "pipeline"
    ? withOriginator("/gaps", search, row.portfolioId)
    : explorerHref(search, row.portfolioId);
  return (
    <li>
      <Link to={href} data-testid={`${row.id}-attention`} className="flex items-center gap-2 py-2.5">
        {row.alert ? (
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
        ) : (
          <Info className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold text-[var(--text)]">{row.title}</span>
          <span className="block text-[12px] text-[var(--muted)]">{row.detail}</span>
        </span>
        <span className={cn("shrink-0 text-[13px] font-semibold tabular-nums", row.alert ? "text-rose-600" : "text-[var(--muted)]")}>
          {row.value}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted)]" aria-hidden="true" />
      </Link>
    </li>
  );
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: swatch }} aria-hidden="true" />
      {label}
    </span>
  );
}

function explorerHref(search: string, originator?: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  params.set("exceptions_only", "1");
  params.set("population", "residential");
  params.delete("page");
  if (originator) params.set("originator", originator);
  const query = params.toString();
  return query ? `/explorer?${query}` : "/explorer";
}

function withOriginator(pathname: string, search: string, originator: string): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  params.set("originator", originator);
  params.delete("page");
  return `${pathname}?${params.toString()}`;
}

function recoveryHref(search: string, category: RecoveryClassKey): string {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  params.set("category", category);
  params.set("recovery_scope", "residential");
  params.delete("page");
  return `/recovery?${params.toString()}`;
}
