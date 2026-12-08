import { useApi } from "@/lib/api";
import { toQuery, type FilterState } from "@/lib/filters";
import { singlePortfolio } from "@/lib/portfolios";
import type { OverviewResponse } from "@/lib/types";

export type PortfolioRead = {
  id: string;
  data: OverviewResponse | null;
  error: string | null;
  loading: boolean;
};

export function portfolioOverviewPath(filters: FilterState, originator: string): string {
  return `/api/overview?${toQuery({ ...filters, originator, oem: "", fleet_type: "" }, { population: "residential" })}`;
}

/** One overview request per book. An omitted originator is not used, because the API would treat it as Sunnova. */
export function usePortfolioOverviews(filters: FilterState): PortfolioRead[] {
  const sunnova = useApi<OverviewResponse>(portfolioOverviewPath(filters, "Sunnova"));
  const sunpower = useApi<OverviewResponse>(portfolioOverviewPath(filters, "SunPower"));
  const goodleap = useApi<OverviewResponse>(portfolioOverviewPath(filters, "GoodLeap"));
  const posigen = useApi<OverviewResponse>(portfolioOverviewPath(filters, "PosiGen"));
  return [
    { id: "Sunnova", ...sunnova },
    { id: "SunPower", ...sunpower },
    { id: "GoodLeap", ...goodleap },
    { id: "PosiGen", ...posigen },
  ];
}

export type BookRead<T> = {
  id: string;
  data: T | null;
  error: string | null;
  loading: boolean;
};

/** One request per active book. An empty selection is all four books, each named. It never omits originator. */
export function usePerBookApi<T>(filters: FilterState, pathFor: (originator: string) => string | null): BookRead<T>[] {
  const selected = singlePortfolio(filters.originator);
  const allow = (id: string) => !selected || selected === id;
  const sunnova = useApi<T>(allow("Sunnova") ? pathFor("Sunnova") : null);
  const sunpower = useApi<T>(allow("SunPower") ? pathFor("SunPower") : null);
  const goodleap = useApi<T>(allow("GoodLeap") ? pathFor("GoodLeap") : null);
  const posigen = useApi<T>(allow("PosiGen") ? pathFor("PosiGen") : null);
  return [
    { id: "Sunnova", ...sunnova },
    { id: "SunPower", ...sunpower },
    { id: "GoodLeap", ...goodleap },
    { id: "PosiGen", ...posigen },
  ].filter((item) => allow(item.id));
}
