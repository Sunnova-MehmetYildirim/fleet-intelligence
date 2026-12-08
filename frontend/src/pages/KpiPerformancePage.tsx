import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { OemFilterHeader } from "@/components/OemFilterHeader";
import { periodLabel } from "@/lib/reportingPeriod";
import { PageHeader } from "@/components/PageHeader";
import { QueryBar } from "@/components/QueryBar";
import { downloadCsv, useApi } from "@/lib/api";
import { commercialNotQueried } from "@/lib/availability";
import { NOT_AVAILABLE, formatCount, formatDay, formatLastUpdated, formatPercent } from "@/lib/format";
import { RATE_TEXT_CLASS, oemRateTone } from "@/lib/oemRates";
import { filterConflict, toQuery, unpackTerms } from "@/lib/filters";
import { PORTFOLIO_CARDS, singlePortfolio } from "@/lib/portfolios";
import { useFilterControls } from "@/lib/useFilters";
import { usePerBookApi } from "@/lib/usePortfolioOverviews";
import type { FilterOptions } from "@/lib/types";
import { cn } from "@/lib/utils";

type Metric = {
  label: string;
  provisional: boolean;
  mock: boolean;
  value: number | null;
  numerator: number;
  denominator: number;
  detail: string;
};

type TrendPoint = { month: string; rate: number | null; synthetic_history: boolean };

type DimensionRow = {
  key: string;
  dataloggers: number;
  upstream: number;
  downstream: number;
  upstream_rate: number | null;
  downstream_rate: number | null;
};

type LoggerRow = {
  system_id: string;
  datalogger_id: string;
  financial_account_id: string | null;
  finance_type: string | null;
  oem_display: string;
  originator: string | null;
  upstream_recent: boolean;
  downstream_snowflake: boolean;
};

type KpiBlock = {
  queried?: boolean;
  label: string;
  unit: string;
  configured_dataloggers: number;
  distinct_financial_accounts: number;
  definition: string;
  metrics: {
    upstream_communication_rate: Metric;
    downstream_reporting_rate: Metric;
  };
  trends: {
    upstream_communication_rate: TrendPoint[];
    downstream_reporting_rate: TrendPoint[];
  };
  dimensions: {
    oem: DimensionRow[];
    finance_type: DimensionRow[];
    financial_account: DimensionRow[];
  };
  dataloggers: LoggerRow[];
};

type KpiResponse = {
  data_mode: "mock" | "live";
  provisional: boolean;
  disclaimer: string;
  rule: string;
  reporting_period?: { label: string; end?: string };
  snapshot_at?: string;
  latest_available_on?: string | null;
  residential: KpiBlock;
  commercial: KpiBlock;
  options: FilterOptions;
  meta: { snapshot_at: string };
};

export function KpiPerformancePage() {
  const { filters, onChange } = useFilterControls();
  const [scope, setScope] = useState<"residential" | "commercial">("residential");
  const selected = singlePortfolio(filters.originator);
  const residentialAll = scope === "residential" && !selected;
  const bookReads = usePerBookApi<KpiResponse>(filters, (originator) => {
    if (!residentialAll) return null;
    const next = { ...filters, originator };
    if (filterConflict(next, "residential", { rates: true, perBook: true })) return null;
    return `/api/kpi-performance?${toQuery(next, { population: "residential" })}`;
  });
  const singleFilters = scope === "commercial" ? { ...filters, originator: "" } : { ...filters, originator: selected };
  const singleConflict = filterConflict(singleFilters, scope, { rates: true, perBook: true, keepOriginator: scope === "commercial" });
  const single = useApi<KpiResponse>(residentialAll || singleConflict ? null : `/api/kpi-performance?${toQuery(singleFilters, { population: scope })}`);
  const data = residentialAll ? null : single.data;
  const error = residentialAll ? bookReads.find((item) => item.error)?.error || null : single.error;
  const loading = residentialAll ? bookReads.some((item) => item.loading) : single.loading;
  const liveOem = data?.data_mode === "live" && unpackTerms(filters.oem).length === 1 ? filters.oem : "";
  const residential = data ? (liveOem ? sliceLiveKpi(data.residential, liveOem) : data.residential) : null;
  const block = data ? (scope === "commercial" ? data.commercial : residential) : null;
  const commercialOff = data
    ? commercialNotQueried({
        dataMode: data.data_mode,
        queried: data.commercial.queried,
        definition: data.commercial.definition,
      })
    : false;
  const chartRows = (block?.trends.upstream_communication_rate || []).map((point, index) => ({
    month: point.month.slice(5),
    upstream: point.rate,
    downstream: block?.trends.downstream_reporting_rate[index]?.rate ?? null,
    history: point.synthetic_history,
  }));

  return (
    <div className="flex min-h-0 flex-col gap-2 pb-4">
      <PageHeader
        onExport={() => exportKpi(filters, scope, selected)}
        tabs={false}
        portfolioSelector
        population={scope}
        rates
        toolbar={<QueryBar filters={filters} options={data?.options || bookReads.find((item) => item.data)?.data?.options || null} population={scope} onChange={onChange} />}
      />
      {residentialAll ? <PerBookKpi reads={bookReads} /> : null}
      {data ? (
        <section className="rounded-md border border-[var(--line)] bg-[var(--card)] px-2.5 py-1.5 shadow-card">
          <div className="grid gap-1.5 md:grid-cols-2">
            <ScopeButton
              label="Residential dataloggers"
              count={residential ? residential.configured_dataloggers : data.residential.configured_dataloggers}
              active={scope === "residential"}
              onClick={() => setScope("residential")}
            />
            <ScopeButton
              label="Commercial sites"
              count={commercialOff ? null : data.commercial.configured_dataloggers}
              caption={commercialOff ? NOT_AVAILABLE : "sites in this denominator"}
              active={scope === "commercial"}
              onClick={() => setScope("commercial")}
            />
          </div>
        </section>
      ) : null}
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}
      {loading && !data ? <p className="text-sm text-[var(--muted)]">Loading…</p> : null}
      {liveOem && residential && scope === "residential" ? (
        <OemFilterHeader
          name={residential.label}
          configured={residential.configured_dataloggers}
          upstream={residential.metrics.upstream_communication_rate.numerator}
          upstreamRate={residential.metrics.upstream_communication_rate.value}
          downstream={null}
          downstreamRate={residential.metrics.downstream_reporting_rate.value}
          periodLabel={periodLabel(filters)}
          onClear={() => onChange("oem", "")}
        />
      ) : null}
      {data ? (
        <p className="text-[13px] text-[var(--muted)]">
          <span data-testid="last-refreshed">
            Last Refreshed: {data.snapshot_at ? formatLastUpdated(data.snapshot_at) : data.data_mode === "mock" ? formatLastUpdated(data.meta.snapshot_at) : NOT_AVAILABLE}
          </span>
          <span data-testid="latest-available">
            {" "}· Latest Available Data: {data.latest_available_on ? formatDay(data.latest_available_on) : NOT_AVAILABLE}
          </span>
        </p>
      ) : null}
      {data?.reporting_period ? (
        <p className="text-[13px] text-[var(--muted)]">Window: {data.reporting_period.label}</p>
      ) : null}
      {commercialOff && scope === "commercial" ? (
        <p className="rounded-md border border-[var(--line)] bg-[var(--card)] px-3 py-2 text-sm text-[var(--muted)]">Commercial sites. {NOT_AVAILABLE}</p>
      ) : data && block ? (
        <>
          <div className="text-[13px] text-[var(--muted)]">
            {data.disclaimer} {block.definition} This population has {formatCount(block.configured_dataloggers)} configured dataloggers
            {block.distinct_financial_accounts ? ` across ${formatCount(block.distinct_financial_accounts)} financial accounts` : ""}.
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            <MetricCard metric={block.metrics.upstream_communication_rate} />
            <MetricCard metric={block.metrics.downstream_reporting_rate} />
          </div>
          <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] p-3 shadow-card">
            <h2 className="text-[15px] font-semibold text-[var(--text)]">Historical trend · {block.label}</h2>
            <p className="mt-0.5 text-[12px] text-[var(--muted)]">
              The two rates share one datalogger denominator.
            </p>
            <div className="mt-2 h-48">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartRows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#e6e9ef" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 12, fill: "#5c6b7c" }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(value) => formatPercent(Number(value))} tick={{ fontSize: 12, fill: "#5c6b7c" }} width={48} axisLine={false} tickLine={false} domain={[0, 1]} />
                  <Tooltip formatter={(value, name) => [typeof value === "number" ? formatPercent(value) : "—", String(name)]} />
                  <Line type="monotone" dataKey="upstream" name="Upstream communication" stroke="#0e8a4b" strokeWidth={2} dot={false} isAnimationActive={false} />
                  <Line type="monotone" dataKey="downstream" name="Downstream reporting" stroke="#0f766e" strokeWidth={2} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>
          <div className="grid gap-2 lg:grid-cols-3">
            <DimensionTable title="By OEM" rows={block.dimensions.oem} />
            <DimensionTable title="By finance type" rows={block.dimensions.finance_type} />
            <DimensionTable title="By financial account" rows={block.dimensions.financial_account} />
          </div>
          <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] shadow-card">
            <div className="border-b border-[var(--line)] px-3 py-2">
              <h2 className="text-[15px] font-semibold text-[var(--text)]">Configured dataloggers · {block.label}</h2>
              <p className="text-[12px] text-[var(--muted)]">System drilldown. Financial account, finance type, and OEM describe the logger. They are not the rate denominator.</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[840px] text-left text-[13px]">
                <thead>
                  <tr className="text-[12px]">
                    <th className="px-3 py-1.5 font-bold">System</th>
                    <th className="px-2 py-1.5 font-bold">Datalogger</th>
                    <th className="px-2 py-1.5 font-bold">Financial account</th>
                    <th className="px-2 py-1.5 font-bold">Finance type</th>
                    <th className="px-2 py-1.5 font-bold">OEM</th>
                    <th className="px-2 py-1.5 font-bold">Upstream</th>
                    <th className="px-2 py-1.5 font-bold">Snowflake</th>
                  </tr>
                </thead>
                <tbody>
                  {block.dataloggers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-3 text-[var(--muted)]">
                        {data.data_mode === "live" ? "Live detail data not yet available." : "No dataloggers in this cut."}
                      </td>
                    </tr>
                  ) : null}
                  {block.dataloggers.map((row) => (
                    <tr key={row.system_id} className="border-t border-[var(--line)]">
                      <td className="px-3 py-1.5 font-medium">
                        {row.system_id}
                        <div className="text-[11px] font-normal text-[var(--muted)]">{row.originator || "Commercial"}</div>
                      </td>
                      <td className="px-2 py-1.5">{row.datalogger_id}</td>
                      <td className="px-2 py-1.5">{row.financial_account_id || "—"}</td>
                      <td className="px-2 py-1.5">{row.finance_type || "—"}</td>
                      <td className="px-2 py-1.5">{row.oem_display}</td>
                      <td className="px-2 py-1.5 font-bold">{row.upstream_recent ? "Recent" : "No"}</td>
                      <td className="px-2 py-1.5 font-bold">{row.downstream_snowflake ? "Present" : "No"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

function ScopeButton({ label, count, active, onClick, caption = "configured dataloggers in this denominator" }: { label: string; count: number | null; active: boolean; onClick: () => void; caption?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-md border px-2.5 py-1 text-left",
        active ? "border-emerald-600 bg-[var(--green-soft)]" : "border-[var(--line)]",
      )}
    >
      <div className="text-[13px] font-medium text-[var(--text)]">{label}</div>
      <div className="text-2xl font-bold leading-none text-[var(--text)]">{count == null ? NOT_AVAILABLE : formatCount(count)}</div>
      <div className="text-xs text-[var(--muted)]">{caption}</div>
    </button>
  );
}

function sliceLiveKpi(block: KpiBlock, oem: string): KpiBlock {
  const row = block.dimensions.oem.find((item) => item.key.toLowerCase() === oem.trim().toLowerCase());
  const upstream = block.metrics.upstream_communication_rate;
  const downstream = block.metrics.downstream_reporting_rate;
  if (!row) {
    return {
      ...block,
      label: oem,
      configured_dataloggers: 0,
      metrics: {
        upstream_communication_rate: { ...upstream, value: null, numerator: 0, denominator: 0, detail: "This OEM is not in the Snowflake cut." },
        downstream_reporting_rate: { ...downstream, value: null, numerator: 0, denominator: 0, detail: "Not split by OEM." },
      },
      trends: { upstream_communication_rate: [], downstream_reporting_rate: [] },
      dimensions: { oem: [], finance_type: [], financial_account: [] },
      dataloggers: [],
    };
  }
  return {
    ...block,
    label: row.key,
    configured_dataloggers: row.dataloggers,
    definition: `${row.key} monitors. Downstream is not split by OEM.`,
    metrics: {
      upstream_communication_rate: {
        ...upstream,
        value: row.upstream_rate,
        numerator: row.upstream,
        denominator: row.dataloggers,
        detail: "Monitors with an interval in the window, divided by this OEM's configured monitors.",
      },
      downstream_reporting_rate: {
        ...downstream,
        value: null,
        numerator: 0,
        denominator: row.dataloggers,
        detail: "Not split by OEM.",
      },
    },
    trends: {
      upstream_communication_rate: [{ month: "2026-11", rate: row.upstream_rate, synthetic_history: false }],
      downstream_reporting_rate: [{ month: "2026-11", rate: null, synthetic_history: false }],
    },
    dimensions: { oem: [row], finance_type: [], financial_account: [] },
    dataloggers: block.dataloggers.filter((item) => item.oem_display.toLowerCase() === row.key.toLowerCase()),
  };
}

function MetricCard({ metric }: { metric: Metric }) {
  return (
    <article className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-2 shadow-card">
      <div className="text-[13px] font-semibold text-[var(--text)]">{metric.label}</div>
      <div className="mt-1 text-3xl font-bold leading-none text-[var(--text)]">{formatPercent(metric.value)}</div>
      <p className="mt-1 text-[13px] font-bold text-[var(--text)]">
        {metric.value == null ? NOT_AVAILABLE : `${formatCount(metric.numerator)} of ${formatCount(metric.denominator)} configured dataloggers`}
      </p>
      <p className="mt-1 text-[12px] leading-snug text-[var(--muted)]">{metric.detail}</p>
    </article>
  );
}

function DimensionTable({ title, rows }: { title: string; rows: DimensionRow[] }) {
  return (
    <section className="rounded-lg border border-[var(--line)] bg-[var(--card)] shadow-card">
      <h2 className="border-b border-[var(--line)] px-3 py-2 text-[15px] font-semibold">{title}</h2>
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="text-[12px]">
            <th className="px-3 py-1 font-bold">Group</th>
            <th className="px-2 py-1 font-bold">Loggers</th>
            <th className="px-2 py-1 font-bold">Upstream</th>
            <th className="px-2 py-1 font-bold">Downstream</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-[var(--line)]">
              <td className="px-3 py-1">{row.key}</td>
              <td className="px-2 py-1 font-bold">{formatCount(row.dataloggers)}</td>
              <td className={`px-2 py-1 font-bold ${RATE_TEXT_CLASS[oemRateTone(row.upstream_rate)]}`}>{formatPercent(row.upstream_rate)}</td>
              <td className={`px-2 py-1 font-bold ${RATE_TEXT_CLASS[oemRateTone(row.downstream_rate)]}`}>{formatPercent(row.downstream_rate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function exportKpi(filters: Parameters<typeof toQuery>[0], scope: "residential" | "commercial", selected: string) {
  if (scope === "commercial") {
    downloadCsv(toQuery({ ...filters, originator: "" }, { population: "commercial" }));
    return;
  }
  const books = selected ? [selected] : PORTFOLIO_CARDS.map((item) => item.id);
  for (const originator of books) {
    downloadCsv(toQuery({ ...filters, originator }, { population: "residential" }), `fleet-intelligence-${originator}.csv`);
  }
}

function PerBookKpi({ reads }: { reads: { id: string; data: KpiResponse | null; loading: boolean }[] }) {
  return (
    <div className="space-y-2" data-testid="per-book-kpi">
      <p className="text-[13px] text-[var(--muted)]">Each portfolio stays separate. Rates and populations are not combined.</p>
      {reads.map((read) => {
        const block = read.data?.residential;
        const upstream = block && block.queried !== false ? block.metrics.upstream_communication_rate.value : null;
        const downstream = block && block.queried !== false ? block.metrics.downstream_reporting_rate.value : null;
        return (
          <section key={read.id} data-testid={`kpi-book-${read.id}`} className="rounded-lg border border-[var(--line)] bg-[var(--card)] px-3 py-2 shadow-card">
            <h2 className="text-[15px] font-semibold text-[var(--text)]">{read.id}</h2>
            {read.loading && !read.data ? <p className="mt-1 text-[13px] text-[var(--muted)]">Loading…</p> : (
              <p className="mt-1 text-[13px] text-[var(--muted)]">
                Upstream {upstream == null ? NOT_AVAILABLE : formatPercent(upstream)}
                {" · "}
                Downstream {downstream == null ? NOT_AVAILABLE : formatPercent(downstream)}
                {upstream == null && downstream == null ? ". This rate was not returned for this portfolio." : ""}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}
