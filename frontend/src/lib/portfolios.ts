import { unpackTerms, type FilterState } from "@/lib/filters";

export type Portfolio = {
  id: string;
  label: string;
  grain: string;
  definition: string;
  route: "/" | "/commercial";
};

/** One live population per book. These counts are never added together. */
export const PORTFOLIOS: Portfolio[] = [
  {
    id: "Sunnova",
    label: "Sunnova",
    grain: "Dataloggers",
    route: "/",
    definition:
      "Installed Sunnova monitors with a serial. Upstream reads PRODUCTION_DAILY_SYS for the selected dates. Downstream reads the 7-day rolling model for 2026-11-22 to 2026-11-28.",
  },
  {
    id: "SunPower",
    label: "SunPower",
    grain: "Sites",
    route: "/",
    definition:
      "SunPower sites from DIMSITE_ENERGY_CONTRACT_MDS. Reporting reads non-null kWh on FACTPRODMETRICS_DAILY for the selected dates. Upstream ingest is Not Available.",
  },
  {
    id: "GoodLeap",
    label: "GoodLeap",
    grain: "Sites",
    route: "/",
    definition:
      "GoodLeap sites from PUBLIC_SYSTEM_DESIGN. Upstream reads non-null kWh on PUBLIC_PRODUCTION_DATA for the selected dates. Downstream is Not Available.",
  },
  {
    id: "PosiGen",
    label: "PosiGen",
    grain: "PIDs",
    route: "/",
    definition:
      "PosiGen PIDs from PUBLIC_POSIGEN_DATA_TAPE. Upstream joins OEM_ID to the PDR meter and PRODUCTION_DAILY_SYS for the selected dates. Downstream is Not Available.",
  },
  {
    id: "Commercial",
    label: "Commercial",
    grain: "Sites",
    route: "/commercial",
    definition:
      "Commercial sites were not queried. Database FLEET is not authorized for SUNPOWER_ANALYST, so the count stays Not Available.",
  },
];

export const PORTFOLIO_CARDS = PORTFOLIOS.filter((item) => item.id !== "Commercial");

const PORTFOLIO_IDS = new Set(PORTFOLIO_CARDS.map((item) => item.id));

/** The one known residential book in the originator filter, or none. Commercial is never one of them. */
export function selectedOriginators(originator: string): string[] {
  const ids = unpackTerms(originator).filter((id) => PORTFOLIO_IDS.has(id));
  return ids.length ? [ids[0]] : [];
}

/** The one book whose detail dashboard should open, or an empty string for All Portfolios. */
export function singlePortfolio(originator: string): string {
  return selectedOriginators(originator)[0] || "";
}

export function portfolioLabel(originator: string): string {
  return singlePortfolio(originator) || "All Portfolios";
}

export const PORTFOLIO_LOGOS: Record<string, string> = {
  Sunnova: "/logos/portfolios/sunnova.svg",
  SunPower: "/logos/portfolios/sunpower.svg",
  GoodLeap: "/logos/portfolios/goodleap.svg",
  PosiGen: "/logos/portfolios/posigen.png",
};

export type UnsupportedFilter = {
  key: "oem" | "reporting_status" | "mapping_status";
  reason: string;
};

/** Filters that would query a grain the book does not support. All Portfolios keeps them. */
export function unsupportedFilterDrops(originator: string, filters: FilterState): UnsupportedFilter[] {
  const book = singlePortfolio(originator);
  if (!book) return [];
  const drops: UnsupportedFilter[] = [];
  if (book === "SunPower" && unpackTerms(filters.oem).length) {
    drops.push({ key: "oem", reason: "OEM does not apply to SunPower sites. That filter was removed." });
  }
  if (book !== "Sunnova" && unpackTerms(filters.reporting_status).length) {
    drops.push({
      key: "reporting_status",
      reason: "Reporting status does not apply to this portfolio. That filter was removed.",
    });
  }
  if (book !== "Sunnova" && unpackTerms(filters.mapping_status).length) {
    drops.push({
      key: "mapping_status",
      reason: "Mapping status does not apply to this portfolio. That filter was removed.",
    });
  }
  return drops;
}

export type PortfolioCardStatus = "Live" | "Partial" | "Provisional" | "Not Available" | "Loading";

export type PortfolioCardModel = {
  id: string;
  label: string;
  unit: string;
  population: number | null;
  upstreamRate: number | null;
  downstreamRate: number | null;
  status: PortfolioCardStatus;
};

export function selectedPortfolio(originator: string, pathname: string): Portfolio | null {
  if (pathname === "/commercial") return PORTFOLIOS[4];
  return PORTFOLIOS.find((item) => item.id === originator) ?? null;
}

export function portfolioCardModel(
  id: string,
  response: {
    residential: {
      queried?: boolean;
      provisional?: boolean;
      kpis: {
        unit: string;
        expected: number;
        input_of_expected: number | null;
        reporting_rate: number | null;
        downstream_status?: string;
      };
    };
  } | null,
  error: string | null,
  loading: boolean,
): PortfolioCardModel {
  const meta = PORTFOLIOS.find((item) => item.id === id) ?? PORTFOLIOS[0];
  const empty = {
    id,
    label: meta.label,
    unit: meta.grain,
    population: null,
    upstreamRate: null,
    downstreamRate: null,
  };
  if (loading && !response) return { ...empty, status: "Loading" };
  if (error || !response || response.residential.queried === false) return { ...empty, status: "Not Available" };
  const block = response.residential;
  const upstreamRate = block.kpis.input_of_expected;
  const downstreamRate = block.kpis.downstream_status === "available" ? block.kpis.reporting_rate : null;
  const status: PortfolioCardStatus = block.provisional
    ? "Provisional"
    : upstreamRate == null || downstreamRate == null
      ? "Partial"
      : "Live";
  return {
    id,
    label: meta.label,
    unit: block.kpis.unit === "pids" ? "PIDs" : block.kpis.unit,
    population: block.kpis.expected,
    upstreamRate,
    downstreamRate,
    status,
  };
}
