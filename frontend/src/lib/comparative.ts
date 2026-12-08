import { formatCount, formatDay, formatLastUpdated, formatPercent } from "@/lib/format";
import { OEM_RATE_THRESHOLDS, isMappingGap } from "@/lib/oemRates";
import { PORTFOLIO_CARDS, portfolioCardModel, type PortfolioCardStatus } from "@/lib/portfolios";
import type { GroupRow, OverviewResponse, RecoveryCounts, RecoveryReasons } from "@/lib/types";

export type PortfolioReadLike = {
  id: string;
  data: OverviewResponse | null;
  error: string | null;
  loading: boolean;
};

export type ComparativeOem = {
  key: string;
  population: number;
  upstreamCount: number | null;
  upstreamRate: number | null;
  downstreamRate: number | null;
};

export type ComparativeBook = {
  id: string;
  label: string;
  unit: string;
  status: PortfolioCardStatus;
  population: number | null;
  upstreamRate: number | null;
  upstreamCount: number | null;
  downstreamRate: number | null;
  downstreamCount: number | null;
  pipelineGaps: number | null;
  unmapped: number | null;
  recoveryOpportunities: number | null;
  recoveryCounts: RecoveryCounts | null;
  recoveryReasons: RecoveryReasons | null;
  oems: ComparativeOem[] | null;
  oemTitle: string | null;
  freshness: { bucket: string; count: number }[] | null;
  snapshotAt: string | null;
  latestAvailable: string | null;
  asOf: string | null;
  windowStart: string | null;
  windowEnd: string | null;
  windowLabel: string | null;
  downstreamSupported: boolean | null;
};

export type CommercialAvailability = {
  queried: boolean;
  population: number | null;
};

export type ComparativeView = {
  books: ComparativeBook[];
  commercial: CommercialAvailability;
};

function rateOrNull(value: number | null | undefined): number | null {
  if (value == null || Number.isNaN(value)) return null;
  return value;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function recoveryReadable(response: OverviewResponse | null, population: "residential" | "commercial" = "residential"): boolean {
  const recovery = response?.recovery;
  const block = recovery?.[population];
  if (!recovery || !block || recovery.provisional || block.provisional) return false;
  const text = `${recovery.rule || ""} ${recovery.disclaimer || ""}`.toLowerCase();
  if (text.includes("not read") || text.includes("not queried") || text.includes("not available")) return false;
  return true;
}

function recoveryCountRecord(response: OverviewResponse, population: "residential" | "commercial"): RecoveryCounts {
  const counts = response.recovery[population].counts;
  return {
    backend: rateOrNull(counts?.backend),
    remote: rateOrNull(counts?.remote),
    truck_roll: rateOrNull(counts?.truck_roll),
    needs_investigation: rateOrNull(counts?.needs_investigation),
  };
}

/** Recovery counts are shown only when this payload is not a provisional or unread placeholder. */
export function recoveryOpportunities(response: OverviewResponse | null): number | null {
  if (!response || !recoveryReadable(response)) return null;
  return rateOrNull(response.recovery.residential.opportunities);
}

/** Class counts already on a verified recovery block. Unread and provisional stay null. A class null stays null. */
export function verifiedRecoveryCounts(
  response: OverviewResponse | null,
  population: "residential" | "commercial" = "residential",
): RecoveryCounts | null {
  if (!response || !recoveryReadable(response, population)) return null;
  return recoveryCountRecord(response, population);
}

function reasonOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Per-class reasons for a verified block. A counted class has no reason. */
export function verifiedRecoveryReasons(
  response: OverviewResponse | null,
  population: "residential" | "commercial" = "residential",
): RecoveryReasons | null {
  if (!response || !recoveryReadable(response, population)) return null;
  const reasons = response.recovery[population].reasons;
  if (!reasons) return null;
  return {
    backend: reasonOrNull(reasons.backend),
    remote: reasonOrNull(reasons.remote),
    truck_roll: reasonOrNull(reasons.truck_roll),
    needs_investigation: reasonOrNull(reasons.needs_investigation),
  };
}

function oemRows(response: OverviewResponse, downstreamKnown: boolean): ComparativeOem[] | null {
  const rows = (response.residential.oems || []).filter((row) => row.key && !isMappingGap(row.key));
  if (rows.length === 0) return null;
  return rows.map((row) => oemRow(row, downstreamKnown));
}

function oemRow(row: GroupRow, downstreamKnown: boolean): ComparativeOem {
  const upstreamRate = rateOrNull(row.coverage);
  const upstreamKnown = upstreamRate != null || row.input_unknown === 0;
  const downstreamRate = downstreamKnown && row.snowflake_unknown === 0 && row.expected > 0
    ? row.snowflake_present / row.expected
    : null;
  return {
    key: row.key,
    population: row.expected,
    upstreamCount: upstreamKnown ? row.input_present : null,
    upstreamRate,
    downstreamRate: rateOrNull(downstreamRate),
  };
}

function bookFromRead(id: string, read: PortfolioReadLike | undefined): ComparativeBook {
  const response = read?.data ?? null;
  const error = read?.error ?? null;
  const loading = read?.loading ?? false;
  const card = portfolioCardModel(id, response, error, loading);
  const block = response?.residential;
  const downstreamKnown = block?.kpis.downstream_status === "available" && card.downstreamRate != null;
  const pipelineKnown = block?.kpis.pipeline_gap_status === "available" && block.kpis.pipeline_gaps != null;
  const queried = Boolean(response) && !error && response?.residential.queried !== false && !loading;
  return {
    id: card.id,
    label: card.label,
    unit: card.unit,
    status: card.status,
    population: card.population,
    upstreamRate: card.upstreamRate,
    upstreamCount: card.upstreamRate != null && block ? block.kpis.input_present : null,
    downstreamRate: card.downstreamRate,
    downstreamCount: downstreamKnown && block ? block.kpis.reporting : null,
    pipelineGaps: pipelineKnown && block ? block.kpis.pipeline_gaps : null,
    unmapped: queried && block && block.kpis.unmapped != null ? block.kpis.unmapped : null,
    recoveryOpportunities: queried ? recoveryOpportunities(response) : null,
    recoveryCounts: queried && response ? verifiedRecoveryCounts(response) : null,
    recoveryReasons: queried && response ? verifiedRecoveryReasons(response) : null,
    oems: queried && response ? oemRows(response, downstreamKnown) : null,
    oemTitle: textOrNull(block?.group_title),
    freshness: queried && block && block.freshness.length > 0 ? block.freshness : null,
    snapshotAt: textOrNull(response?.snapshot_at),
    latestAvailable: textOrNull(response?.latest_available_on),
    asOf: textOrNull(response?.as_of),
    windowStart: textOrNull(response?.reporting_period?.start),
    windowEnd: textOrNull(response?.reporting_period?.end),
    windowLabel: textOrNull(response?.reporting_period?.label)
      || (response?.reporting_period?.start && response.reporting_period.end
        ? `${response.reporting_period.start} to ${response.reporting_period.end}`
        : null),
    downstreamSupported: typeof response?.reporting_period?.downstream_supported === "boolean"
      ? response.reporting_period.downstream_supported
      : null,
  };
}

function commercialAvailability(reads: PortfolioReadLike[]): CommercialAvailability {
  const source = reads.find((read) => {
    const data = read.data;
    return Boolean(data && (data.commercial.queried === true || data.banner.commercial_queried === true));
  })?.data;
  if (!source) return { queried: false, population: null };
  return { queried: true, population: source.banner.commercial_expected ?? null };
}

export type AttentionKind = "upstream" | "pipeline" | "unmapped" | "missing-upstream";

export type AttentionItem = {
  id: string;
  portfolioId: string;
  kind: AttentionKind;
  title: string;
  detail: string;
  value: string;
  alert: boolean;
};

const ATTENTION_RANK: Record<AttentionKind, number> = {
  upstream: 0,
  pipeline: 1,
  unmapped: 2,
  "missing-upstream": 3,
};

function isLowRate(rate: number | null): rate is number {
  return typeof rate === "number" && !Number.isNaN(rate) && rate < OEM_RATE_THRESHOLDS.amberMin;
}

function unitNoun(unit: string): string {
  if (unit.toLowerCase() === "pids") return "PIDs";
  return unit.toLowerCase();
}

function countDetail(count: number, unit: string, population: number | null): string {
  const noun = unitNoun(unit);
  if (population == null || population <= 0) return `${formatCount(count)} ${noun}`;
  return `${formatCount(count)} ${noun} (${formatPercent(count / population)} of expected)`;
}

function bookWasRead(book: ComparativeBook): boolean {
  return book.status !== "Not Available" && book.status !== "Loading";
}

/**
 * Real problems already on each book. A missing downstream, gap, or unmapped figure is not a row.
 * Missing upstream is the one unavailable metric that is itself the problem.
 * Populations are not added together.
 */
export function attentionItems(books: readonly ComparativeBook[]): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const book of books) {
    if (!bookWasRead(book)) continue;
    if (isLowRate(book.upstreamRate)) {
      items.push({
        id: `${book.id}-upstream`,
        portfolioId: book.id,
        kind: "upstream",
        title: `${book.label} – Low upstream reporting`,
        detail: `Upstream communication rate is ${formatPercent(book.upstreamRate)}`,
        value: formatPercent(book.upstreamRate),
        alert: true,
      });
    }
    if (book.pipelineGaps != null && book.pipelineGaps > 0) {
      items.push({
        id: `${book.id}-pipeline`,
        portfolioId: book.id,
        kind: "pipeline",
        title: `${book.label} – Pipeline gaps`,
        detail: countDetail(book.pipelineGaps, book.unit, book.population),
        value: formatCount(book.pipelineGaps),
        alert: true,
      });
    }
    if (book.unmapped != null && book.unmapped > 0) {
      items.push({
        id: `${book.id}-unmapped`,
        portfolioId: book.id,
        kind: "unmapped",
        title: `${book.label} – Unmapped ${unitNoun(book.unit)}`,
        detail: countDetail(book.unmapped, book.unit, book.population),
        value: formatCount(book.unmapped),
        alert: true,
      });
    }
    if (book.upstreamRate == null) {
      items.push({
        id: `${book.id}-missing-upstream`,
        portfolioId: book.id,
        kind: "missing-upstream",
        title: `${book.label} – Missing upstream data`,
        detail: "Upstream communication data not available",
        value: "N/A",
        alert: false,
      });
    }
  }
  return items.sort((left, right) => ATTENTION_RANK[left.kind] - ATTENTION_RANK[right.kind]);
}

/** Recovery counts the payload marks available, including a verified zero. Unread and provisional stay out. */
export function verifiedRecovery(books: readonly ComparativeBook[]): { id: string; label: string; count: number }[] {
  return books.flatMap((book) =>
    book.recoveryOpportunities == null ? [] : [{ id: book.id, label: book.label, count: book.recoveryOpportunities }],
  );
}

export type RecoveryClassKey = keyof RecoveryCounts;

export type RecoveryClassPart = {
  id: string;
  label: string;
  unit: string;
  count: number | null;
  reason: string | null;
};

export type RecoveryClassTile = {
  key: RecoveryClassKey;
  count: number | null;
  reason: string | null;
  books: RecoveryClassPart[];
};

const RECOVERY_CLASS_KEYS: RecoveryClassKey[] = ["backend", "remote", "truck_roll", "needs_investigation"];

/**
 * One total per recovery class. Counts are added only when every read value shares one unit.
 * Dataloggers, sites, and PIDs are not added together. An unread class stays null, not zero.
 */
export function recoveryClassTiles(books: readonly ComparativeBook[]): RecoveryClassTile[] {
  return RECOVERY_CLASS_KEYS.map((key) => {
    const parts: RecoveryClassPart[] = books.map((book) => ({
      id: book.id,
      label: book.label,
      unit: book.unit,
      count: book.recoveryCounts?.[key] ?? null,
      reason: book.recoveryReasons?.[key] ?? null,
    }));
    const known = parts.filter((item) => item.count != null && !Number.isNaN(item.count));
    const reason = parts.map((item) => item.reason).find((item) => item) || null;
    if (known.length === 0) return { key, count: null, reason, books: parts };
    const units = new Set(known.map((item) => item.unit));
    if (units.size > 1) {
      return {
        key,
        count: null,
        reason: "These books use different units, so the counts stay separate.",
        books: parts,
      };
    }
    return {
      key,
      count: known.reduce((sum, item) => sum + (item.count ?? 0), 0),
      reason: null,
      books: parts,
    };
  });
}

export type ComparativeFooter = {
  scope: string;
  refreshed: string | null;
  latestLabel: string;
};

function clockTimestamp(value: string): boolean {
  return /T\d{2}:\d{2}/.test(value);
}

/** Scope, refresh clock, and each book's latest reporting day. The clock is not a data date. */
export function comparativeFooter(books: readonly ComparativeBook[], scope: string): ComparativeFooter {
  const stamps = books
    .map((book) => book.snapshotAt)
    .filter((value): value is string => Boolean(value && clockTimestamp(value)));
  let refreshed: string | null = null;
  if (stamps.length > 0) {
    const latest = stamps.reduce((best, item) => (Date.parse(item) > Date.parse(best) ? item : best));
    const formatted = formatLastUpdated(latest);
    refreshed = Number.isNaN(Date.parse(latest)) ? null : formatted;
  }
  const latestLabel = books
    .map((book) => `${book.label} ${book.latestAvailable ? formatDay(book.latestAvailable) : "Not Available"}`)
    .join(" · ");
  return { scope, refreshed, latestLabel };
}

/** One row per selected portfolio. An empty selection is all four books. Nothing here adds populations or averages rates. */
export function comparativeView(reads: PortfolioReadLike[], selected: readonly string[] = []): ComparativeView {
  const byId = new Map(reads.map((read) => [read.id, read]));
  const chosen = new Set(selected);
  const cards = selected.length ? PORTFOLIO_CARDS.filter((item) => chosen.has(item.id)) : PORTFOLIO_CARDS;
  return {
    books: cards.map((item) => bookFromRead(item.id, byId.get(item.id))),
    commercial: commercialAvailability(reads),
  };
}
