import type { ReactNode } from "react";
import { AlertTriangle, ChevronDown, Database, Monitor, RefreshCw, X } from "lucide-react";
import { Link } from "react-router-dom";
import enphaseMark from "@/assets/oem/enphase.png";
import enphaseSsMark from "@/assets/oem/enphase-ss.png";
import generacMark from "@/assets/oem/generac.png";
import locusMark from "@/assets/oem/locus.png";
import noLiveMeterMark from "@/assets/oem/no-live-meter-row.png";
import solarEdgeMark from "@/assets/oem/solaredge.png";
import teslaMark from "@/assets/oem/tesla.png";
import { formatCount, formatPercent } from "@/lib/format";
import { RATE_TEXT_CLASS, oemRateTone } from "@/lib/oemRates";

const OEM_MARKS: { match: (name: string) => boolean; src: string }[] = [
  { match: (name) => name === "enphase", src: enphaseMark },
  { match: (name) => name === "solaredge", src: solarEdgeMark },
  { match: (name) => name === "enphase_ss" || name === "enphase ss", src: enphaseSsMark },
  { match: (name) => name.startsWith("tesla"), src: teslaMark },
  { match: (name) => name === "locus", src: locusMark },
  { match: (name) => name === "generac", src: generacMark },
  { match: (name) => name.includes("no live"), src: noLiveMeterMark },
];

export function OemFilterHeader({
  name,
  configured,
  upstream,
  upstreamRate,
  downstream,
  downstreamRate,
  periodLabel,
  fleet,
  fleets,
  onFleet,
  onClear,
}: {
  name: string;
  configured: number;
  upstream: number;
  upstreamRate: number | null;
  downstream: number | null;
  downstreamRate: number | null;
  periodLabel: string;
  fleet: string;
  fleets: string[];
  onFleet: (value: string) => void;
  onClear: () => void;
}) {
  const silent = Math.max(0, configured - upstream);
  const silentRate = configured ? silent / configured : null;
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-emerald-200 bg-[var(--green-soft)] px-3 py-2.5">
        <OemMark name={name} />
        <div className="flex min-h-14 flex-col justify-center">
          <h2 className="text-[1.35rem] font-semibold leading-none tracking-tight text-[var(--text)]">{name} Overview</h2>
          <span className="mt-1.5 inline-flex w-fit items-center gap-1 rounded-full bg-white/80 px-2 py-0.5 text-[12px] font-medium leading-none text-emerald-800 ring-1 ring-emerald-200">
            <span className="text-[10px]">▾</span>
            OEM Filter Active
          </span>
        </div>
        <div className="mx-1 hidden h-11 w-px shrink-0 bg-emerald-200 sm:block" />
        <div className="flex min-h-14 flex-col justify-center">
          <div className="text-[1.7rem] font-bold leading-none tabular-nums text-[var(--text)]">{formatCount(configured)}</div>
          <div className="mt-1.5 text-[12px] leading-none text-[var(--muted)]">Configured Dataloggers</div>
        </div>
        <button
          type="button"
          onClick={onClear}
          className="inline-flex h-10 shrink-0 items-center gap-1 rounded-lg border border-[var(--line)] bg-white px-3 text-sm font-medium text-[var(--text)]"
        >
          <X className="h-3.5 w-3.5" />
          Clear OEM Filter
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-[13px]">
        <span className="text-[var(--muted)]">Viewing:</span>
        <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 ring-1 ring-emerald-200">OEM: {name}</span>
        <FilterMenu label="Fleet" value={fleet} onChange={onFleet}>
          <option value="">All</option>
          {fleets.map((item) => <option key={item} value={item}>{item}</option>)}
        </FilterMenu>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-white px-3 py-1.5 text-[var(--text)]">
          <span className="text-[var(--muted)]">Period:</span>
          <span className="font-medium">{periodLabel}</span>
        </span>
        <button type="button" onClick={onClear} className="font-medium text-sky-600">
          ← Back to All OEMs
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <RateCard
          icon={<Monitor className="h-4 w-4" />}
          tone="border-emerald-200 bg-emerald-50/60 text-emerald-800"
          label="Upstream Communication"
          value={formatPercent(upstreamRate)}
          valueClass={RATE_TEXT_CLASS[oemRateTone(upstreamRate)]}
          detail={`${formatCount(upstream)} / ${formatCount(configured)}`}
        />
        <RateCard
          icon={<Database className="h-4 w-4" />}
          tone="border-emerald-200 bg-emerald-50/40 text-emerald-800"
          label="Downstream Reporting"
          value={formatPercent(downstreamRate)}
          valueClass={RATE_TEXT_CLASS[oemRateTone(downstreamRate)]}
          detail={downstreamRate == null ? "Not split by OEM" : `${formatCount(downstream)} / ${formatCount(configured)}`}
        />
        <RateCard
          icon={<AlertTriangle className="h-4 w-4" />}
          tone="border-rose-200 bg-rose-50 text-rose-800"
          label="Missing telemetry"
          value={formatPercent(silentRate)}
          detail={`${formatCount(silent)} dataloggers`}
          note="not a confirmed physical failure"
        />
        <RateCard
          icon={<RefreshCw className="h-4 w-4" />}
          tone="border-sky-200 bg-sky-50 text-sky-900"
          label="Recovery Opportunities"
          value="Not Available"
          detail="Not queried"
          href="/recovery"
        />
      </div>
    </section>
  );
}

function FilterMenu({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-white px-3 py-1.5 text-[var(--text)] shadow-sm">
      <span className="text-[var(--muted)]">{label}:</span>
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="max-w-[11rem] appearance-none bg-transparent font-medium outline-none"
      >
        {children}
      </select>
      <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
    </label>
  );
}

function OemMark({ name }: { name: string }) {
  const key = name.trim().toLowerCase();
  const src = OEM_MARKS.find((item) => item.match(key))?.src;
  if (src) {
    return (
      <img
        src={src}
        alt=""
        className="h-14 w-40 shrink-0 rounded-md bg-white object-contain object-center ring-1 ring-[var(--line)]"
      />
    );
  }
  const [first, second] = name.replace(/_/g, " ").split(/\s+/, 2);
  return (
    <div className="flex h-14 w-28 shrink-0 flex-col items-center justify-center rounded-md border border-[var(--line)] bg-white px-2 text-center leading-none">
      <span className="text-[15px] font-semibold lowercase text-[var(--text)]">{first}</span>
      {second ? <span className="mt-0.5 text-[15px] font-bold text-[var(--text)]">{second}</span> : null}
    </div>
  );
}

function RateCard({
  icon,
  tone,
  label,
  value,
  valueClass,
  detail,
  note,
  href,
}: {
  icon: ReactNode;
  tone: string;
  label: string;
  value: string;
  valueClass?: string;
  detail: string;
  note?: string;
  href?: string;
}) {
  const className = `flex h-full flex-col rounded-xl border px-3 py-2.5 ${tone}`;
  const body = (
    <>
      <div className="flex h-5 items-center gap-1.5 text-[13px] font-medium leading-none">
        <span className="shrink-0">{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <div className={`mt-2 text-[1.7rem] font-bold leading-none tabular-nums ${valueClass || ""}`}>{value}</div>
      <div className="mt-2 min-h-8 text-[12px] leading-4">
        <span className="block truncate">{detail}</span>
        <span className="block truncate">{note || "\u00a0"}</span>
      </div>
    </>
  );
  if (href) return <Link to={href} className={className}>{body}</Link>;
  return <article className={className}>{body}</article>;
}
