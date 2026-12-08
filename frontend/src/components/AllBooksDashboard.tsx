import type { ReactNode } from "react";
import { Activity, AlertTriangle, Database, Radio, Unplug, Users } from "lucide-react";
import { NOT_AVAILABLE, STATUS_LABEL, formatCount, formatPercent } from "@/lib/format";
import { recoveryOpportunities, comparativeView, type PortfolioReadLike } from "@/lib/comparative";
import { RATE_BAR_FILL, isMappingGap, oemRateTone } from "@/lib/oemRates";
import type { GroupRow, OverviewBlock } from "@/lib/types";
import { cn } from "@/lib/utils";

type BookBlock = {
  id: string;
  label: string;
  provisional: boolean;
  block: OverviewBlock | null;
};

function booksFromReads(reads: PortfolioReadLike[]): BookBlock[] {
  const view = comparativeView(reads);
  const byId = new Map(reads.map((read) => [read.id, read.data?.residential ?? null]));
  return view.books.map((book) => ({
    id: book.id,
    label: book.label,
    provisional: book.status === "Provisional",
    block: byId.get(book.id) ?? null,
  }));
}

export function AllBooksDashboard({ reads }: { reads: PortfolioReadLike[] }) {
  const books = booksFromReads(reads);
  return (
    <div className="mt-1 space-y-1" data-testid="operational-dashboard">
      <div className="grid gap-2 md:grid-cols-2">
        <RateCard
          icon={<Radio className="h-5 w-5" />}
          label="Upstream Communication Rate"
          rows={books.map((book) => ({
            id: book.id,
            label: book.label,
            rate: book.block && book.block.kpis.input_of_expected != null ? book.block.kpis.input_of_expected : null,
            detail: book.block && book.block.kpis.input_of_expected != null
              ? `${formatCount(book.block.kpis.input_present)} of ${formatCount(book.block.kpis.expected)} ${book.block.kpis.unit}`
              : "Upstream evidence was not read",
            provisional: book.provisional,
          }))}
          testSuffix="upstream-rate"
        />
        <RateCard
          icon={<Activity className="h-5 w-5" />}
          label="Downstream Reporting Rate"
          rows={books.map((book) => {
            const available = book.block?.kpis.downstream_status === "available" && book.block.kpis.reporting_rate != null;
            return {
              id: book.id,
              label: book.label,
              rate: available ? book.block!.kpis.reporting_rate : null,
              detail: available
                ? `${formatCount(book.block!.kpis.reporting)} of ${formatCount(book.block!.kpis.expected)} ${book.block!.kpis.unit}`
                : NOT_AVAILABLE,
              provisional: book.provisional,
            };
          })}
          testSuffix="downstream-rate"
        />
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <CountCard
          icon={<Users className="h-4 w-4" />}
          tone="bg-slate-100 text-slate-700"
          label="Configured Population"
          rows={books.map((book) => ({
            id: book.id,
            label: book.label,
            value: book.block ? formatCount(book.block.kpis.expected) : NOT_AVAILABLE,
            detail: book.block ? book.block.kpis.unit : NOT_AVAILABLE,
            provisional: book.provisional,
          }))}
        />
        <CountCard
          icon={<AlertTriangle className="h-4 w-4" />}
          tone="bg-orange-50 text-orange-700"
          label="Pipeline Gaps"
          rows={books.map((book) => {
            const known = book.block?.kpis.pipeline_gap_status === "available" && book.block.kpis.pipeline_gaps != null;
            return {
              id: book.id,
              label: book.label,
              value: known ? formatCount(book.block!.kpis.pipeline_gaps) : NOT_AVAILABLE,
              detail: known && book.block!.kpis.expected
                ? `${formatPercent(book.block!.kpis.pipeline_gaps! / book.block!.kpis.expected)} of expected`
                : NOT_AVAILABLE,
              provisional: book.provisional,
            };
          })}
        />
        <CountCard
          icon={<Unplug className="h-4 w-4" />}
          tone="bg-violet-50 text-violet-700"
          label="Unmapped Records"
          rows={books.map((book) => ({
            id: book.id,
            label: book.label,
            value: book.block && book.block.kpis.unmapped != null ? formatCount(book.block.kpis.unmapped) : NOT_AVAILABLE,
            detail: book.block && book.block.kpis.unmapped != null && book.block.kpis.expected
              ? `${formatPercent(book.block.kpis.unmapped / book.block.kpis.expected)} of expected`
              : NOT_AVAILABLE,
            provisional: book.provisional,
          }))}
        />
        <CountCard
          icon={<Database className="h-4 w-4" />}
          tone="bg-sky-50 text-sky-800"
          label="Missing Telemetry"
          rows={books.map((book) => {
            const known = book.block != null && book.block.kpis.input_of_expected != null;
            return {
              id: book.id,
              label: book.label,
              value: known ? formatCount(book.block!.kpis.input_absent) : NOT_AVAILABLE,
              detail: known ? "No upstream evidence in the SQL window" : NOT_AVAILABLE,
              provisional: book.provisional,
            };
          })}
        />
      </div>
      <Section title="Telemetry Pipeline Coverage">
        {books.map((book) => (
          <BookGroup key={book.id} label={book.label} provisional={book.provisional}>
            {book.block && book.block.stages.length > 0 ? (
              <ul className="space-y-1">
                {book.block.stages.map((stage) => (
                  <StageMeter key={stage.key} label={stage.label} value={stage.value} total={book.block!.kpis.expected} />
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-[var(--muted)]">{NOT_AVAILABLE}</p>
            )}
          </BookGroup>
        ))}
      </Section>
      <Section title="Reporting Status Distribution">
        {books.map((book) => {
          const rows = book.block?.status_distribution ?? [];
          const total = book.block?.kpis.expected ?? 0;
          return (
            <BookGroup key={book.id} label={book.label} provisional={book.provisional}>
              {book.block && rows.length > 0 ? (
                <ul className="space-y-0.5 text-[13px]">
                  {rows.map((entry) => (
                    <li key={entry.status} className="flex items-center justify-between gap-2">
                      <span>{STATUS_LABEL[entry.status] || entry.status}</span>
                      <span className="tabular-nums text-[var(--muted)]">
                        {formatCount(entry.count)} ({formatPercent(total ? entry.count / total : null)})
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[13px] text-[var(--muted)]">{NOT_AVAILABLE}</p>
              )}
            </BookGroup>
          );
        })}
      </Section>
      <Section title="Recovery Opportunities">
        {books.map((book) => {
          const count = recoveryOpportunities(reads.find((read) => read.id === book.id)?.data ?? null);
          return (
            <BookGroup key={book.id} label={book.label} provisional={book.provisional}>
              <p className="text-[15px] font-semibold tabular-nums text-[var(--text)]" data-testid={`${book.id}-recovery-count`}>
                {count == null ? NOT_AVAILABLE : formatCount(count)}
              </p>
            </BookGroup>
          );
        })}
      </Section>
      <Section title="Reporting by OEM">
        <OemBooks books={books} />
      </Section>
      <Section title="Exceptions">
        <ExceptionBooks books={books} reads={reads} />
      </Section>
    </div>
  );
}

function RateCard({
  icon,
  label,
  rows,
  testSuffix,
}: {
  icon: ReactNode;
  label: string;
  testSuffix: string;
  rows: { id: string; label: string; rate: number | null; detail: string; provisional: boolean }[];
}) {
  return (
    <article className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-4 py-3 shadow-card">
      <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text)]">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">{icon}</span>
        <h3 className="text-[15px] font-semibold">{label}</h3>
      </div>
      <ul className="mt-2 space-y-1.5">
        {rows.map((row) => (
          <li key={row.id}>
            <div className="text-[12px] font-medium text-[var(--text)]">
              Portfolio: {row.label}
              {row.provisional ? <span className="ml-1 font-medium text-amber-800">Provisional</span> : null}
            </div>
            <Meter rate={row.rate} testId={`${row.id}-${testSuffix}`} />
            <div className="text-[12px] text-[var(--muted)]">{row.detail}</div>
          </li>
        ))}
      </ul>
    </article>
  );
}

function CountCard({
  icon,
  tone,
  label,
  rows,
}: {
  icon: ReactNode;
  tone: string;
  label: string;
  rows: { id: string; label: string; value: string; detail: string; provisional: boolean }[];
}) {
  return (
    <article className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-2 shadow-card">
      <div className="flex items-center gap-1.5 text-[13px] text-[var(--muted)]">
        <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded ${tone}`}>{icon}</span>
        <h3 className="truncate text-[13px] font-semibold text-[var(--text)]">{label}</h3>
      </div>
      <ul className="mt-1 space-y-1">
        {rows.map((row) => (
          <li key={row.id} className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate text-[12px] text-[var(--text)]">
              Portfolio: {row.label}
              {row.provisional ? <span className="ml-1 text-amber-800">Provisional</span> : null}
            </span>
            <span className="shrink-0 text-right">
              <span className="block text-[15px] font-bold tabular-nums text-[var(--text)]">{row.value}</span>
              <span className="block text-[11px] text-[var(--muted)]">{row.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </article>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-2 shadow-card">
      <h3 className="text-[15px] font-semibold text-[var(--text)]">{title}</h3>
      <div className="mt-1.5 space-y-2">{children}</div>
    </section>
  );
}

function BookGroup({ label, provisional, children }: { label: string; provisional: boolean; children: ReactNode }) {
  return (
    <div>
      <div className="text-[12px] font-semibold text-[var(--text)]">
        Portfolio: {label}
        {provisional ? <span className="ml-1 font-medium text-amber-800">Provisional</span> : null}
      </div>
      <div className="mt-0.5">{children}</div>
    </div>
  );
}

function Meter({ rate, testId }: { rate: number | null; testId: string }) {
  const missing = rate == null;
  const width = missing ? 0 : Math.max(0, Math.min(100, rate * 100));
  return (
    <div className="mt-0.5 grid grid-cols-[minmax(0,1fr)_4.75rem] items-center gap-1.5">
      {missing ? (
        <span className="h-2" />
      ) : (
        <span className="relative h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden="true">
          <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${width}%`, backgroundColor: RATE_BAR_FILL[oemRateTone(rate)] }} />
        </span>
      )}
      <span
        data-testid={testId}
        data-bar={missing ? "omitted" : rate === 0 ? "zero" : "value"}
        className={cn("text-right text-[12px] font-semibold tabular-nums", missing && "font-medium text-[var(--muted)]")}
      >
        {formatPercent(rate)}
      </span>
    </div>
  );
}

function StageMeter({ label, value, total }: { label: string; value: number; total: number }) {
  const width = total > 0 ? Math.max(0, Math.min(100, (value / total) * 100)) : 0;
  return (
    <li className="grid grid-cols-[7rem_minmax(0,1fr)_4.5rem] items-center gap-1.5 text-[12px]">
      <span className="truncate text-[var(--muted)]">{label}</span>
      <span className="relative h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden="true">
        <span className="absolute inset-y-0 left-0 rounded-full bg-[#3b82f6]" style={{ width: `${width}%` }} />
      </span>
      <span className="text-right font-semibold tabular-nums">{formatCount(value)}</span>
    </li>
  );
}

function OemBooks({ books }: { books: BookBlock[] }) {
  const tableRows = books.flatMap((book) => {
    const rows = (book.block?.oems || []).filter((row) => row.key && !isMappingGap(row.key));
    return rows.map((row) => ({ book, row }));
  });
  return (
    <div className="space-y-2">
      {books.map((book) => {
        const rows = (book.block?.oems || []).filter((row) => row.key && !isMappingGap(row.key));
        return (
          <BookGroup key={book.id} label={book.label} provisional={book.provisional}>
            {rows.length === 0 ? (
              <p className="text-[13px] text-[var(--muted)]">{NOT_AVAILABLE}</p>
            ) : (
              <ul className="space-y-1">
                {rows.map((row) => (
                  <li key={row.key}>
                    <div className="text-[12px] text-[var(--text)]">{row.key}</div>
                    <Meter rate={row.coverage} testId={`${book.id}-oem-${row.key}`} />
                  </li>
                ))}
              </ul>
            )}
          </BookGroup>
        );
      })}
      {tableRows.length > 0 ? <OemTable rows={tableRows} /> : null}
    </div>
  );
}

function OemTable({ rows }: { rows: { book: BookBlock; row: GroupRow }[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[12px]">
        <thead className="bg-slate-50 text-[var(--text)] dark:bg-white/[0.06]">
          <tr>
            <th className="py-1 pr-2 font-bold">Portfolio</th>
            <th className="py-1 pr-2 font-bold">OEM</th>
            <th className="py-1 pr-2 font-bold">Expected</th>
            <th className="py-1 pr-2 font-bold">Upstream</th>
            <th className="py-1 font-bold">Coverage</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ book, row }) => (
            <tr key={`${book.id}:${row.key}`} className="border-t border-[var(--line)]">
              <td className="py-1 pr-2">{book.label}</td>
              <td className="py-1 pr-2">{row.key}</td>
              <td className="py-1 pr-2">{formatCount(row.expected)}</td>
              <td className="py-1 pr-2">{row.coverage == null && row.input_unknown ? NOT_AVAILABLE : formatCount(row.input_present)}</td>
              <td className="py-1">{formatPercent(row.coverage)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ExceptionBooks({ books, reads }: { books: BookBlock[]; reads: PortfolioReadLike[] }) {
  const byId = new Map(reads.map((read) => [read.id, read.data?.residential ?? null]));
  const populated = books.some((book) => (byId.get(book.id)?.exceptions.length ?? 0) > 0);
  if (!populated) {
    return (
      <ul className="space-y-1">
        {books.map((book) => (
          <li key={book.id} className="text-[13px] text-[var(--text)]">
            <span className="font-medium">Portfolio: {book.label}</span>
            <span className="ml-2 text-[var(--muted)]">{NOT_AVAILABLE}</span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr>
            <th className="py-1 pr-2 font-bold">Portfolio</th>
            <th className="py-1 pr-2 font-bold">Record</th>
            <th className="py-1 pr-2 font-bold">OEM</th>
            <th className="py-1 pr-2 font-bold">Status</th>
            <th className="py-1 font-bold">Last Report</th>
          </tr>
        </thead>
        <tbody>
          {books.flatMap((book) => {
            const rows = byId.get(book.id)?.exceptions ?? [];
            if (!rows.length) {
              return [(
                <tr key={book.id} className="border-t border-[var(--line)]">
                  <td className="py-1 pr-2">{book.label}</td>
                  <td className="py-1 text-[var(--muted)]" colSpan={4}>{NOT_AVAILABLE}</td>
                </tr>
              )];
            }
            return rows.map((row) => (
              <tr key={`${book.id}:${row.system_id}:${row.meter_serial || ""}`} className="border-t border-[var(--line)]">
                <td className="py-1 pr-2">{row.originator || book.label}</td>
                <td className="py-1 pr-2">{row.system_id}</td>
                <td className="py-1 pr-2">{row.oem_display || "—"}</td>
                <td className="py-1 pr-2">{STATUS_LABEL[row.reporting_status] || row.reporting_status}</td>
                <td className="py-1">{row.last_measurement_on || "—"}</td>
              </tr>
            ));
          })}
        </tbody>
      </table>
    </div>
  );
}
