import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageHeader } from "@/components/PageHeader";
import { PopulationBanner } from "@/components/PopulationBanner";
import { QueryBar } from "@/components/QueryBar";
import { NOT_AVAILABLE, formatCount } from "@/lib/format";
import { downloadCsv, useApi } from "@/lib/api";
import { toQuery } from "@/lib/filters";
import { useFilterControls } from "@/lib/useFilters";
import type { FilterOptions, RecoveryCounts } from "@/lib/types";
import { cn } from "@/lib/utils";

type CategoryKey = keyof RecoveryCounts;

type RecoveryCase = {
  system_id: string;
  originator: string | null;
  financial_account_id: string | null;
  finance_type: string | null;
  oem_display: string;
  category: CategoryKey;
  category_label: string;
  suspected_root_cause: string;
  recommended_action: string;
  supporting_evidence: string;
  confidence: "high" | "medium" | "low";
  verified_restore: boolean;
  site_id: string | null;
  queue_position?: number;
  priority_label?: string;
  priority_note?: string;
};

type Restoration = {
  event_id: string;
  system_id: string;
  method: string;
  restored_on: string;
  financial_account_id: string | null;
  finance_type: string | null;
  oem_display: string;
  note: string;
  telemetry_restored: boolean;
  opportunity: boolean;
};

type RpePattern = {
  pattern: string;
  open_count: number;
  system_ids: string[];
};

type CategoryMeta = { key: CategoryKey; label: string; summary: string };

type RecoveryBlock = {
  label: string;
  unit: string;
  expected: number;
  opportunities: number;
  counts: RecoveryCounts;
  categories: CategoryMeta[];
  cases: RecoveryCase[];
  work_list: RecoveryCase[];
  verified: { restored: number; without_truck: number; truck: number; events: Restoration[] };
  rpe: {
    label: string;
    note: string;
    objective: string;
    verified_restorations: number;
    open_exposure: number;
    recurring_patterns: RpePattern[];
  };
};

type RecoveryResponse = {
  data_mode: "mock" | "live";
  queried?: boolean;
  provisional: boolean;
  rule: string;
  disclaimer: string;
  residential: RecoveryBlock;
  commercial: RecoveryBlock;
  options: FilterOptions;
  meta: { snapshot_at: string };
};

const CONFIDENCE_CLASS = {
  high: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  medium: "bg-amber-50 text-amber-800 ring-amber-200",
  low: "bg-slate-100 text-slate-700 ring-slate-200",
};

export function RecoveryPage() {
  const { filters, onChange } = useFilterControls();
  const [params] = useSearchParams();
  const initial = params.get("recovery_scope") === "commercial" ? "commercial" : "residential";
  const [scope, setScope] = useState<"residential" | "commercial">(initial);
  const requested = params.get("category");
  const initialCategory: CategoryKey = requested === "remote" || requested === "truck_roll" || requested === "needs_investigation" || requested === "backend" ? requested : "backend";
  const [category, setCategory] = useState<CategoryKey>(initialCategory);
  useEffect(() => {
    if (requested === "remote" || requested === "truck_roll" || requested === "needs_investigation" || requested === "backend") {
      setCategory(requested);
    }
  }, [requested]);
  const query = toQuery(filters, { population: scope });
  const { data, error, loading } = useApi<RecoveryResponse>(`/api/recovery?${query}`);
  const block = data?.[scope];
  const rows = useMemo(
    () => (block?.cases || []).filter((item) => item.category === category),
    [block, category],
  );

  return (
    <div className="flex min-h-0 flex-col gap-2 pb-4">
      <PageHeader
        onExport={() => downloadCsv(toQuery(filters, { population: scope }))}
        tabs={false}
        toolbar={<QueryBar filters={filters} options={data?.options || null} population={scope} onChange={onChange} />}
      />
      {data ? (
        <PopulationBanner
          residential={data.data_mode === "live" ? null : data.residential.expected}
          commercial={data.data_mode === "live" ? null : data.commercial.expected}
          active={scope}
          onSelect={setScope}
        />
      ) : null}
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
      {loading && !data ? <p className="text-sm text-[var(--muted)]">Loading…</p> : null}
      {data?.data_mode === "live" || data?.queried === false ? (
        <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] shadow-card">
          <div className="border-b border-[var(--line)] px-3 py-2">
            <h2 className="text-[15px] font-semibold text-[var(--text)]">Recovery Opportunities</h2>
            <p className="text-[13px] text-[var(--muted)]">Live. {NOT_AVAILABLE}. Diagnostic evidence was not read from Snowflake. No synthetic rows are shown.</p>
          </div>
          <div className="grid gap-2 p-3 md:grid-cols-4">
            {[
              ["backend", "Backend Fixes"],
              ["remote", "Remote Recovery"],
              ["truck_roll", "Truck Roll Candidates"],
              ["needs_investigation", "Needs Investigation"],
            ].map(([key, label]) => (
              <button key={key} type="button" onClick={() => setCategory(key as CategoryKey)} className={cn("rounded-lg border px-3 py-2 text-left", category === key ? "border-emerald-600 bg-[var(--green-soft)]" : "border-[var(--line)]")}>
                <div className="text-[13px] font-semibold">{label}</div>
                <div className="mt-1 text-lg font-bold text-[var(--muted)]">{NOT_AVAILABLE}</div>
              </button>
            ))}
          </div>
          <div className="overflow-x-auto px-3 pb-3">
            <table className="w-full min-w-[1100px] text-left text-[13px]">
              <thead>
                <tr>
                  {["Serial", "System ID", "OEM", "Originator", "Financial account", "Finance type", "Suspected cause", "Evidence", "Recommended action", "Confidence", "Status", "Verified outcome"].map((heading) => (
                    <th key={heading} className="px-2 py-1.5 font-bold">{heading}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td colSpan={12} className="px-2 py-3 text-[var(--muted)]">{NOT_AVAILABLE}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      ) : data && block ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--muted)]">
            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">Mock</span>
            <span>{data.rule}</span>
            <span className="font-medium text-[var(--text)]">{data.disclaimer}</span>
          </div>
          <div className="grid gap-2 md:grid-cols-4">
            {block.categories.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setCategory(item.key)}
                className={cn(
                  "rounded-lg border bg-[var(--card)] px-3 py-2 text-left shadow-card",
                  category === item.key ? "border-emerald-600 bg-[var(--green-soft)]" : "border-[var(--line)]",
                )}
              >
                <div className="text-[13px] font-semibold text-[var(--text)]">{item.label}</div>
                <div className="mt-1 text-2xl font-bold leading-none text-[var(--text)]">{formatCount(block.counts[item.key])}</div>
                <p className="mt-1 text-[12px] leading-snug text-[var(--muted)]">{item.summary}</p>
              </button>
            ))}
          </div>
          <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] shadow-card">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--line)] px-3 py-2">
              <h2 className="text-[15px] font-semibold text-[var(--text)]">
                {block.categories.find((item) => item.key === category)?.label} · {block.label}
              </h2>
              <p className="text-[12px] text-[var(--muted)]">
                {rows.length} open {block.unit}. Verified restores in this population: {block.verified.restored}. Those systems are not in this list.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-left text-[13px]">
                <thead className="text-[12px] text-[var(--text)]">
                  <tr>
                    <th className="px-3 py-1.5 font-bold">System</th>
                    <th className="px-2 py-1.5 font-bold">Financial account</th>
                    <th className="px-2 py-1.5 font-bold">Finance type</th>
                    <th className="px-2 py-1.5 font-bold">OEM</th>
                    <th className="px-2 py-1.5 font-bold">Suspected root cause</th>
                    <th className="px-2 py-1.5 font-bold">Recommended action</th>
                    <th className="px-2 py-1.5 font-bold">Supporting evidence</th>
                    <th className="px-2 py-1.5 font-bold">Confidence</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.system_id} className="border-t border-[var(--line)] align-top">
                      <td className="px-3 py-1.5 font-medium">
                        {row.system_id}
                        <div className="text-[11px] font-normal text-[var(--muted)]">{row.originator || "Commercial"}</div>
                      </td>
                      <td className="px-2 py-1.5">{row.financial_account_id || "—"}</td>
                      <td className="px-2 py-1.5">{row.finance_type || "—"}</td>
                      <td className="px-2 py-1.5">{row.oem_display}</td>
                      <td className="px-2 py-1.5">{row.suspected_root_cause}</td>
                      <td className="px-2 py-1.5">{row.recommended_action}</td>
                      <td className="px-2 py-1.5 text-[var(--muted)]">{row.supporting_evidence}</td>
                      <td className="px-2 py-1.5">
                        <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-bold capitalize ring-1", CONFIDENCE_CLASS[row.confidence])}>
                          {row.confidence}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-3 py-4 text-[var(--muted)]">No systems in this category for the current filters.</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
          <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] shadow-card">
            <div className="border-b border-[var(--line)] px-3 py-2">
              <h2 className="text-[15px] font-semibold text-[var(--text)]">Actionable work list · {block.label}</h2>
              <p className="text-[12px] text-[var(--muted)]">
                {block.work_list[0]?.priority_note} Each row is an open opportunity with the next action.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px] text-left text-[13px]">
                <thead>
                  <tr className="text-[12px]">
                    <th className="px-3 py-1.5 font-bold">Queue</th>
                    <th className="px-2 py-1.5 font-bold">System</th>
                    <th className="px-2 py-1.5 font-bold">Class</th>
                    <th className="px-2 py-1.5 font-bold">Financial account</th>
                    <th className="px-2 py-1.5 font-bold">Finance type</th>
                    <th className="px-2 py-1.5 font-bold">OEM</th>
                    <th className="px-2 py-1.5 font-bold">Next action</th>
                  </tr>
                </thead>
                <tbody>
                  {block.work_list.map((item) => (
                    <tr key={item.system_id} className="border-t border-[var(--line)] align-top">
                      <td className="px-3 py-1.5 font-bold">{item.queue_position}</td>
                      <td className="px-2 py-1.5 font-medium">{item.system_id}</td>
                      <td className="px-2 py-1.5">{item.category_label}</td>
                      <td className="px-2 py-1.5">{item.financial_account_id || "—"}</td>
                      <td className="px-2 py-1.5">{item.finance_type || "—"}</td>
                      <td className="px-2 py-1.5">{item.oem_display}</td>
                      <td className="px-2 py-1.5">{item.recommended_action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] shadow-card">
            <div className="border-b border-[var(--line)] px-3 py-2">
              <h2 className="text-[15px] font-semibold text-[var(--text)]">Verified telemetry restoration · {block.label}</h2>
              <p className="text-[12px] text-[var(--muted)]">
                These systems are reporting on this snapshot. A restoration is not the same as an open opportunity.
              </p>
            </div>
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="text-[12px]">
                  <th className="px-3 py-1.5 font-bold">Restored</th>
                  <th className="px-2 py-1.5 font-bold">System</th>
                  <th className="px-2 py-1.5 font-bold">Method</th>
                  <th className="px-2 py-1.5 font-bold">Financial account</th>
                  <th className="px-2 py-1.5 font-bold">Finance type</th>
                  <th className="px-2 py-1.5 font-bold">OEM</th>
                </tr>
              </thead>
              <tbody>
                {block.verified.events.map((event) => (
                  <tr key={event.event_id} className="border-t border-[var(--line)]">
                    <td className="px-3 py-1.5">{event.restored_on}</td>
                    <td className="px-2 py-1.5 font-medium">{event.system_id}</td>
                    <td className="px-2 py-1.5 capitalize">{event.method}</td>
                    <td className="px-2 py-1.5">{event.financial_account_id || "—"}</td>
                    <td className="px-2 py-1.5">{event.finance_type || "—"}</td>
                    <td className="px-2 py-1.5">{event.oem_display}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card">
            <h2 className="text-[15px] font-semibold text-[var(--text)]">{block.rpe.label} · {block.label}</h2>
            <p className="mt-0.5 text-[12px] text-[var(--muted)]">
              {block.rpe.objective} {block.rpe.note}
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <div className="rounded-md border border-[var(--line)] px-3 py-2">
                <div className="text-[13px] text-[var(--muted)]">Open exposure</div>
                <div className="text-2xl font-bold">{block.rpe.open_exposure}</div>
                <div className="text-[12px] text-[var(--muted)]">Open opportunities. Not ticket IDs.</div>
              </div>
              <div className="rounded-md border border-[var(--line)] px-3 py-2">
                <div className="text-[13px] text-[var(--muted)]">Verified restorations</div>
                <div className="text-2xl font-bold">{block.rpe.verified_restorations}</div>
                <div className="text-[12px] text-[var(--muted)]">Restorations on this snapshot. Not ticket IDs.</div>
              </div>
            </div>
            <h3 className="mt-3 text-[13px] font-semibold">Recurring patterns</h3>
            {block.rpe.recurring_patterns.length === 0 ? (
              <p className="mt-1 text-[13px] text-[var(--muted)]">No repeated root cause in this population.</p>
            ) : (
              <table className="mt-1 w-full text-left text-[13px]">
                <thead>
                  <tr className="text-[12px]">
                    <th className="py-1 font-bold">Pattern</th>
                    <th className="py-1 font-bold">Open rows</th>
                  </tr>
                </thead>
                <tbody>
                  {block.rpe.recurring_patterns.map((pattern) => (
                    <tr key={pattern.pattern} className="border-t border-[var(--line)]">
                      <td className="py-1 pr-2">{pattern.pattern}</td>
                      <td className="py-1 font-bold">{pattern.open_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
