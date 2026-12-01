import { NOT_AVAILABLE, formatCount } from "@/lib/format";

export function PopulationBanner({
  residential,
  commercial,
  active,
  onSelect,
  residentialLabel = "Residential accounts",
  residentialUnit = "systems in this denominator",
  commercialLabel = "Commercial sites",
  commercialUnit = "sites in this denominator",
}: {
  residential: number | null;
  commercial: number | null;
  active: "residential" | "commercial";
  onSelect: (next: "residential" | "commercial") => void;
  residentialLabel?: string;
  residentialUnit?: string;
  commercialLabel?: string;
  commercialUnit?: string;
}) {
  return (
    <section className="rounded-md border border-[var(--line)] bg-[var(--card)] px-2.5 py-1.5 shadow-card">
      <div className="grid gap-1.5 md:grid-cols-2">
        <PopulationCard
          testId="residential-population"
          countId="residential-expected"
          label={residentialLabel}
          count={residential}
          unit={residentialUnit}
          active={active === "residential"}
          onClick={() => onSelect("residential")}
        />
        <PopulationCard
          testId="commercial-population"
          countId="commercial-expected"
          label={commercialLabel}
          count={commercial}
          unit={commercialUnit}
          active={active === "commercial"}
          onClick={() => onSelect("commercial")}
        />
      </div>
    </section>
  );
}

function PopulationCard({
  label,
  count,
  unit,
  active,
  onClick,
  testId,
  countId,
}: {
  label: string;
  count: number | null;
  unit: string;
  active: boolean;
  onClick: () => void;
  testId: string;
  countId: string;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className={`rounded-md border px-2.5 py-1 text-left transition-colors ${
        active
          ? "border-emerald-600 bg-[var(--green-soft)]"
          : "border-[var(--line)] bg-transparent hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
      }`}
    >
      <div className="text-[13px] font-medium text-[var(--text)]">{label}</div>
      <div data-testid={countId} className="text-2xl font-bold leading-none text-[var(--text)]">
        {count == null ? NOT_AVAILABLE : formatCount(count)}
      </div>
      <div className="text-xs text-[var(--muted)]">{unit}</div>
    </button>
  );
}
